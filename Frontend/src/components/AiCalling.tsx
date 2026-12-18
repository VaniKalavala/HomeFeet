// AI calling (Sarvam voice agent): lead badge + call log, the builder's
// "AI Calling" tab, and the HomeFeet admin page to activate builders.
import React, { useEffect, useState } from 'react';
import { Bot, Pause, Play, PhoneCall, RefreshCw, ShoppingCart } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { RAZORPAY_CHECKOUT_URL, razorpayConfig } from '../config/razorpay.config';
import { AiCallingAnalytics, AiCallingImprove } from './AiCallingAnalytics';

export interface LeadAiCall {
  state?: string; attempts?: number; lastAttemptAt?: string | null; nextAttemptAt?: string | null;
  lastStatus?: string; outcome?: string; summary?: string; needsHuman?: boolean; reason?: string;
}
export interface AiCallingInfo { enabled: boolean; active: boolean; minutesBalance: number; hasCalls?: boolean }

interface CallRow {
  id: string; leadId: string; attemptNo: number; requestedBy: string; language: string; status: string;
  failureReason?: string; duration?: number; minutes?: number; outcome?: string; summary?: string;
  variables?: Record<string, string> | null; transcript?: { role: string; text: string }[];
  hasRecording?: boolean; startedAt?: string; endedAt?: string | null; leadName?: string; leadPhone?: string;
}

const IST = 'Asia/Kolkata';
const authHeaders = (json = false): Record<string, string> => ({
  ...(json ? { 'Content-Type': 'application/json' } : {}),
  Authorization: `Bearer ${localStorage.getItem('token') || ''}`
});
const when = (v?: string | null) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: IST }) : '');
const dur = (s?: number) => {
  if (!s) return '';
  const t = Math.round(s); // round first, so 119.6s is 2m 00s, never 1m 60s
  return `${Math.floor(t / 60)}m ${String(t % 60).padStart(2, '0')}s`;
};
// Sheet names sometimes come wrapped like {NAME_29}.
const cleanName = (n?: string) => (n || '').replace(/^[{[(\s]+|[}\])\s]+$/g, '');

export const OUTCOME_LABEL: Record<string, { label: string; cls: string }> = {
  site_visit: { label: 'Site visit booked', cls: 'bg-fuchsia-100 text-fuchsia-800' },
  interested: { label: 'Interested', cls: 'bg-green-100 text-green-800' },
  callback: { label: 'Call back', cls: 'bg-sky-100 text-sky-800' },
  not_interested: { label: 'Not interested', cls: 'bg-slate-200 text-slate-700' },
  wants_human: { label: 'Wants a person', cls: 'bg-amber-100 text-amber-800' },
  unknown: { label: 'Unclear', cls: 'bg-amber-100 text-amber-800' }
};
const STATUS_LABEL: Record<string, string> = {
  calling: 'Calling…', connected: 'Connected', no_answer: 'Not answered', busy: 'Busy', failed: 'Failed'
};

// Small pill on a lead card: what the AI did.
export const AiCallBadge: React.FC<{ aiCall?: LeadAiCall }> = ({ aiCall }) => {
  if (!aiCall?.state && !aiCall?.needsHuman) return null;
  if (aiCall.needsHuman) {
    return <span title={aiCall.reason} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">📞 Telecaller to call{aiCall.reason ? ` · ${aiCall.reason}` : ''}</span>;
  }
  if (aiCall.state === 'calling') return <span className="animate-pulse rounded-full bg-violet-100 px-2 py-0.5 text-xs font-bold text-violet-800">🤖 AI calling…</span>;
  if (aiCall.state === 'retry') {
    return <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-700">🤖 AI will try again{aiCall.nextAttemptAt ? ` · ${when(aiCall.nextAttemptAt)}` : ''}</span>;
  }
  const o = OUTCOME_LABEL[aiCall.outcome || ''];
  return <span title={aiCall.summary} className={`rounded-full px-2 py-0.5 text-xs font-bold ${o?.cls || 'bg-violet-100 text-violet-800'}`}>🤖 {o?.label || 'AI called'}</span>;
};

// Plays a recording (fetched with the login token, so not a bare URL).
const Recording: React.FC<{ leadId: string; callId: string }> = ({ leadId, callId }) => {
  const [url, setUrl] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  if (url) return <audio controls autoPlay src={url} className="mt-1 h-8 w-full max-w-md" />;
  return (
    <button
      type="button"
      disabled={state === 'loading'}
      onClick={async () => {
        setState('loading');
        try {
          const res = await fetch(`${API_BASE}/my-marketing-leads/lead/${leadId}/ai-calls/${callId}/recording`, { headers: authHeaders() });
          if (!res.ok) throw new Error();
          setUrl(URL.createObjectURL(await res.blob()));
        } catch { setState('error'); }
      }}
      className="text-xs font-semibold text-violet-700 hover:underline disabled:opacity-50"
    >
      {state === 'loading' ? 'Loading recording…' : state === 'error' ? 'Recording not available' : '▶ Play recording'}
    </button>
  );
};

