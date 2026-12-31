// /api/ads - project ad campaigns for builders/owners, lead webhooks from
// Meta and Google, and connecting the builder's own ad accounts.
const express = require('express');
const multer = require('multer');
const mongoose = require('mongoose');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Property = require('../models/Property');
const AdCampaign = require('../models/AdCampaign');
const AdConnection = require('../models/AdConnection');
const ads = require('../lib/adCampaigns');
const connect = require('../lib/adConnect');
const campaignPlans = require('../lib/campaignPlans');
const builderPage = require('../lib/builderPage');
const { ingestMetaLead, ingestGoogleLead } = require('../lib/adLeads');
const { pricing, readiness, env, SITE, API_ORIGIN } = require('../lib/adsConfig');

const router = express.Router();

// ---------- Logged-in builder/owner ----------
const requireUser = async (req, res, next) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Please log in' });
    const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
    const user = await User.findById(decoded.id);
    if (!user) return res.status(401).json({ error: 'Please log in again' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Please log in again' });
  }
};
const send = (res, err) => {
  if (!err.status) console.error('[ads]', err);
  res.status(err.status || 500).json({ error: err.message || 'Something went wrong' });
};
const ownsProperty = (user, property) => property && (String(property.userId) === String(user._id) || (user.phone && property.phone === user.phone));
const findOwnCampaign = async (req) => {
  const c = await AdCampaign.findById(req.params.id).catch(() => null);
  if (!c || c.ownerUserId !== String(req.user._id)) throw Object.assign(new Error('Campaign not found'), { status: 404 });
  return c;
};

// What the "Promote" form needs: prices, what can run, connected accounts.
router.get('/config', requireUser, async (req, res) => {
  try {
    const r = readiness();
    const conns = await AdConnection.find({ userId: String(req.user._id) });
    res.json({
      pricing: pricing(),
      canPay: !r.payments.length,
      canConnect: { meta: !r.metaConnect.length, google: !r.googleConnect.length },
      // For "Run ads under your own Facebook Page": who to share the Page with.
      homefeetBusinessId: (await builderPage.homefeetBusiness().catch(() => ({}))).id || '',
      myPage: builderPage.publicPage(await builderPage.getPage(req.user._id)),
      connections: Object.fromEntries(conns.map((c) => [c.platform, connect.publicConnection(c)])),
      carry: await require('../lib/adCarry').carryFor(String(req.user._id))
    });
  } catch (err) { send(res, err); }
});

// The ad prefilled from a project (headline, text, image, location).
router.get('/draft/:propertyId', requireUser, async (req, res) => {
  try {
    const property = await Property.findById(req.params.propertyId).catch(() => null);
    if (!ownsProperty(req.user, property)) return res.status(404).json({ error: 'Project not found' });
    const images = [property.imageUrl, ...(property.images || [])].filter(Boolean).slice(0, 8)
      .map((u) => (/^https?:\/\//.test(u) ? u : `${API_ORIGIN()}${u.startsWith('/') ? '' : '/'}${u}`));
    res.json({ draft: await ads.adDraft(property), images, projectName: property.projectName });
  } catch (err) { send(res, err); }
});

// Upload a new ad banner (JPG/PNG, up to 10 MB) or video (MP4/MOV, up to
// 50 MB). Stored with the other uploads; returns its public link.
const AD_IMAGE_TYPES = ['image/jpeg', 'image/png'];
const AD_VIDEO_TYPES = ['video/mp4', 'video/quicktime'];
const adUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } }).single('file');
router.post('/upload', requireUser, (req, res) => {
  adUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The file is larger than 50 MB.' : err.message });
      const file = req.file;
      if (!file) return res.status(400).json({ error: 'Choose a file to upload.' });
      const isImage = AD_IMAGE_TYPES.includes(file.mimetype);
      const isVideo = AD_VIDEO_TYPES.includes(file.mimetype);
      if (!isImage && !isVideo) return res.status(400).json({ error: 'Use a JPG or PNG banner, or an MP4/MOV video.' });
      if (isImage && file.size > 10 * 1024 * 1024) return res.status(400).json({ error: 'The banner is larger than 10 MB.' });
      const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'video/mp4': '.mp4', 'video/quicktime': '.mov' }[file.mimetype];
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
      const id = await new Promise((resolve, reject) => {
        const stream = bucket.openUploadStream(`ad_${req.user._id}_${Date.now()}${ext}`, {
          contentType: file.mimetype,
          metadata: { originalName: file.originalname, adMedia: true, userId: String(req.user._id) }
        });
        stream.on('error', reject);
        stream.on('finish', () => resolve(stream.id.toString()));
        stream.end(file.buffer);
      });
      res.json({ url: `${API_ORIGIN()}/api/files/${id}`, type: isVideo ? 'video' : 'image', size: file.size });
    } catch (e) {
      send(res, e);
    }
  });
});

