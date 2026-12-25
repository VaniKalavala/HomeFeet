// AD Video Maker: the builder's previous video kept in their account (one per builder).
// The browser uploads the files one by one (uploadFile), then saves the video
// (saveVideo), which replaces the old one and deletes its files.
const mongoose = require('mongoose');

const BUCKET = 'adSavedVideos';
const MAX_FILE = 60 * 1024 * 1024; // per file
const MAX_TOTAL = 300 * 1024 * 1024; // per video
const MAX_FILES = 120;
const MAX_META = 1500 * 1024; // JSON characters
const PENDING_MS = 24 * 60 * 60 * 1000; // uploaded but never saved: removed after a day

const fail = (status, message) => Object.assign(new Error(message), { status });
const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: BUCKET });
const filesCol = () => mongoose.connection.db.collection(`${BUCKET}.files`);
const Model = () => require('../models/AdSavedVideo');
const isId = (v) => /^[a-f0-9]{24}$/i.test(String(v || ''));
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const text = (v, n) => String(v ?? '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

const removeFiles = async (ids) => { for (const id of ids) { try { await bucket().delete(oid(id)); } catch { /* already gone */ } } };

// files uploaded more than a day ago that no saved video uses
const dropStale = async (userId, keep = []) => {
  const old = await filesCol().find({ 'metadata.userId': userId, 'metadata.pending': true, uploadDate: { $lt: new Date(Date.now() - PENDING_MS) } }, { projection: { _id: 1 } }).toArray();
  await removeFiles(old.map((f) => String(f._id)).filter((id) => !keep.includes(id)));
};

async function uploadFile(userId, file) {
  if (!file || !file.size) throw fail(400, 'No file.');
  if (file.size > MAX_FILE) throw fail(413, 'A photo or clip is too big to keep in your account (over 60 MB).');
  await dropStale(userId).catch(() => {});
  const pending = await filesCol().countDocuments({ 'metadata.userId': userId, 'metadata.pending': true });
  if (pending >= MAX_FILES * 2) throw fail(429, 'Too many files are waiting. Please try again later.');
  const type = text(file.mimetype, 80) || 'application/octet-stream';
  const id = await new Promise((resolve, reject) => {
    const s = bucket().openUploadStream(`saved_${userId}_${Date.now()}`, { contentType: type, metadata: { userId, pending: true } });
    s.on('error', reject); s.on('finish', () => resolve(String(s.id))); s.end(file.buffer);
  });
  return { fileId: id, size: file.size };
}

async function saveVideo(userId, body = {}) {
  const info = body.info || {};
  const list = Array.isArray(body.files) ? body.files : [];
  if (list.length > MAX_FILES) throw fail(400, 'This video has too many files to keep in your account.');
  const meta = body.meta && typeof body.meta === 'object' ? body.meta : null;
  if (!meta) throw fail(400, 'Nothing to save.');
  if (JSON.stringify(meta).length > MAX_META) throw fail(413, 'This video is too big to keep in your account.');
  const files = list.map((f) => ({ id: text(f?.id, 40), fileId: String(f?.fileId || '') })).filter((f) => f.id && isId(f.fileId));
  if (files.length !== list.length) throw fail(400, 'Some files of this video are missing.');
  const found = files.length ? await filesCol().find({ _id: { $in: files.map((f) => oid(f.fileId)) }, 'metadata.userId': userId }).toArray() : [];
  const byId = new Map(found.map((f) => [String(f._id), f]));
  if (files.some((f) => !byId.has(f.fileId))) throw fail(400, 'Some files of this video are missing. Please try again.');
  files.forEach((f) => { const d = byId.get(f.fileId); f.size = d.length || 0; f.type = d.contentType || ''; });
  const size = files.reduce((a, f) => a + f.size, 0);
  if (size > MAX_TOTAL) throw fail(413, 'This video is too big to keep in your account (over 300 MB).');
  const thumb = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(info.thumb || '')) && String(info.thumb).length <= 120 * 1024 ? String(info.thumb) : '';
  const old = await Model().findOne({ userId }).lean();
  const doc = await Model().findOneAndUpdate({ userId }, {
    userId, key: text(info.key, 40), title: text(info.title, 80) || 'Untitled video', thumb,
    clips: Math.max(0, Math.min(999, Number(info.clips) || 0)), seconds: Math.max(0, Math.min(36000, Number(info.seconds) || 0)),
    meta, files, size, savedAt: new Date()
  }, { upsert: true, new: true, setDefaultsOnInsert: true });
  if (files.length) await filesCol().updateMany({ _id: { $in: files.map((f) => oid(f.fileId)) } }, { $set: { 'metadata.pending': false } });
  // the old video's files, and anything else uploaded but not used
  const keep = new Set(files.map((f) => f.fileId));
  await removeFiles((old?.files || []).map((f) => f.fileId).filter((id) => !keep.has(id)));
  await dropStale(userId, [...keep]).catch(() => {});
  return view(doc.toObject ? doc.toObject() : doc, false);
}

const view = (d, withMeta = true) => d && ({
  key: d.key, title: d.title, thumb: d.thumb, clips: d.clips, seconds: d.seconds, size: d.size, savedAt: d.savedAt,
  files: (d.files || []).map((f) => ({ id: f.id, fileId: f.fileId, size: f.size, type: f.type })),
  ...(withMeta ? { meta: d.meta } : {})
});

async function getVideo(userId) { return view(await Model().findOne({ userId }).lean()); }

// streams one file of the builder's own saved video
async function openFile(userId, fileId) {
  if (!isId(fileId)) throw fail(404, 'File not found');
  const f = await filesCol().findOne({ _id: oid(fileId), 'metadata.userId': userId });
  if (!f) throw fail(404, 'File not found');
  return { stream: bucket().openDownloadStream(f._id), type: f.contentType || 'application/octet-stream', size: f.length };
}

async function deleteVideo(userId) {
  const old = await Model().findOneAndDelete({ userId }).lean();
  await removeFiles((old?.files || []).map((f) => f.fileId));
  return Boolean(old);
}

module.exports = { uploadFile, saveVideo, getVideo, openFile, deleteVideo, MAX_FILE, MAX_TOTAL, BUCKET };
