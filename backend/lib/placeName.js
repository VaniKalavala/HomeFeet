// "Turkayamjal, Turkayamjal" -> "Turkayamjal": join locality / city (etc.)
// without repeating a name. A part is dropped when it equals, or is already
// contained in, an earlier part (case, spaces and punctuation ignored).
const key = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9\u0900-\u0DFF]/g, '');
const placeName = (...parts) => {
  const out = [];
  for (const raw of parts.flat()) {
    const text = String(raw || '').trim();
    const k = key(text);
    if (!k || out.some((o) => key(o).includes(k))) continue;
    // A later, longer name that contains an earlier one replaces it.
    for (let i = out.length - 1; i >= 0; i -= 1) if (k.includes(key(out[i]))) out.splice(i, 1);
    out.push(text);
  }
  return out.join(', ');
};
module.exports = { placeName };
