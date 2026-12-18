// AI voice-over for the AD Video Maker: turns a typed script into speech with
// Sarvam's text-to-speech (model bulbul:v3, Indian voices) and returns an MP3.
// Key: SARVAM_TTS_API_KEY (an API subscription key from dashboard.sarvam.ai); falls back to
// SARVAM_API_KEY. The Sarvam Agents key used for AI calling is not accepted by text-to-speech.
const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech';
const MODEL = 'bulbul:v3';
const MAX_CHARS = 1500;
const DAILY_LIMIT = 40; // voice-overs per user per day (admins: no limit)

// The voices offered in the tool (Sarvam speaker id -> shown name).
const VOICES = {
  female: [
    { id: 'priya', name: 'Priya' }, { id: 'ishita', name: 'Ishita' }, { id: 'neha', name: 'Neha' },
    { id: 'kavya', name: 'Kavya' }, { id: 'simran', name: 'Simran' }, { id: 'ritu', name: 'Ritu' }
  ],
  male: [
    { id: 'shubh', name: 'Shubh' }, { id: 'aditya', name: 'Aditya' }, { id: 'rahul', name: 'Rahul' },
    { id: 'rohan', name: 'Rohan' }, { id: 'amit', name: 'Amit' }, { id: 'kabir', name: 'Kabir' }
  ]
};
const VOICE_IDS = new Set([...VOICES.female, ...VOICES.male].map((v) => v.id));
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

const checkInput = ({ text, language, voice, pace }) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) throw fail(400, 'Please type the script for the voice-over.');
  if (clean.length > MAX_CHARS) throw fail(400, `The script is too long. Please keep it under ${MAX_CHARS} characters.`);
  if (!LANGUAGES.includes(language)) throw fail(400, 'Please pick a language.');
  if (!VOICE_IDS.has(voice)) throw fail(400, 'Please pick a voice.');
  const p = Number(pace) || 1;
  return { text: clean, language, voice, pace: Math.min(1.5, Math.max(0.7, p)) };
};

// One more voice-over for this user today? Throws when the day's limit is used up.
const countUse = (userId, isAdmin) => {
  if (isAdmin) return;
  const day = new Date().toISOString().slice(0, 10);
  const u = usage.get(String(userId));
  const cur = u && u.day === day ? u : { day, count: 0 };
  if (cur.count >= DAILY_LIMIT) throw fail(429, `You have made ${DAILY_LIMIT} voice-overs today. Please try again tomorrow.`);
  cur.count += 1;
  usage.set(String(userId), cur);
};

const callSarvam = async ({ text, language, voice, pace }) => {
  const key = ttsKey();
  if (!key) throw fail(503, 'The AI voice is not set up yet. Please record or upload your voice instead.');
  let res;
  try {
    res = await fetch(SARVAM_TTS_URL, {
      method: 'POST',
      headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text, language_code: language, model: MODEL, speaker: voice, pace,
        output_audio_codec: 'mp3', speech_sample_rate: 24000, enable_preprocessing: true
      }),
      signal: AbortSignal.timeout(45000)
    });
  } catch {
    throw fail(502, 'The AI voice service did not answer. Please try again.');
  }
  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch { /* not JSON */ }
  if (!res.ok) {
    console.error('[ad-voice] Sarvam', res.status, raw.slice(0, 300));
    if (res.status === 401 || res.status === 403) throw fail(503, 'The AI voice is not set up yet (the Sarvam text-to-speech key was not accepted). Please record or upload your voice for now.');
    if (res.status === 429) throw fail(429, 'The AI voice is busy. Please try again in a minute.');
    if (res.status === 402) throw fail(503, 'The AI voice is out of credit. Please record or upload your voice for now.');
    throw fail(502, data?.error?.message ? `AI voice: ${String(data.error.message).slice(0, 200)}` : 'The AI voice could not make this. Please try again.');
  }
  const parts = Array.isArray(data?.audios) ? data.audios : [];
  if (!parts.length) throw fail(502, 'The AI voice sent back no audio. Please try again.');
  return Buffer.concat(parts.map((b64) => Buffer.from(String(b64), 'base64')));
};

// The voice-over for a script. Returns an MP3 Buffer.
const makeVoiceover = async (input, { userId, isAdmin }) => {
  const args = checkInput(input);
  countUse(userId, isAdmin);
  return callSarvam(args);
};

// A short sample of a voice in a language (cached).
const voiceSample = async ({ voice, language }) => {
  const lang = LANGUAGES.includes(language) ? language : 'en-IN';
  const args = checkInput({ text: SAMPLE[lang] || SAMPLE['en-IN'], language: SAMPLE[lang] ? lang : 'en-IN', voice, pace: 1 });
  const key = `${args.voice}|${args.language}`;
  if (!sampleCache.has(key)) sampleCache.set(key, await callSarvam(args));
  return sampleCache.get(key);
};

module.exports = { VOICES, LANGUAGES, MAX_CHARS, DAILY_LIMIT, makeVoiceover, voiceSample, checkInput, countUse, _usage: usage };
