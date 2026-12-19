// Small preview copy (1200x630 JPEG, under ~280 KB) of an uploaded project
// photo, for link previews: WhatsApp shows the project photo on a shared
// link only if it can fetch a small image within a few seconds.
// Kept in memory (last 60) and saved in the database (propertyPreviews), so a
// restart or deploy does not make the first WhatsApp preview wait for it.
const mongoose = require('mongoose');

const memory = new Map();
const inflight = new Map();
let sharpLib;
const loadSharp = () => {
  if (sharpLib === undefined) {
    try { sharpLib = require('sharp'); } catch (err) { console.error('[preview] sharp not available:', err.message); sharpLib = null; }
  }
  return sharpLib;
};
const bucket = (bucketName) => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName });
const readAll = (b, id) => new Promise((resolve, reject) => {
  const chunks = [];
  b.openDownloadStream(id).on('data', (c) => chunks.push(c)).on('error', reject).on('end', () => resolve(Buffer.concat(chunks)));
});
const remember = (id, buf) => {
  memory.set(id, buf);
  if (memory.size > 60) memory.delete(memory.keys().next().value);
  return buf;
};
const fail = (status, message) => Object.assign(new Error(message), { status });

const build = async (id) => {
  if (!mongoose.connection.db) throw fail(503, 'Database not ready');
  const previews = bucket('propertyPreviews');
  const saved = await previews.find({ 'metadata.sourceId': id }).limit(1).toArray();
  if (saved.length) return remember(id, await readAll(previews, saved[0]._id));

  const sharp = loadSharp();
  if (!sharp) return null; // caller falls back to the original file
  const uploads = bucket('propertyUploads');
  const fileId = new mongoose.Types.ObjectId(id);
  const files = await uploads.find({ _id: fileId }).toArray();
  if (!files.length) throw fail(404, 'File not found');
  if (!/^image\/(jpeg|png|gif|webp|avif|bmp)$/i.test(String(files[0].contentType || ''))) throw fail(415, 'Not an image');
  if ((files[0].length || 0) > 25 * 1024 * 1024) return null;
  const src = await readAll(uploads, fileId);
  let out;
  for (const quality of [72, 60, 48]) {
    out = await sharp(src).rotate().resize(1200, 630, { fit: 'cover', position: 'attention' }).jpeg({ quality, mozjpeg: true }).toBuffer();
    if (out.length <= 280 * 1024) break;
  }
  await new Promise((resolve) => {
    const up = previews.openUploadStream(`${id}.jpg`, { contentType: 'image/jpeg', metadata: { sourceId: id } });
    up.on('finish', resolve).on('error', (err) => { console.error('[preview] save failed:', err.message); resolve(); });
    up.end(out);
  });
  return remember(id, out);
};

// Buffer, or null when the original file should be used instead.
const getPreview = (id) => {
  if (!mongoose.Types.ObjectId.isValid(id)) return Promise.reject(fail(400, 'Invalid file id'));
  if (memory.has(id)) return Promise.resolve(memory.get(id));
  if (!inflight.has(id)) inflight.set(id, build(id).finally(() => inflight.delete(id)));
  return inflight.get(id);
};

// Get a project photo's preview ready ahead of time (never throws).
const FILE_RE = /^\/api\/files\/([a-f0-9]{24})$/i;
const warmPreview = (imageUrl) => {
  const m = FILE_RE.exec(String(imageUrl || ''));
  if (m) getPreview(m[1]).catch(() => {});
};

module.exports = { getPreview, warmPreview, _forgetMemory: () => memory.clear() };