// AD Video Maker -> Ad Campaigns: the builder's saved videos ("My AD videos").
// The video is uploaded first with /upload (so it is the builder's own ad file).
const myVideoView = (d) => ({ id: String(d._id), title: d.title, url: d.url, seconds: d.seconds || 0, size: d.size || 0, thumb: d.thumb || '', createdAt: d.createdAt });
router.get('/my-videos', requireUser, async (req, res) => {
  try {
    const list = await require('../models/AdMyVideo').find({ userId: String(req.user._id) }).sort({ createdAt: -1 }).limit(40).lean();
    res.json({ videos: list.map(myVideoView) });
  } catch (e) { send(res, e); }
});
router.post('/my-videos', requireUser, async (req, res) => {
  try {
    const url = String(req.body?.url || '');
    const m = /\/api\/files\/([a-f0-9]{24})$/i.exec(url);
    if (!m || !url.startsWith(`${API_ORIGIN()}/api/files/`)) return res.status(400).json({ error: 'Upload the video first.' });
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
    const file = await bucket.find({ _id: new mongoose.Types.ObjectId(m[1]) }).next();
    if (!file || file.metadata?.userId !== String(req.user._id) || !/^video\//.test(file.contentType || '')) return res.status(400).json({ error: 'Upload the video first.' });
    const thumb = typeof req.body?.thumb === 'string' && req.body.thumb.length <= 120 * 1024 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(req.body.thumb) ? req.body.thumb : '';
    const title = String(req.body?.title || '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'AD video';
    const Model = require('../models/AdMyVideo');
    const old = await Model.findOne({ userId: String(req.user._id), fileId: m[1] }).lean();
    if (old) return res.json({ video: myVideoView(old) });
    const doc = await Model.create({ userId: String(req.user._id), title, url, fileId: m[1], seconds: Math.max(0, Math.min(600, Number(req.body?.seconds) || 0)), size: file.length || 0, thumb });
    res.json({ video: myVideoView(doc) });
  } catch (e) { send(res, e); }
});
router.delete('/my-videos/:id', requireUser, async (req, res) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(404).json({ error: 'Video not found' });
    const r = await require('../models/AdMyVideo').deleteOne({ _id: req.params.id, userId: String(req.user._id) });
    if (!r.deletedCount) return res.status(404).json({ error: 'Video not found' });
    res.json({ ok: true }); // the file stays: a campaign may already use it
  } catch (e) { send(res, e); }
});

// AD Video Maker: the builder's previous video, kept in their account (one per builder) so it opens on any device
const savedUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024 } }).single('file');
router.post('/saved-video/file', requireUser, (req, res) => {
  savedUpload(req, res, async (err) => {
    try {
      if (err) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'A photo or clip is too big to keep in your account (over 60 MB).' : 'Could not read the file.' });
      res.json(await require('../lib/adSavedVideo').uploadFile(String(req.user._id), req.file));
    } catch (e) { send(res, e); }
  });
});
router.put('/saved-video', requireUser, async (req, res) => {
  try { res.json({ video: await require('../lib/adSavedVideo').saveVideo(String(req.user._id), req.body || {}) }); } catch (e) { send(res, e); }
});
router.get('/saved-video', requireUser, async (req, res) => {
  try { res.json({ video: await require('../lib/adSavedVideo').getVideo(String(req.user._id)) }); } catch (e) { send(res, e); }
});
router.get('/saved-video/file/:fileId', requireUser, async (req, res) => {
  try {
    const f = await require('../lib/adSavedVideo').openFile(String(req.user._id), req.params.fileId);
    res.set({ 'Content-Type': f.type, 'Content-Length': String(f.size), 'Cache-Control': 'private, max-age=3600' });
    f.stream.on('error', () => { if (!res.headersSent) res.status(404).end(); else res.end(); }).pipe(res);
  } catch (e) { send(res, e); }
});
router.delete('/saved-video', requireUser, async (req, res) => {
  try { await require('../lib/adSavedVideo').deleteVideo(String(req.user._id)); res.json({ ok: true }); } catch (e) { send(res, e); }
});

