// Builder teams: who is working (the builder or one of their employees),
// what they may see and change. Without a team the builder does everything
// himself, exactly as before.
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Property = require('../models/Property');
const TeamMember = require('../models/TeamMember');

const ROLES = ['admin', 'sales_manager', 'telecaller', 'site_executive'];
const ROLE_LABEL = { owner: 'Builder', admin: 'Admin', sales_manager: 'Sales Manager', telecaller: 'Telecaller', site_executive: 'Site Executive' };
const ALL_STAGES = ['new', 'contacted', 'site_visit', 'negotiation', 'won', 'lost'];
// Stages each role may move a lead to.
const STAGES_FOR = {
  owner: ALL_STAGES,
  admin: ALL_STAGES,
  sales_manager: ALL_STAGES,
  telecaller: ['new', 'contacted', 'site_visit', 'lost'],
  site_executive: ['site_visit', 'negotiation', 'lost']
};

const canManageTeam = (ws) => ['owner', 'admin'].includes(ws.role);
const canAssign = (ws) => ['owner', 'admin', 'sales_manager'].includes(ws.role);
const seesAll = (ws) => ['owner', 'admin', 'sales_manager'].includes(ws.role);
const canSetStage = (ws, stage) => (STAGES_FOR[ws.role] || []).includes(stage);

const personName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.phone || '';
const cleanPhone = (v) => String(v || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');

const activeMemberByPhone = (phone) => (phone ? TeamMember.findOne({ phone: cleanPhone(phone), active: true }) : null);

// The workspace of a logged-in user:
//   { user, role: 'owner', builder: user }                       - the builder himself
//   { user, role: 'telecaller', builder, member, memberId }      - an employee
const workspaceOf = async (user) => {
  const member = await activeMemberByPhone(user.phone);
  if (member) {
    const builder = await User.findById(member.builderUserId);
    if (builder) {
      if (member.userId !== String(user._id) || !member.lastSeenAt || Date.now() - member.lastSeenAt > 3600 * 1000) {
        member.userId = String(user._id);
        member.lastSeenAt = new Date();
        await member.save().catch(() => {});
      }
      return { user, role: member.role, builder, member, memberId: String(member._id), actorName: member.name || personName(user) };
    }
  }
  return { user, role: 'owner', builder: user, member: null, memberId: '', actorName: personName(user) };
};

// From the request's login token. { status } on failure.
const workspaceFromReq = async (req) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return { status: 401 };
  let decoded;
  try { decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret'); } catch { return { status: 401 }; }
  const user = await User.findById(decoded.id);
  if (!user) return { status: 404 };
  return { ws: await workspaceOf(user) };
};

// The builder's projects this person works on.
const workspaceProperties = async (ws, select = 'projectName locality city marketingSheetUrl marketingSheetSyncedAt marketingSheetLeadCount') => {
  const match = [{ userId: String(ws.builder._id) }];
  if (ws.builder.phone) match.push({ phone: ws.builder.phone });
  let properties = await Property.find({ $or: match }).select(select);
  const only = ws.member?.projectIds || [];
  if (only.length) properties = properties.filter((p) => only.includes(String(p._id)));
  return properties;
};

// Lead (MarketingLead or Interest) visible to this person? Their own leads,
// plus (read-only) leads they handed over.
const canSeeLead = (ws, lead) => seesAll(ws)
  || (ws.memberId && (String(lead.assignedTo || '') === ws.memberId || (lead.pastAssignees || []).includes(ws.memberId)));
// May change it (stage, follow-up, notes)?
const canEditLead = (ws, lead) => seesAll(ws) || (ws.memberId && String(lead.assignedTo || '') === ws.memberId);

// Mongo filter part for the leads this person sees / may change.
const visibilityFilter = (ws) => (seesAll(ws) ? {} : { $or: [{ assignedTo: ws.memberId || '__none__' }, { pastAssignees: ws.memberId || '__none__' }] });
const editFilter = (ws) => (seesAll(ws) ? {} : { assignedTo: ws.memberId || '__none__' });

const logActivity = (lead, ws, text) => {
  lead.activity = [...(lead.activity || []), { at: new Date(), by: ws.actorName, text: String(text).slice(0, 200) }].slice(-50);
};

// Team list for assignment dropdowns: the builder ("owner") + active members.
const assignees = async (ws) => {
  const members = await TeamMember.find({ builderUserId: String(ws.builder._id), active: true }).sort({ role: 1, name: 1 }).lean();
  return [
    { id: 'owner', name: `${personName(ws.builder)} (Builder)`, role: 'owner', projectIds: [] },
    ...members.map((m) => ({ id: String(m._id), name: m.name, role: m.role, projectIds: m.projectIds || [] }))
  ];
};

// Who "assignTo" means, or an error message.
const resolveAssignee = async (ws, assignTo) => {
  if (!assignTo) return { id: '', name: '' };
  if (assignTo === 'owner') return { id: 'owner', name: personName(ws.builder) };
  const m = await TeamMember.findOne({ _id: assignTo, builderUserId: String(ws.builder._id), active: true }).catch(() => null);
  return m ? { id: String(m._id), name: m.name, role: m.role, projectIds: m.projectIds || [] } : { error: 'Team member not found' };
};

const publicWorkspace = (ws) => ({
  role: ws.role,
  roleLabel: ROLE_LABEL[ws.role],
  memberId: ws.memberId,
  name: ws.actorName,
  builderName: ws.builder.builderCompanyName || personName(ws.builder),
  isTeamMember: ws.role !== 'owner',
  canManageTeam: canManageTeam(ws),
  canAssign: canAssign(ws),
  seesAll: seesAll(ws),
  stages: STAGES_FOR[ws.role]
});

module.exports = {
  ROLES, ROLE_LABEL, STAGES_FOR, canManageTeam, canAssign, seesAll, canSetStage, cleanPhone, personName,
  activeMemberByPhone, workspaceOf, workspaceFromReq, workspaceProperties, canSeeLead, canEditLead, visibilityFilter, editFilter,
  logActivity, assignees, resolveAssignee, publicWorkspace
};
