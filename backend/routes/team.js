// Builder teams: the builder (or a team Admin) adds employees with a role;
// they log in with their own mobile number and work the leads assigned to them.
const express = require('express');
const mongoose = require('mongoose');
const TeamMember = require('../models/TeamMember');
const MarketingLead = require('../models/MarketingLead');
const Interest = require('../models/Interest');
const Property = require('../models/Property');
const team = require('../lib/team');
const teamFlow = require('../lib/teamFlow');

const router = express.Router();

const withWorkspace = (fn) => async (req, res) => {
  try {
    const { status, ws } = await team.workspaceFromReq(req);
    if (status) return res.status(status).json({ error: status === 401 ? 'Please log in' : 'User not found' });
    await fn(req, res, ws);
  } catch (err) {
    if (!err.status) console.error('[team]', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong' });
  }
};
const httpError = (message, status = 400) => Object.assign(new Error(message), { status });

// GET /api/my-workspace - who am I working as (builder or team member).
router.get('/my-workspace', withWorkspace(async (_req, res, ws) => {
  res.json({ workspace: team.publicWorkspace(ws) });
}));

const memberJson = (m) => ({
  id: String(m._id), name: m.name, phone: m.phone, role: m.role, roleLabel: team.ROLE_LABEL[m.role],
  projectIds: m.projectIds || [], active: m.active, joined: Boolean(m.userId), lastSeenAt: m.lastSeenAt, createdAt: m.createdAt
});

// GET /api/my-team - members, the builder's projects, and each person's lead counts.
router.get('/my-team', withWorkspace(async (_req, res, ws) => {
  if (!team.seesAll(ws)) throw httpError('Only the builder, admin or sales manager can see the team', 403);
  const builderId = String(ws.builder._id);
  const settings = await teamFlow.ensureSettings(builderId);
  const members = await TeamMember.find({ builderUserId: builderId, active: true }).sort({ role: 1, name: 1 });
  const properties = await team.workspaceProperties({ ...ws, member: null }, 'projectName locality');
  const propertyIds = properties.map((p) => String(p._id));
  // Per assignee: leads by stage, and follow-ups due (Marketing + Direct Leads).
  const now = new Date();
  const agg = async (Model, match) => Model.aggregate([
    { $match: match },
    { $group: { _id: { a: '$assignedTo', s: '$crmStage' }, n: { $sum: 1 }, due: { $sum: { $cond: [{ $and: [{ $ne: ['$nextFollowUpAt', null] }, { $lte: ['$nextFollowUpAt', now] }] }, 1, 0] } } } }
  ]);
  const rows = [
    ...await agg(MarketingLead, { propertyId: { $in: propertyIds } }),
    ...await agg(Interest, { userId: builderId })
  ];
  const stats = {};
  for (const r of rows) {
    const key = r._id.a || '';
    const s = stats[key] || (stats[key] = { total: 0, due: 0, byStage: {} });
    s.total += r.n;
    s.due += r.due;
    s.byStage[r._id.s || 'new'] = (s.byStage[r._id.s || 'new'] || 0) + r.n;
  }
  res.json({
    workspace: team.publicWorkspace(ws),
    builder: { id: 'owner', name: team.personName(ws.builder), phone: ws.builder.phone },
    members: members.map(memberJson),
    projects: properties.map((p) => ({ id: String(p._id), name: p.projectName || 'Untitled Project', locality: p.locality || '' })),
    stats,
    settings: { roundRobin: settings.roundRobin, roundRobinSince: settings.roundRobinSince, autoHandover: settings.autoHandover },
    roles: team.ROLES.map((r) => ({ value: r, label: team.ROLE_LABEL[r] }))
  });
}));

// PATCH /api/my-team-settings  { roundRobin?, autoHandover? }
router.patch('/my-team-settings', withWorkspace(async (req, res, ws) => {
  if (!team.canManageTeam(ws)) throw httpError('Only the builder or a team admin can change this', 403);
  const settings = await teamFlow.ensureSettings(ws.builder._id);
  if (req.body?.roundRobin !== undefined) {
    const on = Boolean(req.body.roundRobin);
    if (on && !settings.roundRobin) settings.roundRobinSince = new Date(); // only leads from now on
    settings.roundRobin = on;
  }
  if (req.body?.autoHandover !== undefined) settings.autoHandover = Boolean(req.body.autoHandover);
  await settings.save();
  res.json({ settings: { roundRobin: settings.roundRobin, roundRobinSince: settings.roundRobinSince, autoHandover: settings.autoHandover } });
}));

const readMemberBody = async (ws, body, existing) => {
  const name = String(body.name ?? existing?.name ?? '').trim().slice(0, 80);
  if (!name) throw httpError('Enter the name');
  const role = String(body.role ?? existing?.role ?? '');
  if (!team.ROLES.includes(role)) throw httpError('Choose a role');
  const ownProjects = (await team.workspaceProperties({ ...ws, member: null }, '_id')).map((p) => String(p._id));
  const projectIds = (Array.isArray(body.projectIds) ? body.projectIds : existing?.projectIds || [])
    .map(String).filter((id) => ownProjects.includes(id));
  return { name, role, projectIds };
};

// POST /api/my-team  { name, phone, role, projectIds }
router.post('/my-team', withWorkspace(async (req, res, ws) => {
  if (!team.canManageTeam(ws)) throw httpError('Only the builder or a team admin can add members', 403);
  const fields = await readMemberBody(ws, req.body || {});
  const phone = team.cleanPhone(req.body?.phone);
  if (!/^\d{10}$/.test(phone)) throw httpError('Enter a 10-digit mobile number');
  if (phone === team.cleanPhone(ws.builder.phone)) throw httpError('This is the builder\'s own number');
  const taken = await TeamMember.findOne({ phone, active: true });
  if (taken) {
    throw httpError(String(taken.builderUserId) === String(ws.builder._id)
      ? 'This number is already in your team'
      : 'This number already works in another builder\'s team on HomeFeet');
  }
  // Someone who lists their own projects cannot be an employee (they would lose their own leads view).
  if (await Property.exists({ phone })) throw httpError('This number has its own projects on HomeFeet, so it cannot be added as an employee');
  const member = await TeamMember.create({ ...fields, phone, builderUserId: String(ws.builder._id), addedBy: ws.actorName });
  await teamFlow.ensureSettings(ws.builder._id);
  // A new telecaller picks up new leads that were waiting with nobody.
  const autoAssigned = member.role === 'telecaller' ? await teamFlow.autoAssignForBuilder(ws.builder._id).catch(() => 0) : 0;
  res.status(201).json({ member: memberJson(member), autoAssigned });
}));

// PATCH /api/my-team/:id  { name?, role?, projectIds? }
router.patch('/my-team/:id', withWorkspace(async (req, res, ws) => {
  if (!team.canManageTeam(ws)) throw httpError('Only the builder or a team admin can change members', 403);
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) throw httpError('Member not found', 404);
  const member = await TeamMember.findOne({ _id: req.params.id, builderUserId: String(ws.builder._id), active: true });
  if (!member) throw httpError('Member not found', 404);
  if (ws.memberId === String(member._id) && req.body?.role && req.body.role !== member.role) throw httpError('You cannot change your own role');
  Object.assign(member, await readMemberBody(ws, req.body || {}, member));
  await member.save();
  res.json({ member: memberJson(member) });
}));

// DELETE /api/my-team/:id - remove; their leads go back to "not assigned".
router.delete('/my-team/:id', withWorkspace(async (req, res, ws) => {
  if (!team.canManageTeam(ws)) throw httpError('Only the builder or a team admin can remove members', 403);
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) throw httpError('Member not found', 404);
  const member = await TeamMember.findOne({ _id: req.params.id, builderUserId: String(ws.builder._id), active: true });
  if (!member) throw httpError('Member not found', 404);
  if (ws.memberId === String(member._id)) throw httpError('You cannot remove yourself');
  member.active = false;
  await member.save();
  const entry = { at: new Date(), by: ws.actorName, text: `Unassigned (${member.name} removed from team)` };
  const unassign = { $set: { assignedTo: '', assignedToName: '', assignedAt: null }, $push: { activity: entry } };
  const [m, d] = await Promise.all([
    MarketingLead.updateMany({ assignedTo: String(member._id) }, unassign),
    Interest.updateMany({ assignedTo: String(member._id) }, unassign)
  ]);
  res.json({ success: true, unassigned: (m.modifiedCount || 0) + (d.modifiedCount || 0) });
}));

module.exports = router;