// AD Video Maker: the builder's own voice library ("My voice library") - voice pieces
// saved to use again in later videos (e.g. the sound of their own video).
const VOICE_CLIP_TYPES = { 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/webm': '.webm', 'audio/ogg': '.ogg' };
const MAX_VOICE_CLIPS = 50;
const voiceClipUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } }).single('file');
const voiceClipView = (d) => ({ id: String(d._id), title: d.title, url: d.url, seconds: d.seconds || 0, size: d.size || 0, createdAt: d.createdAt });
const voiceBucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
router.get('/my-voice-clips', requireUser, async (req, res) => {
  try {
    const list = await require('../models/AdMyVoiceClip').find({ userId: String(req.user._id) }).sort({ createdAt: -1 }).limit(MAX_VOICE_CLIPS).lean();
    res.json({ clips: list.map(voiceClipView) });
  } catch (e) { send(res, e); }
});
router.post('/my-voice-clips', requireUser, (req, res) => {
  voiceClipUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The voice is too long to save (over 10 MB). Cut it shorter first.' : 'Could not read the voice.' });
      const file = req.file;
      const type = String(file?.mimetype || '').split(';')[0].toLowerCase();
      if (!file || !file.size) return res.status(400).json({ error: 'Choose a voice to save.' });
      if (!VOICE_CLIP_TYPES[type]) return res.status(400).json({ error: 'Save a voice recording (WAV, MP3, M4A, WebM or OGG).' });
      const Model = require('../models/AdMyVoiceClip');
      if (await Model.countDocuments({ userId: String(req.user._id) }) >= MAX_VOICE_CLIPS) return res.status(400).json({ error: `My voice library is full (${MAX_VOICE_CLIPS} voices). Remove one you no longer need first.` });
      const title = String(req.body?.title || '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'My voice';
      const id = await new Promise((resolve, reject) => {
        const stream = voiceBucket().openUploadStream(`voice_${req.user._id}_${Date.now()}${VOICE_CLIP_TYPES[type]}`, { contentType: type, metadata: { originalName: file.originalname, adVoiceClip: true, userId: String(req.user._id) } });
        stream.on('error', reject); stream.on('finish', () => resolve(stream.id.toString())); stream.end(file.buffer);
      });
      const doc = await Model.create({ userId: String(req.user._id), title, url: `${API_ORIGIN()}/api/files/${id}`, fileId: id, seconds: Math.max(0, Math.min(600, Number(req.body?.seconds) || 0)), size: file.size });
      res.json({ clip: voiceClipView(doc) });
    } catch (e) { send(res, e); }
  });
});
router.delete('/my-voice-clips/:id', requireUser, async (req, res) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(req.params.id)) return res.status(404).json({ error: 'Voice not found' });
    const doc = await require('../models/AdMyVoiceClip').findOneAndDelete({ _id: req.params.id, userId: String(req.user._id) });
    if (!doc) return res.status(404).json({ error: 'Voice not found' });
    try { await voiceBucket().delete(new mongoose.Types.ObjectId(doc.fileId)); } catch { /* already gone */ }
    res.json({ ok: true });
  } catch (e) { send(res, e); }
});

// AD Video Maker: reference ad videos (added by the admin) for the AI Director.
router.get('/references', requireUser, async (req, res) => {
  try { res.json({ references: await require('../lib/adReferences').listReferences({ admin: campaignPlans.isAdminUser(req.user) }) }); }
  catch (e) { res.status(500).json({ error: 'Could not load the reference videos.' }); }
});

// AD Video Maker: background music uploaded by the admin.
router.get('/music', requireUser, async (_req, res) => {
  try {
    const tracks = await require('../models/AdMusicTrack').find().sort({ createdAt: -1 }).lean();
    res.json({ tracks: tracks.map((t) => ({ id: String(t._id), title: t.title, mood: t.mood, url: t.url })) });
  } catch (e) { send(res, e); }
});

