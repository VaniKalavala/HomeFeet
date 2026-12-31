// Interior Design & Walkthrough studio.
// - generateInterior: turns a floor/flat plan image into a photorealistic interior
//   design render using a Gemini image model (GEMINI_IMAGE_MODEL).
// - startWalkthrough / pollWalkthrough: generates a moving walkthrough video with
//   Veo (GEMINI_VIDEO_GEN_MODEL) via the long-running predict API, then fetches
//   the result bytes. Veo needs account access; callers handle "not available".
// Uses GEMINI_API_KEY. Nothing here charges — metering lives in the routes.

const BASE = 'https://generativelanguage.googleapis.com';
const key = () => process.env.GEMINI_API_KEY;
const imageModel = () => process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
const videoModel = () => process.env.GEMINI_VIDEO_GEN_MODEL || 'veo-3.0-generate-001';
let fetchImpl = (...a) => fetch(...a);
const setFetch = (f) => { fetchImpl = f; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const needKey = () => { if (!key()) throw Object.assign(new Error('GEMINI_API_KEY is not set'), { notSet: true }); };

const STYLES = {
  modern: 'modern contemporary', minimal: 'clean minimalist', luxury: 'luxury premium',
  scandinavian: 'bright Scandinavian', indian: 'warm modern Indian', industrial: 'industrial loft',
  classic: 'elegant classic', cozy: 'cozy warm'
};
const ROOMS = {
  living: 'living room', bedroom: 'master bedroom', kitchen: 'modular kitchen',
  dining: 'dining area', bathroom: 'bathroom', balcony: 'balcony',
  utility: 'utility / laundry area', full: 'open-plan living and dining area'
};
const styleKeys = () => Object.keys(STYLES);
const roomKeys = () => Object.keys(ROOMS);

const interiorPrompt = (styleKey, roomKey, extra) => {
  const style = STYLES[styleKey] || STYLES.modern;
  const room = ROOMS[roomKey] || ROOMS.living;
  return [
    `The attached image shows this home's layout — a 2D floor plan or a 3D isometric ("dollhouse") view of the flat.`,
    `Use it as the reference for the room's shape, proportions, window and door positions, and furniture arrangement.`,
    `Generate ONE photorealistic EYE-LEVEL interior photograph of the ${room}, as if a person is standing inside the room looking across it.`,
    `IMPORTANT: this must be a realistic interior photo at human eye level — do NOT return a floor plan, a top-down view or an isometric/dollhouse view.`,
    `Decorate in a ${style} style and furnish it realistically (furniture, lighting, flooring, rugs, curtains, decor and plants)`,
    `consistent with the layout shown.`,
    // Quality target — a premium real-estate / magazine interior photo.
    `QUALITY: photorealistic, ultra-detailed, high-resolution interior photograph, like a premium real-estate listing or an interior-design magazine;`,
    `warm natural daylight from the windows, soft realistic shadows, true-to-life material textures, crisp and sharp. Return ONLY the image.`,
    extra ? `Extra notes: ${String(extra).slice(0, 300)}` : ''
  ].filter(Boolean).join(' ');
};

// 3D isometric "dollhouse" view of a single flat, built from its 2D plan. This is
// the accuracy/confirm step before interior room renders: the builder checks the
// layout, then interiors are seeded from this image.
const plan3dPrompt = (extra) => [
  `The attached image is a 2D architectural floor plan of ONE residential flat.`,
  `Convert THIS EXACT plan into a single photorealistic 3D isometric cut-away "dollhouse" render.`,
  `This is a faithful conversion, NOT a new design: trace the plan precisely.`,
  `Rules you MUST follow:`,
  `(1) Keep the SAME outer shape, overall proportions and ORIENTATION as the plan —`,
  `if the plan is wider than tall, the render must be wider than tall (do not rotate or make it a narrow tower).`,
  `(2) Reproduce EVERY room in the SAME position and relative size as the plan, with the SAME count of`,
  `bedrooms, bathrooms, kitchen, living and dining — do not add, remove, merge or move rooms.`,
  `(3) Keep the interior walls, partitions, doorways and balcony in the SAME places as the plan.`,
  `Then: remove the ceiling and exterior walls (top-down three-quarter isometric angle so every room is seen from above),`,
  `and furnish each room realistically to match its label: double beds with headboards and side tables in bedrooms,`,
  `an L-shaped sofa with a rug, coffee table and wall-mounted TV unit in the living room, a 6-seat dining table,`,
  `a full modular kitchen with cabinets, hob, chimney and fridge, bathrooms with WC, basin and shower,`,
  `wardrobes, indoor plants and decor; windows with daylight.`,
  // Quality / aesthetic target — a premium real-estate brochure render.
  `QUALITY: photorealistic, ultra-detailed, high-resolution professional architectural 3D visualization,`,
  `like a premium real-estate brochure. Warm natural daylight with soft realistic shadows and ambient occlusion;`,
  `beige / cream ceramic tiled flooring with subtle grout lines, warm wood furniture, realistic fabric, glass and`,
  `stone material textures; crisp, sharp focus, clean edges. Clean plain white background. Return ONLY the image.`,
  extra ? `Extra notes: ${String(extra).slice(0, 300)}` : ''
].filter(Boolean).join(' ');

// Output aspect ratios the image model understands; used so a wide flat renders wide.
const ASPECTS = new Set(['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']);
const okAspect = (a) => (ASPECTS.has(String(a)) ? String(a) : null);

// Shared image-generation call (Gemini image model). Returns { buffer, mime, units }.
// aspectRatio (optional) asks the model to keep the plan's shape (e.g. '16:9' / '3:4').
async function generateImage(buffer, mime, prompt, aspectRatio) {
  needKey();
  if (!buffer || !buffer.length) throw new Error('No plan image provided.');
  const url = `${BASE}/v1beta/models/${encodeURIComponent(imageModel())}:generateContent`;
  const reqParts = [
    { inline_data: { mime_type: mime || 'image/png', data: buffer.toString('base64') } },
    { text: prompt }
  ];
  const call = (withAspect) => fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key() },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: reqParts }],
      generationConfig: { responseModalities: ['IMAGE'], ...(withAspect && aspectRatio ? { imageConfig: { aspectRatio } } : {}) }
    }),
    signal: AbortSignal.timeout(Number(process.env.INTERIOR_TIMEOUT_MS) || 120000)
  });
  let r = await call(Boolean(aspectRatio));
  // Older image models / API versions may reject imageConfig — retry without it.
  if (!r.ok && aspectRatio && r.status === 400) r = await call(false);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d?.error?.message || `Gemini ${r.status}`);
  const parts = (d.candidates || [])[0]?.content?.parts || [];
  const img = parts.find((p) => p.inlineData?.data || p.inline_data?.data);
  const inline = img?.inlineData || img?.inline_data;
  if (!inline?.data) throw new Error('The model did not return an image. Try another plan image or style.');
  // usageMetadata is logged as a cross-check; billing meters one image per render.
  const tokens = Number(d?.usageMetadata?.candidatesTokenCount) || null;
  return { buffer: Buffer.from(inline.data, 'base64'), mime: inline.mimeType || inline.mime_type || 'image/png', units: 1, tokens };
}

