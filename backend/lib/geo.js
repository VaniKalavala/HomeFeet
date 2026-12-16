// Map position of a listing, for ad targeting. Some listings carry a
// placeholder like {lat: 1, lng: 1} (in the sea off Africa); Facebook refuses
// such a point ("Add a valid location"), so those count as no position.

const validLatLng = (lat, lng) => {
  const a = Number(lat), b = Number(lng);
  if (lat === null || lng === null || lat === '' || lng === '') return false;
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180
    && !(Math.abs(a) < 2 && Math.abs(b) < 2);
};

const locationOf = (property) => {
  let lat = null; let lng = null;
  try {
    const c = JSON.parse(property.coordinates || '');
    if (validLatLng(c?.lat, c?.lng)) { lat = Number(c.lat); lng = Number(c.lng); }
  } catch { /* not JSON */ }
  if (lat === null) {
    const map = String(property.map || '');
    const m = map.match(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/) || map.match(/[@=/](-?\d{1,3}\.\d+),\s*(-?\d{1,3}\.\d+)/);
    if (m && validLatLng(m[1], m[2])) { lat = Number(m[1]); lng = Number(m[2]); }
  }
  return { lat, lng, label: [...new Set([property.locality, property.city].filter(Boolean))].join(', ') };
};

// The campaign's saved position if valid, else the listing's current one.
const goodLocation = (campaign, property) => {
  const saved = campaign?.location;
  if (saved && validLatLng(saved.lat, saved.lng)) return saved;
  const fresh = property ? locationOf(property) : null;
  return fresh && validLatLng(fresh.lat, fresh.lng) ? fresh : null;
};

module.exports = { validLatLng, locationOf, goodLocation };