// AI voice-over from a typed script (AD Video Maker). Sends back an MP3.
router.post('/voiceover', requireUser, async (req, res) => {
  try {
    const voice = require('../lib/adVoice');
    const mp3 = await voice.makeVoiceover(req.body || {}, { userId: req.user._id, isAdmin: campaignPlans.isAdminUser(req.user), user: req.user });
    res.set('Cache-Control', 'no-store').type('audio/mpeg').send(mp3);
  } catch (e) { send(res, e); }
});
// AI Director: one voice clip per scene line (base64 MP3s, null for an empty line).
router.post('/voiceover-scenes', requireUser, async (req, res) => {
  try {
    const list = await require('../lib/adVoice').makeSceneVoices(req.body || {}, { userId: req.user._id, isAdmin: campaignPlans.isAdminUser(req.user), user: req.user });
    res.set('Cache-Control', 'no-store').json({ audios: list.map((b) => (b ? b.toString('base64') : null)) });
  } catch (e) { send(res, e); }
});
// Rewrite the user's script with AI so it sounds like a spoken ad and fits the video.
router.post('/voiceover-script', requireUser, async (req, res) => {
  try { res.json(await require('../lib/adScript').rewriteScript(req.body || {}, req.user)); } catch (e) { send(res, e); }
});
// AI Director: Claude plans the whole ad from the photos and project details.
router.post('/video-director', requireUser, async (req, res) => {
  try { res.json(await require('../lib/adDirector').planVideo(req.body || {}, req.user)); } catch (e) { send(res, e); }
});
// Photos, plans, video and brochure already uploaded with the user's projects.
router.get('/my-project-media', requireUser, async (req, res) => {
  try { res.json({ projects: await require('../lib/adProjectMedia').listProjects(req.user) }); } catch (e) { send(res, e); }
});
// Where the project logo and the company logo are on brochure pages (the browser cuts them out).
// AD Video Maker: floor plans and amenity pictures inside the project brochure (a few pages per call)
router.post('/brochure-images', requireUser, async (req, res) => {
  try { res.json(await require('../lib/adBrochureImages').findBrochureImages(req.body || {}, req.user._id)); } catch (e) { send(res, e); }
});
router.post('/brochure-extract', requireUser, async (req, res) => {
  try { res.json(await require('../lib/brochureExtract').extractFromBrochure(req.body || {}, req.user._id)); } catch (e) { send(res, e); }
});
// Pay-to-download for self-made creatives (Banner & Brochure Maker, Video Maker).
// Free to make & preview; a download is free once per plan period for subscribers,
// then charged to their HomeFeet balance; builders with no plan pay upfront.
router.get('/creative/prices', (req, res) => { res.json(require('../lib/adsConfig').creativePrices()); });
router.post('/creative/plan', requireUser, async (req, res) => {
  try { res.json(await require('../lib/adCreativePay').creativePlan(req.user._id, (req.body || {}).kind)); } catch (e) { send(res, e); }
});
router.post('/creative/order', requireUser, async (req, res) => {
  try { res.json(await require('../lib/adCreativePay').createCreativeOrder(req.body || {}, req.user._id)); } catch (e) { send(res, e); }
});
router.post('/creative/claim', requireUser, async (req, res) => {
  try { res.json(await require('../lib/adCreativePay').claimCreative(req.user._id, req.body || {})); } catch (e) { send(res, e); }
});

// --- Interior Design & Walkthrough (AI, metered; free versions are client-side) ---
const planImgUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } }).single('file');
const saveToGridFS = (buffer, mime, name) => new Promise((resolve, reject) => {
  const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'propertyUploads' });
  const up = bucket.openUploadStream(name || 'file', { contentType: mime });
  up.on('error', reject);
  up.on('finish', () => resolve(`${API_ORIGIN()}/api/files/${up.id}`));
  up.end(buffer);
});
// Per-generation (metered) pricing estimates for the Interior & Walkthrough studio UI.
router.get('/ai-studio/rates', requireUser, (req, res) => { res.json(require('../lib/aiStudioMeter').estimates()); });

// AI interior render. Generating is free of any flat fee; the builder is charged the
// ACTUAL AI cost (one image) x markup, deducted from their HomeFeet balance.
router.post('/interior', requireUser, (req, res) => {
  planImgUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: 'The plan image is too large (max 16 MB).' });
      if (!req.file || !/^image\//.test(req.file.mimetype)) return res.status(400).json({ error: 'Upload a floor/flat plan image.' });
      const body = req.body || {};
      const out = await require('../lib/interiorStudio').generateInterior({ buffer: req.file.buffer, mime: req.file.mimetype, style: body.style, room: body.room, notes: body.notes });
      const url = await saveToGridFS(out.buffer, out.mime, 'interior.png');
      const charge = await require('../lib/aiStudioMeter').chargeUsage(req.user._id, { kind: 'image', units: out.units, label: 'Interior design' });
      res.json({ url, charge });
    } catch (e) { send(res, e); }
  });
});

