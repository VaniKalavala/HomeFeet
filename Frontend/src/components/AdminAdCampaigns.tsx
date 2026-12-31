import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Megaphone, RefreshCw } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { EditCampaignModal } from './AdCampaigns';
import LinkText from './LinkText';
import AdminPortalCampaigns from './AdminPortalCampaigns';

// Admin Panel > Ad Campaigns: review builders' campaign requests, launch them
// (automatically through Meta/Google, or by hand with their ids), pause,
// end, and see results. Plus what is set up on the server.

type PlatformResult = { campaignId?: string; formId?: string; adId?: string; status?: string; error?: string; spend?: number; impressions?: number; clicks?: number; leads?: number };
type Campaign = {
  _id: string; projectName: string; propertyId: string; ownerUserId: string; platforms: ('meta' | 'google')[]; mode: string;
  dailyBudget: number; days: number; startDate?: string; endDate?: string; radiusKm: number;
  detailedTargeting?: { mode: 'off' | 'curated' | 'custom'; interests: { id: string; name: string }[] };
  headline: string; primaryText: string; description: string; imageUrl: string; offer?: string; mediaType?: string; videoUrl?: string;
  pricing: { adBudget: number; serviceFee: number; gst: number; total: number };
  payment: { status: string; paymentId?: string };
  status: string; statusNote?: string; launchMethod?: string; leadCount: number; createdAt: string;
  mediaChange?: { status?: string; kind?: string; note?: string; at?: string | null };
  meta: PlatformResult; google: PlatformResult;
  links?: { meta?: string; metaAd?: string; metaBilling?: string; google?: string };
  extensions?: { at?: string; days?: number; by?: string; amount?: number }[];
  metaPage?: { id?: string; name?: string };
  history?: { at?: string; reason?: string }[];
  owner?: { firstName?: string; lastName?: string; phone?: string; email?: string } | null;
};
type Setup = {
  readiness: Record<string, string[]>;
  pricing: Record<string, number>;
  urls: Record<string, string>;
};

const NAME: Record<string, string> = { meta: 'Facebook/Instagram', google: 'Google' };
const STATUS_CLS: Record<string, string> = {
  awaiting_payment: 'bg-amber-100 text-amber-800', in_review: 'bg-blue-100 text-blue-800', live: 'bg-green-100 text-green-800',
  paused: 'bg-slate-200 text-slate-700', ended: 'bg-slate-100 text-slate-600', rejected: 'bg-red-100 text-red-700'
};
const rupees = (n: number) => `${(n || 0) < 0 ? '-' : ''}₹${Math.abs(Math.round(n || 0)).toLocaleString('en-IN')}`;
const day = (v?: string) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '');

