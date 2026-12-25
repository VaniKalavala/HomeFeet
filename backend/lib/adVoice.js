// AI voice-over for the AD Video Maker: turns a typed script into speech with
// Sarvam's text-to-speech (model bulbul:v3, Indian voices) and returns an MP3.
// Key: SARVAM_TTS_API_KEY (an API key from indus.sarvam.ai -> API Keys); falls back to
// SARVAM_API_KEY. The Sarvam Agents key used for AI calling is not accepted by text-to-speech.
const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech';
const MODEL = 'bulbul:v3';
const AD_MODEL = 'bulbul:v4-flash'; // Sarvam's newer model with voices made for ads
const MAX_CHARS = 1500;
const DAILY_LIMIT = 40; // voice-overs per user per day (admins: no limit)

// The voices offered in the tool (Sarvam speaker id -> shown name).
const VOICES = {
  female: [
    { id: 'priya', name: 'Priya' }, { id: 'ishita', name: 'Ishita' }, { id: 'neha', name: 'Neha' },
    { id: 'kavya', name: 'Kavya' }, { id: 'simran', name: 'Simran' }, { id: 'ritu', name: 'Ritu' },
    { id: 'suhani', name: 'Suhani' }, { id: 'roopa', name: 'Roopa' }
  ],
  male: [
    { id: 'shubh', name: 'Shubh' }, { id: 'aditya', name: 'Aditya' }, { id: 'rahul', name: 'Rahul' },
    { id: 'rohan', name: 'Rohan' }, { id: 'amit', name: 'Amit' }, { id: 'kabir', name: 'Kabir' },
    { id: 'ratan', name: 'Ratan' }, { id: 'ashutosh', name: 'Ashutosh' }
  ],
  // bulbul:v4-flash voices styled for ads; lang = the language the voice is made for
  ads: [
    { id: 'shubh_en_ads', name: 'Shubh', gender: 'male', lang: 'en-IN' },
    { id: 'shubh_enhi_ads', name: 'Shubh (English + Hindi)', gender: 'male', lang: 'hi-IN' },
    { id: 'varun_en_ads', name: 'Varun', gender: 'male', lang: 'en-IN' },
    { id: 'nachiket_en_ads', name: 'Nachiket', gender: 'male', lang: 'en-IN' },
    { id: 'simran_en_ads', name: 'Simran', gender: 'female', lang: 'en-IN' },
    { id: 'sunny_hi_ads', name: 'Sunny', gender: 'male', lang: 'hi-IN' },
    { id: 'ritu_hi_ads_formal', name: 'Ritu (formal)', gender: 'female', lang: 'hi-IN' }
  ]
};
const AD_VOICES = new Map(VOICES.ads.map((v) => [v.id, v]));
const VOICE_IDS = new Set([...VOICES.female, ...VOICES.male, ...VOICES.ads].map((v) => v.id));
const LANGUAGES = ['en-IN', 'hi-IN', 'te-IN', 'ta-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'bn-IN', 'gu-IN', 'pa-IN', 'od-IN'];

// Short sample line per language for "Listen" (cached, so trying a voice again is free).
const SAMPLE = {
  'en-IN': 'Welcome to your dream home. Book a site visit today.',
  'hi-IN': 'आपके सपनों के घर में आपका स्वागत है। आज ही साइट विज़िट बुक करें।',
  'te-IN': 'మీ కలల ఇంటికి స్వాగతం. ఈరోజే సైట్ విజిట్ బుక్ చేసుకోండి.'
};

const sampleCache = new Map(); // `${voice}|${lang}` -> Buffer
const usage = new Map(); // userId -> { day, count }

const cleanEnv = (k) => String(process.env[k] ?? '').trim().replace(/^["'`]+|["'`]+$/g, '').trim();
const ttsKey = () => cleanEnv('SARVAM_TTS_API_KEY') || cleanEnv('SARVAM_API_KEY');

const fail = (status, message) => Object.assign(new Error(message), { status });
const CLONE_MAX_CHARS = 1000; // Sarvam's limit for a cloned voice
const CLONE_URL = 'https://api.sarvam.ai/voices';
const CREATES_PER_DAY = 3; // new "my voice" recordings per user per day (admins: no limit)
const today = () => new Date().toISOString().slice(0, 10);

const checkInput = ({ text, language, voice, pace, pitch }) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const mine = voice === 'mine';
  const max = mine ? CLONE_MAX_CHARS : MAX_CHARS;
  if (!clean) throw fail(400, 'Please type the script for the voice-over.');
  if (clean.length > max) throw fail(400, `The script is too long. Please keep it under ${max} characters${mine ? ' for your own voice' : ''}.`);
  if (!LANGUAGES.includes(language)) throw fail(400, 'Please pick a language.');
  if (!mine && !VOICE_IDS.has(voice)) throw fail(400, 'Please pick a voice.');
  const p = Number(pace) || 1;
  const pt = Number(pitch) || 0;
  return { text: clean, language, voice, pace: Math.min(1.5, Math.max(0.7, p)), pitch: Math.min(0.3, Math.max(-0.3, pt)) };
};

// One more voice-over for this user today? Throws when the day's limit is used up.
const countUse = (userId, isAdmin) => {
  if (isAdmin) return;
  const day = today();
  const u = usage.get(String(userId));
  const cur = u && u.day === day ? u : { day, count: 0 };
  if (cur.count >= DAILY_LIMIT) throw fail(429, `You have made ${DAILY_LIMIT} voice-overs today. Please try again tomorrow.`);
  cur.count += 1;
  usage.set(String(userId), cur);
};

const needKey = () => {
  const key = ttsKey();
  if (!key) throw fail(503, 'The AI voice is not set up yet. Please record or upload your voice instead.');
  return key;
};

// Calls Sarvam; returns the response when OK, otherwise throws a readable error.
const sarvam = async (url, init, timeoutMs = 45000) => {
  let res;
  try {
    res = await fetch(url, { ...init, headers: { 'api-subscription-key': needKey(), ...(init.headers || {}) }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    if (e && e.status) throw e;
    throw fail(502, 'The AI voice service did not answer. Please try again.');
  }
  if (res.ok) return res;
  const raw = await res.text().catch(() => '');
  let data = null;
  try { data = JSON.parse(raw); } catch { /* not JSON */ }
  console.error('[ad-voice] Sarvam', res.status, raw.slice(0, 400));
  const msg = String(data?.error?.message || data?.message || data?.detail || '');
  const code = String(data?.error?.code || data?.code || '');
  if (/TIER_LIMIT/i.test(code + msg)) throw fail(503, 'All voice slots on the AI voice account are in use. Please tell the HomeFeet team.');
  if (res.status === 401 || res.status === 403) throw fail(503, 'The AI voice is not set up yet (the Sarvam text-to-speech key was not accepted). Please record or upload your voice for now.');
  if (res.status === 429) throw fail(429, 'The AI voice is busy. Please try again in a minute.');
  if (res.status === 402) throw fail(503, 'The AI voice is out of credit. Please record or upload your voice for now.');
  if (res.status === 422 && /VALIDATION|quality|volume|noise|duration/i.test(code + msg + raw)) {
    throw fail(422, 'Your recording could not be used (too short, too quiet or too noisy). Please record 10 to 15 seconds in a quiet room, close to the microphone.');
  }
  throw fail(502, msg ? `AI voice: ${msg.slice(0, 200)}` : 'The AI voice could not make this. Please try again.');
};

// A standard Sarvam voice (Priya, Shubh, ...).
const callSarvam = async ({ text, language, voice, pace, pitch = 0 }) => {
  const res = await sarvam(SARVAM_TTS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text, language_code: language, model: AD_VOICES.has(voice) ? AD_MODEL : MODEL, speaker: voice, pace, pitch,
      output_audio_codec: 'mp3', speech_sample_rate: 24000, enable_preprocessing: true
    })
  });
  const data = await res.text().then((t) => JSON.parse(t)).catch(() => null);
  const parts = Array.isArray(data?.audios) ? data.audios : [];
  if (!parts.length) throw fail(502, 'The AI voice sent back no audio. Please try again.');
  return Buffer.concat(parts.map((b64) => Buffer.from(String(b64), 'base64')));
};

// The user's own cloned voice (Sarvam voice cloning, streaming endpoint returns raw MP3).
const callClone = async ({ text, language, pace }, voiceId) => {
  const fd = new FormData();
  fd.append('voice_id', voiceId);
  fd.append('text', text);
  fd.append('language_code', language);
  fd.append('pace', String(pace));
  fd.append('output_audio_codec', 'mp3');
  fd.append('speech_sample_rate', '24000');
  fd.append('enable_text_normalization', 'true');
  const res = await sarvam(`${CLONE_URL}/clone/stream`, { method: 'POST', body: fd }, 90000);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw fail(502, 'The AI voice sent back no audio. Please try again.');
  return buf;
};

// The voice-over for a script. Returns an MP3 Buffer.
const makeVoiceover = async (input, { userId, isAdmin, user }) => {
  const args = checkInput(input);
  if (args.voice === 'mine' && !user?.adVoice?.id) throw fail(400, 'Please record your voice first (My voice).');
  countUse(userId, isAdmin);
  return args.voice === 'mine' ? callClone(args, user.adVoice.id) : callSarvam(args);
};

// A scene-by-scene voice-over (AI Director): one short clip per scene line, so
// each line can play when its picture is on screen. Counts as one voice-over.
const MAX_SCENES = 21; // up to 20 clips (the editor's limit) plus the contact card line
const makeSceneVoices = async (input, { userId, isAdmin, user }) => {
  const lines = (Array.isArray(input.lines) ? input.lines : []).slice(0, MAX_SCENES + 1).map((t) => String(t || '').replace(/\s+/g, ' ').trim());
  if (lines.length > MAX_SCENES) throw fail(400, `Up to ${MAX_SCENES} scenes per video.`);
  const total = lines.join(' ').length;
  if (!lines.some(Boolean)) throw fail(400, 'Please type the script for the voice-over.');
  const mine = input.voice === 'mine';
  if (total > (mine ? CLONE_MAX_CHARS : MAX_CHARS)) throw fail(400, `The script is too long. Please keep it under ${mine ? CLONE_MAX_CHARS : MAX_CHARS} characters in all.`);
  const args = lines.map((text) => (text ? checkInput({ ...input, text }) : null));
  if (mine && !user?.adVoice?.id) throw fail(400, 'Please record your voice first (My voice).');
  countUse(userId, isAdmin);
  const out = new Array(lines.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < args.length) {
      const k = next++;
      if (args[k]) out[k] = await (mine ? callClone(args[k], user.adVoice.id) : callSarvam(args[k]));
    }
  };
  await Promise.all([worker(), worker(), worker()]); // three at a time
  return out;
};