// 3D isometric "dollhouse" view of the flat — the free accuracy/confirm step before
// interior renders (HomeFeet absorbs its small API cost).
router.post('/interior/plan3d', requireUser, (req, res) => {
  planImgUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: 'The plan image is too large (max 16 MB).' });
      if (!req.file || !/^image\//.test(req.file.mimetype)) return res.status(400).json({ error: 'Upload a floor/flat plan image.' });
      const out = await require('../lib/interiorStudio').generatePlan3D({ buffer: req.file.buffer, mime: req.file.mimetype, notes: (req.body || {}).notes, aspect: (req.body || {}).aspect });
      const url = await saveToGridFS(out.buffer, out.mime, 'plan3d.png');
      res.json({ url });
    } catch (e) { send(res, e); }
  });
});

// AI "match reference" — read a reference banner image and return a layout to
// recreate it. Free to use while designing; the single charge is at download.
router.post('/creative/match-reference', requireUser, (req, res) => {
  planImgUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: 'The reference image is too large (max 16 MB).' });
      if (!req.file || !/^image\//.test(req.file.mimetype)) return res.status(400).json({ error: 'Upload a reference banner image.' });
      const layout = await require('../lib/referenceBanner').matchReference({ buffer: req.file.buffer, mime: req.file.mimetype });
      res.json({ layout });
    } catch (e) { send(res, e); }
  });
});

// AI "reference background" — generate a styled banner background from a reference
// (same look, no text/building) so the user's elevation + editable text go on top.
// Free to use while designing; the single charge is at download.
router.post('/creative/reference-background', requireUser, (req, res) => {
  planImgUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: 'The reference image is too large (max 16 MB).' });
      if (!req.file || !/^image\//.test(req.file.mimetype)) return res.status(400).json({ error: 'Upload a reference banner image.' });
      const out = await require('../lib/referenceBanner').generateBackground({ buffer: req.file.buffer, mime: req.file.mimetype, orientation: req.body?.orientation });
      const url = await saveToGridFS(out.buffer, out.mime, 'reference-bg.png');
      res.json({ url });
    } catch (e) { send(res, e); }
  });
});

// AI walkthrough (Veo). Starting is free; the builder is charged the ACTUAL video
// cost (seconds x per-second rate x markup) to their HomeFeet balance only once the
// video finishes (a failed Veo job is never charged).
router.post('/walkthrough/start', requireUser, (req, res) => {
  planImgUpload(req, res, async (err) => {
    try {
      if (err) return res.status(400).json({ error: 'The image is too large (max 16 MB).' });
      const body = req.body || {};
      const started = await require('../lib/interiorStudio').startWalkthrough({ buffer: req.file?.buffer, mime: req.file?.mimetype, style: body.style, notes: body.notes, aspect: body.aspect });
      res.json({ op: started.op, seconds: started.seconds });
    } catch (e) {
      if (e.noAccess) return res.status(400).json({ error: 'AI video (Veo) is not enabled on this account yet. Use the free slideshow walkthrough instead.' });
      send(res, e);
    }
  });
});