const CallDetails: React.FC<{ call: CallRow; leadId: string }> = ({ call, leadId }) => {
  const [showText, setShowText] = useState(false);
  const o = OUTCOME_LABEL[call.outcome || ''];
  const v = call.variables || {};
  return (
    <div className="rounded border border-slate-200 bg-white p-2 text-sm">
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
        <span className="font-bold text-slate-700">Try {call.attemptNo}</span>
        <span>{when(call.startedAt)}</span>
        <span>· {call.language}</span>
        <span>· {STATUS_LABEL[call.status] || call.status}{call.duration ? ` (${dur(call.duration)})` : ''}</span>
        {call.requestedBy && call.requestedBy !== 'Auto' && <span>· started by {call.requestedBy}</span>}
        {o && <span className={`rounded-full px-2 py-0.5 font-bold ${o.cls}`}>{o.label}</span>}
      </p>
      {call.summary && <p className="mt-1 text-slate-800">{call.summary}</p>}
      {(v.bhk || v.budget || v.visit_date || v.callback_date) && (
        <p className="mt-0.5 text-xs text-slate-600">
          {[v.bhk && `BHK: ${v.bhk}`, v.budget && `Budget: ${v.budget}`, v.visit_date && `Visit: ${v.visit_date}`, v.callback_date && `Call back: ${v.callback_date}`].filter(Boolean).join(' · ')}
        </p>
      )}
      {call.failureReason && <p className="mt-0.5 text-xs text-red-600">{call.failureReason}</p>}
      <div className="mt-1 flex flex-wrap gap-3">
        {call.hasRecording && <Recording leadId={leadId} callId={call.id} />}
        {(call.transcript || []).length > 0 && (
          <button type="button" onClick={() => setShowText(!showText)} className="text-xs font-semibold text-violet-700 hover:underline">
            {showText ? 'Hide conversation' : 'Show conversation'}
          </button>
        )}
      </div>
      {showText && (
        <div className="mt-1 max-h-64 space-y-0.5 overflow-y-auto rounded bg-slate-50 p-2 text-xs">
          {(call.transcript || []).map((t, i) => (
            <p key={i}><b className={t.role === 'user' ? 'text-teal-700' : 'text-violet-700'}>{t.role === 'user' ? 'Customer' : 'AI'}:</b> {t.text}</p>
          ))}
        </div>
      )}
    </div>
  );
};

