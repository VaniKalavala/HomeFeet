// Admin: HomeFeet's own AI intro calls to builder contacts - the AI agent
// explains HomeFeet to builders and how it compares with other portals.
import React, { useEffect, useState } from 'react';
import { Copy, PhoneCall, RefreshCw } from 'lucide-react';
import { API_BASE } from '../lib/api';

export interface AiIntro {
  state?: string; attempts?: number; lastAttemptAt?: string | null; nextAttemptAt?: string | null;
  lastStatus?: string; outcome?: string; summary?: string; followUpAt?: string | null; calledAt?: string | null;
  demoAt?: string | null; notes?: { text: string; at: string; by: string }[];
}

interface OutreachSettings { pitch: string; language: string; startHour: number; endHour: number; maxAttempts: number; atATime?: number; paused: boolean; lastError?: string }
interface OutreachCall {
  _id: string; status: string; outcome?: string; summary?: string; failureReason?: string; duration?: number;
  minutes?: number; language?: string; requestedBy?: string; attemptNo?: number; startedAt?: string;
  transcript: { role: string; text: string }[]; hasRecording?: boolean;
  contact?: { companyName?: string; contactPersonName?: string; city?: string; mobile?: string } | null;
}
interface Overview {
  settings: OutreachSettings; defaultPitch: string; agentPrompt: string; missing: string[]; queue: number;
  totals: { calls: number; connected: number; interested: number; minutes: number }; calls: OutreachCall[];
}

const IST = 'Asia/Kolkata';
const headers = (json = false): Record<string, string> => ({
  ...(json ? { 'Content-Type': 'application/json' } : {}),
  Authorization: `Bearer ${localStorage.getItem('token') || ''}`
});
const when = (v?: string | null) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST }) : '');
const day = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: IST }) : '');
const dur = (s?: number) => { const t = Math.round(s || 0); return t ? `${Math.floor(t / 60)}m ${String(t % 60).padStart(2, '0')}s` : ''; };
const hourLabel = (h: number) => (h === 0 || h === 24 ? '12 AM' : h === 12 ? '12 PM' : h < 12 ? `${h} AM` : `${h - 12} PM`);

const OUTCOME: Record<string, { label: string; cls: string }> = {
  interested: { label: '★ Interested', cls: 'bg-green-100 text-green-800' },
  callback: { label: 'Call back', cls: 'bg-blue-100 text-blue-800' },
  wants_human: { label: 'Wants a person', cls: 'bg-amber-100 text-amber-800' },
  not_interested: { label: 'Not interested', cls: 'bg-slate-200 text-slate-700' },
  unknown: { label: 'Result unclear', cls: 'bg-slate-100 text-slate-600' }
};
const STATUS: Record<string, string> = { calling: 'Ringing…', no_answer: 'Not answered', busy: 'Busy', failed: 'Failed', connected: 'Connected' };