// Ops already metered, so repeated polls of a finished job are not charged twice.
const walkCharged = new Set();
router.get('/walkthrough/poll', requireUser, async (req, res) => {
  try {
    const r = await require('../lib/interiorStudio').pollWalkthrough(req.query.op);
    if (!r.done) return res.json({ done: false });
    const url = await saveToGridFS(r.buffer, r.mime, 'walkthrough.mp4');
    let charge = { amount: 0 };
    const opKey = `${req.user._id}:${req.query.op}`;
    if (!walkCharged.has(opKey)) {
      walkCharged.add(opKey);
      const seconds = require('../lib/adsConfig').aiStudioRates().walkthroughSeconds;
      charge = await require('../lib/aiStudioMeter').chargeUsage(req.user._id, { kind: 'seconds', units: seconds, label: 'Walkthrough video' });
    }
    res.json({ done: true, url, charge });
  } catch (e) { send(res, e); }
});
// Admin-built banner/brochure templates shown in the Banner & Brochure Studio.
router.get('/creative-templates', requireUser, async (_req, res) => {
  try {
    const list = await require('../models/CreativeTemplate').find({ active: true }).sort({ order: 1, createdAt: -1 }).lean();
    res.json({ templates: list.map((t) => ({ id: String(t._id), kind: t.kind, name: t.name, category: t.category, theme: t.theme, pages: t.pages, source: 'admin' })) });
  } catch (e) { send(res, e); }
});
// Reference banners/brochures (admin-uploaded images) shown for inspiration.
router.get('/creative-references', requireUser, async (_req, res) => {
  try {
    const list = await require('../models/CreativeReference').find({ active: true }).sort({ order: 1, createdAt: -1 }).lean();
    res.json({ references: list.map((r) => ({ id: String(r._id), kind: r.kind, title: r.title, note: r.note, url: r.url })) });
  } catch (e) { send(res, e); }
});
router.post('/find-logos', requireUser, async (req, res) => {
  try { res.json(await require('../lib/adLogos').findLogos(req.body || {}, req.user._id)); } catch (e) { send(res, e); }
});
router.get('/project-file', requireUser, async (req, res) => {
  try {
    const f = await require('../lib/adProjectMedia').projectFile(req.user, String(req.query.project || ''), String(req.query.url || ''));
    res.set('Cache-Control', 'private, max-age=3600').set('X-Content-Type-Options', 'nosniff').set('Content-Security-Policy', "default-src 'none'; sandbox").type(f.type).send(f.buffer);
  } catch (e) { send(res, e); }
});
// A short sample of one voice, to hear it before making the voice-over.
router.get('/voice-sample', requireUser, async (req, res) => {
  try {
    const mp3 = await require('../lib/adVoice').voiceSample({ voice: String(req.query.voice || ''), language: String(req.query.language || 'en-IN'), pitch: Number(req.query.pitch) || 0, text: String(req.query.text || ''), pace: Number(req.query.pace) || 1, userId: req.user?._id });
    res.set('Cache-Control', 'private, max-age=86400').type('audio/mpeg').send(mp3);
  } catch (e) { send(res, e); }
});

// The user's own voice for AI voice-overs (Sarvam voice cloning): status, create from a
// 10-15 second recording (needs consent), delete.
const voiceUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } }).single('file');
router.get('/my-voice', requireUser, (req, res) => {
  res.json({ voice: require('../lib/adVoice').myVoiceInfo(req.user) });
});
router.post('/my-voice', requireUser, (req, res) => {
  voiceUpload(req, res, async (err) => {
    try {
      if (err) throw Object.assign(new Error(err.code === 'LIMIT_FILE_SIZE' ? 'The recording is too big. Please keep it under 10 MB.' : 'Could not read the recording.'), { status: 400 });
      const voice = await require('../lib/adVoice').createMyVoice(User, req.user, req.file, { language: String(req.body?.language || 'en-IN'), consent: req.body?.consent, isAdmin: campaignPlans.isAdminUser(req.user) });
      res.json({ voice });
    } catch (e) { send(res, e); }
  });
});
router.delete('/my-voice', requireUser, async (req, res) => {
  try { await require('../lib/adVoice').deleteMyVoice(User, req.user); res.json({ ok: true }); } catch (e) { send(res, e); }
});

// ---------- Social Media Marketing plan (unlocks Promote) ----------
router.get('/plan', requireUser, (req, res) => {
  res.json({ plan: campaignPlans.planStatus(req.user) });
});
router.post('/plan/trial', requireUser, async (req, res) => {
  try { res.json({ plan: await campaignPlans.startTrial(req.user, String(req.body?.tier || 'monthly')) }); } catch (err) { send(res, err); }
});
// Auto-debit (Razorpay Subscription): now, or from the end of the trial.
router.post('/plan/subscribe', requireUser, async (req, res) => {
  try { res.json(await campaignPlans.startSubscription(req.user, String(req.body?.tier || ''))); } catch (err) { send(res, err); }
});
router.post('/plan/subscribe/verify', requireUser, async (req, res) => {
  try { res.json({ plan: await campaignPlans.verifySubscription(req.user, req.body || {}) }); } catch (err) { send(res, err); }
});
router.post('/plan/cancel-autodebit', requireUser, async (req, res) => {
  try { res.json({ plan: await campaignPlans.cancelAutoDebit(req.user) }); } catch (err) { send(res, err); }
});
// Razorpay webhook (renewals / failures). No login: checked by signature.
router.post('/plan/webhook', async (req, res) => {
  try { res.json(await campaignPlans.handleWebhook(User, req.rawBody, req.headers['x-razorpay-signature'])); } catch (err) { send(res, err); }
});

