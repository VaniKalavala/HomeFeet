// AD Video Maker: the photos, floor plans, project video and brochure that the
// builder / owner already uploaded with their projects, so they can be used in
// an ad without uploading again. Only the logged-in person's own projects (or,
// for a team member, the builder's projects they work on).
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Property = require('../models/Property');
const team = require('./team');
const { projectShareText } = require('./projectShare');

const SELECT = 'projectName companyName companyLogoUrl projectLogoUrl developmentType locality city imageUrl images plotDiagramUrl floorPlanUrl floorPlanUnits propertyFormUrl videoUrl contactPhone phone userId ' +
  'flatSize flatSizeMin flatSizeMax totalBudget totalBudgetOnwards priceRange totalFloors projectTotalUnits possessionStatus possessionDate selectedAmenities reraId projectHighlights localityHighlights';
const MAX_FILE = 15 * 1024 * 1024;
const MAX_VIDEO = 60 * 1024 * 1024; // walkthrough / project videos can be up to 50 MB (see Post Property)
const MAX_BROCHURE = 10 * 1024 * 1024; // larger PDFs are not sent to the AI (cost and limits)
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|bmp)(\?|#|$)/i;
const VIDEO_EXT = /\.(mp4|mov|webm|m4v)(\?|#|$)/i;

const fail = (status, message) => Object.assign(new Error(message), { status });
const str = (v) => String(v || '').trim();
const isFileId = (u) => /^\/api\/files\/[a-f0-9]{24}$/i.test(u);
const isUpload = (u) => /^\/uploads\/[^?#]+$/.test(u) && !u.includes('..');
const isWeb = (u) => /^https?:\/\//i.test(u);
const usable = (u) => isFileId(u) || isUpload(u) || isWeb(u);

// Every picture / video / brochure of one project, each URL once.
const mediaOf = (p) => {
  const out = [];
  const seen = new Set();
  const add = (url, kind, label) => {
    const u = str(url);
    if (!u || seen.has(u) || !usable(u)) return;
    if (kind === 'video' && !isFileId(u) && !VIDEO_EXT.test(u)) return; // YouTube etc. cannot be used
    if (isWeb(u) && /(youtube\.com|youtu\.be|vimeo\.com|instagram\.com|facebook\.com|drive\.google\.com)/i.test(u)) return; // pages, not files
    seen.add(u); out.push({ url: u, kind, label });
  };
  add(p.imageUrl, 'photo', 'Main photo');
  (p.images || []).forEach((u, i) => add(u, 'photo', `Photo ${i + 1}`));
  add(p.videoUrl, 'video', 'Walkthrough video');
  add(p.floorPlanUrl, 'plan', 'Floor plan');
  (p.floorPlanUnits || []).forEach((unit) => {
    const urls = (unit.imageUrls && unit.imageUrls.length ? unit.imageUrls : [unit.imageUrl]);
    urls.forEach((u) => add(u, 'plan', `${str(unit.bedrooms) || 'Unit'} plan`));
  });
  add(p.plotDiagramUrl, 'plan', 'Site / plot plan');
  return out;
};

const projectsOf = async (user) => {
  const ws = await team.workspaceOf(user);
  return team.workspaceProperties(ws, SELECT);
};

async function listProjects(user) {
  const props = await projectsOf(user);
  return props.map((p) => {
    const brochure = str(p.propertyFormUrl);
    return {
      id: String(p._id),
      name: str(p.projectName) || [str(p.developmentType), str(p.locality)].filter(Boolean).join(' in ') || 'My property',
      place: [str(p.locality), str(p.city)].filter(Boolean).join(', '),
      company: str(p.companyName),
      phone: str(p.contactPhone) || str(p.phone),
      media: mediaOf(p),
      brochure: usable(brochure) ? brochure : '',
      companyLogo: usable(str(p.companyLogoUrl)) ? str(p.companyLogoUrl) : '',
      projectLogo: usable(str(p.projectLogoUrl)) ? str(p.projectLogoUrl) : ''
    };
  }).filter((p) => p.media.length || p.brochure || p.companyLogo || p.projectLogo);
}

const ownProject = async (user, id) => {
  if (!mongoose.Types.ObjectId.isValid(String(id || ''))) throw fail(400, 'Choose one of your projects.');
  const p = (await projectsOf(user)).find((x) => String(x._id) === String(id));
  if (!p) throw fail(404, 'Project not found in your account.');
  return p;
};

// The bytes of one file, from wherever it is kept. { buffer, type }
async function readUrl(url, maxBytes = MAX_FILE) {
  if (isFileId(url)) {
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
    const id = new mongoose.Types.ObjectId(url.split('/').pop());
    const [file] = await bucket.find({ _id: id }).toArray();
    if (!file) throw fail(404, 'This file is no longer available.');
    if (file.length > maxBytes) throw fail(413, 'This file is too large.');
    const chunks = [];
    await new Promise((res, rej) => bucket.openDownloadStream(id).on('data', (c) => chunks.push(c)).on('error', rej).on('end', res));
    return { buffer: Buffer.concat(chunks), type: String(file.contentType || '').toLowerCase() };
  }
  if (isUpload(url)) {
    const root = path.resolve('uploads');
    const file = path.resolve(root, decodeURIComponent(url.slice('/uploads/'.length)));
    if (!file.startsWith(root + path.sep)) throw fail(400, 'Bad file.');
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st || !st.isFile()) throw fail(404, 'This file is no longer available.');
    if (st.size > maxBytes) throw fail(413, 'This file is too large.');
    const ext = path.extname(file).toLowerCase();
    const type = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' }[ext] || '';
    return { buffer: await fs.promises.readFile(file), type };
  }
  // a picture from another website (saved when the listing was imported): fetched safely
  const { fetchExternalUrlSafely } = require('../routes/property');
  const r = await fetchExternalUrlSafely(url, { responseType: 'arraybuffer', maxBytes, maxHops: 3, timeout: 20000 });
  return { buffer: Buffer.from(r.data), type: String(r.headers?.['content-type'] || '').split(';')[0].toLowerCase() };
}

// One photo / plan / video / brochure of the user's own project.
async function projectFile(user, id, url) {
  const p = await ownProject(user, id);
  const u = str(url);
  const entry = mediaOf(p).find((m) => m.url === u);
  const allowed = !!entry || (u && (u === str(p.propertyFormUrl) || u === str(p.companyLogoUrl) || u === str(p.projectLogoUrl)));
  if (!allowed) throw fail(404, 'File not found in this project.');
  // A walkthrough / project video can be larger than a photo (up to 50 MB), so give it a bigger cap.
  const f = await readUrl(u, entry?.kind === 'video' ? MAX_VIDEO : MAX_FILE);
  let type = f.type;
  if (!/^(image\/(jpeg|png|webp|gif|avif|bmp)|video\/[a-z0-9.+-]+|application\/pdf)$/.test(type)) {
    type = IMAGE_EXT.test(u) ? 'image/jpeg' : VIDEO_EXT.test(u) ? 'video/mp4' : '';
    if (!type) throw fail(415, 'This file is not a photo, video or PDF.');
  }
  return { buffer: f.buffer, type };
}

// For the AI Director: the project's saved details, and its brochure PDF (if any, and not too big).
async function directorContext(user, id) {
  const p = await ownProject(user, id);
  const facts = projectShareText(p).split('\n').filter((l) => !/https?:\/\//.test(l)).join('\n');
  const extra = [str(p.projectHighlights) && `Highlights: ${str(p.projectHighlights)}`, str(p.localityHighlights) && `Location highlights: ${str(p.localityHighlights)}`].filter(Boolean).join('\n');
  let brochure = null, brochureNote = '';
  const b = str(p.propertyFormUrl);
  if (usable(b)) {
    try {
      const f = await readUrl(b, MAX_BROCHURE);
      if (f.type === 'application/pdf' || /\.pdf(\?|#|$)/i.test(b) || f.buffer.slice(0, 5).toString() === '%PDF-') brochure = { type: 'pdf', data: f.buffer.toString('base64') };
      else if (/^image\/(jpeg|png|webp|gif)$/.test(f.type)) brochure = { type: 'image', media_type: f.type, data: f.buffer.toString('base64') };
    } catch (e) {
      brochureNote = e.status === 413 ? 'The brochure is larger than 10 MB, so the AI used the project details only.' : 'The brochure could not be opened, so the AI used the project details only.';
    }
  }
  return { facts: [facts, extra].filter(Boolean).join('\n').slice(0, 3000), brochure, brochureNote };
}

module.exports = { listProjects, projectFile, directorContext, mediaOf };
