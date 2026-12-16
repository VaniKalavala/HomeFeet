// GST tax invoices for payments to HomeFeet (from GST_INVOICE_FROM, 17 Dec
// 2026), credit notes for refunds, and a monthly export for GSTR-1.
//
// Seller: HomeFeet's company (Admin > Balances & Refunds > GST settings).
// Buyer: the builder's GST details if they gave a GSTIN, else their name.
// Telangana buyer (or no GSTIN) -> CGST 9% + SGST 9%; other states -> IGST 18%.
// SAC 998361 advertising / digital marketing (plans, ad campaigns),
// SAC 998399 other business / technical services (AI calling, balance top-ups,
// listing plans, membership, contact packs).
const User = require('../models/User');
const AdCampaign = require('../models/AdCampaign');
const AiMinutePurchase = require('../models/AiMinutePurchase');
const BalanceEntry = require('../models/BalanceEntry');
const AppSetting = require('../models/AppSetting');
const TaxDocument = require('../models/TaxDocument');
const OwnerPlanPayment = require('../models/OwnerPlanPayment');
const MembershipPayment = require('../models/MembershipPayment');
const BuyerContactPayment = require('../models/BuyerContactPayment');
const { OWNER_PLAN_TIERS } = require('../config/ownerPlans');

const INVOICE_FROM = new Date(process.env.GST_INVOICE_FROM || '2026-12-17T00:00:00+05:30');
const RATE = 18;
const SAC = { marketing: '998361', services: '998399' };
const STATES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana',
  '37': 'Andhra Pradesh', '38': 'Ladakh'
};
const DEFAULT_SELLER = {
  legalName: 'Inventor Heads Animation Studios Private Limited', tradeName: 'HomeFeet', gstin: '36AADCI4313G1ZW',
  address: '11-13-1181/3, Flat-406, Vaishnovi TNR, Vasavi Colony, RK Puram, Saroor Nagar, Hyderabad, Telangana - 500035',
  stateCode: '36', email: '', phone: '', invoicePrefix: 'HF', creditNotePrefix: 'HF/CN'
};

const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const validGstin = (g) => GSTIN_RE.test(String(g || '').toUpperCase()) && Boolean(STATES[String(g).slice(0, 2)]);

// ---------- Settings ----------
const sellerSettings = async () => ({ ...DEFAULT_SELLER, ...((await AppSetting.findOne({ key: 'gstSeller' }).lean())?.value || {}) });
const saveSellerSettings = async (input = {}) => {
  const cur = await sellerSettings();
  const next = { ...cur };
  for (const k of ['legalName', 'tradeName', 'address', 'email', 'phone', 'invoicePrefix', 'creditNotePrefix']) if (input[k] !== undefined) next[k] = String(input[k] || '').trim().slice(0, 300);
  if (input.gstin !== undefined) {
    const g = String(input.gstin || '').trim().toUpperCase();
    if (!validGstin(g)) throw httpError('That GSTIN does not look right (15 characters, e.g. 36AADCI4313G1ZW).');
    next.gstin = g;
    next.stateCode = g.slice(0, 2);
  }
  if (!next.legalName) throw httpError('Enter the legal business name.');
  if (!/^[A-Z0-9/-]{1,10}$/i.test(next.invoicePrefix) || !/^[A-Z0-9/-]{1,10}$/i.test(next.creditNotePrefix)) throw httpError('Number prefixes: letters, digits, / or - (up to 10).');
  await AppSetting.findOneAndUpdate({ key: 'gstSeller' }, { value: next }, { upsert: true });
  return next;
};

// The builder's GST details (Billing page).
const saveBuyerDetails = async (userId, input = {}) => {
  const user = await User.findById(String(userId));
  if (!user) throw httpError('Account not found.', 404);
  const gstin = String(input.gstin || '').trim().toUpperCase();
  if (gstin && !validGstin(gstin)) throw httpError('That GSTIN does not look right. It has 15 characters, for example 36ABCDE1234F1Z5.');
  user.gstDetails = { gstin, legalName: String(input.legalName || '').trim().slice(0, 200), address: String(input.address || '').trim().slice(0, 400) };
  user.markModified('gstDetails');
  await user.save();
  return user.gstDetails;
};

