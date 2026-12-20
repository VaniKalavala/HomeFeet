import React, { useMemo, useState } from 'react';
import { BellRing, CalendarDays, ChevronDown, Handshake, Mail, MapPinned, MessageCircle, MessageSquareText, Pencil, Phone, PhoneCall, Search, Sparkles, StickyNote, ThumbsDown, Trash2, Trophy, Users } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { LeadWhatsAppThread } from './WhatsAppConversations';
import { AiCallBadge, LeadAiCalls, type AiCallingInfo, type LeadAiCall } from './AiCalling';

// Same pipeline stages as the builder "Direct Leads" CRM.
const CRM_STAGES: { value: string; label: string }[] = [
  { value: 'new', label: 'New Lead' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'site_visit', label: 'Site Visit' },
  { value: 'negotiation', label: 'Negotiation' },
  { value: 'won', label: 'Deal Closed' },
  { value: 'lost', label: 'Not Interested' }
];

const CRM_STAGE_STYLES: Record<string, string> = {
  new: 'border-slate-300 bg-slate-100 text-slate-700',
  contacted: 'border-sky-300 bg-sky-100 text-sky-700',
  site_visit: 'border-amber-300 bg-amber-100 text-amber-700',
  negotiation: 'border-purple-300 bg-purple-100 text-purple-700',
  won: 'border-green-300 bg-green-100 text-green-700',
  lost: 'border-red-300 bg-red-100 text-red-700'
};

// Colour cards on top of Marketing Leads: one per stage (click = filter).
const STAGE_CARDS: { key: string; label: string; icon: React.ElementType; cls: string }[] = [
  { key: 'all', label: 'All Leads', icon: Users, cls: 'from-slate-600 to-slate-800' },
  { key: 'new', label: 'Fresh Leads', icon: Sparkles, cls: 'from-pink-500 to-rose-500' },
  { key: 'contacted', label: 'Contacted', icon: PhoneCall, cls: 'from-amber-400 to-orange-500' },
  { key: 'due', label: 'Follow-ups Due', icon: BellRing, cls: 'from-sky-500 to-blue-600' },
  { key: 'site_visit', label: 'Site Visit', icon: MapPinned, cls: 'from-fuchsia-500 to-purple-600' },
  { key: 'negotiation', label: 'Negotiation', icon: Handshake, cls: 'from-violet-500 to-indigo-600' },
  { key: 'won', label: 'Deal Closed', icon: Trophy, cls: 'from-emerald-500 to-green-600' },
  { key: 'lost', label: 'Not Interested', icon: ThumbsDown, cls: 'from-slate-400 to-slate-500' }
];

const isFollowUpDue = (lead: MarketingLead) =>
  Boolean(lead.nextFollowUpAt) && new Date(lead.nextFollowUpAt!) <= new Date();

// <input type="date"> value (YYYY-MM-DD, IST) for a stored follow-up.
const toDateInput = (value?: string | null) => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
};

export interface MarketingProject {
  propertyId: string;
  projectName: string;
  locality?: string;
  city?: string;
  sheetUrl?: string;
  syncedAt?: string | null;
  leadCount?: number;
  error?: string;
  tabs?: { gid: string; name: string; leadCount: number; skipped?: string }[];
  autoWhatsApp?: boolean;
  shareText?: string;   // project details for the first "Chat on WhatsApp" message
  autoWhatsAppSince?: string | null;
  autoWhatsAppLastRunAt?: string | null;
  autoWhatsAppLastResult?: string;
}

// Meta's delivery report, shown instead of "sent" once it arrives.
const WHATSAPP_DELIVERY: Record<string, { label: string; cls: string }> = {
  sent: { label: 'WhatsApp sent ✓', cls: 'bg-green-100 text-green-800' },
  delivered: { label: 'WhatsApp delivered ✓✓', cls: 'bg-green-100 text-green-800' },
  read: { label: 'WhatsApp read ✓✓', cls: 'bg-sky-100 text-sky-800' },
  failed: { label: 'WhatsApp not delivered', cls: 'bg-red-100 text-red-700' }
};

const WHATSAPP_STATUS: Record<string, { label: string; cls: string }> = {
  sent: { label: 'WhatsApp sent', cls: 'bg-green-100 text-green-800' },
  sending: { label: 'WhatsApp sending', cls: 'bg-slate-100 text-slate-600' },
  failed: { label: 'WhatsApp failed', cls: 'bg-red-100 text-red-700' },
  skipped: { label: 'WhatsApp skipped', cls: 'bg-slate-100 text-slate-600' }
};

export interface MarketingLead {
  _id: string;
  source?: string;       // sheet | meta_ads | google_ads | manual (added by hand in Direct Leads)
  leadSource?: string;
  addedBy?: string;
  propertyId: string;
  leadAt?: string | null;
  name?: string;
  phone?: string;
  email?: string;
  feedback?: string;
  answers?: { label: string; value: string }[];
  isRepeated?: boolean;
  repeatCount?: number;
  enquiryDates?: string[];
  campaigns?: string[];
  whatsappStatus?: string;
  whatsappSentAt?: string | null;
  whatsappError?: string;
  whatsappDelivery?: string;
  whatsappDeliveryError?: string;
  whatsappDeliveryCode?: string;
  whatsappDeliveryAt?: string | null;
  whatsappRetryCount?: number;
  whatsappRetryAt?: string | null;
  sheetSyncStatus?: string;
  sheetSyncMessage?: string;
  whatsappReplies?: { text: string; at?: string; messageId?: string }[];
  replyAlertStatus?: string;
  replyAlertError?: string;
  followUpReminderStatus?: string;
  followUpReminderError?: string;
  followUpReminderAt?: string | null;
  crmStage?: string;
  nextFollowUpAt?: string | null;
  visitAt?: string | null;
  whatsappMessageCount?: number;
  whatsappChatStartedAt?: string | null;
  whatsappChatStartedBy?: string;
  notes?: { _id?: string; text: string; createdAt: string; createdBy?: string; editedAt?: string | null }[];
  assignedTo?: string;
  assignedToName?: string;
  assignedAt?: string | null;
  pastAssignees?: string[];
  activity?: { at?: string; by?: string; text?: string }[];
  aiCall?: LeadAiCall;
}

// Who is working: the builder, or one of the builder's team members.
export interface Workspace {
  role: string; roleLabel: string; memberId: string; name: string; builderName: string;
  isTeamMember: boolean; canManageTeam: boolean; canAssign: boolean; seesAll: boolean; stages: string[];
}
export interface Assignee { id: string; name: string; role: string; projectIds: string[] }
export const ROLE_SHORT: Record<string, string> = {
  owner: 'Builder', admin: 'Admin', sales_manager: 'Sales Manager', telecaller: 'Telecaller', site_executive: 'Site Executive'
};