// --- Interior render (synchronous image generation) --- returns { buffer, mime, units }
// Eye-level room photos look best wide (4:3), seeded from the plan / confirmed 3D view.
async function generateInterior({ buffer, mime, style, room, notes } = {}) {
  return generateImage(buffer, mime, interiorPrompt(style, room, notes), '4:3');
}

// --- 3D isometric view of the flat (free confirm step) --- returns { buffer, mime, units }
// aspect (optional, e.g. '16:9') keeps the render the same shape as the marked flat.
async function generatePlan3D({ buffer, mime, notes, aspect } = {}) {
  return generateImage(buffer, mime, plan3dPrompt(notes), okAspect(aspect));
}

// --- Walkthrough video (Veo, long-running) ---
const walkPrompt = (styleKey, notes) => [
  `A smooth cinematic real-estate walkthrough touring the interior of this home,`,
  `slow steady camera gliding through the rooms, photorealistic, warm natural lighting,`,
  `${STYLES[styleKey] || STYLES.modern} interior.`,
  notes ? `Notes: ${String(notes).slice(0, 300)}` : ''
].filter(Boolean).join(' ');

// Returns the long-running operation name to poll, and the clip length (seconds)
// so the caller can meter the actual video cost when it finishes.
async function startWalkthrough({ buffer, mime, style, notes, aspect, durationSeconds } = {}) {
  needKey();
  const seconds = Math.max(1, Math.min(60, Math.round(Number(durationSeconds) || Number(process.env.WALKTHROUGH_SECONDS) || 8)));
  const instance = { prompt: walkPrompt(style, notes) };
  if (buffer && buffer.length) instance.image = { bytesBase64Encoded: buffer.toString('base64'), mimeType: mime || 'image/png' };
  const r = await fetchImpl(`${BASE}/v1beta/models/${encodeURIComponent(videoModel())}:predictLongRunning`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key() },
    body: JSON.stringify({ instances: [instance], parameters: { aspectRatio: aspect === 'portrait' ? '9:16' : aspect === 'square' ? '1:1' : '16:9', durationSeconds: seconds, personGeneration: 'allow_adult' } })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(d?.error?.message || `Veo ${r.status}`);
    if (r.status === 403 || r.status === 404) e.noAccess = true;
    throw e;
  }
  if (!d?.name) throw new Error('Veo did not start a job.');
  return { op: d.name, seconds };
}

// Polls a Veo operation. While running: { done:false }. When finished either
// { done:true, buffer, mime } (video bytes) or throws on failure.
async function pollWalkthrough(opName) {
  needKey();
  if (!opName) throw new Error('No job id.');
  const name = String(opName).replace(/^\/+/, '');
  const r = await fetchImpl(`${BASE}/v1beta/${name}`, { headers: { 'x-goog-api-key': key() } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d?.error?.message || `Veo ${r.status}`);
  if (!d.done) return { done: false };
  if (d.error) throw new Error(d.error.message || 'Veo generation failed.');
  const resp = d.response || {};
  const sample = (resp.generateVideoResponse?.generatedSamples || resp.generatedSamples || resp.generatedVideos || [])[0];
  const uri = sample?.video?.uri || sample?.video?.fileUri || sample?.uri;
  const inlineB64 = sample?.video?.bytesBase64Encoded || sample?.bytesBase64Encoded;
  if (inlineB64) return { done: true, buffer: Buffer.from(inlineB64, 'base64'), mime: 'video/mp4' };
  if (!uri) throw new Error('Veo returned no video.');
  const sep = uri.includes('?') ? '&' : '?';
  const vf = await fetchImpl(`${uri}${sep}alt=media`, { headers: { 'x-goog-api-key': key() } });
  if (!vf.ok) throw new Error(`Video download ${vf.status}`);
  const ab = await vf.arrayBuffer();
  return { done: true, buffer: Buffer.from(ab), mime: 'video/mp4' };
}

module.exports = { generateInterior, generatePlan3D, startWalkthrough, pollWalkthrough, styleKeys, roomKeys, setFetch };