// ---------- Numbers ----------
// Financial year (April - March) of a date, in India time.
const fyOf = (date) => {
  const d = new Date(new Date(date).getTime() + 5.5 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const start = d.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};
const nextNumber = async (type, fy, prefix) => {
  const doc = await AppSetting.findOneAndUpdate({ key: `taxseq_${type}_${fy}` }, { $inc: { value: 1 } }, { upsert: true, new: true });
  return `${prefix}/${fy}/${String(doc.value).padStart(4, '0')}`;
};

// ---------- Building a document ----------
const buyerOf = (user) => {
  const g = user?.gstDetails || {};
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  if (validGstin(g.gstin)) {
    const code = g.gstin.slice(0, 2);
    return { name, company: g.legalName || user.builderCompanyName || name, gstin: g.gstin, address: g.address || '', stateCode: code, stateName: STATES[code], phone: user.phone || '', email: user.email || '' };
  }
  return { name, company: user?.builderCompanyName || '', gstin: '', address: g.address || '', stateCode: '36', stateName: STATES['36'], phone: user?.phone || '', email: user?.email || '' };
};

// Lines for a gross amount (GST included), shared by weight; the totals add
// up to the gross exactly.
const linesFor = (items, gross, interState) => {
  const weights = items.map((i) => Math.max(0, Number(i.weight) || 0));
  const wsum = weights.reduce((t, w) => t + w, 0) || 1;
  const taxableTotal = r2(gross / (1 + RATE / 100));
  let taxLeft = taxableTotal;
  let grossLeft = r2(gross);
  const lines = items.map((i, n) => {
    const last = n === items.length - 1;
    const taxable = last ? r2(taxLeft) : r2(taxableTotal * weights[n] / wsum);
    taxLeft = r2(taxLeft - taxable);
    const gst = last ? r2(grossLeft - taxable) : r2(taxable * RATE / 100);
    grossLeft = r2(grossLeft - taxable - gst);
    const cgst = interState ? 0 : r2(gst / 2);
    return { description: i.description, sac: i.sac, taxable, rate: RATE, cgst, sgst: interState ? 0 : r2(gst - cgst), igst: interState ? gst : 0, amount: r2(taxable + gst) };
  }).filter((l) => l.amount !== 0 || items.length === 1);
  return lines;
};
const totalsOf = (lines) => {
  const t = (k) => r2(lines.reduce((s, l) => s + (Number(l[k]) || 0), 0));
  const cgst = t('cgst'); const sgst = t('sgst'); const igst = t('igst');
  return { taxable: t('taxable'), cgst, sgst, igst, gst: r2(cgst + sgst + igst), total: t('amount') };
};

const createDoc = async ({ type, user, date, source, sourceKey, items, gross, refInvoice, refundEntryId, refundId, linesOverride }) => {
  if (sourceKey) {
    const existing = await TaxDocument.findOne({ sourceKey }).lean();
    if (existing) return existing;
  }
  const seller = await sellerSettings();
  const buyer = refInvoice?.buyer || buyerOf(user);
  const interState = buyer.stateCode !== seller.stateCode;
  const lines = linesOverride || linesFor(items, gross, interState);
  const fy = fyOf(date);
  const number = await nextNumber(type, fy, type === 'invoice' ? seller.invoicePrefix : seller.creditNotePrefix);
  try {
    return (await TaxDocument.create({
      type, number, fy, date, userId: String(user?._id || refInvoice?.userId), source, sourceKey,
      seller: { name: seller.tradeName, company: seller.legalName, gstin: seller.gstin, address: seller.address, stateCode: seller.stateCode, stateName: STATES[seller.stateCode], phone: seller.phone, email: seller.email },
      buyer, placeOfSupply: { code: buyer.stateCode, name: buyer.stateName }, interState, lines, totals: totalsOf(lines),
      refInvoice: refInvoice ? { id: String(refInvoice._id), number: refInvoice.number, date: refInvoice.date } : undefined,
      refundEntryId: refundEntryId || '', refundId: refundId || ''
    })).toObject();
  } catch (err) {
    if (err.code === 11000 && sourceKey) return TaxDocument.findOne({ sourceKey }).lean(); // made by a parallel run
    throw err;
  }
};

// ---------- What needs an invoice ----------
const PLAN_LABELS = { monthly: 'Monthly', quarterly: 'Quarterly', halfYearly: 'Half-Yearly' };
const PLAN_DAYS = { monthly: 30, quarterly: 90, halfYearly: 180 };
const MEMBERSHIP_MONTHS = { '3_months': 3, '6_months': 6, '12_months': 12 };
const adItems = (c, label) => (c.mode === 'own_account'
  ? [{ description: `Ad campaign management fee – ${c.projectName}${label}`, sac: SAC.marketing, weight: 1 }]
  : [
    { description: `Ad budget – ${c.projectName}${label} (Facebook / Instagram / Google ads)`, sac: SAC.marketing, weight: Math.max(0, (Number(c.pricing?.adBudget) || 0)) },
    { description: `Campaign service fee – ${c.projectName}`, sac: SAC.marketing, weight: Math.max(0, Number(c.pricing?.serviceFee) || 0) }
  ]);

// Everything paid since INVOICE_FROM (for one account, or all), oldest first.
const pendingSources = async (userId) => {
  const since = INVOICE_FROM;
  const byUser = userId ? { _id: String(userId) } : { 'campaignPlan.payments.paidAt': { $gte: since } };
  const paidSince = (userField) => ({ ...(userId ? { [userField]: String(userId) } : {}), status: 'paid', paidAt: { $gte: since } });
  const [users, campaigns, ai, topups, listing, membership, contacts] = await Promise.all([
    User.find(byUser).select('campaignPlan.payments').lean(),
    AdCampaign.find({ ...(userId ? { ownerUserId: String(userId) } : {}), $or: [{ 'payment.paidAt': { $gte: since } }, { 'extensions.at': { $gte: since } }] }).lean(),
    AiMinutePurchase.find({ ...(userId ? { builderUserId: String(userId) } : {}), status: 'paid', paidAt: { $gte: since } }).lean(),
    BalanceEntry.find({ ...(userId ? { userId: String(userId) } : {}), kind: 'topup', status: 'paid', createdAt: { $gte: since } }).lean(),
    OwnerPlanPayment.find(paidSince('user')).lean(),
    MembershipPayment.find(paidSince('user')).lean(),
    BuyerContactPayment.find(paidSince('user')).lean()
  ]);
  const list = [];
  for (const u of users) {
    for (const p of u.campaignPlan?.payments || []) {
      if (!(Number(p.amount) > 0) || !p.paymentId || !p.paidAt || new Date(p.paidAt) < since) continue;
      list.push({ userId: String(u._id), date: p.paidAt, kind: 'plan', paymentId: p.paymentId, gross: p.amount,
        items: [{ description: `Social Media Marketing – ${PLAN_LABELS[p.tier] || p.tier} plan (${PLAN_DAYS[p.tier] || ''} days)`, sac: SAC.marketing, weight: 1 }] });
    }
  }
  for (const c of campaigns) {
    const extTotal = (c.extensions || []).reduce((t, e) => t + (Number(e.amount) || 0), 0);
    if (c.payment?.status === 'paid' && c.payment.paymentId && c.payment.paidAt && new Date(c.payment.paidAt) >= since) {
      const gross = r2((Number(c.pricing?.total) || 0) - extTotal);
      if (gross > 0) list.push({ userId: c.ownerUserId, date: c.payment.paidAt, kind: 'ads', paymentId: c.payment.paymentId, refId: String(c._id), gross, items: adItems(c, ` (${c.days || ''} days)`) });
    }
    for (const e of c.extensions || []) {
      if (!e.paymentId || !(Number(e.amount) > 0) || !e.at || new Date(e.at) < since) continue;
      list.push({ userId: c.ownerUserId, date: e.at, kind: 'ads_extension', paymentId: e.paymentId, refId: String(c._id), gross: e.amount, items: adItems(c, `: ${e.days} more days`) });
    }
  }
  for (const p of ai) {
    list.push({ userId: p.builderUserId, date: p.paidAt, kind: 'ai', paymentId: p.paymentId, refId: String(p._id), gross: p.total,
      items: [{ description: `AI calling – ${p.units.toLocaleString('en-IN')} minutes @ ₹${p.rate}/min`, sac: SAC.services, weight: 1 }] });
  }
  for (const t of topups) {
    list.push({ userId: t.userId, date: t.createdAt, kind: 'topup', paymentId: t.paymentId, refId: String(t._id), gross: t.amount,
      items: [{ description: 'HomeFeet balance top-up (WhatsApp messages, design / voice-over services)', sac: SAC.services, weight: 1 }] });
  }
  // Listing plans, membership and contact packs (amounts saved in paise).
  for (const p of listing) {
    const t = OWNER_PLAN_TIERS[p.tier] || {};
    list.push({ userId: String(p.user), date: p.paidAt, kind: 'listing', paymentId: p.razorpayPaymentId, refId: String(p._id), gross: r2(p.amount / 100),
      items: [{ description: `HomeFeet listing plan – ${t.label || p.tier}${t.validityDays ? ` (${t.validityDays} days)` : ''}`, sac: SAC.services, weight: 1 }] });
  }
  for (const p of membership) {
    list.push({ userId: String(p.user), date: p.paidAt, kind: 'membership', paymentId: p.razorpayPaymentId, refId: String(p._id), gross: r2(p.amount / 100),
      items: [{ description: `HomeFeet membership – ${MEMBERSHIP_MONTHS[p.plan] || ''} months`, sac: SAC.services, weight: 1 }] });
  }
  for (const p of contacts) {
    list.push({ userId: String(p.user), date: p.paidAt, kind: 'contacts', paymentId: p.razorpayPaymentId, refId: String(p._id), gross: r2(p.amount / 100),
      items: [{ description: `Property contact pack – ${p.packSize} ${p.packSize === 1 ? 'property' : 'properties'}`, sac: SAC.services, weight: 1 }] });
  }
  return list.filter((x) => x.paymentId && x.gross > 0).sort((a, b) => new Date(a.date) - new Date(b.date));
};

// Make the missing invoices (idempotent: one per payment).
const ensureInvoices = async (userId) => {
  const list = await pendingSources(userId);
  if (!list.length) return 0;
  const have = new Set((await TaxDocument.find({ type: 'invoice', sourceKey: { $in: list.map((x) => `${x.kind}:${x.paymentId}`) } }).select('sourceKey').lean()).map((d) => d.sourceKey));
  const todo = list.filter((x) => !have.has(`${x.kind}:${x.paymentId}`));
  const users = Object.fromEntries((await User.find({ _id: { $in: [...new Set(todo.map((x) => x.userId))] } }).lean()).map((u) => [String(u._id), u]));
  let made = 0;
  for (const x of todo) {
    if (!users[x.userId]) continue;
    await createDoc({ type: 'invoice', user: users[x.userId], date: x.date, source: { kind: x.kind, paymentId: x.paymentId, refId: x.refId || '' }, sourceKey: `${x.kind}:${x.paymentId}`, items: x.items, gross: x.gross });
    made += 1;
  }
  return made;
};

// Credit note for one refunded part (lines scaled from the original invoice).
const creditNoteFor = async ({ refundEntryId, paymentId, amount, refundId }) => {
  const inv = await TaxDocument.findOne({ type: 'invoice', 'source.paymentId': paymentId }).sort({ date: 1 }).lean();
  if (!inv || !(amount > 0)) return null;
  const share = Math.min(1, amount / (inv.totals?.total || amount));
  let left = r2(amount);
  const lines = inv.lines.map((l, n) => {
    const last = n === inv.lines.length - 1;
    const amt = last ? left : r2(l.amount * share);
    left = r2(left - amt);
    const taxable = r2(amt / (1 + l.rate / 100));
    const gst = r2(amt - taxable);
    const cgst = inv.interState ? 0 : r2(gst / 2);
    return { description: `Refund: ${l.description}`, sac: l.sac, taxable, rate: l.rate, cgst, sgst: inv.interState ? 0 : r2(gst - cgst), igst: inv.interState ? gst : 0, amount: amt };
  });
  return createDoc({
    type: 'credit_note', date: new Date(), source: { ...inv.source }, sourceKey: `cn:${refundEntryId}:${paymentId}:${refundId || amount}`,
    refInvoice: inv, refundEntryId, refundId, linesOverride: lines
  });
};

const documentsFor = async (userId) => {
  await ensureInvoices(userId).catch((err) => console.error('[gst] invoices', err.message));
  return TaxDocument.find({ userId: String(userId) }).sort({ date: -1, number: -1 }).lean();
};

// ---------- Admin: every invoice / credit note of a month ----------
const monthRange = (month) => {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw httpError('Choose a month (YYYY-MM).');
  const [y, m] = month.split('-').map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1) - 5.5 * 3600 * 1000), to: new Date(Date.UTC(y, m, 1) - 5.5 * 3600 * 1000) };
};
const listMonth = async (month) => {
  const { from, to } = monthRange(month);
  await ensureInvoices(null).catch((err) => console.error('[gst] invoices', err.message));
  const documents = await TaxDocument.find({ date: { $gte: from, $lt: to } }).sort({ date: -1, number: -1 }).limit(2000).lean();
  const sum = (type, k) => r2(documents.filter((d) => d.type === type).reduce((t, d) => t + (d.totals?.[k] || 0), 0));
  return {
    documents,
    summary: {
      invoices: documents.filter((d) => d.type === 'invoice').length, creditNotes: documents.filter((d) => d.type === 'credit_note').length,
      invoiced: sum('invoice', 'total'), credited: sum('credit_note', 'total'),
      taxable: r2(sum('invoice', 'taxable') - sum('credit_note', 'taxable')), gst: r2(sum('invoice', 'gst') - sum('credit_note', 'gst'))
    }
  };
};