const shortDate = (value: string) =>
  new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' });

// "Chat on WhatsApp": wa.me link that opens the builder's / team member's own
// WhatsApp on this customer, with a first message ready to send.
// Phone / tablet: wa.me opens the WhatsApp app. Computer: the user picks
//  - 'web': WhatsApp Web in a new tab (WhatsApp Web's security policy -
//    Cross-Origin-Opener-Policy - stops any site from reusing its tab), or
//  - 'app': the installed WhatsApp Desktop app (whatsapp:// link), which
//    switches to the customer in the same window every time.
const IS_MOBILE = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
type WaMode = 'web' | 'app';
const WA_MODE_KEY = 'whatsappOpenIn';
const waLink = (number: string, text: string, mode: WaMode) => {
  const t = encodeURIComponent(text);
  if (IS_MOBILE) return `https://wa.me/${number}?text=${t}`;
  return mode === 'app' ? `whatsapp://send?phone=${number}&text=${t}` : `https://web.whatsapp.com/send?phone=${number}&text=${t}`;
};
const waNumber = (phone: string) => {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d.length >= 11 ? d : '';
};
// Sir / Madam from the customer's name (title first: Mr / Sri / Mrs / Smt;
// then common first names and endings). Not sure -> "Sir/Madam". The message
// opens in WhatsApp, so the sender can still change it before sending.
const FEMALE = new Set('lakshmi laxmi padma sravani sravanthi swathi swati swapna divya priya kavya anusha anitha anita sunitha suneetha sunita kavitha kavita lalitha sujatha radha rani sita seetha geetha gita geeta rekha latha madhavi sireesha sirisha haritha bhavani bhavana deepika deepthi deepti keerthi keerthana mounika monika pooja puja ramya rajani rajitha revathi roja sandhya sangeetha saritha shanthi shanti shilpa sowmya soumya spandana srilatha sudha supriya sushma usha vani vasavi vijayalakshmi vineetha aruna archana aishwarya asha durga gayathri gayatri hema hemalatha indira jyothi jyoti kalpana kamala komala lavanya mamatha mamta manjula meena meenakshi nandini neha nirmala padmaja parvathi preethi preeti priyanka rachana sneha sangeeta savitha savita shobha shoba sumathi sumati suma swarna tejaswini tulasi uma vandana varalakshmi veena yamini'.split(' '));
const MALE = new Set('suresh ramesh mahesh mallesh rajesh naresh ganesh venkatesh srinivas srinivasa ravi praveen naveen sandeep pradeep kumar raju ashok anil sunil vijay ajay sanjay rahul rohit arjun krishna siva shiva hari murali mohan prasad gopal nagesh raghu ramu satish sathish sridhar srikanth sudheer sudhakar venu vamsi vinod narsimha narasimha anjaneyulu balaraju chandra chandu david john joseph rakesh mukesh umesh yogesh dinesh harish girish manish nitin sachin sai teja tarun varun karthik kartik prakash raghavendra rajendra ramana ravinder sekhar shekar sreenivas subbarao suman surya vikram vivek yadagiri'.split(' '));
const salutation = (name: string) => {
  const words = String(name || '').toLowerCase().replace(/[^a-z\s.]/g, ' ').split(/[\s.]+/).filter(Boolean);
  if (!words.length) return 'Sir/Madam';
  if (['mrs', 'ms', 'miss', 'smt', 'kumari', 'madam'].includes(words[0])) return 'Madam';
  if (['mr', 'sri', 'shri', 'sir'].includes(words[0])) return 'Sir';
  if (words.some((w) => ['devi', 'kumari', 'bai', 'begum', 'bee'].includes(w))) return 'Madam';
  const first = words[0];
  if (FEMALE.has(first) || /(latha|lakshmi|laxmi|priya|rani|vathi|devi)$/.test(first)) return 'Madam';
  if (MALE.has(first) || /(esh|ish|raj|kumar|reddy|rao|naidu|babu|aiah|ayya|ulu|appa)$/.test(first)) return 'Sir';
  return 'Sir/Madam';
};
const titleCase = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
// Later chats: "Good morning / afternoon / evening" (India time) and a line
// that fits where the lead is - visit booked (today / tomorrow / date), visit
// done, follow-up date, negotiation - asking when they plan to visit the site.
const WA_TZ = 'Asia/Kolkata';
const istDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: WA_TZ }); // YYYY-MM-DD
const niceDay = (d: Date) => d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: WA_TZ });
const dayGap = (d: Date, now: Date) => Math.round((Date.parse(istDay(d)) - Date.parse(istDay(now))) / 86400000);
const followUpMessage = (lead: MarketingLead, first: string, from: string, projectName: string, now = new Date()) => {
  const hour = Number(now.toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: WA_TZ }));
  const part = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const who = `${first ? `${titleCase(first)} ` : ''}${salutation(lead.name || '')}`;
  const intro = `${part} ${who}, this is ${from || 'the sales team'}${projectName && projectName !== from ? (from.includes(' from ') ? `, ${projectName}` : ` from ${projectName}`) : ''}.`;
  const proj = projectName || 'the project';
  const stage = lead.crmStage || 'new';
  const visit = lead.visitAt ? new Date(lead.visitAt) : null;
  const follow = lead.nextFollowUpAt ? new Date(lead.nextFollowUpAt) : null;
  let line: string;
  if (stage === 'won') line = `Thank you for choosing ${proj}. Please let me know if you need anything at all.`;
  else if (stage === 'lost') line = `Hope you are doing well. If you are still looking for a home, I would be happy to share the latest offers at ${proj}.`;
  else if (visit && !Number.isNaN(visit.getTime())) {
    const gap = dayGap(visit, now);
    if (gap === 0) line = `Looking forward to seeing you at ${proj} today. Please let me know what time you will reach, and I will be there to show you around.`;
    else if (gap === 1) line = `Just a reminder about your site visit to ${proj} tomorrow (${niceDay(visit)}). What time suits you, so I can be there to show you around?`;
    else if (gap > 1) line = `Your site visit to ${proj} is planned for ${niceDay(visit)}. Is that still good for you, and what time would suit you?`;
    else line = `Thank you for visiting ${proj}. How did you like it? Happy to answer any questions about the flats, price or payment plans.`;
  } else if (stage === 'negotiation') line = `Just checking in about ${proj}. Have you had a chance to think it over? Happy to help with any questions on price or payment plans.`;
  else if (follow && !Number.isNaN(follow.getTime()) && dayGap(follow, now) > 0) {
    line = `Following up on your enquiry about ${proj}. When are you planning to visit the site? Would ${niceDay(follow)} work for you?`;
  } else line = `Following up on your enquiry about ${proj}. When are you planning to visit the site? I can book a convenient time for you this week.`;
  return `${intro}\n\n${line}`;
};