const call = async (path: string, method = 'GET', body?: object) => {
  const token = localStorage.getItem('token');
  const res = await fetch(`${API_BASE}/admin/ad-campaigns${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};

const SETUP_ROWS: [string, string][] = [
  ['payments', 'Online payment (Razorpay)'],
  ['metaLeadWebhook', 'Phase 1 · Instant Facebook/Instagram leads'],
  ['googleLeadWebhook', 'Phase 1 · Instant Google leads'],
  ['metaAutomatic', 'Phase 2 · Automatic Facebook/Instagram campaigns'],
  ['googleAutomatic', 'Phase 2 · Automatic Google campaigns'],
  ['metaConnect', 'Phase 3 · Builders connect Facebook'],
  ['googleConnect', 'Phase 3 · Builders connect Google Ads']
];

// Admin-only detailed (interest) targeting for a campaign. Meta gets true interest
// targeting; Google Search gets the same interests as observation (keywords still
// drive delivery). Locked once the ad is launched. Ignored under Meta's HOUSING category.
type Interest = { id: string; name: string };
const CURATED_PREVIEW = 'property & construction interests (House, Apartment, Property development/investing, Real property…), business/investment interests, small-business-owner behaviour, job titles (Builder, Contractors, Doctors/Surgeons, Dentists, CEOs/Founders/Directors, IT managers…), employers (Real Estate Developer, Dentist), dental fields of study, and industries (Construction, Healthcare, IT, Legal, Finance…)';
const TargetingControl: React.FC<{ c: Campaign; onChanged: () => void }> = ({ c, onChanged }) => {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'off' | 'curated' | 'custom'>(c.detailedTargeting?.mode || 'off');
  const [interests, setInterests] = useState<Interest[]>(c.detailedTargeting?.interests || []);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<(Interest & { audience?: number })[]>([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const locked = Boolean(c.launchMethod) || c.platforms.some((p) => c[p]?.campaignId) || !['awaiting_payment', 'in_review'].includes(c.status);
  const search = async () => {
    if (q.trim().length < 2) return;
    setBusy('search'); setMsg('');
    try {
      const d = await call(`/meta-interests?q=${encodeURIComponent(q.trim())}`);
      setHits(d.interests || []);
    } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  const add = (i: Interest) => { if (!interests.some((x) => x.id === i.id)) setInterests((l) => [...l, { id: i.id, name: i.name }]); };
  const remove = (id: string) => setInterests((l) => l.filter((x) => x.id !== id));
  const save = async () => {
    setBusy('save'); setMsg('');
    try {
      await call(`/${c._id}/edit`, 'POST', { detailedTargeting: { mode, interests: mode === 'custom' ? interests : [] } });
      setMsg('Saved.'); onChanged();
    } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  const current = c.detailedTargeting?.mode || 'off';
  const summary = current === 'off' ? 'Broad (location + age only)' : current === 'curated' ? 'Curated real-estate interests' : `${(c.detailedTargeting?.interests || []).length} custom interest(s)`;
  const pill = (m: 'off' | 'curated' | 'custom', label: string) => (
    <button type="button" disabled={locked} onClick={() => setMode(m)} className={`rounded-full px-3 py-1 text-xs font-semibold ${mode === m ? 'bg-indigo-600 text-white' : 'border border-slate-300 text-slate-600'} disabled:opacity-50`}>{label}</button>
  );
  return (
    <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-1 font-bold text-slate-700">
        {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />} Detailed targeting
        <span className="ml-1 font-normal text-slate-500">· {summary}{locked ? ' · locked (launched)' : ''}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {pill('off', 'Off (broad)')}
            {pill('curated', 'Curated real-estate')}
            {pill('custom', 'Custom interests')}
          </div>
          {mode === 'curated' && <p className="text-slate-500">Targets people interested in: {CURATED_PREVIEW}</p>}
          {mode === 'custom' && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {interests.map((i) => (
                  <span key={i.id} className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 font-semibold text-indigo-800">
                    {i.name}{!locked && <button type="button" onClick={() => remove(i.id)} className="text-indigo-500 hover:text-indigo-900">×</button>}
                  </span>
                ))}
                {!interests.length && <span className="text-slate-400">No interests added yet.</span>}
              </div>
              {!locked && (
                <>
                  <div className="flex gap-1.5">
                    <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } }} placeholder="Search interests (e.g. Real estate)" className="flex-1 rounded border border-slate-300 px-2 py-1" />
                    <button type="button" disabled={busy === 'search'} onClick={search} className="rounded bg-slate-700 px-3 py-1 font-semibold text-white disabled:opacity-50">{busy === 'search' ? '…' : 'Search'}</button>
                  </div>
                  {hits.length > 0 && (
                    <div className="max-h-40 overflow-auto rounded border border-slate-200 bg-white">
                      {hits.map((h) => (
                        <button type="button" key={h.id} onClick={() => add(h)} disabled={interests.some((x) => x.id === h.id)} className="flex w-full items-center justify-between px-2 py-1 text-left hover:bg-indigo-50 disabled:opacity-40">
                          <span>{h.name}</span>
                          <span className="text-slate-400">{h.audience ? `${(h.audience / 1e6).toFixed(1)}M` : ''}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          <p className="text-[11px] text-slate-500">Meta uses these to narrow who sees the ad. Google (Search) adds them as observation only — keywords still drive delivery. Ignored under Meta's Housing special ad category.</p>
          {!locked && (
            <button type="button" disabled={Boolean(busy)} onClick={save} className="rounded-lg bg-indigo-600 px-3 py-1 font-semibold text-white disabled:opacity-50">{busy === 'save' ? 'Saving…' : 'Save targeting'}</button>
          )}
          {msg && <span className="ml-2 text-slate-600">{msg}</span>}
        </div>
      )}
    </div>
  );
};

const CampaignRow: React.FC<{ c: Campaign; onChanged: () => void; pricing?: Record<string, number>; page?: BuilderPageRow; pages: PageActions }> = ({ c, onChanged, pricing, page, pages }) => {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [manual, setManual] = useState<Record<string, Record<string, string>>>({
    meta: { campaignId: c.meta?.campaignId || '', formId: c.meta?.formId || '' },
    google: { campaignId: c.google?.campaignId || '' }
  });
  const [showManual, setShowManual] = useState(false);
  const [editing, setEditing] = useState(false);
  const [min, setMin] = useState(true);
  const [results, setResults] = useState<Record<string, Record<string, string>>>({});
  const run = async (key: string, fn: () => Promise<any>) => {
    setBusy(key); setMsg('');
    try {
      const r = await fn();
      if (r?.errors?.length) setMsg(r.errors.join(' · '));
      else setMsg('Done.');
      onChanged();
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setBusy('');
    }
  };
  const owner = c.owner ? `${[c.owner.firstName, c.owner.lastName].filter(Boolean).join(' ')} · ${c.owner.phone || ''}` : '';
  const btn = 'rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50';
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-base font-bold text-slate-900">{c.projectName}</p>
        <button type="button" disabled={Boolean(busy)} onClick={() => {
          const name = window.prompt('Rename this project. Updates the campaign, its listing and the ad text (headline / description). A live Facebook/Google ad keeps the old name until relaunched.', c.projectName);
          if (name === null || name.trim().length < 2 || name.trim() === c.projectName) return;
          run('rename', () => call(`/${c._id}/rename`, 'POST', { name: name.trim() }));
        }} className="text-xs font-semibold text-indigo-600 hover:underline disabled:opacity-50">{busy === 'rename' ? 'Renaming…' : 'Rename'}</button>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${STATUS_CLS[c.status] || 'bg-slate-100'}`}>{c.status.replace('_', ' ')}</span>
        {c.platforms.map((p) => <span key={p} className="rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold text-indigo-700">{NAME[p]}</span>)}
        <span className="text-xs text-slate-500">{c.mode === 'own_account' ? "Builder's own account" : 'HomeFeet account'}</span>
        {c.mode !== 'own_account' && c.platforms.includes('meta') && c.meta?.campaignId && (
          <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${c.metaPage?.id ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
            Page: {c.metaPage?.id ? `${c.metaPage.name || c.metaPage.id} (builder's)` : 'HomeFeet.in'}
          </span>
        )}
        <span className="ml-auto text-xs text-slate-500">requested {day(c.createdAt)} · {owner}</span>
        <button type="button" onClick={() => setMin((v) => !v)} title={min ? 'Show' : 'Minimize'} className="flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-0.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">
          {min ? <><ChevronDown className="h-3.5 w-3.5" /> Show</> : <><ChevronUp className="h-3.5 w-3.5" /> Minimize</>}
        </button>
      </div>
      {min ? (
        <p className="mt-1 text-xs text-slate-500">
          {rupees(c.dailyBudget)}/day × {c.days} days ({day(c.startDate)} – {day(c.endDate)}) · {c.leadCount} leads in HomeFeet · spend {rupees(c.platforms.reduce((t, p) => t + (c[p].spend || 0), 0))}
          {c.statusNote ? ' · ⚠ see note (Show)' : ''}
        </p>
      ) : (
      <>
      <p className="mt-1 text-xs text-slate-600">
        {rupees(c.dailyBudget)}/day × {c.days} days ({day(c.startDate)} – {day(c.endDate)}) · {c.radiusKm} km ·
        {' '}paid {rupees(c.pricing.total)} ({c.payment.status || 'not paid'}{c.payment.paymentId === 'offline' ? ', offline' : ''}) · {c.leadCount} leads in HomeFeet
        {c.launchMethod ? ` · launched ${c.launchMethod === 'api' ? 'automatically' : 'by hand'}` : ''}
        {c.history?.length ? ` · launched again ${c.history.length}×` : ''}
        {c.extensions?.length ? ` · continued ${c.extensions.length}× (+${c.extensions.reduce((t, e) => t + (e.days || 0), 0)} days${c.extensions.some((e) => e.by === 'builder') ? ', builder paid' : ''})` : ''}
      </p>
      {c.mode !== 'own_account' && c.platforms.includes('meta') && <BuilderPageLine c={c} page={page} pages={pages} />}
      {c.statusNote && <p className="text-xs font-semibold text-red-700"><LinkText text={c.statusNote} /></p>}
      {['needs_admin', 'failed'].includes(c.mediaChange?.status || '') && (
        <div className="mt-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200">
          {c.mediaChange?.kind === 'text'
            ? <p className="font-bold">The ad text was changed on {day(c.mediaChange?.at || undefined)}. Put the new headline/text (below) on the ad{c.meta?.adId ? ` (Facebook ad ${c.meta.adId})` : ''}{c.google?.campaignId ? ` and the Google ad (campaign ${c.google.campaignId})` : ''}.</p>
            : <p className="font-bold">Builder changed the ad {c.mediaType === 'video' ? 'video' : 'banner'} on {day(c.mediaChange?.at || undefined)}. Put it on the Facebook/Instagram ad{c.meta?.adId ? ` (ad ${c.meta.adId})` : ''} in Ads Manager.</p>}
          {c.mediaChange?.status === 'failed' && <p className="mt-1">{c.mediaChange.note}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {c.mediaChange?.kind !== 'text' && <a href={c.imageUrl} target="_blank" rel="noreferrer" className="font-semibold text-teal-700 hover:underline">Open new banner</a>}
            {c.mediaChange?.kind !== 'text' && c.mediaType === 'video' && c.videoUrl && <a href={c.videoUrl} target="_blank" rel="noreferrer" className="font-semibold text-teal-700 hover:underline">Open new video</a>}
            <button type="button" disabled={Boolean(busy)} onClick={() => run('media', () => call(`/${c._id}/media-done`, 'POST'))} className={`${btn} bg-green-600 text-white`}>Done – updated in Ads Manager</button>
            {c.launchMethod === 'api' && c.meta?.adId && (
              <button type="button" disabled={Boolean(busy)} onClick={() => run('media-retry', () => call(`/${c._id}/media-done`, 'POST', { retry: true }))} className={`${btn} border border-slate-300`}>
                {busy === 'media-retry' ? 'Updating…' : 'Retry automatically'}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="mt-2 grid gap-3 md:grid-cols-[160px_1fr]">
        {c.mediaType === 'video' && c.videoUrl
          ? <video src={c.videoUrl} poster={c.imageUrl || undefined} controls muted playsInline className="w-full rounded-lg bg-black" />
          : c.imageUrl ? <img src={c.imageUrl} alt="" className="aspect-[1.91/1] w-full rounded-lg object-cover ring-1 ring-slate-200" /> : <div />}
        <div className="text-xs">
          <p className="font-bold text-slate-900">{c.headline}</p>
          <p className="text-slate-700">{c.primaryText}</p>
          <p className="text-slate-500">{c.description}{c.offer ? ` · Offer: ${c.offer}` : ''}</p>
          {c.platforms.map((p) => (
            <p key={p} className="mt-1">
              <b>{NAME[p]}:</b> {c[p].campaignId
                ? (c.links?.[p]
                  ? <a href={c.links[p]} target="_blank" rel="noreferrer" className="font-semibold text-teal-700 hover:underline">campaign {c[p].campaignId}</a>
                  : `campaign ${c[p].campaignId}`)
                : 'not created'}{c[p].formId ? ` · form ${c[p].formId}` : ''}
              {' · '}spend {rupees(c[p].spend || 0)} · shown {(c[p].impressions || 0).toLocaleString('en-IN')} · clicks {c[p].clicks || 0} · leads {c[p].leads || 0}
              {c[p].error && <span className="text-red-600"> · <LinkText text={c[p].error} /></span>}
            </p>
          ))}
        </div>
      </div>

      <TargetingControl c={c} onChanged={onChanged} />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {c.status === 'awaiting_payment' && (
          <button type="button" disabled={Boolean(busy)} onClick={() => run('paid', () => call(`/${c._id}/mark-paid`, 'POST'))} className={`${btn} border border-slate-300`}>Mark paid (offline)</button>
        )}
        {['awaiting_payment', 'in_review', 'live', 'paused'].includes(c.status) && (
          <button type="button" disabled={Boolean(busy) || c.mediaChange?.status === 'applying'} onClick={() => setEditing(true)} className={`${btn} border border-slate-300`}>Edit ad (dates, text, price)</button>
        )}
        {['in_review', 'paused'].includes(c.status) && !c.launchMethod && (
          <button type="button" disabled={Boolean(busy)} onClick={() => run('launch', () => call(`/${c._id}/launch`, 'POST'))} className={`${btn} bg-green-600 text-white`}>
            {busy === 'launch' ? 'Launching…' : 'Approve & launch automatically'}
          </button>
        )}
        {['in_review', 'live', 'paused'].includes(c.status) && (
          <button type="button" onClick={() => setShowManual((v) => !v)} className={`${btn} border border-slate-300`}>{c.status === 'in_review' ? 'Launched by hand – enter ids' : 'Edit ids'}</button>
        )}
        {c.status === 'live' && <button type="button" disabled={Boolean(busy)} onClick={() => run('pause', () => call(`/${c._id}/pause`, 'POST'))} className={`${btn} border border-slate-300`}>Pause</button>}
        {c.status === 'paused' && <button type="button" disabled={Boolean(busy)} onClick={() => run('resume', () => call(`/${c._id}/resume`, 'POST'))} className={`${btn} border border-green-300 text-green-700`}>Resume</button>}
        {['live', 'paused'].includes(c.status) && <button type="button" disabled={Boolean(busy)} onClick={() => run('end', () => call(`/${c._id}/end`, 'POST'))} className={`${btn} border border-slate-300`}>End campaign</button>}
        {['live', 'paused', 'ended'].includes(c.status) && c.platforms.some((p) => c[p]?.campaignId) && (
          <button type="button" disabled={Boolean(busy)} onClick={() => {
            const spent = c.platforms.reduce((t, p) => t + (c[p].spend || 0), 0);
            // Days the unspent paid budget still covers (HomeFeet account).
            const left = c.mode === 'own_account' ? 1 : Math.max(1, Math.floor(((c.pricing?.adBudget || 0) - spent) / (c.dailyBudget || 1)));
            const answer = window.prompt(
              `Continue the SAME campaign for "${c.projectName}"?

Same Facebook/Google campaign, ad, lead form and results – nothing new is created. `
              + `Use this after the Facebook balance ran out (add funds first) or when it ended.

Spent so far ${rupees(spent)} of ${rupees(c.pricing?.adBudget || 0)} paid ad budget.

How many days to add (from today, or from the end date if it is still ahead)?`,
              String(left)
            );
            if (answer === null) return;
            const days = Math.round(Number(answer) || 0);
            if (days < 1) { setMsg('Enter a number of days (1 or more).'); return; }
            run('continue', () => call(`/${c._id}/continue`, 'POST', { days, reason: 'Continued by admin' }));
          }} className={`${btn} bg-teal-600 text-white`}>{busy === 'continue' ? 'Continuing…' : 'Continue same campaign'}</button>
        )}
        {c.links?.metaBilling && (
          <a href={c.links.metaBilling} target="_blank" rel="noreferrer" title="Billing & payments of this ad account" className={`${btn} flex items-center gap-1 border border-blue-300 text-blue-700`}>
            <ExternalLink className="h-3.5 w-3.5" /> Add funds on Facebook
          </a>
        )}
        {['live', 'paused', 'ended'].includes(c.status) && c.platforms.some((p) => c[p]?.campaignId) && (
          <button type="button" disabled={Boolean(busy)} onClick={() => {
            const spent = c.platforms.reduce((t, p) => t + (c[p].spend || 0), 0);
            const reason = window.prompt(
              `Launch "${c.projectName}" again?

Only for an ad that was deleted or never ran. (Stopped because Facebook funds ran out? Cancel and use "Continue same campaign".)

The old ad is switched off and the campaign reopens for review — set the detailed targeting (Curated / Custom) and Page if you want, then click "Approve & launch automatically". A new Facebook/Instagram campaign then runs for ${rupees(c.dailyBudget)}/day × ${c.days} days. `
              + `Already spent on the old one: ${rupees(spent)}.

Reason (for the record):`,
              'Deleted in Ads Manager by mistake'
            );
            if (reason === null) return;
            const lastForm = c.meta?.formId || '';
            const formId = c.platforms.includes('meta') ? window.prompt(
              'Lead form for the new Facebook/Instagram ad:\n\n'
              + (lastForm ? `• Keep ${lastForm} to reuse the previous form\n` : '')
              + '• Or paste another form ID (Meta Business Suite → Instant forms → the form → its ID)\n'
              + '• Or clear the box to create a new form',
              lastForm
            ) : '';
            if (formId === null) return;
            run('relaunch', () => call(`/${c._id}/relaunch`, 'POST', { reason, formId: formId.trim() }));
          }} className={`${btn} border border-green-300 text-green-700`}>{busy === 'relaunch' ? 'Reopening…' : 'Launch again (new campaign)'}</button>
        )}
        {c.links?.meta && (
          <a href={c.links.meta} target="_blank" rel="noreferrer" className={`${btn} flex items-center gap-1 border border-blue-300 text-blue-700`}>
            <ExternalLink className="h-3.5 w-3.5" /> Open in Facebook Ads Manager
          </a>
        )}
        {c.links?.metaAd && (
          <a href={c.links.metaAd} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline">
            <ExternalLink className="h-3.5 w-3.5" /> See the ad
          </a>
        )}
        {c.links?.google && (
          <a href={c.links.google} target="_blank" rel="noreferrer" className={`${btn} flex items-center gap-1 border border-slate-300`}>
            <ExternalLink className="h-3.5 w-3.5" /> Open in Google Ads
          </a>
        )}
        {['live', 'paused', 'ended'].includes(c.status) && (
          <button type="button" disabled={Boolean(busy)} onClick={() => run('refresh', () => call(`/${c._id}/refresh`, 'POST'))} className="flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline">
            <RefreshCw className={`h-3.5 w-3.5 ${busy === 'refresh' ? 'animate-spin' : ''}`} /> Sync results
          </button>
        )}
        {['awaiting_payment', 'in_review'].includes(c.status) && (
          <button type="button" disabled={Boolean(busy)} onClick={() => {
            const reason = window.prompt('Reason shown to the builder (e.g. image not allowed by ad rules):');
            if (reason) run('reject', () => call(`/${c._id}/reject`, 'POST', { reason }));
          }} className={`${btn} text-red-600 hover:bg-red-50`}>Reject</button>
        )}
      </div>

      {editing && (
        <EditCampaignModal campaign={c as any} minDailyBudget={pricing?.minDailyBudget} minDays={pricing?.minDays} maxDays={pricing?.maxDays}
          save={(body) => call(`/${c._id}/edit`, 'POST', body)}
          loadDraft={async () => (await call(`/${c._id}/draft`)).draft}
          onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); setMsg('Saved.'); onChanged(); }} />
      )}
      {showManual && (
        <div className="mt-2 space-y-2 rounded-lg bg-slate-50 p-3 text-xs">
          <p className="text-slate-600">Created the ads yourself in Meta Ads Manager / Google Ads? Enter their ids so leads are matched to this campaign instantly.</p>
          {c.platforms.map((p) => (
            <div key={p} className="flex flex-wrap items-center gap-2">
              <b className="w-36">{NAME[p]}</b>
              <input value={manual[p]?.campaignId || ''} onChange={(e) => setManual((m) => ({ ...m, [p]: { ...m[p], campaignId: e.target.value } }))} placeholder="Campaign id" className="rounded border border-slate-300 px-2 py-1" />
              {p === 'meta' && <input value={manual.meta?.formId || ''} onChange={(e) => setManual((m) => ({ ...m, meta: { ...m.meta, formId: e.target.value } }))} placeholder="Instant form (lead form) id" className="rounded border border-slate-300 px-2 py-1" />}
            </div>
          ))}
          <button type="button" disabled={Boolean(busy)} onClick={() => run('manual', () => call(`/${c._id}/launch`, 'POST', { manual }))} className={`${btn} bg-teal-600 text-white`}>Save & mark live</button>
          {c.launchMethod === 'manual' && c.platforms.map((p) => (
            <div key={`r-${p}`} className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2">
              <b className="w-36">{NAME[p]} results</b>
              {['spend', 'impressions', 'clicks', 'leads'].map((k) => (
                <input key={k} type="number" placeholder={k} value={results[p]?.[k] ?? ''} onChange={(e) => setResults((r) => ({ ...r, [p]: { ...r[p], [k]: e.target.value } }))} className="w-24 rounded border border-slate-300 px-2 py-1" />
              ))}
              <button type="button" disabled={Boolean(busy)} onClick={() => run('results', () => call(`/${c._id}/results`, 'PATCH', { platform: p, ...results[p] }))} className={`${btn} border border-slate-300`}>Save results</button>
            </div>
          ))}
        </div>
      )}
      {msg && <p className="mt-2 text-xs font-semibold text-slate-800"><LinkText text={msg} /></p>}
      </>
      )}
    </div>
  );
};

// Is there enough money on HomeFeet's Meta ad account for the live campaigns?
type MetaFunds = {
  account: { name?: string; currency?: string; active?: boolean; prepaid?: boolean; paymentMethod?: string; available?: number | null; amountSpent?: number; billingUrl?: string; error?: string };
  gstPercent: number; level: 'ok' | 'amber' | 'red' | 'unknown'; message: string;
  live: { id: string; projectName: string; perDay: number; daysLeft: number; needed: number }[];
  perDay: number; perDayWithGst: number; neededTillEnd: number; neededTillEndWithGst: number;
  daysCovered: number | null; topUp: number | null; receivedForMeta: number; spentOnMeta: number; unspent: number;
  projects?: { id: string; projectName: string; owner: string; status: string; endDate?: string; paid: number; spent: number; left: number; daysLeft: number; needed: number; shortfall: number; nextBill?: number }[];
};
const LEVEL_CLS: Record<string, string> = {
  red: 'border-red-300 bg-red-50', amber: 'border-amber-300 bg-amber-50', ok: 'border-slate-200 bg-white', unknown: 'border-slate-200 bg-white'
};
export const MetaFundsPanel: React.FC = () => {
  const [f, setF] = useState<MetaFunds | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try { setF(await call('/meta-funds')); setError(''); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  useEffect(() => { load(); }, []);
  if (!f) return error ? <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">Meta funds: {error}</p> : <p className="text-sm text-slate-500">Reading HomeFeet's Meta ad account…</p>;
  const a = f.account;
  const row = (label: string, value: React.ReactNode, note?: string) => (
    <p className="flex flex-wrap gap-x-2"><span className="w-64 text-slate-600">{label}</span><b className="text-slate-900">{value}</b>{note && <span className="text-slate-500">{note}</span>}</p>
  );
  return (
    <div className={`rounded-xl border p-4 text-sm ${LEVEL_CLS[f.level] || LEVEL_CLS.ok}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-bold text-slate-900">Meta funds</p>
        <span className="text-xs text-slate-500">HomeFeet ad account{a.name ? `: ${a.name}` : ''}</span>
        <button type="button" onClick={load} disabled={busy} className="ml-auto flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5" /> {busy ? 'Reading…' : 'Refresh'}</button>
        {a.billingUrl && <a href={a.billingUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700">Add funds on Meta <ExternalLink className="h-3.5 w-3.5" /></a>}
      </div>
      {f.message && <p className={`mt-1 text-xs font-semibold ${f.level === 'red' ? 'text-red-700' : f.level === 'amber' ? 'text-amber-800' : 'text-slate-700'}`}>{f.level === 'red' ? '⚠️ ' : ''}{f.message}</p>}
      <div className="mt-2 space-y-0.5 text-xs">
        {!a.error && row('Payment on Meta', a.prepaid ? 'Prepaid funds' : 'Automatic (card / UPI)', a.paymentMethod)}
        {a.prepaid && row('Balance left on Meta', a.available != null ? rupees(a.available) : 'not shown by Meta', a.available == null ? 'open Billing on Meta to see it' : undefined)}
        {row('Live campaigns need per day', `${rupees(f.perDayWithGst)}`, `${rupees(f.perDay)} + ${f.gstPercent}% GST${f.live.length ? ` · ${f.live.map((c) => `${c.projectName} ${rupees(c.perDay)}`).join(', ')}` : ' · no live Facebook campaigns'}`)}
        {a.prepaid && f.daysCovered != null && row('Balance lasts', `~${f.daysCovered.toFixed(1)} days`)}
        {f.live.length > 0 && row('Needed till all live campaigns end', rupees(f.neededTillEndWithGst), `${rupees(f.neededTillEnd)} + GST`)}
        {a.prepaid && f.topUp != null && f.live.length > 0 && row('Suggested top-up', f.topUp > 0 ? rupees(f.topUp) : 'none needed')}
        <div className="my-1 border-t border-slate-200" />
        {row('Builders paid HomeFeet for Facebook ads', rupees(f.receivedForMeta), 'ad budget only, all time')}
        {row('Meta spent on these campaigns', rupees(f.spentOnMeta), 'as last synced')}
        {row('Builder money not yet spent on Meta', rupees(f.unspent))}
      </div>
      {(f.projects || []).length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <p className="mb-1 text-xs font-bold text-slate-800">Project-wise <span className="font-normal text-slate-500">(each builder sees their own row on their campaign card)</span></p>
          <table className="w-full text-left text-xs">
            <thead className="text-slate-500">
              <tr>{['Project', 'Builder / owner', 'Status', 'Paid for ads', 'Spent', 'Left', 'Days left', 'Needs till end', ''].map((h) => <th key={h} className="py-1 pr-3 font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody>
              {f.projects!.map((p) => (
                <tr key={p.id} className="border-t border-slate-200">
                  <td className="py-1 pr-3 font-semibold text-slate-900">{p.projectName}</td>
                  <td className="py-1 pr-3">{p.owner}</td>
                  <td className="py-1 pr-3">{p.status.replace('_', ' ')}</td>
                  <td className="py-1 pr-3">{rupees(p.paid)}</td>
                  <td className="py-1 pr-3">{rupees(p.spent)}</td>
                  <td className={`py-1 pr-3 font-semibold ${p.left < 0 ? 'text-red-700' : 'text-green-700'}`}>{rupees(p.left)}</td>
                  <td className="py-1 pr-3">{p.status === 'live' ? p.daysLeft : '–'}</td>
                  <td className="py-1 pr-3">{p.status === 'live' ? rupees(p.needed) : '–'}</td>
                  <td className="py-1 pr-3">
                    {(p.nextBill || 0) > 0 ? <span className="font-semibold text-red-700">HomeFeet paid {rupees(p.nextBill || 0)} extra · added to the builder's next payment</span>
                      : (p.nextBill || 0) < 0 ? <span className="font-semibold text-blue-700">{rupees(-(p.nextBill || 0))} unused · taken off the builder's next payment</span>
                      : p.left < 0 ? <span className="font-semibold text-slate-600">extra spend already collected</span>
                      : p.shortfall > 0 ? <span className="font-semibold text-amber-800">short {rupees(p.shortfall)}</span>
                      : p.status === 'live' ? <span className="text-green-700">covered</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// Builders' own Facebook Pages shared with HomeFeet (ads under their name).
type BuilderPageRow = {
  userId: string; input: string; pageId?: string; name?: string; link?: string; status: string; message?: string;
  leadsOk?: boolean; leadsError?: string; useForAds?: boolean; checkedAt?: string | null;
  leadTerms?: 'accepted' | 'not_accepted' | 'unknown'; leadTermsUrl?: string;
  owner?: { firstName?: string; lastName?: string; phone?: string; builderCompanyName?: string } | null;
};
const PAGE_CLS: Record<string, string> = {
  shared: 'bg-green-100 text-green-800', needs_assign: 'bg-red-100 text-red-700',
  missing_permission: 'bg-amber-100 text-amber-800', not_shared: 'bg-amber-100 text-amber-800', pending: 'bg-slate-100 text-slate-700'
};
const PAGE_LABEL: Record<string, string> = {
  shared: 'Ready ✓', needs_assign: 'Shared – assign to system user', missing_permission: 'No "Ads" access', not_shared: 'Not shared yet', pending: 'Not checked'
};

type PageActions = { busy: string; check: (userId: string) => void; setUse: (userId: string, on: boolean) => void; save: (userId: string, current?: string) => void; remove: (userId: string) => void };

// The builder's own Facebook Page, under each of their campaigns.
const BuilderPageLine: React.FC<{ c: Campaign; page?: BuilderPageRow; pages: PageActions }> = ({ c, page, pages }) => {
  const created = Boolean(c.meta?.campaignId);
  const ready = page?.status === 'shared';
  const willUse = ready && page?.useForAds;
  let note = '';
  if (!page) note = 'No Page added by the builder: ads run under HomeFeet\'s Page.';
  else if (created) note = c.metaPage?.id ? '' : 'This ad was created under HomeFeet\'s Page. To show the builder\'s Page: Pause, then "Launch again (new campaign)".';
  else if (willUse) note = 'Launch will run this ad under the builder\'s Page.';
  else if (ready) note = 'Builder switched it off: launch will use HomeFeet\'s Page. Switch it on first.';
  else note = 'Page not ready: launch will use HomeFeet\'s Page.';
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-2 py-1.5 text-xs">
      <span className="font-semibold text-slate-700">Builder's Facebook Page:</span>
      {page ? (
        <>
          <span>{page.link ? <a href={page.link} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 hover:underline">{page.name || page.pageId}</a> : (page.name || page.input)}{page.pageId ? ` (${page.pageId})` : ''}</span>
          <span className={`rounded-full px-2 py-0.5 font-bold ${PAGE_CLS[page.status] || 'bg-slate-100'}`}>{PAGE_LABEL[page.status] || page.status}</span>
          {ready && (
            <label className="flex items-center gap-1 text-slate-700">
              <input type="checkbox" checked={Boolean(page.useForAds)} disabled={Boolean(pages.busy)} onChange={(e) => pages.setUse(page.userId, e.target.checked)} />
              use for new ads
            </label>
          )}
          {page.leadsError && <span className="text-amber-700">{page.leadsError}</span>}
          {ready && page.leadTerms === 'not_accepted' && (
            <span className="rounded-full bg-red-100 px-2 py-0.5 font-bold text-red-700">Lead Ads terms not accepted</span>
          )}
          <button type="button" disabled={Boolean(pages.busy)} onClick={() => pages.check(page.userId)} className="font-semibold text-teal-700 hover:underline disabled:opacity-50">{pages.busy === page.userId ? 'Checking…' : 'Check again'}</button>
          <button type="button" disabled={Boolean(pages.busy)} onClick={() => pages.save(page.userId, page.link || page.input)} className="font-semibold text-slate-700 hover:underline disabled:opacity-50">Change Page</button>
          <button type="button" disabled={Boolean(pages.busy)} onClick={() => pages.remove(page.userId)} className="font-semibold text-red-600 hover:underline disabled:opacity-50">Remove</button>
        </>
      ) : (
        <>
          <span className="text-slate-500">none</span>
          <button type="button" disabled={Boolean(pages.busy)} onClick={() => pages.save(c.ownerUserId)} className="font-semibold text-teal-700 hover:underline disabled:opacity-50">{pages.busy === c.ownerUserId ? 'Checking…' : "+ Add builder's Page"}</button>
        </>
      )}
      {note && <span className={`w-full ${willUse || (created && c.metaPage?.id) ? 'text-green-700' : 'text-slate-600'}`}>{note}</span>}
      {page && page.leadTerms !== 'accepted' && page.leadTermsUrl && (
        <p className={`w-full ${page.leadTerms === 'not_accepted' ? 'font-semibold text-red-700' : 'text-slate-500'}`}>
          {page.leadTerms === 'not_accepted' ? 'Facebook will refuse lead ads on this Page until a Page admin accepts the Lead Ads terms: ' : 'Before the first lead ad, a Page admin must accept Facebook\'s Lead Ads terms (once): '}
          <a href={page.leadTermsUrl} target="_blank" rel="noreferrer" className="break-all underline">{page.leadTermsUrl}</a>
          {' '}(send this link to the builder). Then "Check again".
        </p>
      )}
      {page?.status === 'needs_assign' && (
        <p className="w-full text-red-700">
          Business settings → Accounts → <b>Pages</b> → {page.name || 'this Page'} (shared by a partner) → <b>Assign people / System users</b> → the system user behind META_ADS_ACCESS_TOKEN → <b>Full control</b> → then "Check again".
        </p>
      )}
    </div>
  );
};

// HomeFeet's Business ID, and Pages of builders with no campaign in this list.
const BuilderPagesPanel: React.FC<{ businessId: string; rows: BuilderPageRow[]; campaigns: Campaign[]; pages: PageActions }> = ({ businessId, rows, campaigns, pages }) => {
  const withCampaign = new Set(campaigns.map((c) => c.ownerUserId));
  const others = rows.filter((r) => !withCampaign.has(r.userId));
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <p className="font-bold text-slate-900">Builders' Facebook Pages <span className="text-xs font-normal text-slate-500">shown under each builder's campaign below</span></p>
      {businessId
        ? <p className="mt-1 text-xs text-slate-700">HomeFeet Business ID (builders share their Page with this): <b className="font-mono">{businessId}</b></p>
        : <p className="mt-1 text-xs font-semibold text-amber-700">Could not read HomeFeet's Business ID from the ad account. Set META_BUSINESS_ID on Render (Meta Business settings → Business info).</p>}
      {others.length > 0 && (
        <div className="mt-2 divide-y divide-slate-100">
          <p className="text-xs text-slate-500">Builders with a Page but no campaign here:</p>
          {others.map((r) => (
            <div key={r.userId} className="flex flex-wrap items-center gap-2 py-2 text-xs">
              <b className="text-slate-900">{r.owner?.builderCompanyName || [r.owner?.firstName, r.owner?.lastName].filter(Boolean).join(' ') || 'User'}</b>
              <span className="text-slate-500">{r.owner?.phone}</span>
              <span>→ {r.name || r.pageId || r.input}{r.pageId && r.name ? ` (${r.pageId})` : ''}</span>
              <span className={`rounded-full px-2 py-0.5 font-bold ${PAGE_CLS[r.status] || 'bg-slate-100'}`}>{PAGE_LABEL[r.status] || r.status}</span>
              <button type="button" disabled={Boolean(pages.busy)} onClick={() => pages.check(r.userId)} className="ml-auto font-semibold text-teal-700 hover:underline disabled:opacity-50">{pages.busy === r.userId ? 'Checking…' : 'Check again'}</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

type MetaCheck = {
  ok?: boolean; tokenSource: string; problems: string[];
  configured: { adAccountId?: string; pageId?: string; instagramId?: string };
  token?: { valid?: boolean; app?: string; appId?: string; type?: string; expires?: string; scopes?: string[]; error?: string };
  adAccounts: { id: string; name: string; status: number; currency: string }[]; adAccountsError?: string;
  pages: { id: string; name: string; instagramId: string }[]; pagesError?: string;
  portal?: MetaCheck;
};

const CheckResult: React.FC<{ r: MetaCheck; names: { account: string; page: string; instagram: string; ok: string } }> = ({ r, names }) => {
  const mark = (match: boolean) => (match ? 'bg-green-100 font-bold text-green-800' : '');
  return (
        <div className="mt-3 space-y-2 text-xs">
          {r.ok
            ? <p className="rounded bg-green-50 px-3 py-2 font-semibold text-green-800">✓ All good. {names.ok}</p>
            : <ul className="space-y-1 rounded bg-red-50 px-3 py-2 text-red-800">{r.problems.map((p) => <li key={p}>✕ {p}</li>)}</ul>}
          <p><b>On Render now:</b> {names.account} = <code>{r.configured.adAccountId || '(empty)'}</code> · {names.page} = <code>{r.configured.pageId || '(empty)'}</code>{r.configured.instagramId ? <> · {names.instagram} = <code>{r.configured.instagramId}</code></> : null}</p>
          <p><b>Token used:</b> {r.tokenSource}{r.token && !r.token.error ? ` · app ${r.token.app || r.token.appId} · ${r.token.type} · expires ${r.token.expires}` : ''}</p>
          {r.token?.scopes && <p className="text-slate-500">Permissions: {r.token.scopes.join(', ') || 'none'}</p>}
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <p className="font-bold">Ad accounts this token can use → put the id in {names.account}</p>
              {r.adAccountsError && <p className="text-red-700">{r.adAccountsError}</p>}
              {r.adAccounts.length === 0 && !r.adAccountsError && <p className="text-slate-500">None. Assign the ad account to the system user (Full control) and generate a new token.</p>}
              {r.adAccounts.map((a) => (
                <p key={a.id} className={`rounded px-1 ${mark(a.id === r.configured.adAccountId)}`}><code>{a.id}</code> · {a.name} · {a.currency}{a.status !== 1 ? ' · not active' : ''}</p>
              ))}
            </div>
            <div>
              <p className="font-bold">Pages this token can use → put the id in {names.page}</p>
              {r.pagesError && <p className="text-red-700">{r.pagesError}</p>}
              {r.pages.length === 0 && !r.pagesError && <p className="text-slate-500">None. Assign the Page to the system user (Full control) and generate a new token.</p>}
              {r.pages.map((p) => (
                <p key={p.id} className={`rounded px-1 ${mark(p.id === r.configured.pageId)}`}><code>{p.id}</code> · {p.name}{p.instagramId ? ` · Instagram ${p.instagramId}` : ''}</p>
              ))}
            </div>
          </div>
        </div>
  );
};

// "Check Facebook settings": what Render holds vs what the token can use.
const MetaCheckPanel: React.FC = () => {
  const [result, setResult] = useState<MetaCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async () => {
    setBusy(true); setError('');
    try { setResult(await call('/meta-check')); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="mt-3 border-t border-slate-200 pt-3">
      <button type="button" disabled={busy} onClick={run} className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
        {busy ? 'Checking with Facebook…' : 'Check Facebook ad settings'}
      </button>
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
      {result && (
        <div className="mt-3 space-y-4">
          <div>
            {result.portal && <p className="mb-1 text-sm font-bold text-slate-900">Builders' project ads (META_ADS_*)</p>}
            <CheckResult r={result} names={{ account: 'META_ADS_ACCOUNT_ID', page: 'META_ADS_PAGE_ID', instagram: 'META_ADS_INSTAGRAM_ID', ok: 'HomeFeet can launch Facebook/Instagram ads.' }} />
          </div>
          {result.portal && (
            <div className="border-t border-slate-200 pt-3">
              <p className="mb-1 text-sm font-bold text-slate-900">Promote HomeFeet to builders (META_PORTAL_*)</p>
              <CheckResult r={result.portal} names={{ account: 'META_PORTAL_ADS_ACCOUNT_ID', page: 'META_PORTAL_PAGE_ID', instagram: 'META_PORTAL_INSTAGRAM_ID', ok: "HomeFeet's own builder ads can launch." }} />
            </div>
          )}
          <p className="text-xs text-slate-500">Green = the id Render has now. Change values in Render → homefeet → Environment, save, wait 3 minutes and check again. Not set META_PORTAL_*? HomeFeet's own builder ads use META_ADS_*.</p>
        </div>
      )}
    </div>
  );
};

// "Check Google Ads settings": logs in to Google with Render's values, step by step.
type GoogleCheck = { ok: boolean; steps: Array<{ label: string; status: 'ok' | 'warn' | 'fail' | 'skip'; detail: string; fix: string }>; account: { id: string; name: string; currency: string; timeZone: string; test: boolean } | null };
const GOOGLE_MARK: Record<string, [string, string]> = { ok: ['✓', 'text-green-700'], warn: ['!', 'text-amber-600'], fail: ['✗', 'text-red-600'], skip: ['–', 'text-slate-400'] };
const GoogleCheckPanel: React.FC = () => {
  const [result, setResult] = useState<GoogleCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async () => {
    setBusy(true); setError('');
    try { setResult(await call('/google-check')); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="mt-3 border-t border-slate-200 pt-3">
      <button type="button" disabled={busy} onClick={run} className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
        {busy ? 'Checking with Google…' : 'Check Google Ads settings'}
      </button>
      {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
      {result && (
        <div className="mt-3 space-y-2">
          <p className={`text-sm font-bold ${result.ok ? 'text-green-700' : 'text-red-700'}`}>{result.ok ? 'HomeFeet can launch Google Search lead ads.' : 'Google Ads is not ready yet: fix the ✗ lines below.'}</p>
          <ul className="space-y-1.5">
            {result.steps.map((st, i) => (
              <li key={i} className="text-xs">
                <span className={`mr-1.5 font-black ${GOOGLE_MARK[st.status][1]}`}>{GOOGLE_MARK[st.status][0]}</span>
                <b className="text-slate-900">{st.label}</b>{st.detail && <span className="text-slate-600"> · {st.detail}</span>}
                {st.fix && st.status !== 'ok' && <span className="mt-0.5 block pl-5 text-slate-700">→ {st.fix}</span>}
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-500">Change values in Render → homefeet → Environment, save, wait 3 minutes and check again.</p>
        </div>
      )}
    </div>
  );
};

const AdminAdCampaigns: React.FC = () => {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');
  const [showSetup, setShowSetup] = useState(false);
  const [pageRows, setPageRows] = useState<BuilderPageRow[]>([]);
  const [businessId, setBusinessId] = useState('');
  const [pageBusy, setPageBusy] = useState('');
  const loadPages = async () => {
    try { const d = await call('/builder-pages'); setPageRows(d.pages || []); setBusinessId(d.businessId || ''); } catch (err: any) { setError(err.message); }
  };
  useEffect(() => { loadPages(); }, []);
  const pageAction = (userId: string, fn: () => Promise<unknown>) => {
    setPageBusy(userId);
    fn().then(loadPages).catch((err: any) => setError(err.message)).finally(() => setPageBusy(''));
  };
  const pages: PageActions = {
    busy: pageBusy,
    check: (userId) => pageAction(userId, () => call(`/builder-pages/${userId}/check`, 'POST')),
    setUse: (userId, on) => pageAction(userId, () => call(`/builder-pages/${userId}/use`, 'POST', { useForAds: on })),
    save: (userId, current) => {
      const input = window.prompt("Builder's Facebook Page link or Page ID (e.g. https://www.facebook.com/YourPage or 1523707817492175):", current || '');
      if (input && input.trim()) pageAction(userId, () => call(`/builder-pages/${userId}`, 'POST', { input: input.trim() }));
    },
    remove: (userId) => {
      if (window.confirm("Remove this builder's Page? New campaigns will run under HomeFeet's Page. Running ads keep their Page.")) pageAction(userId, () => call(`/builder-pages/${userId}`, 'DELETE'));
    }
  };
  const pageOf = Object.fromEntries(pageRows.map((r) => [r.userId, r]));
  const load = async () => {
    try {
      const [s, c] = await Promise.all([call('/setup'), call(`?status=${filter}`)]);
      setSetup(s); setCampaigns(c.campaigns); setError('');
    } catch (err: any) { setError(err.message); }
  };
  useEffect(() => { load(); }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const waiting = (campaigns || []).filter((c) => c.status === 'in_review').length;
  return (
    <div className="space-y-4">
      <AdminPortalCampaigns />
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold"><Megaphone className="h-5 w-5 text-teal-600" /> Project Ad Campaigns</h2>
        {waiting > 0 && <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-800">{waiting} waiting for review</span>}
        <select value={filter} onChange={(e) => setFilter(e.target.value)} className="ml-auto rounded-lg border border-slate-300 px-3 py-1.5 text-sm">
          {['all', 'in_review', 'awaiting_payment', 'live', 'paused', 'ended', 'rejected'].map((s) => <option key={s} value={s}>{s === 'all' ? 'All' : s.replace('_', ' ')}</option>)}
        </select>
        <button type="button" onClick={load} className="flex items-center gap-1 text-sm font-semibold text-teal-700 hover:underline"><RefreshCw className="h-4 w-4" /> Refresh</button>
        <button type="button" onClick={() => setShowSetup((v) => !v)} className="text-sm font-semibold text-teal-700 hover:underline">{showSetup ? 'Hide setup' : 'Setup & webhooks'}</button>
      </div>
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {showSetup && setup && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <p className="mb-2 font-bold">What is set up on the server</p>
          {SETUP_ROWS.map(([k, label]) => (
            <p key={k} className="flex flex-wrap gap-2">
              <span className={setup.readiness[k]?.length ? 'text-amber-700' : 'text-green-700'}>{setup.readiness[k]?.length ? '○' : '✓'}</span>
              <span className="font-semibold">{label}</span>
              {setup.readiness[k]?.length ? <span className="text-xs text-slate-500">needs {setup.readiness[k].join(', ')}</span> : null}
            </p>
          ))}
          <p className="mb-1 mt-3 font-bold">Paste these into Meta / Google</p>
          <p className="text-xs">Meta app → Webhooks → <b>Page</b> → field <b>leadgen</b>: <code>{setup.urls.metaLeadWebhook}</code></p>
          <p className="text-xs">Google lead form → webhook URL: <code>{setup.urls.googleLeadWebhook}</code> (key = GOOGLE_LEAD_WEBHOOK_KEY)</p>
          <p className="text-xs">Facebook Login redirect URI: <code>{setup.urls.metaConnectCallback}</code></p>
          <p className="text-xs">Google OAuth redirect URI: <code>{setup.urls.googleConnectCallback}</code></p>
          <MetaCheckPanel />
          <GoogleCheckPanel />
          <p className="mt-2 text-xs text-slate-500">Pricing: {setup.pricing.serviceFeePercent}% fee + {setup.pricing.gstPercent}% GST on the fee · min ₹{setup.pricing.minDailyBudget}/day · {setup.pricing.minDays}–{setup.pricing.maxDays} days · own-account fee ₹{setup.pricing.ownAccountFee}</p>
        </div>
      )}

      <BuilderPagesPanel businessId={businessId} rows={pageRows} campaigns={campaigns || []} pages={pages} />

      {!campaigns ? <p className="text-sm text-slate-500">Loading…</p>
        : campaigns.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">No campaign requests yet. Builders request them with "Promote" on their projects.</p>
        : campaigns.map((c) => <CampaignRow key={c._id} c={c} onChanged={() => { load(); loadPages(); }} pricing={setup?.pricing} page={pageOf[c.ownerUserId]} pages={pages} />)}
    </div>
  );
};

export default AdminAdCampaigns;