// ---------- Monthly export (CSV, one row per line) ----------
const csvCell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const exportMonth = async (month) => {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw httpError('Choose a month (YYYY-MM).');
  await ensureInvoices(null).catch((err) => console.error('[gst] invoices', err.message));
  const [y, m] = month.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1) - 5.5 * 3600 * 1000);
  const to = new Date(Date.UTC(y, m, 1) - 5.5 * 3600 * 1000);
  const docs = await TaxDocument.find({ date: { $gte: from, $lt: to } }).sort({ type: 1, number: 1 }).lean();
  const day = (d) => (d ? new Date(new Date(d).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10) : '');
  const head = ['Type', 'Number', 'Date', 'Original invoice', 'Original invoice date', 'Buyer', 'Buyer GSTIN', 'Place of supply', 'Description', 'SAC', 'Taxable value', 'GST rate %', 'CGST', 'SGST', 'IGST', 'Line total', 'Document total'];
  const rows = [head];
  for (const d of docs) {
    for (const l of d.lines) {
      rows.push([d.type === 'invoice' ? 'Invoice' : 'Credit note', d.number, day(d.date), d.refInvoice?.number || '', day(d.refInvoice?.date),
        d.buyer?.company || d.buyer?.name || '', d.buyer?.gstin || '', `${d.placeOfSupply?.code}-${d.placeOfSupply?.name}`, l.description, l.sac,
        l.taxable, l.rate, l.cgst, l.sgst, l.igst, l.amount, d.totals?.total]);
    }
  }
  const sum = (type, k) => r2(docs.filter((d) => d.type === type).reduce((t, d) => t + (d.totals?.[k] || 0), 0));
  return {
    csv: rows.map((r) => r.map(csvCell).join(',')).join('\n'),
    summary: {
      invoices: docs.filter((d) => d.type === 'invoice').length, creditNotes: docs.filter((d) => d.type === 'credit_note').length,
      taxable: r2(sum('invoice', 'taxable') - sum('credit_note', 'taxable')), gst: r2(sum('invoice', 'gst') - sum('credit_note', 'gst'))
    }
  };
};

module.exports = {
  INVOICE_FROM, RATE, SAC, STATES, validGstin, sellerSettings, saveSellerSettings, saveBuyerDetails, fyOf,
  ensureInvoices, creditNoteFor, documentsFor, exportMonth, listMonth
};