// A short sample of a voice in a language (cached). With text (a line of the
// builder's own script, up to 160 characters) it says that line, at the pace given;
// those samples are limited per user, as each one is a new call to Sarvam.
const SAMPLE_TEXT_MAX = 160, OWN_SAMPLES_PER_HOUR = 60;
const ownSamples = new Map();
const voiceSample = async ({ voice, language, pitch, text, pace, userId }) => {
  // an ad voice is heard in the language it is made for
  const lang = AD_VOICES.get(voice)?.lang || (LANGUAGES.includes(language) ? language : 'en-IN');
  const own = String(text || '').replace(/\s+/g, ' ').trim().slice(0, SAMPLE_TEXT_MAX);
  if (own && userId) {
    const now = Date.now(), list = (ownSamples.get(String(userId)) || []).filter((t) => now - t < 3600000);
    if (list.length >= OWN_SAMPLES_PER_HOUR) throw fail(429, 'You have listened to many samples in the last hour. Please try again a little later.');
    list.push(now); ownSamples.set(String(userId), list);
  }
  const args = own
    ? checkInput({ text: own, language: lang, voice, pace: Number(pace) || 1, pitch })
    : checkInput({ text: SAMPLE[lang] || SAMPLE['en-IN'], language: SAMPLE[lang] ? lang : 'en-IN', voice, pace: 1, pitch });
  if (args.voice === 'mine') throw fail(400, 'Please pick a voice.');
  const key = `${args.voice}|${args.language}|${args.pitch}|${args.pace}|${own}`;
  if (sampleCache.size > 300) sampleCache.clear();
  if (!sampleCache.has(key)) sampleCache.set(key, await callSarvam(args));
  return sampleCache.get(key);
};