// First chat: greeting + project details. Chat already started: greeting only
// (the sender carries on the conversation).
const waMessage = (lead: MarketingLead, project: MarketingProject | undefined, workspace?: Workspace | null) => {
  const first = String(lead.name || '').trim().split(/\s+/).find((w) => !/^(mr|mrs|ms|miss|smt|sri|shri|dr)\.?$/i.test(w)) || '';
  const greet = `Hello ${first ? `${titleCase(first)} ` : ''}${salutation(lead.name || '')}`;
  const me = String(workspace?.name || '').trim();
  const company = String(workspace?.builderName || '').trim();
  const projectName = project?.projectName || '';
  const meOk = me && !/^[\d+\s-]+$/.test(me) ? me : '';
  const from = [meOk, company && company !== meOk ? company : ''].filter(Boolean).join(' from ');
  const started = Boolean(lead.whatsappChatStartedAt)
    || (lead.activity || []).some((a) => String(a.text || '').startsWith('Opened WhatsApp chat with the customer'));
  if (started) return followUpMessage(lead, first, from, projectName);
  const unit = (lead.answers || []).find((a) => /config|bhk|unit|flat|type/i.test(a.label) && /\d/.test(a.value))?.value || '';
  return [
    `${greet},${from ? ` this is ${from}.` : ''}`,
    `Thank you for your enquiry${projectName ? ` about ${projectName}` : ''}${unit ? ` (${unit})` : ''}.${project?.shareText ? ' Here are the project details:' : ''}`,
    project?.shareText ? `\n${project.shareText}\n` : '',
    'When would be a good time to talk, or would you like to visit the site?'
  ].filter(Boolean).join('\n');
};

interface Props {
  projects: MarketingProject[];
  leads: MarketingLead[];
  loading: boolean;
  projectFilter: string;
  onProjectFilterChange: (propertyId: string) => void;
  onLeadUpdated: (lead: MarketingLead) => void;
  workspace?: Workspace | null;
  assignees?: Assignee[];
  onLeadsUpdated?: (leads: MarketingLead[]) => void;
  aiCalling?: AiCallingInfo | null;
}

const IST = 'Asia/Kolkata';

// YYYY-MM-DD in IST, so a lead at 00:30 IST lands on the right day.
const dayKey = (value?: string | null) => {
  if (!value) return 'undated';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'undated';
  return d.toLocaleDateString('en-CA', { timeZone: IST });
};

const dayLabel = (key: string) => {
  if (key === 'undated') return 'No date';
  const today = dayKey(new Date().toISOString());
  const yesterday = dayKey(new Date(Date.now() - 86400000).toISOString());
  const pretty = new Date(`${key}T12:00:00+05:30`).toLocaleDateString('en-IN', {
    weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: IST
  });
  if (key === today) return `Today · ${pretty}`;
  if (key === yesterday) return `Yesterday · ${pretty}`;
  return pretty;
};

const timeLabel = (value?: string | null) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST });
};