router.get('/campaigns', requireUser, async (req, res) => {
  try {
    await ads.pruneUnpaidDuplicates(req.user._id).catch(() => {}); // tidy abandoned unpaid requests
    const list = await ads.withAdLinks(await AdCampaign.find({ ownerUserId: String(req.user._id) }).sort({ createdAt: -1 }).lean());
    res.json({
      campaigns: list.map((c) => (c.mode === 'own_account' ? c : { ...c, links: {}, budget: ads.budgetOf(c) })),
      // Extra ad spend (+) / unused budget (-) going into the next ad payment.
      carry: await require('../lib/adCarry').carryFor(String(req.user._id))
    });
  } catch (err) { send(res, err); }
});

router.post('/campaigns', requireUser, async (req, res) => {
  try {
    const property = await Property.findById(req.body?.propertyId).catch(() => null);
    if (!ownsProperty(req.user, property)) return res.status(404).json({ error: 'Project not found' });
    // The Social Media Marketing plan decides how many projects can be promoted.
    const newSlot = campaignPlans.checkProject(req.user, property._id);
    const campaign = await ads.createCampaign({ userId: String(property.userId || req.user._id), propertyId: property._id, input: req.body || {} });
    if (newSlot) await campaignPlans.useProjectSlot(req.user, property._id);
    res.json({ campaign });
  } catch (err) { send(res, err); }
});

router.post('/campaigns/:id/pay', requireUser, async (req, res) => {
  try { res.json(await ads.createPaymentOrder(await findOwnCampaign(req))); } catch (err) { send(res, err); }
});
router.post('/campaigns/:id/verify', requireUser, async (req, res) => {
  try { res.json({ campaign: await ads.verifyPayment(await findOwnCampaign(req), req.body || {}) }); } catch (err) { send(res, err); }
});
router.post('/campaigns/:id/pause', requireUser, async (req, res) => {
  try { res.json(await ads.setActive(await findOwnCampaign(req), false)); } catch (err) { send(res, err); }
});
router.post('/campaigns/:id/resume', requireUser, async (req, res) => {
  try { res.json(await ads.setActive(await findOwnCampaign(req), true)); } catch (err) { send(res, err); }
});
// New banner or video for an existing campaign: { mediaType, imageUrl, videoUrl }
router.post('/campaigns/:id/media', requireUser, async (req, res) => {
  try { res.json({ campaign: await ads.changeMedia(await findOwnCampaign(req), req.body || {}) }); } catch (err) { send(res, err); }
});
// Edit dates, area, ad text (and budget before paying).
router.post('/campaigns/:id/edit', requireUser, async (req, res) => {
  try { res.json({ campaign: await ads.editCampaign(await findOwnCampaign(req), req.body || {}) }); } catch (err) { send(res, err); }
});
// "Extend / add days" on the same campaign: { days }. Returns a Razorpay
// order, or { applied: true, campaign } when there is nothing to pay.
router.post('/campaigns/:id/extend', requireUser, async (req, res) => {
  try { res.json(await ads.createExtensionOrder(await findOwnCampaign(req), req.body || {})); } catch (err) { send(res, err); }
});
router.post('/campaigns/:id/extend/verify', requireUser, async (req, res) => {
  try { res.json(await ads.verifyExtensionPayment(await findOwnCampaign(req), req.body || {})); } catch (err) { send(res, err); }
});
router.post('/campaigns/:id/refresh', requireUser, async (req, res) => {
  try { res.json({ campaign: await ads.syncResults(await findOwnCampaign(req)) }); } catch (err) { send(res, err); }
});

// ---------- Option 2: HomeFeet-run ads under the builder's own Facebook Page ----------
router.post('/my-page', requireUser, async (req, res) => {
  try { res.json({ page: builderPage.publicPage(await builderPage.savePage(req.user._id, req.body?.input)) }); } catch (err) { send(res, err); }
});
router.post('/my-page/check', requireUser, async (req, res) => {
  try {
    const doc = await builderPage.getPage(req.user._id);
    if (!doc) return res.status(404).json({ error: 'Add your Facebook Page link first.' });
    res.json({ page: builderPage.publicPage(await builderPage.checkPage(doc)) });
  } catch (err) { send(res, err); }
});
// { useForAds: true|false } - false = new campaigns use the HomeFeet Page.
router.post('/my-page/use', requireUser, async (req, res) => {
  try {
    const doc = await builderPage.getPage(req.user._id);
    if (!doc) return res.status(404).json({ error: 'Add your Facebook Page link first.' });
    doc.useForAds = Boolean(req.body?.useForAds);
    await doc.save();
    res.json({ page: builderPage.publicPage(doc) });
  } catch (err) { send(res, err); }
});
router.delete('/my-page', requireUser, async (req, res) => {
  try {
    const doc = await builderPage.getPage(req.user._id);
    if (doc) await doc.deleteOne();
    res.json({ success: true });
  } catch (err) { send(res, err); }
});

