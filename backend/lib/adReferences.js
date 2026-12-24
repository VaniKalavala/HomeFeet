// AD Video Maker reference library: example ads the admin uploads; the AI
// Director copies the style of the one the builder picks.
const MAX_FRAMES = 6;
const MAX_FRAME_CHARS = 300 * 1024;
const clean = (s, n) => String(s || '').replace(/[<>\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const Model = () => require('../models/AdReferenceVideo');

// The still frames sent with the upload: JPEG data URLs only, small, at most 6.
function checkFrames(raw) {
  let list = raw;
  if (typeof raw === 'string') { try { list = JSON.parse(raw); } catch { return null; } }
  if (!Array.isArray(list)) return null;
  const out = list.slice(0, MAX_FRAMES).filter((f) => typeof f === 'string' && f.length <= MAX_FRAME_CHARS && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(f));
  return out.length ? out : null;
}

// A read still 'pending' after 10 minutes was cut off (server restart, timeout): show it as failed so it can be read again.
const STALE_MS = 10 * 60 * 1000;
const statusOf = (d) => {
  const s = d.styleStatus || '';
  const since = new Date(d.styleStartedAt || d.createdAt || 0).getTime();
  return s === 'pending' && Date.now() - since > STALE_MS ? 'failed' : s;
};
const view = (d, opts = {}) => {
  const styleStatus = statusOf(d);
  const v = { id: String(d._id), title: d.title, notes: d.notes || '', url: d.url, seconds: d.seconds || 0, thumb: d.frames?.[0] || '', styleStatus, styleSummary: d.style?.summary || '' };
  // only the admin sees why a read failed (the raw Gemini message)
  if (opts.admin && styleStatus !== 'ready') v.styleError = styleStatus === 'failed' && (d.styleStatus || '') === 'pending' ? 'The read stopped before it finished.' : (d.styleError || '');
  return v;
};

async function listReferences(opts = {}) {
  const docs = await Model().find().sort({ createdAt: -1 }).limit(60).lean();
  return docs.map((d) => view(d, opts));
}

// What the AI Director gets: name, notes, length and the frames as image blocks.
async function forDirector(id) {
  if (!/^[a-f0-9]{24}$/i.test(String(id || ''))) return null;
  const d = await Model().findById(id).lean();
  if (!d) return null;
  const frames = (d.frames || []).map((f) => /^data:(image\/jpeg);base64,(.+)$/.exec(f)).filter(Boolean).map((m) => ({ media_type: m[1], data: m[2] }));
  if (!frames.length) return null;
  return { title: d.title, notes: d.notes || '', seconds: d.seconds || 0, frames, style: d.styleStatus === 'ready' && d.style ? require('./adRefStyle').tidyStyle(d.style) : null };
}

module.exports = { checkFrames, listReferences, forDirector, clean, view, MAX_FRAMES };