const MarketingLeadsPanel: React.FC<Props> = ({
  projects, leads, loading, projectFilter, onProjectFilterChange, onLeadUpdated, workspace, assignees = [], onLeadsUpdated, aiCalling
}) => {
  const [openAiId, setOpenAiId] = useState('');
  const canAssign = Boolean(workspace?.canAssign);
  const myId = workspace?.isTeamMember ? workspace.memberId : 'owner';
  const [assigneeFilter, setAssigneeFilter] = useState('all');
  const [myTasks, setMyTasks] = useState(false);
  const [waMode, setWaMode] = useState<WaMode>(() => (localStorage.getItem(WA_MODE_KEY) === 'app' ? 'app' : 'web'));
  const changeWaMode = (m: WaMode) => { setWaMode(m); localStorage.setItem(WA_MODE_KEY, m); };
  // App mode: when the WhatsApp app opens, the browser loses focus. If that
  // has not happened 2.5 s after the tap, the app is probably not installed
  // (or the browser's "Open WhatsApp?" prompt was not accepted): offer
  // WhatsApp Web for this chat.
  const [waHint, setWaHint] = useState<{ webUrl: string; name: string } | null>(null);
  const watchAppOpened = (webUrl: string, name: string) => {
    setWaHint(null);
    let opened = false;
    const mark = () => { opened = true; };
    const onVis = () => { if (document.hidden) opened = true; };
    window.addEventListener('blur', mark, { once: true });
    document.addEventListener('visibilitychange', onVis);
    window.setTimeout(() => {
      window.removeEventListener('blur', mark);
      document.removeEventListener('visibilitychange', onVis);
      if (!opened && document.hasFocus()) setWaHint({ webUrl, name });
    }, 2500);
  };
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkTo, setBulkTo] = useState('');
  const [assigning, setAssigning] = useState(false);
  // A lead I handed over (e.g. to the Site Executive): view only.
  const isReadOnly = (lead: MarketingLead) => Boolean(workspace && !workspace.seesAll && lead.assignedTo !== myId);
  // Notes: my own, or any for builder / admin / sales manager.
  const mayChangeNote = (lead: MarketingLead, createdBy?: string) => !isReadOnly(lead) && (!workspace || workspace.seesAll || createdBy === workspace.name);
  // Note in the lead's history that WhatsApp was opened (the chat itself is on the phone).
  const logWhatsAppOpened = (lead: MarketingLead) => {
    const token = localStorage.getItem('token');
    fetch(`${API_BASE}/my-marketing-leads/lead/${lead._id}/whatsapp-opened`, { method: 'POST', keepalive: true, headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json().catch(() => ({})))
      .then((d) => {
        // Next tap: chat already started, so no project details again.
        const first = !lead.whatsappChatStartedAt;
        const activity = d?.logged
          ? [...(lead.activity || []), { at: new Date().toISOString(), by: workspace?.name || '', text: first ? 'Opened WhatsApp chat with the customer (project details shared)' : 'Opened WhatsApp chat with the customer' }]
          : lead.activity;
        onLeadUpdated({ ...lead, activity, whatsappChatStartedAt: d?.startedAt || lead.whatsappChatStartedAt || new Date().toISOString(), whatsappChatStartedBy: d?.startedBy || lead.whatsappChatStartedBy });
      })
      .catch(() => { /* logging only */ });
  };
  const assigneesFor = (lead: MarketingLead) => assignees.filter((a) => !a.projectIds.length || a.projectIds.includes(lead.propertyId));
  const assign = async (leadIds: string[], assignTo: string) => {
    if (!leadIds.length) return;
    setAssigning(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE}/my-marketing-leads/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ leadIds, assignTo })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to assign');
      if (onLeadsUpdated) onLeadsUpdated(data.leads || []);
      else (data.leads || []).forEach(onLeadUpdated);
      if (data.skipped?.length) alert(`Not assigned (person does not work on that project): ${data.skipped.join(', ')}`);
      setSelected(new Set());
    } catch (err: any) {
      alert(err.message || 'Failed to assign');
    } finally {
      setAssigning(false);
    }
  };
  const [campaignFilter, setCampaignFilter] = useState('all');
  const campaignOptions = useMemo(
    () => Array.from(new Set(leads.flatMap((l) => l.campaigns || []))).sort(),
    [leads]
  );
  const [stageFilter, setStageFilter] = useState('all');
  const [dueOnly, setDueOnly] = useState(false);
  // phones: the stage cards can be minimized to a slim row (remembered on this device)
  const [stagesOpen, setStagesOpen] = useState(() => localStorage.getItem('mlStagesOpen') === '1');
  const toggleStages = () => setStagesOpen((o) => { localStorage.setItem('mlStagesOpen', o ? '0' : '1'); return !o; });
  const [savingId, setSavingId] = useState('');
  const [openNotesId, setOpenNotesId] = useState('');
  const [openChatId, setOpenChatId] = useState('');
  const [noteDraft, setNoteDraft] = useState<Record<string, string>>({});

  const [editingNote, setEditingNote] = useState<{ leadId: string; noteId: string; text: string } | null>(null);

  const saveLead = async (id: string, path: string, body?: object, method?: 'PATCH' | 'POST' | 'DELETE') => {
    setSavingId(id);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE}/my-marketing-leads/lead/${id}/${path}`, {
        method: method || (path === 'crm' ? 'PATCH' : 'POST'),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: body ? JSON.stringify(body) : undefined
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to update lead');
      onLeadUpdated(data.lead);
      return true;
    } catch (err: any) {
      alert(err.message || 'Failed to update lead');
      return false;
    } finally {
      setSavingId('');
    }
  };

  const addNote = async (id: string) => {
    const text = (noteDraft[id] || '').trim();
    if (!text) return;
    if (await saveLead(id, 'notes', { text })) setNoteDraft((prev) => ({ ...prev, [id]: '' }));
  };

  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [repeatedOnly, setRepeatedOnly] = useState(false);

  const projectName = useMemo(
    () => Object.fromEntries(projects.map((p) => [p.propertyId, p.projectName])),
    [projects]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((lead) => {
      if (projectFilter !== 'all' && lead.propertyId !== projectFilter) return false;
      if (repeatedOnly && !lead.isRepeated) return false;
      if (stageFilter !== 'all' && (lead.crmStage || 'new') !== stageFilter) return false;
      if (dueOnly && !isFollowUpDue(lead)) return false;
      if (assigneeFilter === 'me' && (lead.assignedTo || '') !== myId) return false;
      if (assigneeFilter === 'none' && lead.assignedTo) return false;
      if (!['all', 'me', 'none'].includes(assigneeFilter) && lead.assignedTo !== assigneeFilter) return false;
      // My Tasks: my leads that are new or whose follow-up has come.
      if (myTasks && (lead.assignedTo !== myId || !(isFollowUpDue(lead) || (lead.crmStage || 'new') === 'new'))) return false;
      if (campaignFilter !== 'all' && !(lead.campaigns || []).includes(campaignFilter)) return false;
      const key = dayKey(lead.leadAt);
      if (fromDate && (key === 'undated' || key < fromDate)) return false;
      if (toDate && (key === 'undated' || key > toDate)) return false;
      if (!q) return true;
      return [lead.name, lead.phone, lead.email, lead.feedback, ...(lead.answers || []).map((a) => a.value)]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [leads, projectFilter, search, fromDate, toDate, repeatedOnly, stageFilter, dueOnly, campaignFilter, assigneeFilter, myTasks, myId, workspace]);

  // Leads arrive newest-first from the API; keep that order inside each day.
  const groups = useMemo(() => {
    const map = new Map<string, MarketingLead[]>();
    filtered.forEach((lead) => {
      const key = dayKey(lead.leadAt);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(lead);
    });
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (a === 'undated') return 1;
      if (b === 'undated') return -1;
      return a < b ? 1 : -1;
    });
  }, [filtered]);

  const stats = useMemo(() => {
    const scoped = leads.filter((l) => projectFilter === 'all' || l.propertyId === projectFilter);
    const today = dayKey(new Date().toISOString());
    const weekAgo = dayKey(new Date(Date.now() - 6 * 86400000).toISOString());
    return {
      total: scoped.length,
      today: scoped.filter((l) => dayKey(l.leadAt) === today).length,
      week: scoped.filter((l) => {
        const k = dayKey(l.leadAt);
        return k !== 'undated' && k >= weekAgo;
      }).length,
      repeated: scoped.filter((l) => l.isRepeated).length,
      due: scoped.filter(isFollowUpDue).length,
      won: scoped.filter((l) => l.crmStage === 'won').length,
      byStage: scoped.reduce<Record<string, number>>((m, l) => { const k = l.crmStage || 'new'; m[k] = (m[k] || 0) + 1; return m; }, {})
    };
  }, [leads, projectFilter]);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-slate-200 bg-white">
        <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-teal-600" />
      </div>
    );
  }

  if (projects.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-10 text-center">
        <p className="text-lg font-bold text-slate-800">No marketing leads yet</p>
        <p className="mt-2 text-sm text-slate-500">
          Once your project is enrolled for marketing, the HomeFeet team adds its leads here day by day,
          with a CRM to track calls, follow-ups and site visits.
        </p>
      </div>
    );
  }

  return (
    <div>
      {waHint && (
        <div role="alert" className="fixed bottom-4 left-1/2 z-50 w-[min(560px,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 shadow-lg">
          <p className="font-bold">The WhatsApp app did not open.</p>
          <p className="mt-1">It is probably not installed on this computer, or the browser asked "Open WhatsApp?" and it was not allowed.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <a href={waHint.webUrl} target="_blank" rel="noopener noreferrer" onClick={() => setWaHint(null)} className="rounded-full bg-green-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-green-700">Open chat with {waHint.name} in WhatsApp Web</a>
            <a href="https://www.whatsapp.com/download" target="_blank" rel="noopener noreferrer" className="rounded-full border border-amber-400 bg-white px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100">Install WhatsApp app</a>
            <button type="button" onClick={() => { changeWaMode('web'); setWaHint(null); }} className="text-xs font-semibold text-amber-900 underline">Always use WhatsApp Web on this computer</button>
            <button type="button" onClick={() => setWaHint(null)} className="ml-auto text-xs font-semibold text-amber-800 hover:underline">Close</button>
          </div>
        </div>
      )}
      <div className="mb-4 rounded-lg border border-slate-200 bg-white p-3 sm:p-4">
        <div className="grid grid-cols-2 items-center gap-2 sm:flex sm:flex-wrap">
          <select
            value={projectFilter}
            onChange={(e) => onProjectFilterChange(e.target.value)}
            className="col-span-2 w-full rounded-full border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700 sm:w-auto"
          >
            <option value="all">All Projects</option>
            {projects.map((p) => (
              <option key={p.propertyId} value={p.propertyId}>{p.projectName}</option>
            ))}
          </select>
          <label className="flex min-w-0 items-center gap-1 text-xs font-semibold text-slate-500">
            From
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)}
              className="min-w-0 flex-1 rounded-full border border-slate-200 px-2 py-1 text-sm text-slate-700 sm:flex-none sm:px-3" />
          </label>
          <label className="flex min-w-0 items-center gap-1 text-xs font-semibold text-slate-500">
            To
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)}
              className="min-w-0 flex-1 rounded-full border border-slate-200 px-2 py-1 text-sm text-slate-700 sm:flex-none sm:px-3" />
          </label>
          <div className="relative col-span-2 min-w-[10rem] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, phone, feedback"
              className="w-full rounded-full border border-slate-200 py-1.5 pl-9 pr-3 text-sm"
            />
          </div>
          {campaignOptions.length > 1 && (
            <select
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
              className="w-full rounded-full border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700 sm:w-auto"
            >
              <option value="all">All Campaigns</option>
              {campaignOptions.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value)}
            className="w-full rounded-full border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700 sm:w-auto"
          >
            <option value="all">All Stages</option>
            {CRM_STAGES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-sm font-semibold text-slate-600">
            <input type="checkbox" checked={dueOnly} onChange={(e) => setDueOnly(e.target.checked)} className="accent-amber-600" />
            Follow-up due
          </label>
          <label className="flex items-center gap-1.5 text-sm font-semibold text-slate-600">
            <input type="checkbox" checked={repeatedOnly} onChange={(e) => setRepeatedOnly(e.target.checked)} className="accent-red-600" />
            Repeated only
          </label>
          <button
            type="button"
            onClick={() => setMyTasks(!myTasks)}
            aria-pressed={myTasks}
            className={`w-full rounded-full px-3 py-1.5 text-sm font-bold sm:w-auto ${myTasks ? 'bg-teal-600 text-white' : 'border border-teal-600 text-teal-700 hover:bg-teal-50'}`}
          >
            My Tasks
          </button>
          {!IS_MOBILE && (
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-500" title="WhatsApp Web opens a new tab each time (WhatsApp does not let websites reuse its tab). The WhatsApp app for Windows / Mac switches to the customer in the same window.">
              WhatsApp opens in
              <select value={waMode} onChange={(e) => changeWaMode(e.target.value as WaMode)} className="rounded border border-slate-300 px-1.5 py-1 text-xs text-slate-800">
                <option value="web">WhatsApp Web (new tab)</option>
                <option value="app">WhatsApp app (same window, needs the app installed)</option>
              </select>
            </label>
          )}
          {canAssign && assignees.length > 1 && (
            <select
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              className="col-span-2 w-full rounded-full border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700 sm:w-auto"
            >
              <option value="all">Everyone's leads</option>
              <option value="me">Assigned to me</option>
              <option value="none">Not assigned</option>
              {assignees.filter((a) => a.id !== myId).map((a) => <option key={a.id} value={a.id}>{a.name} · {ROLE_SHORT[a.role] || a.role}</option>)}
            </select>
          )}
          {(search || fromDate || toDate || repeatedOnly || dueOnly || myTasks || stageFilter !== 'all' || campaignFilter !== 'all' || assigneeFilter !== 'all') && (
            <button type="button" onClick={() => {
              setSearch(''); setFromDate(''); setToDate(''); setRepeatedOnly(false); setDueOnly(false);
              setStageFilter('all'); setCampaignFilter('all'); setAssigneeFilter('all'); setMyTasks(false);
            }}
              className="text-left text-sm font-semibold text-teal-700 hover:underline">
              Reset
            </button>
          )}
        </div>

        <div id="ml-top" className="mt-3 flex scroll-mt-20 flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 pt-2 text-xs font-semibold text-slate-500">
          <span>Today <b className="text-slate-900">{stats.today}</b></span>
          <span>Last 7 days <b className="text-slate-900">{stats.week}</b></span>
          <span>Repeated <b className="text-slate-900">{stats.repeated}</b></span>
        </div>
      </div>

      {(() => {
        const valueOf = (key: string) => (key === 'all' ? stats.total : key === 'due' ? stats.due : (stats.byStage[key] || 0));
        const activeOf = (key: string) => (key === 'due' ? dueOnly : key === 'all' ? (stageFilter === 'all' && !dueOnly) : stageFilter === key);
        const pick = (key: string) => {
          if (key === 'due') { setDueOnly(!dueOnly); return; }
          setDueOnly(false);
          setStageFilter(key === 'all' || stageFilter === key ? 'all' : key);
        };
        return (
      <div className="mb-4">
        {/* phones: minimize / show the stage cards */}
        <div className="mb-2 flex items-center justify-between sm:hidden">
          <span className="min-w-0 truncate text-sm font-bold text-slate-700">Lead stages{!stagesOpen && (() => {
            const cur = STAGE_CARDS.find((c) => c.key !== 'all' && activeOf(c.key));
            return cur ? <span className="font-semibold text-teal-700"> · {cur.label} ({valueOf(cur.key)})</span> : null;
          })()}</span>
          <button type="button" onClick={toggleStages} aria-expanded={stagesOpen} className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-bold text-slate-700">
            {stagesOpen ? 'Minimize' : 'Show cards'} <ChevronDown className={`h-3.5 w-3.5 transition-transform ${stagesOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      <div className={`${stagesOpen ? 'grid' : 'hidden'} grid-cols-2 gap-3 sm:grid sm:grid-cols-4`}>
        {STAGE_CARDS.map((card) => {
          const Icon = card.icon;
          const value = valueOf(card.key);
          const active = activeOf(card.key);
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => pick(card.key)}
              aria-pressed={active}
              className={`relative overflow-hidden rounded-2xl bg-gradient-to-br ${card.cls} p-4 text-left text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${active ? 'ring-4 ring-offset-2 ring-slate-900/30' : ''}`}
            >
              <p className="text-3xl font-black leading-none">{value}</p>
              <div className="my-2 h-0.5 w-2/3 rounded bg-white/60" />
              <p className="text-sm font-bold">{card.label}</p>
              <Icon className="absolute right-3 top-1/2 h-10 w-10 -translate-y-1/2 text-white/40" />
            </button>
          );
        })}
      </div>
      </div>
        );
      })()}

      {canAssign && assignees.length > 1 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
          <label className="flex items-center gap-1.5 font-semibold text-slate-600">
            <input
              type="checkbox"
              checked={filtered.length > 0 && filtered.every((l) => selected.has(l._id))}
              onChange={(e) => setSelected(e.target.checked ? new Set(filtered.map((l) => l._id)) : new Set())}
            />
            Select all shown ({filtered.length})
          </label>
          {selected.size > 0 && (
            <>
              <span className="font-bold text-slate-900">{selected.size} selected</span>
              <select value={bulkTo} onChange={(e) => setBulkTo(e.target.value)} className="rounded-full border border-slate-300 px-3 py-1 text-sm">
                <option value="">Assign to…</option>
                {assignees.map((a) => <option key={a.id} value={a.id}>{a.name} · {ROLE_SHORT[a.role] || a.role}</option>)}
                <option value="__none">Remove assignment</option>
              </select>
              <button
                type="button"
                disabled={!bulkTo || assigning}
                onClick={() => assign([...selected], bulkTo === '__none' ? '' : bulkTo)}
                className="rounded-full bg-teal-600 px-3 py-1 text-sm font-bold text-white disabled:opacity-50"
              >
                {assigning ? 'Assigning…' : 'Assign'}
              </button>
              <button type="button" onClick={() => setSelected(new Set())} className="text-sm font-semibold text-slate-500 hover:underline">Clear</button>
            </>
          )}
        </div>
      )}

      {groups.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-sm font-semibold text-slate-500">
          {myTasks ? 'No tasks right now: no new leads and no follow-ups due. 🎉' : 'No leads match these filters.'}
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map(([key, dayLeads]) => (
            <section key={key}>
              <div className="mb-2 flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-teal-700" />
                <h3 className="text-sm font-black text-slate-900">{dayLabel(key)}</h3>
                <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs font-bold text-[#0AA6A6]">
                  {dayLeads.length} lead{dayLeads.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {dayLeads.map((lead) => (
                  <div
                    key={lead._id}
                    className={`rounded-lg border bg-white p-3 shadow-sm ${lead.isRepeated ? 'border-red-300 border-l-4 border-l-red-500' : 'border-slate-200'}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {canAssign && assignees.length > 1 && (
                            <input
                              type="checkbox"
                              aria-label={`Select ${lead.name || 'lead'}`}
                              checked={selected.has(lead._id)}
                              onChange={(e) => setSelected((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(lead._id); else next.delete(lead._id);
                                return next;
                              })}
                            />
                          )}
                          <p className="truncate font-bold text-slate-950">{lead.name || 'Unnamed lead'}</p>
                          {/* Campaign = the sheet tab the lead came from (e.g. "Diwali Offer Leads"). */}
                          {(lead.campaigns || []).map((c) => (
                            <span key={c} className="rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold text-indigo-700">{c}</span>
                          ))}
                          {lead.whatsappStatus && WHATSAPP_STATUS[lead.whatsappStatus] && (() => {
                            const tag = (lead.whatsappStatus === 'sent' && lead.whatsappDelivery && WHATSAPP_DELIVERY[lead.whatsappDelivery])
                              || WHATSAPP_STATUS[lead.whatsappStatus];
                            let why = lead.whatsappDeliveryError || lead.whatsappError;
                            // Meta's per-person limit on marketing messages (131049): the
                            // server sends the welcome again once, 2 days later.
                            if (lead.whatsappDelivery === 'failed'
                              && (lead.whatsappDeliveryCode === '131049' || /healthy ecosystem/i.test(why || ''))) {
                              const retryOn = lead.whatsappDeliveryAt
                                ? new Date(new Date(lead.whatsappDeliveryAt).getTime() + 2 * 24 * 60 * 60 * 1000)
                                  .toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
                                : '';
                              why = (lead.whatsappRetryCount || 0) >= 1
                                ? 'Meta held it back again after the retry - please call'
                                : `Meta held it back (too many business messages to this person) - auto retry${retryOn ? ` on ${retryOn}` : ' in 2 days'}`;
                            }
                            return (
                              <span
                                title={why || (lead.whatsappSentAt ? new Date(lead.whatsappSentAt).toLocaleString('en-IN') : '')}
                                className={`rounded-full px-2 py-0.5 text-xs font-bold ${tag.cls}`}
                              >
                                {tag.label}{why && (lead.whatsappDelivery === 'failed' || lead.whatsappStatus === 'failed') ? `: ${why}` : ''}
                              </span>
                            );
                          })()}
                          {lead.isRepeated && (
                            <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700">
                              Repeated lead{(lead.repeatCount || 1) > 1 ? ` ×${lead.repeatCount}` : ''}
                            </span>
                          )}
                        </div>
                        {(lead.enquiryDates?.length || 0) > 1 && (
                          <p className="text-xs text-red-700">
                            Enquired on {lead.enquiryDates!.map(shortDate).join(', ')}
                          </p>
                        )}
                        {projectFilter === 'all' && projects.length > 1 && (
                          <p className="text-xs font-semibold text-slate-400">{projectName[lead.propertyId]}</p>
                        )}
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-slate-500">{timeLabel(lead.leadAt)}</span>
                    </div>

                    {/* Contact + form answers on one line (wraps on small screens). */}
                    {(lead.phone || lead.email || (lead.answers && lead.answers.length > 0)) && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
                        {lead.phone && (
                          <a href={`tel:${lead.phone}`} className="flex shrink-0 items-center gap-1 font-semibold text-teal-700 hover:underline">
                            <Phone className="h-3.5 w-3.5" /> {lead.phone}
                          </a>
                        )}
                        {lead.phone && waNumber(lead.phone) && (
                          <a
                            href={waLink(waNumber(lead.phone), waMessage(lead, projects.find((p) => p.propertyId === lead.propertyId), workspace), waMode)}
                            {...(!IS_MOBILE && waMode === 'app' ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                            onClick={() => {
                              logWhatsAppOpened(lead);
                              if (!IS_MOBILE && waMode === 'app') watchAppOpened(waLink(waNumber(lead.phone || ''), waMessage(lead, projects.find((p) => p.propertyId === lead.propertyId), workspace), 'web'), lead.name || 'the customer');
                            }}
                            title={lead.whatsappChatStartedAt ? `Chat started${lead.whatsappChatStartedBy ? ` by ${lead.whatsappChatStartedBy}` : ''}: opens WhatsApp with a short greeting` : 'First chat: opens WhatsApp with a greeting and the project details'}
                            className="flex shrink-0 items-center gap-1 rounded-full bg-green-600 px-2.5 py-0.5 text-xs font-bold text-white hover:bg-green-700"
                          >
                            <MessageCircle className="h-3.5 w-3.5" /> Chat on WhatsApp
                          </a>
                        )}
                        {lead.email && (
                          <a href={`mailto:${lead.email}`} className="flex shrink-0 items-center gap-1 text-slate-600 hover:underline">
                            <Mail className="h-3.5 w-3.5" /> {lead.email}
                          </a>
                        )}
                        {lead.answers && lead.answers.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {lead.answers.map((a) => (
                              <span key={a.label} className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700">
                                <span className="font-semibold text-slate-500">{a.label}:</span> {a.value}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {lead.feedback && (
                      <div className="mt-2 flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-sm text-amber-900">
                        <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0" />
                        <p><span className="font-semibold">Sheet feedback:</span> {lead.feedback}</p>
                      </div>
                    )}

                    {/* The customer's replies to our WhatsApp messages (latest last). */}
                    {(lead.whatsappReplies || []).length > 0 && (
                      <div className="mt-2 rounded-md bg-green-50 px-2 py-1.5 text-sm text-green-900">
                        <p className="flex flex-wrap items-center gap-x-2 font-semibold">
                          <MessageSquareText className="h-4 w-4 shrink-0" /> Replied on WhatsApp
                          {lead.replyAlertStatus === 'sent' && <span className="text-xs font-normal text-green-700">· builder/owner alerted</span>}
                          {lead.replyAlertStatus && lead.replyAlertStatus !== 'sent' && lead.replyAlertError && (
                            <span className="text-xs font-normal text-amber-700">· alert not sent: {lead.replyAlertError}</span>
                          )}
                        </p>
                        {(lead.whatsappReplies || []).slice(-3).map((r, i) => (
                          <p key={r.messageId || i} className="mt-0.5">
                            “{r.text}” <span className="text-xs text-green-700">{r.at ? timeLabel(r.at) : ''}{r.at ? ` · ${shortDate(r.at)}` : ''}</span>
                          </p>
                        ))}
                      </div>
                    )}
                    {lead.followUpReminderStatus && (
                      <p
                        title={lead.followUpReminderError || ''}
                        className={`mt-1 text-xs font-semibold ${lead.followUpReminderStatus === 'sent' ? 'text-green-700' : 'text-amber-700'}`}
                      >
                        {lead.followUpReminderStatus === 'sent'
                          ? `✓ Follow-up reminder sent on WhatsApp${lead.followUpReminderAt ? ` (${shortDate(lead.followUpReminderAt)})` : ''}`
                          : `Follow-up reminder not sent${lead.followUpReminderError ? `: ${lead.followUpReminderError}` : ''}`}
                      </p>
                    )}

                    {/* CRM */}
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 text-sm">
                      <select
                        value={lead.crmStage || 'new'}
                        disabled={savingId === lead._id || isReadOnly(lead)}
                        onChange={(e) => saveLead(lead._id, 'crm', { crmStage: e.target.value })}
                        className={`rounded-full border px-2.5 py-1 text-xs font-bold ${CRM_STAGE_STYLES[lead.crmStage || 'new']}`}
                      >
                        {CRM_STAGES.map((s) => (
                          <option key={s.value} value={s.value} disabled={Boolean(workspace) && !workspace!.stages.includes(s.value) && s.value !== (lead.crmStage || 'new')}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                      {canAssign && assignees.length > 1 ? (
                        <select
                          value={lead.assignedTo || ''}
                          disabled={assigning}
                          onChange={(e) => assign([lead._id], e.target.value)}
                          title="Assigned to"
                          className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${lead.assignedTo ? 'border-teal-300 bg-teal-50 text-teal-800' : 'border-dashed border-slate-300 text-slate-500'}`}
                        >
                          <option value="">👤 Not assigned</option>
                          {assigneesFor(lead).map((a) => <option key={a.id} value={a.id}>👤 {a.name} · {ROLE_SHORT[a.role] || a.role}</option>)}
                        </select>
                      ) : isReadOnly(lead) ? (
                        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600" title="You handed this lead over. You can see it, but only they can change it.">
                          ↪ Handed over to {lead.assignedToName || 'someone'} · view only
                        </span>
                      ) : lead.assignedToName ? (
                        <span className="rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800">👤 {lead.assignedTo === myId ? 'You' : lead.assignedToName}</span>
                      ) : null}
                      <label className="flex items-center gap-1 text-xs font-semibold text-slate-500">
                        <BellRing className="h-3.5 w-3.5" /> Follow-up
                        <input
                          type="date"
                          value={toDateInput(lead.nextFollowUpAt)}
                          disabled={savingId === lead._id || isReadOnly(lead)}
                          onChange={(e) => saveLead(lead._id, 'crm', {
                            nextFollowUpAt: e.target.value ? `${e.target.value}T10:00:00+05:30` : null
                          })}
                          className="rounded border border-slate-200 px-2 py-0.5 text-xs text-slate-700"
                        />
                      </label>
                      {lead.crmStage === 'site_visit' && (
                        <label className="flex items-center gap-1 text-xs font-semibold text-violet-700" title="The day the customer visits. The follow-up is set for a confirmation call the evening before (or early that morning).">
                          🏠 Visit
                          <input
                            type="date"
                            value={toDateInput(lead.visitAt || lead.nextFollowUpAt)}
                            disabled={savingId === lead._id || isReadOnly(lead)}
                            onChange={(e) => saveLead(lead._id, 'crm', {
                              visitAt: e.target.value ? `${e.target.value}T11:00:00+05:30` : null
                            })}
                            className="rounded border border-violet-200 px-2 py-0.5 text-xs text-slate-700"
                          />
                        </label>
                      )}
                      {isFollowUpDue(lead) && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">Follow-up due</span>
                      )}
                      <AiCallBadge aiCall={lead.aiCall} />
                      {lead.sheetSyncStatus === 'ok' && (
                        <span title={lead.sheetSyncMessage} className="ml-auto text-xs font-semibold text-green-700">✓ Saved to sheet</span>
                      )}
                      {(lead.sheetSyncStatus === 'failed' || lead.sheetSyncStatus === 'not_shared') && (
                        <span title={lead.sheetSyncMessage} className="ml-auto max-w-md text-right text-xs font-semibold text-red-600">
                          Not saved to sheet{lead.sheetSyncMessage ? `: ${lead.sheetSyncMessage}` : ''}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setOpenChatId(openChatId === lead._id ? '' : lead._id)}
                        className={`${lead.sheetSyncStatus === 'ok' || lead.sheetSyncStatus === 'failed' || lead.sheetSyncStatus === 'not_shared' ? '' : 'ml-auto '}flex items-center gap-1 text-xs font-semibold text-green-700 hover:underline`}
                      >
                        <MessageCircle className="h-3.5 w-3.5" /> WhatsApp ({lead.whatsappMessageCount || 0})
                      </button>
                      <button
                        type="button"
                        onClick={() => setOpenNotesId(openNotesId === lead._id ? '' : lead._id)}
                        className="flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                      >
                        <StickyNote className="h-3.5 w-3.5" /> Notes ({lead.notes?.length || 0})
                      </button>
                      {(aiCalling?.enabled || (lead.aiCall?.attempts || 0) > 0) && (
                        <button
                          type="button"
                          onClick={() => setOpenAiId(openAiId === lead._id ? '' : lead._id)}
                          className="flex items-center gap-1 text-xs font-semibold text-violet-700 hover:underline"
                        >
                          🤖 AI calls ({lead.aiCall?.attempts || 0})
                        </button>
                      )}
                    </div>

                    {openAiId === lead._id && (
                      <LeadAiCalls
                        leadId={lead._id}
                        canCall={Boolean(aiCalling?.active) && !isReadOnly(lead) && (!workspace || workspace.seesAll || lead.assignedTo === myId)}
                        onLeadUpdated={onLeadUpdated}
                      />
                    )}

                    {openChatId === lead._id && <LeadWhatsAppThread leadId={lead._id} leadName={lead.name} />}

                    {openNotesId === lead._id && (
                      <div className="mt-2 space-y-2 rounded-md bg-slate-50 p-2">
                        {(lead.notes || []).length === 0 ? (
                          <p className="text-xs text-slate-500">No notes yet. Log each call or visit here.</p>
                        ) : (
                          [...(lead.notes || [])].reverse().map((note, i) => {
                            const isEditing = editingNote?.leadId === lead._id && editingNote?.noteId === note._id;
                            const saveEdit = async () => {
                              const text = editingNote?.text.trim();
                              if (!text || !note._id) return;
                              if (await saveLead(lead._id, `notes/${note._id}`, { text }, 'PATCH')) setEditingNote(null);
                            };
                            return (
                              <div key={note._id || i} className="group text-sm">
                                {isEditing ? (
                                  <div className="flex gap-2">
                                    <input
                                      autoFocus
                                      value={editingNote!.text}
                                      onChange={(e) => setEditingNote({ ...editingNote!, text: e.target.value })}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') saveEdit();
                                        if (e.key === 'Escape') setEditingNote(null);
                                      }}
                                      className="min-w-0 flex-1 rounded border border-teal-300 px-2 py-1 text-sm"
                                    />
                                    <button
                                      type="button"
                                      onClick={saveEdit}
                                      disabled={savingId === lead._id || !editingNote!.text.trim()}
                                      className="rounded bg-teal-600 px-3 py-1 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingNote(null)}
                                      className="rounded border border-slate-300 px-3 py-1 text-sm font-semibold text-slate-600 hover:bg-white"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <p className="text-slate-800">{note.text}</p>
                                )}
                                <p className="flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                                  <span>
                                    {note.createdBy || 'You'} · {new Date(note.createdAt).toLocaleString('en-IN', {
                                      day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST
                                    })}
                                    {note.editedAt && ' · edited'}
                                  </span>
                                  {note._id && !isEditing && mayChangeNote(lead, note.createdBy) && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => setEditingNote({ leadId: lead._id, noteId: note._id!, text: note.text })}
                                        className="flex items-center gap-0.5 font-semibold text-teal-700 hover:underline"
                                      >
                                        <Pencil className="h-3 w-3" /> Edit
                                      </button>
                                      <button
                                        type="button"
                                        disabled={savingId === lead._id}
                                        onClick={() => {
                                          if (window.confirm('Delete this note?')) {
                                            saveLead(lead._id, `notes/${note._id}`, undefined, 'DELETE');
                                          }
                                        }}
                                        className="flex items-center gap-0.5 font-semibold text-red-600 hover:underline disabled:opacity-50"
                                      >
                                        <Trash2 className="h-3 w-3" /> Delete
                                      </button>
                                    </>
                                  )}
                                </p>
                              </div>
                            );
                          })
                        )}
                        {!isReadOnly(lead) && <div className="flex gap-2">
                          <input
                            value={noteDraft[lead._id] || ''}
                            onChange={(e) => setNoteDraft((prev) => ({ ...prev, [lead._id]: e.target.value }))}
                            onKeyDown={(e) => { if (e.key === 'Enter') addNote(lead._id); }}
                            placeholder="e.g. Called, will visit Sunday"
                            className="min-w-0 flex-1 rounded border border-slate-200 px-2 py-1 text-sm"
                          />
                          <button
                            type="button"
                            disabled={savingId === lead._id || !(noteDraft[lead._id] || '').trim()}
                            onClick={() => addNote(lead._id)}
                            className="rounded bg-teal-600 px-3 py-1 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                          >
                            Add
                          </button>
                        </div>}
                        {(lead.activity || []).length > 0 && (
                          <div className="border-t border-slate-200 pt-1.5">
                            <p className="text-xs font-bold text-slate-500">History</p>
                            {[...(lead.activity || [])].reverse().slice(0, 8).map((a, i) => (
                              <p key={i} className="text-xs text-slate-600">
                                {a.text} <span className="text-slate-400">· {a.by}{a.at ? ` · ${shortDate(a.at)} ${timeLabel(a.at)}` : ''}</span>
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};

export default MarketingLeadsPanel;