// Under a lead: its AI calls, and "Call with AI now".
export const LeadAiCalls: React.FC<{ leadId: string; canCall: boolean; onLeadUpdated: (lead: any) => void }> = ({ leadId, canCall, onLeadUpdated }) => {
  const [calls, setCalls] = useState<CallRow[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    try {
      const res = await fetch(`${API_BASE}/my-marketing-leads/lead/${leadId}/ai-calls`, { headers: authHeaders() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load AI calls');
      setCalls(data.calls || []);
    } catch (err: any) { setError(err.message); }
  };
  useEffect(() => { load(); }, [leadId]); // eslint-disable-line react-hooks/exhaustive-deps
  const callNow = async () => {
    if (!window.confirm('Call this customer now with the AI agent?')) return;
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/my-marketing-leads/lead/${leadId}/ai-call`, { method: 'POST', headers: authHeaders(true) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not start the AI call');
      if (data.lead) onLeadUpdated(data.lead);
      await load();
    } catch (err: any) { alert(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="mt-2 space-y-2 rounded-md bg-violet-50 p-2">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex items-center gap-1 text-xs font-bold text-violet-900"><Bot className="h-4 w-4" /> AI calls</p>
        <button type="button" onClick={load} className="text-xs font-semibold text-violet-700 hover:underline"><RefreshCw className="inline h-3 w-3" /> Refresh</button>
        {canCall && (
          <button type="button" disabled={busy} onClick={callNow}
            className="ml-auto flex items-center gap-1 rounded bg-violet-600 px-3 py-1 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
            <PhoneCall className="h-3.5 w-3.5" /> {busy ? 'Starting…' : 'Call with AI now'}
          </button>
        )}
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {calls === null && !error && <p className="text-xs text-slate-500">Loading…</p>}
      {calls?.length === 0 && <p className="text-xs text-slate-500">The AI has not called this customer yet.</p>}
      {calls?.map((c) => <CallDetails key={c.id} call={c} leadId={leadId} />)}
    </div>
  );
};

// ---------- Builder: AI Calling tab ----------
interface AiPricing { rate: number; gstPercent: number; minUnits: number; maxUnits: number }
interface MyAiCalling {
  serverReady: boolean; canChange: boolean; canBuy?: boolean; pricing?: AiPricing; languages: string[];
  settings: { enabled: boolean; paused?: boolean; defaultLanguage?: string; startHour?: number; endHour?: number; maxAttempts?: number; minutesBalance?: number; minutesUsed?: number; pricePerMinute?: number; lastError?: string; enabledAt?: string | null };
  last30Days: { byStatus: Record<string, number>; minutes: number; byOutcome: Record<string, number> };
  calls: CallRow[];
}

const HOURS = Array.from({ length: 13 }, (_, i) => 9 + i);
const hourLabel = (h: number) => `${((h + 11) % 12) + 1}:00 ${h < 12 ? 'AM' : 'PM'}`;

const inr2 = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const loadRazorpay = () => new Promise<void>((resolve, reject) => {
  if (window.Razorpay) return resolve();
  const el = document.createElement('script');
  el.src = RAZORPAY_CHECKOUT_URL;
  el.onload = () => resolve();
  el.onerror = () => reject(new Error('Could not load the payment window'));
  document.body.appendChild(el);
});

// Buy AI calling minutes: 1 unit = 1 minute, Rs 3.50 + 18% GST, paid on Razorpay.
const BuyAiMinutes: React.FC<{ pricing: AiPricing; onBought: (settings: MyAiCalling['settings'], added: number) => void; first?: boolean }> = ({ pricing, onBought, first }) => {
  const [units, setUnits] = useState<string>('1000');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const n = Math.floor(Number(units) || 0);
  const valid = n >= pricing.minUnits && n <= pricing.maxUnits;
  const base = Math.round(n * pricing.rate * 100) / 100;
  const gst = Math.round(base * pricing.gstPercent) / 100;
  const total = Math.round((base + gst) * 100) / 100;
  const pay = async () => {
    if (!valid) return;
    setBusy(true); setMsg('');
    try {
      await loadRazorpay();
      const res = await fetch(`${API_BASE}/my-ai-calling/buy`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ units: n }) });
      const order = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(order.error || 'Could not start the payment');
      if (!window.Razorpay) throw new Error('Payment window is not available');
      const done = await new Promise<{ added: number; settings: MyAiCalling['settings'] }>((resolve, reject) => {
        const checkout = new window.Razorpay!({
          key: order.keyId || razorpayConfig.keyId,
          amount: order.order.amount,
          currency: order.order.currency || 'INR',
          name: razorpayConfig.businessName,
          description: `${n.toLocaleString('en-IN')} AI calling minutes`,
          image: `${window.location.origin}${razorpayConfig.logoPath}`,
          order_id: order.order.id,
          prefill: {
            name: localStorage.getItem('name') || '',
            email: localStorage.getItem('email') || '',
            contact: localStorage.getItem('phone') ? `+91${localStorage.getItem('phone')}` : ''
          },
          notes: { aiMinutes: String(n), address: razorpayConfig.notesAddress },
          theme: { color: razorpayConfig.themeColor },
          handler: async (response: any) => {
            try {
              const r = await fetch(`${API_BASE}/my-ai-calling/buy/verify`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify(response) });
              const d = await r.json().catch(() => ({}));
              if (!r.ok) throw new Error(d.error || 'Payment received, but we could not confirm it. Refresh in a minute.');
              resolve(d);
            } catch (err) { reject(err); }
          },
          modal: { ondismiss: () => reject(new Error('Payment was cancelled.')) }
        } as any);
        checkout.open();
      });
      onBought(done.settings, done.added);
      setMsg(`✅ ${done.added.toLocaleString('en-IN')} minutes added.`);
    } catch (err: any) { setMsg(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-xl border border-violet-200 bg-white p-4">
      <p className="flex items-center gap-2 font-bold text-violet-900"><ShoppingCart className="h-5 w-5" /> {first ? 'Buy AI calling minutes to start' : 'Buy more minutes'}</p>
      <p className="mt-1 text-xs text-slate-500">1 unit = 1 minute of AI talk time · ₹{pricing.rate.toFixed(2)} per unit + {pricing.gstPercent}% GST · {pricing.minUnits.toLocaleString('en-IN')} to {pricing.maxUnits.toLocaleString('en-IN')} units</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {[500, 1000, 2500, 5000, 10000].filter((v) => v >= pricing.minUnits && v <= pricing.maxUnits).map((v) => (
          <button key={v} type="button" onClick={() => setUnits(String(v))} aria-pressed={n === v}
            className={`rounded-full px-3 py-1 text-xs font-bold ${n === v ? 'bg-violet-600 text-white' : 'bg-violet-50 text-violet-800 hover:bg-violet-100'}`}>
            {v.toLocaleString('en-IN')}
          </button>
        ))}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-start">
        <label className="block text-sm font-semibold text-slate-700">Units (minutes)
          <input type="number" inputMode="numeric" min={pricing.minUnits} max={pricing.maxUnits} step={1} value={units}
            onChange={(e) => setUnits(e.target.value)}
            className={`mt-1 w-full rounded-lg border px-3 py-2 text-base font-bold ${units && !valid ? 'border-red-300 bg-red-50' : 'border-slate-300'}`} />
          {units !== '' && !valid && <span className="mt-1 block text-xs font-normal text-red-600">Enter {pricing.minUnits.toLocaleString('en-IN')} to {pricing.maxUnits.toLocaleString('en-IN')}</span>}
        </label>
        <div className="rounded-lg bg-slate-50 p-3 text-sm">
          <div className="flex justify-between"><span className="text-slate-600">{valid ? n.toLocaleString('en-IN') : 0} × ₹{pricing.rate.toFixed(2)}</span><span>{inr2(valid ? base : 0)}</span></div>
          <div className="flex justify-between"><span className="text-slate-600">GST {pricing.gstPercent}%</span><span>{inr2(valid ? gst : 0)}</span></div>
          <div className="mt-1 flex justify-between border-t border-slate-200 pt-1 font-black text-slate-900"><span>Total</span><span>{inr2(valid ? total : 0)}</span></div>
        </div>
      </div>
      <button type="button" disabled={!valid || busy} onClick={pay}
        className="mt-3 w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-violet-700 disabled:opacity-50 sm:w-auto">
        {busy ? 'Opening payment…' : `Pay ${inr2(valid ? total : 0)}`}
      </button>
      {msg && <p className={`mt-2 text-sm font-semibold ${msg.startsWith('✅') ? 'text-green-700' : 'text-red-600'}`}>{msg}</p>}
      {first && <p className="mt-2 text-xs text-slate-500">AI calling switches on as soon as the payment goes through. Only leads that come in after that are called.</p>}
    </div>
  );
};

// Subscription Plans > AI Calling Plan: what it costs, the balance, and buying minutes.
export const AiCallingPlan: React.FC<{ onOpenCalls?: () => void }> = ({ onOpenCalls }) => {
  const [data, setData] = useState<MyAiCalling | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetch(`${API_BASE}/my-ai-calling`, { headers: authHeaders() })
      .then(async (res) => { const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Could not load AI calling'); setData(d); })
      .catch((err) => setError(err.message));
  }, []);
  const s = data?.settings;
  const pricing = data?.pricing;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-black text-slate-950">AI Calling Plan</h1>
        <p className="mt-1 text-sm text-slate-600">Our AI agent calls every new lead within minutes, in the lead's language, answers questions about your project and asks for a site visit. Pay only for the minutes used. No monthly fee.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ['Price', pricing ? `₹${pricing.rate.toFixed(2)} / minute` : '—', pricing ? `+ ${pricing.gstPercent}% GST` : ''],
          ['Minutes left', s ? (s.minutesBalance || 0).toLocaleString('en-IN') : '—', s?.enabled ? (s.paused ? 'AI calling is paused' : 'AI calling is on') : 'AI calling is off'],
          ['Used so far', s ? (s.minutesUsed || 0).toLocaleString('en-IN') : '—', 'minutes']
        ].map(([k, v, sub]) => (
          <div key={k} className="rounded-xl border border-violet-100 bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{k}</p>
            <p className="mt-1 text-2xl font-black text-violet-900">{v}</p>
            {sub && <p className="text-xs text-slate-500">{sub}</p>}
          </div>
        ))}
      </div>
      <ul className="grid gap-1.5 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700 sm:grid-cols-2">
        {['Calls each new marketing lead automatically', data?.languages?.length ? `Languages: ${data.languages.join(', ')}` : 'Talks in the lead\'s language',
          'Recording, summary and outcome of every call', 'Calls again if the lead does not pick up', 'Calls only within the hours you choose', 'Pause or switch off any time'].map((t) => <li key={t}>✓ {t}</li>)}
      </ul>
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!data && !error && <div className="h-40 animate-pulse rounded-xl bg-slate-100" />}
      {data && (data.canBuy !== false) && pricing && (
        <BuyAiMinutes first={!s?.enabled} pricing={pricing} onBought={(settings) => setData((d) => (d ? { ...d, settings } : d))} />
      )}
      {data && data.canBuy === false && <p className="text-sm text-slate-600">Minutes are bought by the account owner.</p>}
      {onOpenCalls && s?.enabled && (
        <button type="button" onClick={onOpenCalls} className="text-sm font-bold text-violet-700 hover:underline">See your AI calls and settings →</button>
      )}
    </div>
  );
};

export const AiCallingPanel: React.FC = () => {
  const [data, setData] = useState<MyAiCalling | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [openId, setOpenId] = useState('');
  const [view, setView] = useState<'calls' | 'analytics' | 'improve'>('calls');
  const load = async () => {
    try {
      const res = await fetch(`${API_BASE}/my-ai-calling`, { headers: authHeaders() });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not load AI calling');
      setData(d); setError('');
    } catch (err: any) { setError(err.message); }
  };
  useEffect(() => { load(); }, []);
  const change = async (body: object) => {
    setSaving(true);
    try {
      const res = await fetch(`${API_BASE}/my-ai-calling`, { method: 'PATCH', headers: authHeaders(true), body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not save');
      setData((prev) => (prev ? { ...prev, settings: d.settings } : prev));
    } catch (err: any) { alert(err.message); } finally { setSaving(false); }
  };

  const bought = (settings: MyAiCalling['settings']) => { setData((prev) => (prev ? { ...prev, settings } : prev)); };
  if (error) return <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>;
  if (!data) return <div className="flex h-40 items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-violet-600" /></div>;
  const s = data.settings;
  // Off and never used: intro + buy. Off but with past calls: the history
  // stays visible below (calls are never deleted).
  if (!s.enabled && data.calls.length === 0) {
    return (
      <div className="rounded-xl border border-violet-200 bg-gradient-to-br from-violet-50 to-white p-6">
        <p className="flex items-center gap-2 text-lg font-bold text-violet-900"><Bot className="h-6 w-6" /> AI Calling</p>
        <p className="mt-2 text-sm text-slate-700">
          An AI voice agent calls every new Marketing Lead within minutes, in Telugu, English or Hindi. It tells the
          customer about your project, asks about BHK and budget, and books site visits. If the customer prefers a person,
          or does not pick up, the lead goes to your telecaller.
        </p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-700">
          <li>Every call is recorded, with a written summary on the lead</li>
          <li>Booked site visits get a confirmation call before the visit</li>
          <li>You only pay for minutes the AI actually talks</li>
        </ul>
        {data.pricing && data.canBuy ? (
          <div className="mt-4"><BuyAiMinutes first pricing={data.pricing} onBought={bought} /></div>
        ) : (
          <p className="mt-4 rounded-md bg-violet-100 px-3 py-2 text-sm font-semibold text-violet-900">
            Ask the builder (account owner) to buy AI calling minutes to switch on AI calling.
          </p>
        )}
      </div>
    );
  }
  const st = data.last30Days.byStatus;
  const total = Object.values(st).reduce((a, b) => a + b, 0);
  const lowMinutes = (s.minutesBalance || 0) <= 30;
  const tabs = (
    <div className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 text-sm font-semibold [scrollbar-width:none]" role="tablist">
      {([['calls', 'Calls & settings'], ['analytics', '📊 Analytics'], ['improve', '💡 Improve the AI']] as const).map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
          className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-2 ${view === k ? 'bg-violet-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
          {label}
        </button>
      ))}
    </div>
  );
  if (view === 'analytics') return <div className="space-y-4">{tabs}<AiCallingAnalytics /></div>;
  if (view === 'improve') return <div className="space-y-4">{tabs}<AiCallingImprove /></div>;
  return (
    <div className="space-y-4">
      {tabs}
      {!s.enabled && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="font-bold text-amber-900">AI calling is off: new leads are not being called.</p>
          <p className="mt-1 text-sm text-amber-800">Your past calls are below.{data.canBuy && data.pricing ? ' Buy minutes to switch it on again.' : ' Ask the builder (account owner) to buy minutes to switch it on again.'}</p>
          {data.canBuy && data.pricing && <div className="mt-3"><BuyAiMinutes pricing={data.pricing} onBought={bought} /></div>}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className={`rounded-xl p-4 text-white bg-gradient-to-br ${!s.enabled ? 'from-slate-400 to-slate-500' : s.paused ? 'from-slate-400 to-slate-500' : (s.minutesBalance || 0) > 0 ? 'from-violet-500 to-indigo-600' : 'from-red-500 to-rose-600'}`}>
          <p className="text-xs font-semibold opacity-90">Status</p>
          <p className="text-xl font-bold">{!s.enabled ? 'Off' : s.paused ? 'Paused' : (s.minutesBalance || 0) > 0 ? 'On' : 'No minutes'}</p>
        </div>
        <div className={`rounded-xl p-4 text-white bg-gradient-to-br ${lowMinutes ? 'from-amber-500 to-orange-600' : 'from-emerald-500 to-green-600'}`}>
          <p className="text-xs font-semibold opacity-90">Minutes left</p>
          <p className="text-xl font-bold">{s.minutesBalance || 0}</p>
          <p className="text-xs opacity-90">{s.minutesUsed || 0} used</p>
        </div>
        <div className="rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 p-4 text-white">
          <p className="text-xs font-semibold opacity-90">Calls (30 days)</p>
          <p className="text-xl font-bold">{total}</p>
          <p className="text-xs opacity-90">{st.connected || 0} connected · {data.last30Days.minutes} min</p>
        </div>
        <div className="rounded-xl bg-gradient-to-br from-fuchsia-500 to-purple-600 p-4 text-white">
          <p className="text-xs font-semibold opacity-90">Site visits booked</p>
          <p className="text-xl font-bold">{data.last30Days.byOutcome.site_visit || 0}</p>
          <p className="text-xs opacity-90">{data.last30Days.byOutcome.interested || 0} interested · {data.last30Days.byOutcome.wants_human || 0} want a person</p>
        </div>
      </div>
      {s.enabled && lowMinutes && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800 ring-1 ring-amber-200">Minutes are running low. Buy more below, or new leads will not be called.</p>}
      {!data.serverReady && <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">HomeFeet is finishing the AI calling setup. Calls will start soon.</p>}

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm">
        <label className="flex items-center gap-1 font-semibold text-slate-600">Language
          <select disabled={!data.canChange || saving} value={s.defaultLanguage} onChange={(e) => change({ defaultLanguage: e.target.value })} className="rounded border border-slate-200 px-2 py-1">
            {data.languages.map((l) => <option key={l}>{l}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 font-semibold text-slate-600">Call from
          <select disabled={!data.canChange || saving} value={s.startHour} onChange={(e) => change({ startHour: Number(e.target.value) })} className="rounded border border-slate-200 px-2 py-1">
            {HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 font-semibold text-slate-600">to
          <select disabled={!data.canChange || saving} value={s.endHour} onChange={(e) => change({ endHour: Number(e.target.value) })} className="rounded border border-slate-200 px-2 py-1">
            {HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </label>
        <span className="text-xs text-slate-500">Up to {s.maxAttempts || 5} tries per lead</span>
        {data.canChange && s.enabled && (
          <button type="button" disabled={saving} onClick={() => change({ paused: !s.paused })}
            className={`ml-auto flex items-center gap-1 rounded px-3 py-1.5 font-semibold text-white disabled:opacity-50 ${s.paused ? 'bg-green-600 hover:bg-green-700' : 'bg-slate-600 hover:bg-slate-700'}`}>
            {s.paused ? <><Play className="h-4 w-4" /> Resume AI calls</> : <><Pause className="h-4 w-4" /> Pause AI calls</>}
          </button>
        )}
      </div>

      {s.enabled && data.canBuy && data.pricing && <BuyAiMinutes pricing={data.pricing} onBought={bought} />}

      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
          <p className="font-bold text-slate-800">Recent AI calls</p>
          <button type="button" onClick={load} className="flex items-center gap-1 text-xs font-semibold text-violet-700 hover:underline"><RefreshCw className="h-3 w-3" /> Refresh</button>
        </div>
        {data.calls.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">No calls yet. New Marketing Leads will be called during your calling hours.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.calls.map((c) => {
              const o = OUTCOME_LABEL[c.outcome || ''];
              return (
                <div key={c.id} className="px-3 py-2">
                  {/* Phone: name | time, status | result, summary below. Desktop: one aligned row of columns. */}
                  <button type="button" onClick={() => setOpenId(openId === c.id ? '' : c.id)}
                    className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-left text-sm md:grid-cols-[7.5rem_minmax(0,13rem)_8.5rem_9.5rem_minmax(0,1fr)]">
                    <span className="order-2 text-right text-xs text-slate-500 md:order-1 md:text-left">{when(c.startedAt)}</span>
                    <span className="order-1 min-w-0 md:order-2">
                      <span className="block truncate font-semibold text-slate-800">{cleanName(c.leadName) || 'Lead'}</span>
                      <span className="block text-xs text-slate-500">{c.leadPhone}</span>
                    </span>
                    <span className="order-3 text-xs text-slate-600">
                      {STATUS_LABEL[c.status] || c.status}{c.duration ? <span className="text-slate-400"> · {dur(c.duration)}</span> : ''}
                    </span>
                    <span className="order-4 justify-self-end md:justify-self-start">
                      {o && <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${o.cls}`}>{o.label}</span>}
                    </span>
                    {c.summary
                      ? <span className="order-5 col-span-2 line-clamp-2 text-xs text-slate-600 md:col-span-1 md:line-clamp-1">{c.summary}</span>
                      : <span className="order-5 hidden md:block" />}
                  </button>
                  {openId === c.id && <div className="mt-2"><CallDetails call={c} leadId={c.leadId} /></div>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

// ---------- HomeFeet admin: activate builders, add minutes ----------
interface AdminBuilder {
  builderUserId: string; enabled: boolean; paused?: boolean; enabledAt?: string | null; defaultLanguage?: string;
  minutesBalance?: number; minutesUsed?: number; pricePerMinute?: number; maxAttempts?: number; lastError?: string;
  topUps: { at: string; minutes: number; amount: number; note?: string }[];
  owner: { firstName?: string; lastName?: string; phone?: string; builderCompanyName?: string } | null;
  last30Days: { calls: number; connected: number; minutes: number };
}

export const AdminAiCallingPanel: React.FC = () => {
  const [data, setData] = useState<{ missing: string[]; webhookUrl: string; builders: AdminBuilder[] } | null>(null);
  const [error, setError] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState('');
  const [topUp, setTopUp] = useState<Record<string, { minutes: string; amount: string; note: string }>>({});
  const [testPhone, setTestPhone] = useState('');
  const [testLang, setTestLang] = useState('Telugu');
  const [test, setTest] = useState<{ ok: boolean; message: string; using?: Record<string, string>; results: { label: string; ok: boolean; detail: string }[] } | null>(null);
  const runTest = async () => {
    if (!window.confirm(`Sarvam will call ${testPhone} (your own phone) to test the setup. Continue?`)) return;
    setBusy('test'); setTest(null);
    try {
      const res = await fetch(`${API_BASE}/admin/ai-calling/test`, { method: 'POST', headers: authHeaders(true), body: JSON.stringify({ phone: testPhone, language: testLang }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Test failed');
      setTest(d);
    } catch (err: any) { alert(err.message); } finally { setBusy(''); }
  };
  const load = async () => {
    try {
      const res = await fetch(`${API_BASE}/admin/ai-calling`, { headers: authHeaders() });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not load');
      setData(d); setError('');
    } catch (err: any) { setError(err.message); }
  };
  useEffect(() => { load(); }, []);
  const send = async (key: string, method: 'POST' | 'PATCH', path: string, body: object) => {
    setBusy(key);
    try {
      const res = await fetch(`${API_BASE}/admin/ai-calling${path}`, { method, headers: authHeaders(true), body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed');
      await load();
      return true;
    } catch (err: any) { alert(err.message); return false; } finally { setBusy(''); }
  };

  if (error) return <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>;
  if (!data) return <div className="flex h-40 items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-violet-600" /></div>;
  return (
    <div className="space-y-4">
      <div className={`rounded-lg p-4 text-sm ring-1 ${data.missing.length ? 'bg-amber-50 text-amber-900 ring-amber-200' : 'bg-green-50 text-green-900 ring-green-200'}`}>
        {data.missing.length ? (
          <>
            <p className="font-bold">Sarvam is not fully set up on the server yet. Add these on Render (Environment):</p>
            <p className="mt-1 font-mono text-xs">{data.missing.join(', ')}</p>
          </>
        ) : <p className="font-bold">✓ Sarvam is set up. AI calls will run for the builders switched on below.</p>}
        <p className="mt-2 text-xs">Webhook for the Sarvam agent: <span className="break-all font-mono">{data.webhookUrl}</span> (use the real key from Render).</p>
      </div>

      <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-violet-900">Test setup - call my own phone:</span>
          <input value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="your mobile" className="w-40 rounded border border-slate-200 px-2 py-1" />
          <select value={testLang} onChange={(e) => setTestLang(e.target.value)} className="rounded border border-slate-200 px-2 py-1">
            {['Telugu', 'English', 'Hindi'].map((l) => <option key={l}>{l}</option>)}
          </select>
          <button type="button" disabled={busy === 'test' || testPhone.replace(/\D/g, '').length < 10} onClick={runTest}
            className="rounded bg-violet-600 px-3 py-1 font-semibold text-white hover:bg-violet-700 disabled:opacity-50">{busy === 'test' ? 'Testing…' : 'Test call'}</button>
        </div>
        {test && (
          <div className="mt-2 space-y-1">
            <p className={`font-bold ${test.ok ? 'text-green-700' : 'text-red-700'}`}>{test.message}</p>
            {test.results.map((r) => (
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
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 text-sm">
        <span className="font-semibold text-slate-700">Add a builder (mobile number):</span>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98xxxxxxxx" className="w-40 rounded border border-slate-200 px-2 py-1" />
        <button type="button" disabled={busy === 'add' || phone.replace(/\D/g, '').length < 10}
          onClick={async () => { if (await send('add', 'POST', '', { phone })) setPhone(''); }}
          className="rounded bg-violet-600 px-3 py-1 font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Add</button>
      </div>

      {data.builders.length === 0 && <p className="text-sm text-slate-500">No builders added yet.</p>}
      {data.builders.map((b) => {
        const name = b.owner?.builderCompanyName || [b.owner?.firstName, b.owner?.lastName].filter(Boolean).join(' ') || b.builderUserId;
        const t = topUp[b.builderUserId] || { minutes: '', amount: '', note: '' };
        const setT = (patch: Partial<typeof t>) => setTopUp((p) => ({ ...p, [b.builderUserId]: { ...t, ...patch } }));
        return (
          <div key={b.builderUserId} className="rounded-lg border border-slate-200 bg-white p-4 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <p className="font-bold text-slate-800">{name}</p>
              <span className="text-xs text-slate-500">{b.owner?.phone}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${b.enabled ? (b.paused ? 'bg-slate-200 text-slate-700' : 'bg-green-100 text-green-800') : 'bg-red-100 text-red-700'}`}>
                {b.enabled ? (b.paused ? 'On · paused by builder' : 'On') : 'Off'}
              </span>
              <button type="button" disabled={busy === b.builderUserId}
                onClick={() => {
                  if (!b.enabled && !(b.minutesBalance || 0) && !window.confirm('This builder has 0 minutes. Switch on anyway?')) return;
                  send(b.builderUserId, 'PATCH', `/${b.builderUserId}`, { enabled: !b.enabled });
                }}
                className={`ml-auto rounded px-3 py-1 font-semibold text-white disabled:opacity-50 ${b.enabled ? 'bg-red-600 hover:bg-red-700' : 'bg-green-600 hover:bg-green-700'}`}>
                {b.enabled ? 'Switch off' : 'Switch on'}
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Minutes left <b>{b.minutesBalance || 0}</b> · used {b.minutesUsed || 0} · last 30 days: {b.last30Days.calls} calls, {b.last30Days.connected} connected, {b.last30Days.minutes} min
              {b.enabledAt && ` · on since ${when(b.enabledAt)}`} · {b.defaultLanguage}
            </p>
            {b.lastError && <p className="mt-1 text-xs text-red-600">Last error: {b.lastError}</p>}
            <p className="mt-1 text-[11px] text-slate-500">Amount empty = not paid yet: the minutes are charged from the builder's HomeFeet balance as they are used (₹{(b.pricePerMinute || 3.5).toFixed(2)}/min + 18% GST). Enter the amount if the builder already paid.</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-600">Add minutes:</span>
              <input value={t.minutes} onChange={(e) => setT({ minutes: e.target.value })} placeholder="minutes" className="w-24 rounded border border-slate-200 px-2 py-1 text-xs" />
              <input value={t.amount} onChange={(e) => setT({ amount: e.target.value })} placeholder="amount ₹" title="Leave empty if the builder has not paid: the minutes are then charged from their HomeFeet balance as they are used (price per minute + 18% GST). Enter the amount if they already paid." className="w-24 rounded border border-slate-200 px-2 py-1 text-xs" />
              <input value={t.note} onChange={(e) => setT({ note: e.target.value })} placeholder="note (UPI ref…)" className="w-40 rounded border border-slate-200 px-2 py-1 text-xs" />
              <button type="button" disabled={busy === b.builderUserId || !Number(t.minutes)}
                onClick={async () => {
                  if (await send(b.builderUserId, 'PATCH', `/${b.builderUserId}`, { addMinutes: Number(t.minutes), amount: Number(t.amount) || 0, note: t.note })) setT({ minutes: '', amount: '', note: '' });
                }}
                className="rounded bg-violet-600 px-3 py-1 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50">Add minutes</button>
              <label className="ml-auto flex items-center gap-1 text-xs text-slate-600">Price ₹/min
                <input type="number" min={0} step="0.5" defaultValue={b.pricePerMinute || 0}
                  onBlur={(e) => { if (Number(e.target.value) !== (b.pricePerMinute || 0)) send(b.builderUserId, 'PATCH', `/${b.builderUserId}`, { pricePerMinute: Number(e.target.value) }); }}
                  className="w-16 rounded border border-slate-200 px-1 py-0.5" />
              </label>
              <label className="flex items-center gap-1 text-xs text-slate-600">Tries
                <select value={b.maxAttempts || 5} onChange={(e) => send(b.builderUserId, 'PATCH', `/${b.builderUserId}`, { maxAttempts: Number(e.target.value) })} className="rounded border border-slate-200 px-1 py-0.5">
                  {[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}
                </select>
              </label>
            </div>
            {b.topUps.length > 0 && (
              <p className="mt-2 text-xs text-slate-500">
                Payments: {[...b.topUps].reverse().slice(0, 5).map((u) => `${when(u.at)}: +${u.minutes} min${u.amount ? ` (₹${u.amount})` : ''}${u.note ? ` ${u.note}` : ''}`).join(' · ')}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
};