const post = async (path: string, body: object, method = 'POST') => {
  const res = await fetch(`${API_BASE}/admin/ai-outreach${path}`, { method, headers: headers(true), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || 'Failed');
  return d;
};
const queueMessage = (d: { queued: number; started: number; skipped: { companyName: string; why: string }[] }) => [
  d.queued ? `${d.queued} contact${d.queued === 1 ? '' : 's'} queued for the AI intro call${d.started ? ` (${d.started} calling now)` : ' - calls go out during calling hours'}.` : 'Nobody queued.',
  ...d.skipped.slice(0, 8).map((s) => `• ${s.companyName}: ${s.why}`),
  d.skipped.length > 8 ? `• …and ${d.skipped.length - 8} more skipped` : ''
].filter(Boolean).join('\n');

// Badge on a builder contact card.
export const AiIntroBadge: React.FC<{ intro?: AiIntro }> = ({ intro }) => {
  if (!intro?.state) return null;
  if (['queued', 'retry'].includes(intro.state)) {
    return <span className="rounded-full bg-violet-50 px-2.5 py-1 text-violet-700">🤖 AI intro call {intro.state === 'retry' ? `try ${(intro.attempts || 0) + 1} at ${when(intro.nextAttemptAt)}` : 'queued'}</span>;
  }
  if (intro.state === 'calling') return <span className="rounded-full bg-violet-100 px-2.5 py-1 text-violet-800">🤖 AI calling now…</span>;
  const o = intro.lastStatus === 'connected' ? OUTCOME[intro.outcome || 'unknown'] || OUTCOME.unknown : null;
  return (
    <span title={intro.summary || ''} className={`rounded-full px-2.5 py-1 ${o ? o.cls : 'bg-red-50 text-red-700'}`}>
      🤖 {o ? o.label : intro.lastStatus === 'not_reached' ? 'AI: not reached' : 'AI call failed'}
      {intro.followUpAt && o ? ` · follow up ${day(intro.followUpAt)}` : ''}
    </span>
  );
};

// Summary line under the badges.
export const AiIntroSummary: React.FC<{ intro?: AiIntro }> = ({ intro }) => (
  intro?.summary ? <p className="mt-2 rounded bg-violet-50 px-2 py-1 text-xs text-violet-900">🤖 {intro.summary}{intro.calledAt ? ` (${day(intro.calledAt)})` : ''}</p> : null
);

// "AI intro call" button on a builder contact card.
export const AiIntroCallButton: React.FC<{ contactId: string; intro?: AiIntro; optOut?: boolean; hasMobile: boolean; onDone: () => void }> = ({ contactId, intro, optOut, hasMobile, onDone }) => {
  const [busy, setBusy] = useState(false);
  const calling = intro?.state === 'calling';
  const click = async () => {
    const again = intro?.state === 'done';
    if (!window.confirm(again ? 'This builder was already called by the AI. The AI will call again now. Continue?' : 'The AI agent will call this builder now to introduce HomeFeet. Continue?')) return;
    setBusy(true);
    try { alert((await post('/call-now', { contactId })).message); onDone(); } catch (err: any) { alert(err.message); onDone(); } finally { setBusy(false); }
  };
  return (
    <button
      type="button"
      onClick={click}
      disabled={busy || calling || optOut || !hasMobile}
      title={optOut ? 'Opted out (replied STOP) - not called' : !hasMobile ? 'No mobile number' : calling ? 'The AI is on a call with this builder' : 'The AI calls this builder right now (any time, even if calls are paused)'}
      className="inline-flex items-center justify-center gap-2 rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-slate-300"
    >
      <PhoneCall className="h-4 w-4" />
      {busy ? 'Calling…' : calling ? 'AI calling now…' : intro?.state === 'done' ? 'AI call again now' : 'AI call now'}
    </button>
  );
};

// "Call all not yet called" for the selected city.
export const AiIntroCallCityButton: React.FC<{ city: string; onDone: () => void; label?: string }> = ({ city, onDone, label }) => {
  const [busy, setBusy] = useState(false);
  const click = async () => {
    const where = city && city !== 'all' ? city : 'all cities';
    if (!window.confirm(`The AI agent will call every genuine builder contact in ${where} that was not called yet (opted-out contacts are skipped). Continue?`)) return;
    setBusy(true);
    try { alert(queueMessage(await post('/call', { city: city || 'all' }))); onDone(); } catch (err: any) { alert(err.message); } finally { setBusy(false); }
  };
  return (
    <button type="button" onClick={click} disabled={busy}
      className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
      <PhoneCall className="h-4 w-4" />{busy ? 'Queuing…' : label || 'AI intro call: all not yet called'}
    </button>
  );
};

const Recording: React.FC<{ callId: string }> = ({ callId }) => {
  const [url, setUrl] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  if (url) return <audio controls autoPlay src={url} className="mt-1 h-8 w-full max-w-md" />;
  return (
    <button type="button" disabled={state === 'loading'} className="text-xs font-semibold text-violet-700 hover:underline disabled:opacity-50"
      onClick={async () => {
        setState('loading');
        try {
          const res = await fetch(`${API_BASE}/admin/ai-outreach/calls/${callId}/recording`, { headers: headers() });
          if (!res.ok) throw new Error();
          setUrl(URL.createObjectURL(await res.blob()));
        } catch { setState('error'); }
      }}>
      {state === 'loading' ? 'Loading recording…' : state === 'error' ? 'Recording not available' : '▶ Play recording'}
    </button>
  );
};

const CallRow: React.FC<{ call: OutreachCall; inHistory?: boolean }> = ({ call, inHistory }) => {
  const [open, setOpen] = useState(false);
  const o = call.status === 'connected' ? OUTCOME[call.outcome || 'unknown'] || OUTCOME.unknown : null;
  return (
    <div className={`rounded-lg border border-slate-200 text-sm ${inHistory ? 'bg-slate-50 p-2' : 'p-3'}`}>
      <div className="flex flex-wrap items-center gap-2">
        {!inHistory && <span className="font-bold text-slate-900">{call.contact?.companyName || 'Deleted contact'}</span>}
        {!inHistory && call.contact?.contactPersonName && <span className="text-slate-600">· {call.contact.contactPersonName}</span>}
        {!inHistory && call.contact?.city && <span className="text-xs text-slate-500">{call.contact.city}</span>}
        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${o ? o.cls : call.status === 'calling' ? 'bg-violet-100 text-violet-800' : 'bg-red-50 text-red-700'}`}>
          {o ? o.label : STATUS[call.status] || call.status}
        </span>
        <span className="ml-auto text-xs text-slate-500">{when(call.startedAt)}{call.duration ? ` · ${dur(call.duration)}` : ''} · {call.language} · try {call.attemptNo || 1}</span>
      </div>
      {call.summary && <p className="mt-1 text-slate-700">{call.summary}</p>}
      {call.failureReason && call.status !== 'connected' && <p className="mt-1 text-xs text-red-600">{call.failureReason}</p>}
      <div className="mt-1 flex flex-wrap gap-3">
        {call.transcript.length > 0 && (
          <button type="button" onClick={() => setOpen(!open)} className="text-xs font-semibold text-violet-700 hover:underline">{open ? 'Hide conversation' : 'Show conversation'}</button>
        )}
        {call.hasRecording && <Recording callId={call._id} />}
      </div>
      {open && (
        <div className="mt-2 max-h-72 space-y-1 overflow-y-auto rounded bg-slate-50 p-2 text-xs">
          {call.transcript.map((t, i) => (
            <p key={i}><b className={t.role === 'user' ? 'text-teal-700' : 'text-violet-700'}>{t.role === 'user' ? 'Builder' : 'AI'}:</b> {t.text}</p>
          ))}
        </div>
      )}
    </div>
  );
};


interface LeadRow {
  _id: string; city: string; companyName: string; contactPersonName?: string; mobile?: string; email?: string;
  loginUserId?: string; campaignOptOut?: boolean; aiIntro: AiIntro; calls: OutreachCall[];
}
const LEAD_FILTERS: [string, string][] = [
  ['all', 'All'], ['followups', 'Follow-ups'], ['interested', 'Interested'], ['callback', 'Call back'],
  ['wants_human', 'Wants a person'], ['not_interested', 'Not interested'], ['not_reached', 'Not reached'], ['queue', 'In queue']
];
const ymd = (v?: string | null) => (v ? new Date(new Date(v).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10) : '');
const isDue = (v?: string | null) => Boolean(v && new Date(v).getTime() <= Date.now() + 24 * 3600 * 1000);

const LeadCard: React.FC<{ lead: LeadRow; onChanged: () => void }> = ({ lead, onChanged }) => {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const a = lead.aiIntro || {};
  const patch = async (body: object) => {
    setSaving(true);
    try {
      const res = await fetch(`${API_BASE}/admin/ai-outreach/leads/${lead._id}`, { method: 'PATCH', headers: headers(true), body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed');
      setNote(''); onChanged();
    } catch (err: any) { alert(err.message); } finally { setSaving(false); }
  };
  const phone = (lead.mobile || '').replace(/[^\d+]/g, '');
  return (
    <div className={`rounded-lg border p-3 text-sm ${isDue(a.followUpAt) ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200'}`}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-48 flex-1">
          <p className="font-bold text-slate-900">{lead.companyName} <span className="text-xs font-normal text-slate-500">{lead.city}</span></p>
          {lead.contactPersonName && <p className="text-slate-700">{lead.contactPersonName}</p>}
          {lead.mobile && <a href={`tel:${phone}`} className="font-semibold text-teal-700 hover:underline">📞 {lead.mobile}</a>}
          {lead.email && <p className="text-xs text-slate-500">{lead.email}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <AiIntroBadge intro={{ ...a, followUpAt: null }} />
          {a.demoAt && <span className="rounded-full bg-green-50 px-2.5 py-1 text-green-800">Demo {day(a.demoAt)}</span>}
          {a.followUpAt && <span className={`rounded-full px-2.5 py-1 ${isDue(a.followUpAt) ? 'bg-amber-100 text-amber-900' : 'bg-blue-50 text-blue-800'}`}>Follow up {day(a.followUpAt)}</span>}
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">{lead.calls.length} call{lead.calls.length === 1 ? '' : 's'}</span>
          {lead.loginUserId && <span className="rounded-full bg-slate-900 px-2.5 py-1 text-white">Has login</span>}
        </div>
      </div>
      {a.summary && <p className="mt-2 text-slate-700">🤖 {a.summary}</p>}
      {(a.notes || []).length > 0 && (
        <div className="mt-2 space-y-0.5 text-xs text-slate-600">
          {(a.notes || []).slice(-3).map((n, i) => <p key={i}>📝 {n.text} <span className="text-slate-400">· {n.by} · {when(n.at)}</span></p>)}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1">Follow-up
          <input type="date" value={ymd(a.followUpAt)} disabled={saving} onChange={(e) => patch({ followUpAt: e.target.value || null })} className="rounded border border-slate-200 px-1 py-0.5" />
        </label>
        <label className="flex items-center gap-1">Demo
          <input type="date" value={ymd(a.demoAt)} disabled={saving} onChange={(e) => patch({ demoAt: e.target.value || null })} className="rounded border border-slate-200 px-1 py-0.5" />
        </label>
        {a.followUpAt && <button type="button" disabled={saving} onClick={() => patch({ followUpDone: true })} className="rounded border border-green-300 px-2 py-0.5 font-semibold text-green-700 hover:bg-green-50">✓ Follow-up done</button>}
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note" className="min-w-40 flex-1 rounded border border-slate-200 px-2 py-0.5" />
        <button type="button" disabled={saving || !note.trim()} onClick={() => patch({ note })} className="rounded bg-slate-900 px-2 py-0.5 font-semibold text-white disabled:opacity-40">Save note</button>
        {lead.calls.length > 0 && <button type="button" onClick={() => setOpen(!open)} className="font-semibold text-violet-700 hover:underline">{open ? 'Hide call history' : 'Call history'}</button>}
        <AiIntroCallButton contactId={lead._id} intro={a} optOut={lead.campaignOptOut} hasMobile={Boolean(lead.mobile)} onDone={onChanged} />
      </div>
      {open && <div className="mt-2 space-y-1">{lead.calls.map((c) => <CallRow key={c._id} call={c} inHistory />)}</div>}
    </div>
  );
};

const BuilderLeads: React.FC = () => {
  const [filter, setFilter] = useState('all');
  const [data, setData] = useState<{ total: number; followUpsDue: number; contacts: LeadRow[] } | null>(null);
  const [q, setQ] = useState('');
  const load = async (f = filter) => {
    const res = await fetch(`${API_BASE}/admin/ai-outreach/leads?filter=${f}`, { headers: headers() });
    if (res.ok) setData(await res.json());
  };
  useEffect(() => { load(filter); }, [filter]);
  const term = q.trim().toLowerCase();
  const rows = (data?.contacts || []).filter((c) => !term || [c.companyName, c.contactPersonName, c.mobile, c.city].some((v) => String(v || '').toLowerCase().includes(term)));
  return (
    <div className="rounded-lg bg-white p-4 shadow">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-bold text-slate-900">Builder leads from AI calls</h4>
        {data && <span className="text-xs text-slate-500">{data.total} builders · {data.followUpsDue} follow-up{data.followUpsDue === 1 ? '' : 's'} due by tomorrow</span>}
        <button type="button" onClick={() => load()} className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:underline"><RefreshCw className="h-3 w-3" /> Refresh</button>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {LEAD_FILTERS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === k ? 'bg-violet-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-violet-50'}`}>{label}</button>
        ))}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number, city" className="ml-auto w-56 rounded border border-slate-200 px-2 py-1 text-xs" />
      </div>
      <div className="mt-3 space-y-2">
        {!data ? <p className="text-sm text-slate-500">Loading…</p> : rows.length === 0 ? <p className="text-sm text-slate-500">No builders here yet.</p> : rows.map((l) => <LeadCard key={l._id} lead={l} onChanged={() => load()} />)}
      </div>
    </div>
  );
};

export const AdminAiOutreachPanel: React.FC = () => {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<OutreachSettings | null>(null);
  const [busy, setBusy] = useState('');
  const [testPhone, setTestPhone] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [filter, setFilter] = useState('all');
  const [test, setTest] = useState<{ ok: boolean; message: string; using?: Record<string, string>; results?: { label: string; ok: boolean; detail: string }[]; extra?: { label: string; ok: boolean; detail: string }[] } | null>(null);

  const load = async () => {
    try {
      const res = await fetch(`${API_BASE}/admin/ai-outreach`, { headers: headers() });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not load');
      setData(d); setForm((f) => f || d.settings); setError('');
    } catch (err: any) { setError(err.message); }
  };
  useEffect(() => { load(); }, []);

  const run = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key); setMsg(null);
    try { const text = await fn(); if (text) setMsg({ ok: true, text }); await load(); } catch (err: any) { setMsg({ ok: false, text: err.message }); } finally { setBusy(''); }
  };
  const save = (patch: Partial<OutreachSettings> & { resetPitch?: boolean } = {}) => run('save', async () => {
    const d = await post('', { ...form, ...patch }, 'PUT');
    setForm(d.settings);
    return patch.resetPitch ? 'Pitch reset to the default.' : patch.paused !== undefined ? (patch.paused ? 'AI intro calls paused.' : 'AI intro calls running.') : 'Saved.';
  });

  if (error) return <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>;
  if (!data || !form) return <div className="flex h-40 items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-violet-600" /></div>;
  const calls = data.calls.filter((c) => filter === 'all' || (filter === 'connected' ? c.status === 'connected' : c.outcome === filter));

  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-white p-4 shadow">
        <h3 className="text-lg font-black text-slate-950">🤖 HomeFeet intro calls to builders</h3>
        <p className="mt-1 text-sm text-slate-600">
          An AI voice agent calls builders from <b>Builder contacts</b> and explains what HomeFeet does for them and how it differs from other portals.
          Call one builder right now, any time, with <b>AI call now</b> (on Builder contacts or in the list below), or queue many with <b>Call all saved builders</b> / <b>AI intro call: all not yet called</b> (one by one, within calling hours). Contacts who replied STOP are never called.
          Interested, call-back and "wants a person" results are sent to the admin WhatsApp.
        </p>
        <div className="mt-3"><AiIntroCallCityButton city="all" label="Call all saved builders (one by one)" onDone={load} /></div>
      </div>

      <div className={`rounded-lg p-4 text-sm ring-1 ${data.missing.length ? 'bg-amber-50 text-amber-900 ring-amber-200' : 'bg-green-50 text-green-900 ring-green-200'}`}>
        {data.missing.length ? (
          <>
            <p className="font-bold">One more step: create the intro agent in Sarvam and add on Render (Environment):</p>
            <p className="mt-1 font-mono text-xs">{data.missing.join(', ')}{data.missing.includes('SARVAM_OUTREACH_APP_ID') ? ' (and SARVAM_OUTREACH_APP_VERSION, the published version number)' : ''}</p>
            <p className="mt-1 text-xs">It uses the same Sarvam account, phone number and webhook as the lead-calling agent. Paste the agent prompt below into the new Sarvam agent.</p>
          </>
        ) : <p className="font-bold">✓ The intro agent is set up.{form.paused ? ' Calls are paused.' : ''}</p>}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          ['In queue', data.queue], ['Calls', data.totals.calls], ['Connected', data.totals.connected],
          ['Interested', data.totals.interested], ['Minutes', data.totals.minutes]
        ].map(([label, v]) => (
          <div key={String(label)} className="rounded-lg bg-white p-3 shadow"><p className="text-xs text-slate-500">{label}</p><p className="text-xl font-black text-slate-900">{v}</p></div>
        ))}
      </div>

      {data.settings.paused && data.settings.lastError && (
        <div className="rounded-lg bg-red-50 p-4 text-sm text-red-800 ring-1 ring-red-200">
          <p className="font-bold">⏸ {data.settings.lastError}</p>
          <p className="mt-1 text-xs">{data.queue} builders are waiting in the queue. Nothing is lost: after Resume calls they are called one by one.</p>
        </div>
      )}

      {msg && <p className={`whitespace-pre-line rounded p-2 text-sm font-semibold ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>}

      <div className="rounded-lg bg-white p-4 shadow">
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate-600">Language</span>
            <select value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })} className="rounded border border-slate-200 px-2 py-1.5">
              {['Telugu', 'English', 'Hindi'].map((l) => <option key={l}>{l}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate-600">Call from (IST)</span>
            <select value={form.startHour} onChange={(e) => setForm({ ...form, startHour: Number(e.target.value) })} className="rounded border border-slate-200 px-2 py-1.5">
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate-600">until</span>
            <select value={form.endHour} onChange={(e) => setForm({ ...form, endHour: Number(e.target.value) })} className="rounded border border-slate-200 px-2 py-1.5">
              {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate-600">Tries if not answered</span>
            <select value={form.maxAttempts} onChange={(e) => setForm({ ...form, maxAttempts: Number(e.target.value) })} className="rounded border border-slate-200 px-2 py-1.5">
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate-600">Calls at a time</span>
            <select value={form.atATime || 1} onChange={(e) => setForm({ ...form, atATime: Number(e.target.value) })} className="rounded border border-slate-200 px-2 py-1.5">
              {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n === 1 ? '1 (one by one)' : n}</option>)}
            </select>
          </label>
          <button type="button" disabled={busy === 'save'} onClick={() => save()} className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50">Save</button>
          <button type="button" disabled={busy === 'save'} onClick={() => save({ paused: !form.paused })}
            className={`rounded px-3 py-1.5 font-semibold ${form.paused ? 'bg-green-600 text-white hover:bg-green-700' : 'border border-amber-300 text-amber-800 hover:bg-amber-50'}`}>
            {form.paused ? '▶ Resume calls' : '⏸ Pause calls'}
          </button>
          {data.queue > 0 && (
            <button type="button" disabled={busy === 'cancel'} onClick={() => window.confirm(`Take all ${data.queue} waiting contacts out of the queue? (Calls already ringing finish.)`) && run('cancel', async () => `${(await post('/cancel', {})).cancelled} taken out of the queue.`)}
              className="rounded border border-red-200 px-3 py-1.5 font-semibold text-red-700 hover:bg-red-50">Empty queue</button>
          )}
        </div>
      </div>

      <div className="rounded-lg bg-white p-4 shadow">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-bold text-slate-900">HomeFeet pitch (what the AI tells builders)</h4>
          <button type="button" onClick={() => window.confirm('Replace your pitch with the default HomeFeet pitch?') && save({ resetPitch: true })} className="text-xs font-semibold text-slate-500 hover:underline">Reset to default</button>
        </div>
        <p className="mt-1 text-xs text-slate-500">The AI uses only these facts. Keep them true: no prices or claims you cannot back up, and no names of other portals.</p>
        <textarea value={form.pitch} onChange={(e) => setForm({ ...form, pitch: e.target.value })} rows={16} className="mt-2 w-full rounded border border-slate-200 p-2 font-mono text-xs" />
        <div className="mt-2 flex items-center gap-3">
          <button type="button" disabled={busy === 'save'} onClick={() => save()} className="rounded bg-violet-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Save pitch</button>
          <span className="text-xs text-slate-500">{form.pitch.length} / 6000 characters</span>
        </div>
      </div>

      <div className="rounded-lg border border-violet-200 bg-violet-50 p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-violet-900">Test - the AI calls my own phone with this pitch:</span>
          <input value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="your mobile" className="w-40 rounded border border-slate-200 px-2 py-1" />
          <button type="button" disabled={busy === 'test' || testPhone.replace(/\D/g, '').length < 10}
            onClick={() => window.confirm(`The AI will call ${testPhone} (your own phone) with the saved pitch. If Sarvam refuses, a few more test calls may ring while it finds the problem - you can reject them. Continue?`) && run('test', async () => {
              setTest(null);
              setTest(await post('/test', { phone: testPhone }));
            })}
            className="rounded bg-violet-600 px-3 py-1 font-semibold text-white hover:bg-violet-700 disabled:opacity-50">{busy === 'test' ? 'Calling…' : 'Test call'}</button>
        </div>
        {test && (
          <div className="mt-2 space-y-1">
            <p className={`font-bold ${test.ok ? 'text-green-700' : 'text-red-700'}`}>{test.message}</p>
            {[...(test.results || []), ...(test.extra || [])].map((r) => (
              <p key={r.label} className="text-xs"><span className={r.ok ? 'text-green-700' : 'text-red-600'}>{r.ok ? '✓' : '✗'}</span> <b>{r.label}</b>: {r.detail}</p>
            ))}
            {test.using && (
              <div className="mt-2 rounded bg-white p-2 text-xs ring-1 ring-violet-200">
                <p className="font-bold text-slate-700">Values the server is using (compare with Sarvam):</p>
                {Object.entries(test.using).map(([k, v]) => (
                  <p key={k} className="font-mono"><span className="text-slate-500">{k}</span> = <span className="break-all text-slate-900">{v ? `[${v}]` : '(empty)'}</span></p>
                ))}
              </div>
            )}
          </div>
        )}
        <button type="button" onClick={() => setShowPrompt(!showPrompt)} className="mt-3 text-xs font-semibold text-violet-800 hover:underline">
          {showPrompt ? 'Hide' : 'Show'} the Sarvam agent prompt (paste into the new intro agent)
        </button>
        {showPrompt && (
          <div className="mt-2">
            <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded bg-white p-2 text-xs ring-1 ring-violet-200">{data.agentPrompt}</pre>
            <button type="button" onClick={() => navigator.clipboard.writeText(data.agentPrompt).then(() => setMsg({ ok: true, text: 'Agent prompt copied.' }))}
              className="mt-2 inline-flex items-center gap-1 rounded border border-violet-300 bg-white px-2 py-1 text-xs font-semibold text-violet-800 hover:bg-violet-100"><Copy className="h-3 w-3" /> Copy prompt</button>
            <p className="mt-2 text-xs text-violet-900">
              In Sarvam: input variables <b>contact_name, company_name, city, homefeet_pitch</b>; output variables <b>outcome, demo_date, callback_date, email, call_summary, Marketing_Budget</b>; webhook = the same URL as the lead-calling agent.
            </p>
          </div>
        )}
      </div>

      <BuilderLeads />

      <div className="rounded-lg bg-white p-4 shadow">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h4 className="font-bold text-slate-900">Recent intro calls</h4>
          <select value={filter} onChange={(e) => setFilter(e.target.value)} className="rounded border border-slate-200 px-2 py-1 text-sm">
            <option value="all">All</option>
            <option value="connected">Connected</option>
            <option value="interested">Interested</option>
            <option value="callback">Call back</option>
            <option value="wants_human">Wants a person</option>
            <option value="not_interested">Not interested</option>
          </select>
          <button type="button" disabled={busy === 'clear'}
            onClick={() => window.confirm('Delete all intro calls that never rang (Sarvam refused to start them, failed test calls)? Real tries - not answered, busy, connected - are kept.') && run('clear', async () => {
              const d = await post('/clear-failed', {});
              return `Removed ${d.deletedCalls} failed call${d.deletedCalls === 1 ? '' : 's'} from the history${d.buildersCleaned ? ` and the "AI call failed" note on ${d.buildersCleaned} builder${d.buildersCleaned === 1 ? '' : 's'}` : ''}.`;
            })}
            className="ml-auto rounded border border-red-200 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">{busy === 'clear' ? 'Clearing…' : 'Clear failed history'}</button>
          <button type="button" onClick={load} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:underline"><RefreshCw className="h-3 w-3" /> Refresh</button>
        </div>
        {calls.length === 0 ? <p className="text-sm text-slate-500">No intro calls yet.</p> : (
          <div className="space-y-2">{calls.map((c) => <CallRow key={c._id} call={c} />)}</div>
        )}
      </div>
    </div>
  );
};
