// Builder team automation:
//  - Round-robin: new Marketing Leads are shared out among the project's
//    telecallers (whoever got one longest ago gets the next).
//  - Auto hand-over: a lead moved to Site Visit goes to the project's Site
//    Executive; the telecaller keeps read-only access (pastAssignees).
const Property = require('../models/Property');
const User = require('../models/User');
const TeamMember = require('../models/TeamMember');
const TeamSettings = require('../models/TeamSettings');
const MarketingLead = require('../models/MarketingLead');
const { ROLE_LABEL } = require('./team');

const AUTO = 'Auto';

const ensureSettings = (builderUserId) => TeamSettings.findOneAndUpdate(
  { builderUserId: String(builderUserId) },
  { $setOnInsert: { builderUserId: String(builderUserId), roundRobinSince: new Date() } },
  { upsert: true, new: true }
);

const getSettings = (builderUserId) => TeamSettings.findOne({ builderUserId: String(builderUserId) });

// The builder who owns a project.
const builderIdOfProperty = async (propertyId) => {
  const p = await Property.findById(propertyId).select('userId phone').lean().catch(() => null);
  if (!p) return '';
  if (p.userId) return String(p.userId);
  const u = p.phone ? await User.findOne({ phone: p.phone }).select('_id').lean() : null;
  return u ? String(u._id) : '';
};

// Next person of this role for the project (null = nobody). propertyId null
// (Direct Leads) = only people who work on all projects.
const pickNext = async (builderUserId, role, propertyId) => {
  const projectMatch = propertyId
    ? { $or: [{ projectIds: { $size: 0 } }, { projectIds: String(propertyId) }] }
    : { projectIds: { $size: 0 } };
  const next = await TeamMember.find({ builderUserId: String(builderUserId), role, active: true, ...projectMatch })
    .sort({ lastAutoAssignedAt: 1, createdAt: 1 }).limit(1);
  if (!next.length) return null;
  await TeamMember.updateOne({ _id: next[0]._id }, { $set: { lastAutoAssignedAt: new Date() } });
  return next[0];
};

const activity = (text) => ({ at: new Date(), by: AUTO, text });

// Share this project's new, unassigned leads among its telecallers.
const autoAssignNewLeads = async (propertyId) => {
  const builderUserId = await builderIdOfProperty(propertyId);
  if (!builderUserId) return 0;
  const settings = await getSettings(builderUserId);
  if (!settings?.roundRobin) return 0;
  const leads = await MarketingLead.find({
    propertyId: String(propertyId), assignedTo: '', crmStage: 'new', createdAt: { $gte: settings.roundRobinSince }
  }).sort({ createdAt: 1 }).limit(500);
  let done = 0;
  for (const lead of leads) {
    const member = await pickNext(builderUserId, 'telecaller', propertyId);
    if (!member) break; // no telecaller for this project
    const res = await MarketingLead.updateOne(
      { _id: lead._id, assignedTo: '' }, // not assigned by hand meanwhile
      { $set: { assignedTo: String(member._id), assignedToName: member.name, assignedAt: new Date(), assignedBy: 'Auto (round-robin)' },
        $push: { activity: { $each: [activity(`Assigned to ${member.name} (round-robin)`)], $slice: -50 } } }
    );
    done += res.modifiedCount || 0;
  }
  return done;
};

// Give one unassigned lead (any stage) to the project's next telecaller,
// e.g. after an AI call. Returns the telecaller's name or ''.
const assignToTelecaller = async (leadId, propertyId, why = 'round-robin') => {
  const builderUserId = await builderIdOfProperty(propertyId);
  if (!builderUserId) return '';
  const settings = await getSettings(builderUserId);
  if (!settings?.roundRobin) return '';
  const member = await pickNext(builderUserId, 'telecaller', propertyId);
  if (!member) return '';
  const res = await MarketingLead.updateOne(
    { _id: leadId, assignedTo: '' },
    { $set: { assignedTo: String(member._id), assignedToName: member.name, assignedAt: new Date(), assignedBy: `Auto (${why})` },
      $push: { activity: { $each: [activity(`Assigned to ${member.name} (${why})`)], $slice: -50 } } }
  );
  return res.modifiedCount ? member.name : '';
};

// Every project of a builder (e.g. a telecaller just joined).
const autoAssignForBuilder = async (builderUserId) => {
  const builder = await User.findById(builderUserId).select('phone').lean().catch(() => null);
  const match = [{ userId: String(builderUserId) }];
  if (builder?.phone) match.push({ phone: builder.phone });
  const props = await Property.find({ $or: match }).select('_id').lean();
  let n = 0;
  for (const p of props) n += await autoAssignNewLeads(p._id);
  return n;
};

// A lead (MarketingLead or Interest document) was just moved to Site Visit:
// give it to a Site Executive. Returns the new assignee's name or ''.
const handOverToSiteExecutive = async (lead, builderUserId, propertyId) => {
  const settings = await getSettings(builderUserId);
  if (!settings?.autoHandover) return '';
  const current = lead.assignedTo && lead.assignedTo !== 'owner'
    ? await TeamMember.findById(lead.assignedTo).select('role').lean().catch(() => null)
    : null;
  if (current?.role === 'site_executive') return ''; // already with a site executive
  const exec = await pickNext(builderUserId, 'site_executive', propertyId);
  if (!exec) return '';
  if (lead.assignedTo && lead.assignedTo !== 'owner') {
    lead.pastAssignees = Array.from(new Set([...(lead.pastAssignees || []), lead.assignedTo]));
  }
  lead.assignedTo = String(exec._id);
  lead.assignedToName = exec.name;
  lead.assignedAt = new Date();
  lead.assignedBy = 'Auto (site visit)';
  lead.activity = [...(lead.activity || []), activity(`Handed over to ${exec.name} (${ROLE_LABEL.site_executive})`)].slice(-50);
  return exec.name;
};

module.exports = { ensureSettings, getSettings, autoAssignNewLeads, assignToTelecaller, autoAssignForBuilder, handOverToSiteExecutive, builderIdOfProperty };