// ---------- Phase 3: connect own Facebook / Google Ads account ----------
router.get('/connect/:platform/start', requireUser, (req, res) => {
  try {
    if (!['meta', 'google'].includes(req.params.platform)) return res.status(404).json({ error: 'Unknown platform' });
    res.json({ url: connect.connectUrl(req.user._id, req.params.platform) });
  } catch (err) { send(res, err); }
});

// Facebook / Google send the browser here after sign-in.
const finish = (platform) => async (req, res) => {
  const back = (q) => res.redirect(`${SITE()}/dashboard?adsConnect=${platform}&${new URLSearchParams(q)}`);
  if (req.query.error) {
    // Cancel button = user_denied; anything else is a real Facebook/Google error.
    if (req.query.error_reason === 'user_denied' || (req.query.error === 'access_denied' && !req.query.error_description)) return back({ status: 'cancelled' });
    const message = String(req.query.error_description || req.query.error_message || req.query.error).replace(/\+/g, ' ').slice(0, 200);
    await connect.recordConnectError(req.query.state, platform, message);
    return back({ status: 'error', message });
  }
  try {
    await (platform === 'meta' ? connect.finishMeta : connect.finishGoogle)(String(req.query.code || ''), req.query.state);
    back({ status: 'ok' });
  } catch (err) {
    console.error(`[ads connect ${platform}]`, err.message);
    await connect.recordConnectError(req.query.state, platform, err.message);
    back({ status: 'error', message: String(err.message).slice(0, 200) });
  }
};
router.get('/connect/meta/callback', finish('meta'));
router.get('/connect/google/callback', finish('google'));

router.post('/connect/:platform/select', requireUser, async (req, res) => {
  try {
    const conn = req.params.platform === 'meta'
      ? await connect.chooseMeta(req.user._id, req.body || {})
      : await connect.chooseGoogle(req.user._id, req.body || {});
    res.json({ connection: connect.publicConnection(conn) });
  } catch (err) { send(res, err); }
});
router.delete('/connect/:platform', requireUser, async (req, res) => {
  try { await connect.disconnect(req.user._id, req.params.platform); res.json({ success: true }); } catch (err) { send(res, err); }
});

// ---------- Lead webhooks ----------
// Meta: subscribe the app's "page" object to the "leadgen" field with this
// URL. Verify token: META_ADS_WEBHOOK_VERIFY_TOKEN (default below).
const metaVerifyToken = () => env('META_ADS_WEBHOOK_VERIFY_TOKEN') || env('WHATSAPP_VERIFY_TOKEN', 'homefeet_whatsapp_verify');
router.get('/meta/webhook', (req, res) => {
  if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === metaVerifyToken()) {
    return res.status(200).send(req.query['hub.challenge']);
  }
  res.sendStatus(403);
});
router.post('/meta/webhook', (req, res) => {
  // With META_APP_SECRET set, only accept requests signed by Meta.
  const appSecret = env('META_APP_SECRET');
  if (appSecret) {
    const sig = String(req.headers['x-hub-signature-256'] || '');
    const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(req.rawBody || '').digest('hex')}`;
    if (!sig || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return res.sendStatus(401);
    }
  }
  res.sendStatus(200); // answer Meta at once; process after
  const changes = (req.body?.entry || []).flatMap((e) => e.changes || []).filter((c) => c.field === 'leadgen');
  for (const change of changes) {
    ingestMetaLead(change.value || {}).catch((err) => console.error('[meta lead]', err.message));
  }
});

// Google: lead form webhook URL + key (GOOGLE_LEAD_WEBHOOK_KEY).
router.post('/google/leads', async (req, res) => {
  try {
    const r = await ingestGoogleLead(req.body || {});
    res.status(r.status || 200).json({ success: r.status ? false : true, ...r });
  } catch (err) {
    console.error('[google lead]', err.message);
    res.status(500).json({ error: 'Could not save the lead' });
  }
});

module.exports = router;
