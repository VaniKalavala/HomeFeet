// A project's WhatsApp conversations for the Admin Panel and the owner's
// Marketing Leads tab: customers (one thread per lead) and the builder/owner.
const LeadMessage = require('../models/LeadMessage');
const MarketingLead = require('../models/MarketingLead');

const buildConversations = async (propertyId) => {
  propertyId = String(propertyId);
  const messages = await LeadMessage.find({ propertyId }).sort({ at: 1 }).limit(1000).lean();
  // Replies saved on leads before this log existed.
  const logged = new Set(messages.map((m) => m.messageId).filter(Boolean));
  const leadsWithReplies = await MarketingLead.find({ propertyId, 'whatsappReplies.0': { $exists: true } })
    .select('name phone whatsappReplies').lean();
  for (const l of leadsWithReplies) {
    for (const r of l.whatsappReplies || []) {
      if (r.messageId && logged.has(r.messageId)) continue;
      messages.push({ propertyId, leadId: String(l._id), party: 'customer', direction: 'in', kind: 'reply', phone: l.phone, name: l.name, text: r.text, messageId: r.messageId, at: r.at });
    }
  }
  messages.sort((a, b) => new Date(a.at) - new Date(b.at));
  const shape = (m) => ({ direction: m.direction, kind: m.kind, text: m.text, at: m.at, status: m.status || '', error: m.error || '', name: m.name || '', phone: m.phone || '' });

  const threads = new Map();
  for (const m of messages.filter((x) => x.party === 'customer')) {
    const key = m.leadId || String(m.phone || '').replace(/\D/g, '').slice(-10);
    if (!threads.has(key)) threads.set(key, { leadId: m.leadId || '', name: m.name || '', phone: m.phone || '', messages: [] });
    const t = threads.get(key);
    if (!t.name && m.name) t.name = m.name;
    t.messages.push(shape(m));
  }
  const customers = [...threads.values()]
    .map((t) => ({ ...t, lastAt: t.messages[t.messages.length - 1]?.at, replies: t.messages.filter((m) => m.direction === 'in').length }))
    .sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt));
  const builder = messages.filter((m) => m.party === 'builder').map(shape).reverse();
  return { customers, builder };
};

// One lead's WhatsApp messages with HomeFeet (oldest first): what we sent
// them and what they replied, including replies saved before the log existed.
const leadThread = async (lead) => {
  const leadId = String(lead._id);
  const messages = await LeadMessage.find({ leadId, party: 'customer' }).sort({ at: 1 }).limit(300).lean();
  const logged = new Set(messages.map((m) => m.messageId).filter(Boolean));
  for (const r of lead.whatsappReplies || []) {
    if (r.messageId && logged.has(r.messageId)) continue;
    messages.push({ direction: 'in', kind: 'reply', text: r.text, at: r.at, messageId: r.messageId });
  }
  // The welcome's delivery report is also kept on the lead (it arrived
  // before reports were copied to the log).
  for (const m of messages) {
    if (m.messageId && m.messageId === lead.whatsappMessageId && lead.whatsappDelivery && m.status === 'sent') {
      m.status = lead.whatsappDelivery;
      m.error = lead.whatsappDeliveryError || '';
    }
  }
  return messages
    .sort((a, b) => new Date(a.at) - new Date(b.at))
    .map((m) => ({ direction: m.direction, kind: m.kind, text: m.text, at: m.at, status: m.status || '', error: m.error || '' }));
};

// { leadId: number of WhatsApp messages } for the lead cards.
const messageCounts = async (leads) => {
  const ids = leads.map((l) => String(l._id));
  const rows = await LeadMessage.aggregate([
    { $match: { leadId: { $in: ids }, party: 'customer' } },
    { $group: { _id: '$leadId', n: { $sum: 1 }, replies: { $sum: { $cond: [{ $eq: ['$direction', 'in'] }, 1, 0] } } } }
  ]);
  const byId = Object.fromEntries(rows.map((r) => [r._id, r]));
  const out = {};
  for (const l of leads) {
    const id = String(l._id);
    const row = byId[id] || { n: 0, replies: 0 };
    // Replies saved on the lead before the log existed are not in the log.
    const extra = Math.max(0, (l.whatsappReplies || []).length - row.replies);
    if (row.n + extra) out[id] = row.n + extra;
  }
  return out;
};

module.exports = { buildConversations, leadThread, messageCounts };
