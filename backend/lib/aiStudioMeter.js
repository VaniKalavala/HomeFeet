// Usage-based (metered) billing for the Interior & Walkthrough studio.
// Each AI generation is charged the ACTUAL API cost times a markup, deducted from
// the builder's HomeFeet balance (like WhatsApp per message / AI calling minutes),
// instead of a flat per-download fee. Rates come from adsConfig.aiStudioRates()
// (all env-tunable). Making the free client-side preview / slideshow is never
// charged, and the 3D isometric confirm step is free.
const { aiStudioRates } = require('./adsConfig');
const { addCharge } = require('./balance');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Raw INR cost of some usage. kind 'image' -> units = number of images;
// kind 'seconds' -> units = seconds of video. Returns 0 for unknown/empty usage.
const costInr = ({ kind, units } = {}) => {
  const rates = aiStudioRates();
  const n = Number(units) || 0;
  if (n <= 0) return 0;
  const usd = kind === 'seconds' ? n * rates.videoPerSecUsd
    : kind === 'image' ? n * rates.imageUsd
    : 0;
  return r2(usd * rates.usdInr * rates.margin);
};

// Per-unit estimates for the UI (what one interior image / one walkthrough costs).
const estimates = () => {
  const rates = aiStudioRates();
  return {
    perImage: costInr({ kind: 'image', units: 1 }),
    perSecond: costInr({ kind: 'seconds', units: 1 }),
    walkthrough: costInr({ kind: 'seconds', units: rates.walkthroughSeconds }),
    walkthroughSeconds: rates.walkthroughSeconds,
    currency: rates.currency
  };
};

// Charge actual usage to the builder's HomeFeet balance. Returns { amount, units,
// kind } (amount 0 = nothing charged). Never throws for a 0/empty amount, so a
// successful generation is never blocked by billing.
const chargeUsage = async (userId, { kind, units, label } = {}) => {
  const amount = costInr({ kind, units });
  if (!(amount > 0)) return { amount: 0, units: Number(units) || 0, kind };
  const note = `${label || 'AI Studio'} · ${kind === 'seconds' ? `${Number(units) || 0}s video` : `${Number(units) || 0} image`}`;
  try {
    await addCharge(String(userId), { service: 'creative', amount, note }, 'AI Studio');
  } catch (e) {
    // Don't fail the generation the builder already received; log and move on.
    console.error('[aiStudioMeter] charge failed', e?.message || e);
    return { amount: 0, units: Number(units) || 0, kind, error: true };
  }
  return { amount, units: Number(units) || 0, kind };
};

module.exports = { costInr, estimates, chargeUsage };