const AUDIO_TYPES = /^audio\/(wav|x-wav|wave|mpeg|mp3|flac|x-flac|ogg|opus|aac|mp4|x-m4a|webm)$/;
const setVoice = (User, userId, adVoice) => User.updateOne({ _id: userId }, { $set: { adVoice } });
const removeAtSarvam = async (voiceId) => {
  if (!voiceId) return;
  try { await sarvam(`${CLONE_URL}/delete/${encodeURIComponent(voiceId)}`, { method: 'DELETE' }, 20000); } catch (e) { console.error('[ad-voice] delete voice', voiceId, e.message); }
};

// Make (or replace) the user's own voice from a 10-15 second recording.
const createMyVoice = async (User, user, file, { language, consent, isAdmin }) => {
  if (String(consent) !== 'true') throw fail(400, 'Please confirm that this is your own voice, or that you have permission to use it.');
  if (!file || !file.buffer?.length) throw fail(400, 'Please record or upload your voice.');
  if (file.size > 10 * 1024 * 1024) throw fail(400, 'The recording is too big. Please keep it under 10 MB (10 to 15 seconds is enough).');
  const type = String(file.mimetype || '').toLowerCase();
  if (!AUDIO_TYPES.test(type)) throw fail(400, 'Please use a WAV, MP3, M4A or OGG voice recording.');
  const lang = LANGUAGES.includes(language) ? language : 'en-IN';
  const old = user.adVoice || {};
  const day = today();
  const createsToday = old.createsDay === day ? old.createsToday || 0 : 0;
  if (!isAdmin && createsToday >= CREATES_PER_DAY) throw fail(429, `You have recorded your voice ${CREATES_PER_DAY} times today. Please try again tomorrow.`);
  const fd = new FormData();
  fd.append('name', `homefeet-${String(user._id)}-${Date.now()}`.slice(0, 100));
  fd.append('language', lang);
  fd.append('remove_background_noise', 'true');
  fd.append('file', new Blob([file.buffer], { type: type === 'audio/x-wav' || type === 'audio/wave' ? 'audio/wav' : type }), file.originalname || 'voice.wav');
  const res = await sarvam(`${CLONE_URL}/create`, { method: 'POST', body: fd }, 90000);
  const data = await res.text().then((t) => JSON.parse(t)).catch(() => null);
  const id = String(data?.data?.voice_id || data?.voice_id || '');
  if (!id) throw fail(502, 'The AI voice could not save your voice. Please try again.');
  await setVoice(User, user._id, { id, language: lang, createdAt: new Date(), createsToday: createsToday + 1, createsDay: day });
  if (old.id && old.id !== id) await removeAtSarvam(old.id);
  return { language: lang, createdAt: new Date() };
};

const deleteMyVoice = async (User, user) => {
  const old = user.adVoice || {};
  await removeAtSarvam(old.id);
  await setVoice(User, user._id, { id: '', language: '', createdAt: null, createsToday: old.createsToday || 0, createsDay: old.createsDay || '' });
};

const myVoiceInfo = (user) => (user.adVoice?.id ? { language: user.adVoice.language, createdAt: user.adVoice.createdAt } : null);

module.exports = {
  VOICES, LANGUAGES, MAX_CHARS, CLONE_MAX_CHARS, DAILY_LIMIT, makeVoiceover, makeSceneVoices, voiceSample, checkInput, countUse,
  createMyVoice, deleteMyVoice, myVoiceInfo, _usage: usage
};
