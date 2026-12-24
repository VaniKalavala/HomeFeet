import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, CalendarPlus, ExternalLink, ImagePlus, Megaphone, Pause, Pencil, Play, RefreshCw, Upload, Wallet, X } from 'lucide-react';
import { API_BASE } from '../lib/api';
import LinkText from './LinkText';
import { compressAdVideo } from '../lib/compressVideo';
import { addEndCard, END_CARD_SECONDS } from '../lib/videoEndCard';
import { RAZORPAY_CHECKOUT_URL, razorpayConfig } from '../config/razorpay.config';

// Builder/owner side of project ad campaigns: the "Promote project" form and
// the Ad Campaigns tab (campaigns, results, own ad accounts).

type PlatformResult = { campaignId?: string; formId?: string; status?: string; error?: string; spend?: number; impressions?: number; clicks?: number; leads?: number; syncedAt?: string | null };
export type AdCampaign = {
  _id: string;
  propertyId: string;
  projectName: string;
  platforms: ('meta' | 'google')[];
  mode: 'managed' | 'own_account';
  dailyBudget: number;
  days: number;
  startDate?: string;
  endDate?: string;
  radiusKm: number;
  headline: string;
  primaryText: string;
  description: string;
  imageUrl: string;
  mediaType?: 'image' | 'video';
  videoUrl?: string;
  videoSourceUrl?: string;
  mediaChange?: { status?: string; kind?: string; note?: string; at?: string | null };
  offer?: string;
  pricing: { adBudget: number; serviceFee: number; gst: number; carryOver?: number; total: number };
  payment: { status: string };
  status: 'awaiting_payment' | 'in_review' | 'live' | 'paused' | 'ended' | 'rejected';
  statusNote?: string;
  launchMethod?: string;
  meta: PlatformResult;
  google: PlatformResult;
  links?: { meta?: string; metaAd?: string; metaBilling?: string; google?: string };
  extensions?: { at?: string; days?: number; by?: string }[];
  metaPage?: { id?: string; name?: string };
  budget?: Budget | null;
  leadCount: number;
  createdAt: string;
};
type Connection = {
  platform: 'meta' | 'google'; status: string; accountName?: string; error?: string;
  adAccountId?: string; adAccountName?: string; pageId?: string; pageName?: string;
  options?: { adAccounts?: { id: string; name: string }[]; pages?: { id: string; name: string }[]; customers?: { id: string; name: string }[] } | null;
};
type AdsConfig = {
  pricing: { serviceFeePercent: number; gstPercent: number; minDailyBudget: number; minDays: number; maxDays: number; ownAccountFee: number; ownAccountExtendFee?: number };
  carry?: Carry;
  canPay: boolean;
  canConnect: { meta: boolean; google: boolean };
  connections: Partial<Record<'meta' | 'google', Connection>>;
  homefeetBusinessId?: string;
  myPage?: MyPage | null;
};
type MyPage = {
  input: string; pageId?: string; name?: string; link?: string; pictureUrl?: string;
  status: 'pending' | 'not_shared' | 'needs_assign' | 'missing_permission' | 'shared';
  message?: string; leadsOk?: boolean; leadsError?: string; useForAds: boolean; checkedAt?: string | null;
  leadTerms?: 'accepted' | 'not_accepted' | 'unknown'; leadTermsUrl?: string;
};

const PLATFORM_LABEL: Record<string, string> = { meta: 'Facebook & Instagram', google: 'Google Search' };
const STATUS: Record<string, { label: string; cls: string }> = {
  awaiting_payment: { label: 'Awaiting payment', cls: 'bg-amber-100 text-amber-800' },
  in_review: { label: 'In review by HomeFeet', cls: 'bg-blue-100 text-blue-800' },
  live: { label: 'Live', cls: 'bg-green-100 text-green-800' },
  paused: { label: 'Paused', cls: 'bg-slate-200 text-slate-700' },
  ended: { label: 'Ended', cls: 'bg-slate-100 text-slate-600' },
  rejected: { label: 'Not approved', cls: 'bg-red-100 text-red-700' }
};
const rupees = (n: number) => `${(n || 0) < 0 ? '-' : ''}₹${Math.abs(Math.round(n || 0)).toLocaleString('en-IN')}`;
type Budget = { paid: number; spent: number; left: number; usedPercent: number | null; dailyBudget: number; daysLeft: number; needed: number; daysCovered: number | null; shortfall: number };
const day = (v?: string) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

const api = async (path: string, method = 'GET', body?: object) => {
  const token = localStorage.getItem('token');
  const res = await fetch(`${API_BASE}/ads${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || (res.status === 404 ? 'Not available yet.' : `HTTP ${res.status}`));
  return data;
};

// Videos made in the AD Video Maker and saved with "Save to Ad Campaigns".
type MyVideo = { id: string; title: string; url: string; seconds: number; thumb: string; createdAt?: string };
const MyAdVideos = ({ selected, onPick }: { selected: string; onPick: (url: string) => void }) => {
  const [list, setList] = useState<MyVideo[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api('/my-videos').then((d) => setList(Array.isArray(d.videos) ? d.videos : [])).catch((e) => { setErr(e.message); setList([]); });
  }, []);
  const remove = async (v: MyVideo) => {
    if (!window.confirm(`Remove "${v.title}" from My AD videos? Ads already using it keep it.`)) return;
    try { await api(`/my-videos/${v.id}`, 'DELETE'); setList((l) => (l || []).filter((x) => x.id !== v.id)); } catch (e: any) { setErr(e.message); }
  };
  if (list === null) return <p className="mt-2 text-xs text-slate-500">Loading My AD videos…</p>;
  return (
    <div className="mt-3" data-testid="my-ad-videos">
      <p className="text-xs font-semibold text-slate-700">Or pick one of My AD videos (made in the AD Video Maker):</p>
      {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
      {!list.length ? (
        <p className="mt-1 text-xs text-slate-500">None yet. In the AD Video Maker press "Make video", then "Save to Ad Campaigns".</p>
      ) : (
        <div className="mt-1 flex flex-wrap gap-2">
          {list.map((v) => (
            <div key={v.id} className={`relative w-32 overflow-hidden rounded-lg border-2 bg-white ${selected === v.url ? 'border-teal-500' : 'border-slate-200'}`}>
              <button type="button" onClick={() => onPick(v.url)} className="block w-full text-left" aria-label={`Use ${v.title}`}>
                {v.thumb ? <img src={v.thumb} alt="" className="h-20 w-full object-cover" /> : <div className="flex h-20 items-center justify-center bg-slate-200 text-slate-500"><Play className="h-6 w-6" /></div>}
                <span className="block truncate px-1.5 pt-1 text-[11px] font-semibold text-slate-800">{v.title}</span>
                <span className="block px-1.5 pb-1 text-[10px] text-slate-500">{v.seconds ? `${Math.round(v.seconds)} s · ` : ''}{selected === v.url ? '✓ Chosen' : 'Use this'}</span>
              </button>
              <button type="button" onClick={() => remove(v)} className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-slate-600 hover:text-red-600" aria-label={`Remove ${v.title}`}><X className="h-3 w-3" /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// Extra ad spend of earlier campaigns (+, added to the next payment) or
// unused budget of ended ones (-, taken off it). Same rule as the server
// (lib/adCarry.js): extra spend in full, a credit never below zero.
interface Carry { amount: number; items: { campaignId: string; projectName: string; amount: number; ended: boolean }[] }
type Price = { adBudget: number; serviceFee: number; gst: number; total: number; carryOver?: number; carryGst?: number; gstBase?: string };
// Same as the server (lib/adCarry.js): carried ad money has GST like the ad budget.
const GST_ALL = 1.18;
const withCarry = (price: Price, carry?: Carry | null): Price => {
  if (!carry || !carry.items.length) return price;
  const g = price.gstBase === 'all' ? GST_ALL : 1;
  const extra = carry.items.filter((i) => i.amount > 0).reduce((t, i) => t + i.amount, 0);
  const credit = -carry.items.filter((i) => i.amount < 0).reduce((t, i) => t + i.amount, 0);
  const extraGross = Math.round(extra * g);
  const creditGross = Math.min(Math.round(credit * g), price.total + extraGross);
  const carryOver = extra - Math.min(credit, Math.round(creditGross / g));
  const carryGst = Math.round(carryOver * (g - 1));
  return { ...price, carryOver, carryGst, total: Math.max(0, price.total + carryOver + carryGst) };
};
const CarryLine: React.FC<{ price: Price }> = ({ price }) => (price.carryOver ? (
  <p className={`flex justify-between ${price.carryOver > 0 ? 'text-red-700' : 'text-green-700'}`}>
    <span>{price.carryOver > 0 ? 'Previous extra ad spend' : 'Unused ad budget credit'}{price.carryGst ? ' (with GST)' : ''}</span><b>{price.carryOver > 0 ? '+ ' : '− '}{rupees(Math.abs(price.carryOver + (price.carryGst || 0)))}</b>
  </p>
) : null);

const quote = (cfg: AdsConfig['pricing'], mode: string, dailyBudget: number, days: number) => {
  const adBudget = mode === 'own_account' ? 0 : Math.round(dailyBudget * days);
  const serviceFee = mode === 'own_account' ? cfg.ownAccountFee : Math.round(adBudget * cfg.serviceFeePercent / 100);
  const gst = Math.round((adBudget + serviceFee) * cfg.gstPercent / 100); // GST on ad budget + fee
  return { adBudget, serviceFee, gst, gstBase: 'all', total: adBudget + serviceFee + gst };
};

const loadRazorpay = () => new Promise<void>((resolve, reject) => {
  if (window.Razorpay) return resolve();
  const s = document.createElement('script');
  s.src = RAZORPAY_CHECKOUT_URL;
  s.onload = () => resolve();
  s.onerror = () => reject(new Error('Could not load the payment window'));
  document.body.appendChild(s);
});

// Opens Razorpay for a campaign; resolves with the updated campaign once paid.
const payForCampaign = async (campaign: AdCampaign): Promise<AdCampaign> => {
  await loadRazorpay();
  const order = await api(`/campaigns/${campaign._id}/pay`, 'POST');
  if (order.noPayment) return order.campaign; // unused ad budget covered it
  if (!window.Razorpay) throw new Error('Payment window is not available');
  return new Promise((resolve, reject) => {
    const checkout = new window.Razorpay!({
      key: order.keyId || razorpayConfig.keyId,
      amount: order.order.amount,
      currency: order.order.currency || 'INR',
      name: razorpayConfig.businessName,
      description: `Ads for ${campaign.projectName}`,
      image: `${window.location.origin}${razorpayConfig.logoPath}`,
      order_id: order.order.id,
      prefill: {
        name: localStorage.getItem('name') || '',
        email: localStorage.getItem('email') || '',
        contact: localStorage.getItem('phone') ? `+91${localStorage.getItem('phone')}` : ''
      },
      notes: { adCampaignId: campaign._id, address: razorpayConfig.notesAddress },
      theme: { color: razorpayConfig.themeColor },
      handler: async (response: any) => {
        try {
          const data = await api(`/campaigns/${campaign._id}/verify`, 'POST', response);
          resolve(data.campaign);
        } catch (err) {
          reject(err);
        }
      },
      modal: { ondismiss: () => reject(new Error('Payment was cancelled. You can pay later from the Ad Campaigns tab.')) }
    } as any);
    checkout.open();
  });
};

// "Extend / add days": price of adding days to the same campaign.
const extendQuote = (cfg: AdsConfig['pricing'], c: AdCampaign, days: number) => {
  if (c.mode !== 'own_account') return quote(cfg, 'managed', c.dailyBudget, days);
  const fee = cfg.ownAccountExtendFee || 0;
  const gst = Math.round(fee * cfg.gstPercent / 100);
  return { adBudget: 0, serviceFee: fee, gst, total: fee + gst };
};

// Adds days to the SAME campaign (same ad, form and leads). Pays through
// Razorpay when there is something to pay; resolves once it is extended.
const extendCampaign = async (campaign: AdCampaign, days: number): Promise<void> => {
  const first = await api(`/campaigns/${campaign._id}/extend`, 'POST', { days });
  if (first.applied) return;
  await loadRazorpay();
  if (!window.Razorpay) throw new Error('Payment window is not available');
  return new Promise((resolve, reject) => {
    const checkout = new window.Razorpay!({
      key: first.keyId || razorpayConfig.keyId,
      amount: first.order.amount,
      currency: first.order.currency || 'INR',
      name: razorpayConfig.businessName,
      description: `${days} more day${days === 1 ? '' : 's'} of ads for ${campaign.projectName}`,
      image: `${window.location.origin}${razorpayConfig.logoPath}`,
      order_id: first.order.id,
      prefill: {
        name: localStorage.getItem('name') || '',
        email: localStorage.getItem('email') || '',
        contact: localStorage.getItem('phone') ? `+91${localStorage.getItem('phone')}` : ''
      },
      notes: { adCampaignId: campaign._id, extendDays: String(days), address: razorpayConfig.notesAddress },
      theme: { color: razorpayConfig.themeColor },
      handler: async (response: any) => {
        try {
          await api(`/campaigns/${campaign._id}/extend/verify`, 'POST', response);
          resolve();
        } catch (err) {
          reject(err);
        }
      },
      modal: { ondismiss: () => reject(new Error('Payment was cancelled. Nothing was charged.')) }
    } as any);
    checkout.open();
  });
};

const ExtendModal: React.FC<{ campaign: AdCampaign; cfg: AdsConfig['pricing']; carry?: Carry | null; onClose: () => void; onDone: (msg: string) => void }> = ({ campaign: c, cfg, carry, onClose, onDone }) => {
  const [days, setDays] = useState(Math.max(1, Math.min(7, cfg.maxDays)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const price = withCarry(extendQuote(cfg, c, days), carry);
  const base = Math.max(Date.now(), c.endDate ? new Date(c.endDate).getTime() : 0);
  const newEnd = new Date(base + days * 86400000).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const submit = async () => {
    setBusy(true); setError('');
    try {
      await extendCampaign(c, days);
      onDone(`${c.projectName}: the same campaign now runs until ${newEnd}.`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-5 text-sm shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-base font-bold text-slate-900">{c.mode === 'own_account' ? 'Extend / add days' : 'Add funds / Extend days'} – {c.projectName}</p>
          <button type="button" onClick={onClose} aria-label="Close"><X className="h-5 w-5 text-slate-500" /></button>
        </div>
        <p className="mb-3 text-xs text-slate-600">{c.mode === 'own_account' ? '' : 'Add money for more days of ads – HomeFeet adds it to the Facebook ad account. '}The same ad keeps running (same lead form, results and leads) – no new campaign.</p>
        <label className="block text-xs font-semibold text-slate-700">Days to add
          <input type="number" min={1} max={cfg.maxDays} value={days}
            onChange={(e) => setDays(Math.max(1, Math.min(cfg.maxDays, Math.round(Number(e.target.value) || 1))))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <p className="mt-2 text-xs text-slate-600">Runs until <b>{newEnd}</b> at {rupees(c.dailyBudget)}/day.</p>
        <div className="mt-3 space-y-1 rounded-lg bg-slate-50 p-3 text-xs">
          {c.mode === 'own_account'
            ? <p className="text-slate-600">Facebook/Google bill the ad spend to your own ad account – keep enough balance there.</p>
            : <p className="flex justify-between"><span>Ad budget ({rupees(c.dailyBudget)} × {days})</span><b>{rupees(price.adBudget)}</b></p>}
          {price.serviceFee > 0 && <p className="flex justify-between"><span>Service fee</span><b>{rupees(price.serviceFee)}</b></p>}
          {price.gst > 0 && <p className="flex justify-between"><span>GST</span><b>{rupees(price.gst)}</b></p>}
          <CarryLine price={price} />
          <p className="flex justify-between border-t border-slate-200 pt-1 text-sm"><span>Total</span><b>{price.total > 0 ? rupees(price.total) : 'Free'}</b></p>
        </div>
        {error && <p className="mt-2 rounded bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        <button type="button" disabled={busy} onClick={submit}
          className="mt-4 w-full rounded-lg bg-teal-600 px-4 py-2 font-bold text-white disabled:opacity-50">
          {busy ? 'Please wait…' : price.total > 0 ? `Pay ${rupees(price.total)} & ${c.mode === 'own_account' ? 'extend' : 'add funds'}` : `Extend by ${days} day${days === 1 ? '' : 's'}`}
        </button>
      </div>
    </div>
  );
};

// ---------------- Your own Facebook Page (HomeFeet-run ads) ----------------
const PAGE_STATUS: Record<MyPage['status'], { label: string; cls: string }> = {
  shared: { label: 'Ready ✓', cls: 'bg-green-100 text-green-800' },
  needs_assign: { label: 'Shared – HomeFeet finishing setup', cls: 'bg-blue-100 text-blue-800' },
  missing_permission: { label: 'Needs "Ads" access', cls: 'bg-amber-100 text-amber-800' },
  not_shared: { label: 'Not shared yet', cls: 'bg-amber-100 text-amber-800' },
  pending: { label: 'Checking…', cls: 'bg-slate-100 text-slate-700' }
};

// The Page ads run under when the builder has no Page of their own (or has not finished sharing it).
const HOMEFEET_PAGE = { name: 'HomeFeet.in', link: 'https://www.facebook.com/1513778668487364', logo: '/HomeFeet_logo.png' };

const OwnPageCard: React.FC<{ page?: MyPage | null; businessId?: string; onChange: () => void }> = ({ page, businessId, onChange }) => {
  const [input, setInput] = useState(page?.input || '');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key); setMsg('');
    try { await fn(); setEditing(false); onChange(); } catch (err) { setMsg((err as Error).message); } finally { setBusy(''); }
  };
  const st = page ? PAGE_STATUS[page.status] : null;
  const ready = page?.status === 'shared';
  const onHomeFeet = !page || !ready || !page.useForAds; // new ads run under the HomeFeet.in Page
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <p className="font-bold text-slate-900">Run ads under your own Facebook Page</p>
      <p className="mb-3 text-xs text-slate-500">
        HomeFeet runs and pays for the ads as usual, but the ad and its lead form show <b>your</b> company name and logo instead of HomeFeet's.
        Without it, ads run under the HomeFeet.in Page.
      </p>

      {!page && !editing && (
        <div data-testid="homefeet-page" className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 p-3">
          <img src={HOMEFEET_PAGE.logo} alt="" className="h-10 w-10 rounded-full bg-white object-contain p-1 ring-1 ring-slate-200" />
          <div className="min-w-0">
            <p className="font-semibold text-slate-900">{HOMEFEET_PAGE.name} <span className="text-xs font-normal text-slate-500">(default)</span></p>
            <a href={HOMEFEET_PAGE.link} target="_blank" rel="noreferrer" className="text-xs text-blue-700 hover:underline">{HOMEFEET_PAGE.link}</a>
          </div>
          <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-bold text-green-800">In use ✓</span>
          <button type="button" onClick={() => setEditing(true)} className="ml-auto rounded-lg border border-teal-600 px-3 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50">Use my own Page instead</button>
        </div>
      )}
      {page && !editing && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 p-3">
          {page.pictureUrl && <img src={page.pictureUrl} alt="" className="h-10 w-10 rounded-full ring-1 ring-slate-200" />}
          <div className="min-w-0">
            <p className="font-semibold text-slate-900">{page.name || page.input}</p>
            {page.link && <a href={page.link} target="_blank" rel="noreferrer" className="text-xs text-blue-700 hover:underline">{page.link}</a>}
          </div>
          {st && <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${st.cls}`}>{st.label}</span>}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {!ready && (
              <button type="button" disabled={Boolean(busy)} onClick={() => run('check', () => api('/my-page/check', 'POST'))}
                className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">{busy === 'check' ? 'Checking…' : 'Check access'}</button>
            )}
            <button type="button" onClick={() => { setInput(page.input); setEditing(true); }} className="text-xs font-semibold text-slate-600 hover:underline">Change Page</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => { if (window.confirm('Remove your Page? New ads will run under the HomeFeet.in Page.')) run('remove', () => api('/my-page', 'DELETE')); }}
              className="text-xs font-semibold text-red-600 hover:underline">Remove</button>
          </div>
        </div>
      )}
      {page && !editing && page.message && <p className="mt-2 text-xs font-semibold text-amber-800">{page.message}</p>}
      {ready && (
        <div className="mt-2 space-y-1 text-xs">
          <label className="flex items-center gap-2 font-semibold text-slate-700">
            <input type="checkbox" checked={page!.useForAds} disabled={Boolean(busy)}
              onChange={(e) => run('use', () => api('/my-page/use', 'POST', { useForAds: e.target.checked }))} />
            Use this Page for my new ad campaigns
          </label>
          {page!.leadsError && <p className="text-amber-700">{page!.leadsError}</p>}
          {page!.leadTerms === 'not_accepted' && page!.leadTermsUrl && (
            <p className="font-semibold text-red-700">
              One more step: as an admin of this Page, accept Facebook's Lead Ads terms (once) –{' '}
              <a href={page!.leadTermsUrl} target="_blank" rel="noreferrer" className="underline">open Facebook and click Accept</a>. Without it Facebook will not run lead ads on your Page.
            </p>
          )}
          <p className="text-slate-500">Applies to campaigns launched from now on. Running campaigns keep their Page.</p>
        </div>
      )}

      {editing && (
        <div className="flex flex-wrap items-center gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="https://www.facebook.com/YourCompanyPage"
            className="min-w-[260px] flex-1 rounded-lg border border-slate-300 px-3 py-2" />
          <button type="button" disabled={Boolean(busy) || !input.trim()} onClick={() => run('save', () => api('/my-page', 'POST', { input }))}
            className="rounded-lg bg-teal-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy === 'save' ? 'Saving…' : 'Save & check'}</button>
          <button type="button" onClick={() => setEditing(false)} className="text-xs font-semibold text-slate-600 hover:underline">Cancel</button>
        </div>
      )}
      {msg && <p className="mt-2 rounded bg-red-50 px-3 py-2 text-xs text-red-700">{msg}</p>}
      {page && onHomeFeet && !editing && <p className="mt-2 text-xs text-slate-600">Until your Page is ready and ticked, new ads run under the <a href={HOMEFEET_PAGE.link} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 hover:underline">HomeFeet.in Page</a>.</p>}

      {!ready && (page || editing) && (
        <div className="mt-3 rounded-lg bg-blue-50 p-3 text-xs text-blue-950">
          <p className="mb-1 font-bold">How to share your Page with HomeFeet (about 3 minutes, from a computer)</p>
          <ol className="list-decimal space-y-1 pl-4">
            <li>Open <a href="https://business.facebook.com/settings/pages" target="_blank" rel="noreferrer" className="font-semibold underline">Meta Business settings → Pages</a> and pick the business that owns your Page.
              <span className="text-blue-800"> (Page not in a business portfolio yet? Create a free one at business.facebook.com and add your Page to it first.)</span></li>
            <li>Select your Page → <b>Assign partner</b> (or <b>Partners → Share assets</b>).</li>
            <li>Enter HomeFeet's Business ID:{' '}
              {businessId
                ? <><b className="font-mono">{businessId}</b>{' '}
                  <button type="button" onClick={() => { navigator.clipboard?.writeText(businessId); setCopied(true); setTimeout(() => setCopied(false), 1500); }} className="font-semibold underline">{copied ? 'copied' : 'copy'}</button></>
                : <b>ask HomeFeet support</b>}
            </li>
            <li>Turn on <b>Ads</b> (create ads) and <b>Leads</b> access → <b>Save</b>.</li>
            <li>Come back here and click <b>Check access</b>.</li>
          </ol>
          <p className="mt-2">No Facebook Page yet? <a href="https://www.facebook.com/pages/create" target="_blank" rel="noreferrer" className="font-semibold underline">Create your Facebook Page</a> (Business → your company name, category "Real Estate Developer", logo and cover photo), then share it as above.</p>
        </div>
      )}
    </div>
  );
};

// ---------------- Promote project form ----------------
export const PromoteProjectModal: React.FC<{ propertyId: string; onClose: () => void; onDone: (c: AdCampaign) => void }> = ({ propertyId, onClose, onDone }) => {
  const [cfg, setCfg] = useState<AdsConfig | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [projectName, setProjectName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    platforms: ['meta'] as ('meta' | 'google')[],
    mode: 'managed' as 'managed' | 'own_account',
    dailyBudget: 400, // default Rs 400/day for 30 days; the builder can change both
    days: 30,
    startDate: new Date().toISOString().slice(0, 10),
    radiusKm: 15,
    headline: '',
    primaryText: '',
    description: '',
    imageUrl: '',
    mediaType: 'image' as 'image' | 'video',
    videoUrl: '',
    offer: ''
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const [uploading, setUploading] = useState<UploadProgress | null>(null);
  // Has saved videos in "My AD videos" -> the ad starts as a Video ad (unless the builder already picked Image / Video).
  const mediaPicked = useRef(false);
  useEffect(() => {
    api('/my-videos').then((d) => { if (Array.isArray(d.videos) && d.videos.length && !mediaPicked.current) set({ mediaType: 'video' }); }).catch(() => {});
  }, []);

  // Upload a new banner or video (compressing big videos first), then use it in the ad.
  const uploadMedia = async (file: File, _kind: 'image' | 'video') => {
    setError('');
    setUploading({ name: file.name, percent: 0 });
    try {
      const data = await uploadAdFile(file, (percent, stage) => setUploading({ name: file.name, percent, stage }));
      if (data.type === 'video') set({ videoUrl: data.url, mediaType: 'video' });
      else {
        setImages((list) => [data.url, ...list]);
        set({ imageUrl: data.url });
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setUploading(null);
    }
  };

  useEffect(() => {
    Promise.all([api('/config'), api(`/draft/${propertyId}`)])
      .then(([c, d]) => {
        setCfg(c);
        setImages([d.draft.imageUrl, ...d.images].filter((v: string, i: number, a: string[]) => v && a.indexOf(v) === i));
        setProjectName(d.projectName);
        set({
          headline: d.draft.headline, primaryText: d.draft.primaryText, description: d.draft.description, imageUrl: d.draft.imageUrl,
          dailyBudget: Math.max(c.pricing.minDailyBudget, 400),
          days: Math.min(Math.max(c.pricing.minDays, 30), c.pricing.maxDays)
        });
      })
      .catch((err) => setError(err.message));
  }, [propertyId]);

  const ownReady = form.platforms.every((p) => cfg?.connections[p]?.status === 'connected');
  const price = cfg ? withCarry(quote(cfg.pricing, form.mode, form.dailyBudget, form.days), cfg.carry) : null;
  const togglePlatform = (p: 'meta' | 'google') =>
    set({ platforms: form.platforms.includes(p) ? form.platforms.filter((x) => x !== p) : [...form.platforms, p] });

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      let video = { videoUrl: form.videoUrl, videoSourceUrl: form.videoUrl };
      if (form.mediaType === 'video' && form.videoUrl && form.imageUrl) {
        const r = await videoWithCover(form.videoUrl, form.imageUrl, (percent, stage) => setUploading({ name: 'video', percent, stage }));
        setUploading(null);
        if (r.note) alert(r.note);
        video = { videoUrl: r.url, videoSourceUrl: form.videoUrl };
      }
      const { campaign } = await api('/campaigns', 'POST', { propertyId, ...form, ...video });
      if (campaign.status === 'awaiting_payment') {
        try {
          onDone(await payForCampaign(campaign));
        } catch (err: any) {
          onDone(campaign);
          alert(err.message);
        }
      } else {
        onDone(campaign);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const input = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm';
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4">
      <div className="my-6 w-full max-w-3xl rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><Megaphone className="h-5 w-5 text-teal-600" /> Promote {projectName || 'project'}</h2>
            <p className="text-sm text-slate-500">Run lead ads on Facebook, Instagram and Google. Every lead lands in Marketing Leads and gets your project details on WhatsApp.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        {!cfg ? (
          <p className="p-6 text-sm text-slate-500">{error || 'Loading…'}</p>
        ) : (
          <div className="grid gap-5 p-5 md:grid-cols-[1fr_260px]">
            <div className="space-y-4 text-sm">
              <section>
                <p className="mb-1.5 font-bold text-slate-800">Where to show the ads</p>
                <div className="flex flex-wrap gap-2">
                  {(['meta', 'google'] as const).map((p) => (
                    <label key={p} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 ${form.platforms.includes(p) ? 'border-teal-500 bg-teal-50' : 'border-slate-200'}`}>
                      <input type="checkbox" checked={form.platforms.includes(p)} onChange={() => togglePlatform(p)} className="accent-teal-600" />
                      <span className="font-semibold">{PLATFORM_LABEL[p]}</span>
                    </label>
                  ))}
                </div>
              </section>

              <section>
                <p className="mb-1.5 font-bold text-slate-800">Who runs the ads</p>
                <div className="space-y-1.5">
                  <label className="flex cursor-pointer items-start gap-2">
                    <input type="radio" checked={form.mode === 'managed'} onChange={() => set({ mode: 'managed' })} className="mt-1 accent-teal-600" />
                    <span><b>HomeFeet runs them for you</b> – you pay the ad budget and a {cfg.pricing.serviceFeePercent}% service fee here.</span>
                  </label>
                  <label className={`flex items-start gap-2 ${ownReady ? 'cursor-pointer' : 'opacity-60'}`}>
                    <input type="radio" disabled={!ownReady} checked={form.mode === 'own_account'} onChange={() => set({ mode: 'own_account' })} className="mt-1 accent-teal-600" />
                    <span>
                      <b>My own ad account</b> – Facebook/Google bill you directly; HomeFeet charges a flat {rupees(cfg.pricing.ownAccountFee)} + GST.
                      {!ownReady && <span className="block text-xs text-slate-500">Connect your {form.platforms.map((p) => (p === 'meta' ? 'Facebook' : 'Google Ads')).join(' and ')} account in the Ad Campaigns tab first.</span>}
                    </span>
                  </label>
                </div>
              </section>

              <section className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block font-bold text-slate-800">Daily budget (₹, all platforms)</span>
                  <input id="ad-daily-budget" type="number" min={cfg.pricing.minDailyBudget} step={100} value={form.dailyBudget}
                    onChange={(e) => set({ dailyBudget: Number(e.target.value) || 0 })} className={input} />
                  <span className="text-xs text-slate-500">At least {rupees(cfg.pricing.minDailyBudget)}{form.platforms.length > 1 ? ', split between both' : ''}</span>
                </label>
                <label className="block">
                  <span className="mb-1 block font-bold text-slate-800">Number of days</span>
                  <input id="ad-days" type="number" min={cfg.pricing.minDays} max={cfg.pricing.maxDays} value={form.days}
                    onChange={(e) => set({ days: Number(e.target.value) || 0 })} className={input} />
                  <span className="text-xs text-slate-500">{cfg.pricing.minDays}–{cfg.pricing.maxDays} days</span>
                </label>
                <label className="block">
                  <span className="mb-1 block font-bold text-slate-800">Start date</span>
                  <input id="ad-start" type="date" value={form.startDate} min={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => set({ startDate: e.target.value })} className={input} />
                </label>
                <label className="block">
                  <span className="mb-1 block font-bold text-slate-800">Show to people within (km of the project)</span>
                  <input id="ad-radius" type="number" min={2} max={80} value={form.radiusKm}
                    onChange={(e) => set({ radiusKm: Number(e.target.value) || 15 })} className={input} />
                </label>
              </section>

              <section className="space-y-2">
                <p className="font-bold text-slate-800">The ad (prefilled from your listing – edit if you like)</p>
                <input id="ad-headline" value={form.headline} maxLength={80} onChange={(e) => set({ headline: e.target.value })} placeholder="Headline" className={input} />
                <textarea id="ad-text" value={form.primaryText} maxLength={600} rows={3} onChange={(e) => set({ primaryText: e.target.value })} placeholder="Main text" className={input} />
                <input id="ad-desc" value={form.description} maxLength={120} onChange={(e) => set({ description: e.target.value })} placeholder="Short description" className={input} />
                <input id="ad-offer" value={form.offer} maxLength={60} onChange={(e) => set({ offer: e.target.value })} placeholder="Offer (optional), e.g. Diwali offer: free car parking" className={input} />
              </section>

              <section className="space-y-2">
                <p className="font-bold text-slate-800">Banner or video</p>
                <div className="flex flex-wrap gap-2">
                  {(['image', 'video'] as const).map((t) => (
                    <label key={t} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 ${form.mediaType === t ? 'border-teal-500 bg-teal-50' : 'border-slate-200'}`}>
                      <input type="radio" checked={form.mediaType === t} onChange={() => { mediaPicked.current = true; set({ mediaType: t }); }} className="accent-teal-600" />
                      <span className="font-semibold">{t === 'image' ? 'Image / banner' : 'Video'}</span>
                    </label>
                  ))}
                </div>

                {form.mediaType === 'video' && (
                  <div className="rounded-lg bg-slate-50 p-3">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white">
                      <Upload className="h-4 w-4" /> {form.videoUrl ? 'Replace video' : 'Upload video'}
                      <input id="ad-video-file" type="file" accept="video/mp4,video/quicktime" className="hidden"
                        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadMedia(f, 'video'); }} />
                    </label>
                    <p className="mt-1 text-xs text-slate-500">MP4 or MOV, up to 500 MB (big videos are made smaller automatically). Best: 15–60 seconds, square (1:1) or vertical (4:5 / 9:16). Shown on Facebook & Instagram; Google Search ads are text only.</p>
                    {form.videoUrl && <p className="mt-1 text-xs font-semibold text-green-700">✓ Video chosen</p>}
                    <MyAdVideos selected={form.videoUrl} onPick={(url) => set({ videoUrl: url, mediaType: 'video' })} />
                    <p className="mt-2 text-xs font-semibold text-slate-700">Cover image for the video (also shown for {END_CARD_SECONDS} seconds at the end of the video):</p>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {images.map((src) => (
                    <button key={src} type="button" onClick={() => set({ imageUrl: src })}
                      className={`h-16 w-24 overflow-hidden rounded-lg ring-2 ${form.imageUrl === src ? 'ring-teal-500' : 'ring-transparent'}`}>
                      <img src={src} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                  <label className="flex h-16 w-24 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 text-center text-[11px] font-semibold text-slate-600 hover:border-teal-500">
                    <ImagePlus className="h-4 w-4" /> Upload banner
                    <input id="ad-image-file" type="file" accept="image/jpeg,image/png" className="hidden"
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadMedia(f, 'image'); }} />
                  </label>
                </div>
                <p className="text-xs text-slate-500">Banner: JPG or PNG, up to 10 MB. Best 1080 × 1080 (square) or 1200 × 628; keep text small, Facebook shows ads with little text more.</p>
                {uploading && (
                  <div className="text-xs">
                    <p className="font-semibold text-slate-700">{uploadStageText(uploading)}</p>
                    {uploading.stage && uploading.stage !== 'Uploading' && <p className="text-xs text-slate-500">This happens on your device. Keep this page open.</p>}
                    <div className="mt-1 h-1.5 w-full rounded bg-slate-200"><div className="h-1.5 rounded bg-teal-600" style={{ width: `${uploading.percent}%` }} /></div>
                  </div>
                )}
              </section>
            </div>

            {/* Preview + price */}
            <aside className="space-y-3">
              <div className="overflow-hidden rounded-xl border border-slate-200 text-xs">
                <p className="bg-slate-50 px-3 py-1.5 font-semibold text-slate-500">Ad preview</p>
                {form.mediaType === 'video' && form.videoUrl ? (
                  <video src={form.videoUrl} poster={form.imageUrl || undefined} controls muted playsInline className="w-full bg-black" />
                ) : (
                  form.imageUrl && <img src={form.imageUrl} alt="" className="aspect-[1.91/1] w-full object-cover" />
                )}
                <div className="space-y-1 p-3">
                  <p className="text-slate-700">{form.primaryText.slice(0, 160)}{form.primaryText.length > 160 ? '…' : ''}</p>
                  <p className="font-bold text-slate-900">{form.headline}</p>
                  <p className="text-slate-500">{form.description}</p>
                  <span className="mt-1 inline-block rounded bg-slate-100 px-2 py-1 font-semibold text-slate-700">Sign up</span>
                </div>
              </div>
              {price && (
                <div className="rounded-xl bg-slate-50 p-3 text-sm">
                  {form.mode === 'managed' && <p className="flex justify-between"><span>Ad budget ({form.days} × {rupees(form.dailyBudget)})</span><b>{rupees(price.adBudget)}</b></p>}
                  <p className="flex justify-between"><span>HomeFeet fee</span><b>{rupees(price.serviceFee)}</b></p>
                  <p className="flex justify-between"><span>GST ({cfg.pricing.gstPercent}% on ad budget + fee)</span><b>{rupees(price.gst)}</b></p>
                  <CarryLine price={price} />
                  <p className="mt-1 flex justify-between border-t border-slate-200 pt-1 text-base"><span className="font-bold">Total</span><b>{rupees(price.total)}</b></p>
                  {form.mode === 'own_account' && <p className="mt-1 text-xs text-slate-500">Ad spend ({rupees(form.dailyBudget)}/day) is billed by Facebook/Google to your account.</p>}
                </div>
              )}
              {error && <p className="rounded bg-red-50 px-2 py-1 text-sm font-semibold text-red-700">{error}</p>}
              <button type="button" disabled={busy || Boolean(uploading) || !form.platforms.length || !price || (form.mediaType === 'video' && !form.videoUrl)} onClick={submit}
                className="w-full rounded-xl bg-teal-600 px-4 py-3 font-bold text-white hover:bg-teal-700 disabled:opacity-50">
                {busy ? 'Please wait…' : price && price.total > 0 ? `Pay ${rupees(price.total)} & submit` : 'Submit for review'}
              </button>
              <p className="text-xs text-slate-500">HomeFeet reviews the ad (usually within a working day), then it goes live. You'll see results and leads in the Ad Campaigns tab.</p>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------- Own ad accounts (Phase 3) ----------------
const ConnectionCard: React.FC<{ platform: 'meta' | 'google'; conn?: Connection; canConnect: boolean; onChange: () => void }> = ({ platform, conn, canConnect, onChange }) => {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [account, setAccount] = useState('');
  const [page, setPage] = useState('');
  const name = platform === 'meta' ? 'Facebook & Instagram' : 'Google Ads';
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setMsg('');
    try { await fn(); onChange(); } catch (err: any) { setMsg(err.message); } finally { setBusy(false); }
  };
  const accounts = platform === 'meta' ? conn?.options?.adAccounts || [] : conn?.options?.customers || [];
  return (
    <div className="rounded-xl border border-slate-200 p-3 text-sm">
      <p className="font-bold text-slate-800">{name}</p>
      {!conn || conn.status === 'error' ? (
        <>
          <p className="text-xs text-slate-500">Run ads from your own {name} account.</p>
          {conn?.status === 'error' && (
            <p className="mt-1 rounded bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">Last try did not connect: {conn.error || 'unknown error'}</p>
          )}
          <button type="button" disabled={busy || !canConnect}
            onClick={() => run(async () => { const { url } = await api(`/connect/${platform}/start`); window.location.href = url; })}
            className="mt-2 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white disabled:opacity-50">
            {!canConnect ? 'Not available yet' : `${conn?.status === 'error' ? 'Try again: ' : ''}Connect ${platform === 'meta' ? 'Facebook' : 'Google'}`}
          </button>
        </>
      ) : conn.status === 'connected' ? (
        <>
          <p className="text-xs font-semibold text-green-700">✓ Connected{conn.accountName ? ` as ${conn.accountName}` : ''}</p>
          <p className="text-xs text-slate-600">Ad account: {conn.adAccountName || conn.adAccountId}{conn.pageName ? ` · Page: ${conn.pageName}` : ''}</p>
          <button type="button" disabled={busy} onClick={() => run(() => api(`/connect/${platform}`, 'DELETE'))} className="mt-1 text-xs font-semibold text-red-600 hover:underline">Disconnect</button>
        </>
      ) : (
        <>
          <p className="text-xs text-amber-700">Signed in{conn.accountName ? ` as ${conn.accountName}` : ''}. Choose what to use:</p>
          {(accounts.length === 0 || (platform === 'meta' && !(conn.options?.pages || []).length)) && (
            <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
              {platform === 'meta' ? 'Facebook did not share an ad account or a Page with HomeFeet. ' : 'No Google Ads account was found. '}
              <button type="button" disabled={busy} onClick={() => run(async () => { const { url } = await api(`/connect/${platform}/start`); window.location.href = url; })}
                className="font-semibold underline">Connect again</button>
              {platform === 'meta' ? ' and tick your Page and ad account on the Facebook screen.' : '.'}
            </p>
          )}
          <select value={account} onChange={(e) => setAccount(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2 py-1">
            <option value="">Ad account…</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.id})</option>)}
          </select>
          {platform === 'meta' && (
            <select value={page} onChange={(e) => setPage(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2 py-1">
              <option value="">Facebook Page…</option>
              {(conn.options?.pages || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          <button type="button" disabled={busy || !account || (platform === 'meta' && !page)}
            onClick={() => run(() => api(`/connect/${platform}/select`, 'POST', { adAccountId: account, pageId: page }))}
            className="mt-2 rounded-lg bg-teal-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50">Use these</button>
          {conn.error && <p className="mt-1 text-xs text-red-600">{conn.error}</p>}
        </>
      )}
      {msg && <p className="mt-1 text-xs font-semibold text-red-600">{msg}</p>}
    </div>
  );
};

// ---------------- Ad Campaigns tab ----------------
// Upload a banner (JPG/PNG ≤10 MB) or video (MP4/MOV) with progress. A video
// over 20 MB (up to 500 MB) is first compressed in the browser to fit 50 MB.
export type UploadStage = 'Compressing' | 'Adding cover' | 'Uploading';
export type UploadProgress = { name: string; percent: number; stage?: UploadStage };
export const uploadStageText = (u: UploadProgress) => `${u.stage === 'Compressing' ? 'Compressing video' : u.stage === 'Adding cover' ? 'Adding the cover page to the end of the video' : 'Uploading'} ${u.name}… ${u.percent}%`;
// Videos uploaded in this visit, kept so adding the cover page needn't download them again.
const uploadedVideos = new Map<string, File>();
export const uploadAdFile = async (file: File, onProgress: (percent: number, stage: UploadStage) => void) => {
  const isVideo = file.type.startsWith('video/') || /\.(mp4|mov)$/i.test(file.name);
  if (!isVideo && file.size > 10 * 1024 * 1024) throw new Error('That banner is larger than 10 MB.');
  const ready = isVideo ? await compressAdVideo(file, (p) => onProgress(p, 'Compressing')) : file;
  const data = await sendAdFile(ready, (p) => onProgress(p, 'Uploading'));
  if (data.type === 'video') uploadedVideos.set(data.url, ready);
  return data;
};

// The ad video with its cover image shown for a few seconds at the end; the
// uploaded video stays as videoSourceUrl so a new cover can be put on it later.
// If this browser can't do it, the video is used as uploaded (with a note).
const withCoverCache = new Map<string, string>();
export const videoWithCover = async (videoUrl: string, coverUrl: string, onProgress: (percent: number, stage: UploadStage) => void): Promise<{ url: string; note?: string }> => {
  const key = `${videoUrl}|${coverUrl}`;
  const cached = withCoverCache.get(key);
  if (cached) return { url: cached };
  try {
    onProgress(0, 'Adding cover');
    const source = uploadedVideos.get(videoUrl) || await fetch(videoUrl).then((r) => { if (!r.ok) throw new Error(`video HTTP ${r.status}`); return r.blob(); });
    const file = await addEndCard(source, coverUrl, (p) => onProgress(p, 'Adding cover'), source instanceof File ? source.name : 'video.mp4');
    const data = await sendAdFile(file, (p) => onProgress(p, 'Uploading'));
    withCoverCache.set(key, data.url);
    return { url: data.url };
  } catch (err: any) {
    return { url: videoUrl, note: `The cover page could not be added to the end of the video (${err?.message || err}). The ad will use the video as uploaded.` };
  }
};
const sendAdFile = (file: File, onProgress: (percent: number) => void) => new Promise<{ url: string; type: 'image' | 'video' }>((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.open('POST', `${API_BASE}/ads/upload`);
  xhr.setRequestHeader('Authorization', `Bearer ${localStorage.getItem('token')}`);
  xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
  xhr.onload = () => {
    let data: any = {};
    try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
    if (xhr.status >= 300) reject(new Error(data.error || `Upload failed (HTTP ${xhr.status})`));
    else resolve(data);
  };
  xhr.onerror = () => reject(new Error('Upload failed. Check your internet connection and try again.'));
  const body = new FormData();
  body.append('file', file);
  xhr.send(body);
});

// ---------------- Change banner / video of an existing campaign ----------------
const MEDIA_EDITABLE = ['awaiting_payment', 'in_review', 'live', 'paused'];
const ChangeMediaModal: React.FC<{ campaign: AdCampaign; onClose: () => void; onSaved: (c: AdCampaign) => void }> = ({ campaign, onClose, onSaved }) => {
  const [mediaType, setMediaType] = useState<'image' | 'video'>(campaign.mediaType === 'video' ? 'video' : 'image');
  const [imageUrl, setImageUrl] = useState(campaign.imageUrl);
  const [videoUrl, setVideoUrl] = useState(campaign.videoSourceUrl || campaign.videoUrl || ''); // as uploaded, without the cover page
  const [images, setImages] = useState<string[]>([campaign.imageUrl].filter(Boolean));
  const [uploading, setUploading] = useState<UploadProgress | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isLive = Boolean(campaign.meta?.campaignId) && campaign.platforms.includes('meta');
  const unchanged = mediaType === (campaign.mediaType || 'image') && imageUrl === campaign.imageUrl && (mediaType === 'image' || videoUrl === (campaign.videoSourceUrl || campaign.videoUrl || ''));

  const upload = async (file: File, _kind: 'image' | 'video') => {
    setError('');
    setUploading({ name: file.name, percent: 0 });
    try {
      const data = await uploadAdFile(file, (percent, stage) => setUploading({ name: file.name, percent, stage }));
      if (data.type === 'video') { setVideoUrl(data.url); setMediaType('video'); } else { setImages((l) => [data.url, ...l]); setImageUrl(data.url); }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setUploading(null);
    }
  };

  const save = async () => {
    setBusy(true); setError('');
    try {
      let finalVideo = videoUrl;
      if (mediaType === 'video' && videoUrl && imageUrl) {
        const r = await videoWithCover(videoUrl, imageUrl, (percent, stage) => setUploading({ name: 'video', percent, stage }));
        setUploading(null);
        if (r.note) alert(r.note);
        finalVideo = r.url;
      }
      const data = await api(`/campaigns/${campaign._id}/media`, 'POST', { mediaType, imageUrl, videoUrl: mediaType === 'video' ? finalVideo : '', videoSourceUrl: mediaType === 'video' ? videoUrl : '' });
      onSaved(data.campaign);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 text-sm shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <p className="text-lg font-bold text-slate-900">Change banner / video</p>
            <p className="text-xs text-slate-500">{campaign.projectName} · same budget, dates and leads</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        <div className="mb-3 flex flex-wrap gap-2">
          {(['image', 'video'] as const).map((t) => (
            <label key={t} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 ${mediaType === t ? 'border-teal-500 bg-teal-50' : 'border-slate-200'}`}>
              <input type="radio" checked={mediaType === t} onChange={() => setMediaType(t)} className="accent-teal-600" />
              <span className="font-semibold">{t === 'image' ? 'Image / banner' : 'Video'}</span>
            </label>
          ))}
        </div>

        {mediaType === 'video' && (
          <div className="mb-3 rounded-lg bg-slate-50 p-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white">
              <Upload className="h-4 w-4" /> {videoUrl ? 'Upload a different video' : 'Upload video'}
              <input type="file" accept="video/mp4,video/quicktime" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f, 'video'); }} />
            </label>
            <p className="mt-1 text-xs text-slate-500">MP4 or MOV, up to 500 MB (big videos are made smaller automatically). Best: 15–60 seconds, square or vertical.</p>
            <MyAdVideos selected={videoUrl} onPick={(url) => { setVideoUrl(url); setMediaType('video'); }} />
            <p className="mt-2 text-xs font-semibold text-slate-700">Cover image for the video (also shown for {END_CARD_SECONDS} seconds at the end of the video):</p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {images.map((src) => (
            <button key={src} type="button" onClick={() => setImageUrl(src)} className={`h-16 w-24 overflow-hidden rounded-lg ring-2 ${imageUrl === src ? 'ring-teal-500' : 'ring-transparent'}`}>
              <img src={src} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
          <label className="flex h-16 w-24 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 text-center text-[11px] font-semibold text-slate-600 hover:border-teal-500">
            <ImagePlus className="h-4 w-4" /> Upload banner
            <input type="file" accept="image/jpeg,image/png" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f, 'image'); }} />
          </label>
        </div>
        <p className="mt-1 text-xs text-slate-500">JPG or PNG, up to 10 MB. Best 1080 × 1080 or 1200 × 628.</p>

        {uploading && (
          <div className="mt-2 text-xs">
            <p className="font-semibold text-slate-700">{uploadStageText(uploading)}</p>
                    {uploading.stage && uploading.stage !== 'Uploading' && <p className="text-xs text-slate-500">This happens on your device. Keep this page open.</p>}
            <div className="mt-1 h-1.5 w-full rounded bg-slate-200"><div className="h-1.5 rounded bg-teal-600" style={{ width: `${uploading.percent}%` }} /></div>
          </div>
        )}

        <div className="mt-3 overflow-hidden rounded-xl border border-slate-200">
          <p className="bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-500">New ad preview</p>
          {mediaType === 'video' && videoUrl
            ? <video src={videoUrl} poster={imageUrl || undefined} controls muted playsInline className="w-full bg-black" />
            : imageUrl && <img src={imageUrl} alt="" className="aspect-[1.91/1] w-full object-cover" />}
        </div>

        <p className="mt-3 rounded-lg bg-blue-50 p-2 text-xs text-blue-900">
          {isLive
            ? 'Your Facebook & Instagram ad switches to the new one. Facebook checks a changed ad again (usually a few hours), and it keeps its budget, dates and leads.'
            : 'The new banner/video will be used when the ad goes live.'}
          {campaign.platforms.includes('google') ? ' Google Search ads are text only, so they are not changed.' : ''}
        </p>
        {error && <p className="mt-2 rounded-lg bg-red-50 p-2 text-xs font-semibold text-red-700">{error}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 font-semibold">Cancel</button>
          <button type="button" disabled={busy || Boolean(uploading) || unchanged || !imageUrl || (mediaType === 'video' && !videoUrl)} onClick={save}
            className="rounded-lg bg-teal-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Use this in my ad'}</button>
        </div>
      </div>
    </div>
  );
};

// ---------------- Edit an existing campaign ----------------
// Shared by the builder's tab and the admin list: save / loadDraft decide
// which API is used. Dates and area: only before the ad starts. Budget and
// days: only before paying. Ad text: any time (a running ad is updated).
type EditCampaignShape = Pick<AdCampaign, '_id' | 'projectName' | 'platforms' | 'status' | 'mode' | 'pricing' | 'dailyBudget' | 'days' | 'startDate' | 'radiusKm' | 'headline' | 'primaryText' | 'description' | 'offer' | 'meta' | 'google'>;
export const EditCampaignModal: React.FC<{
  campaign: EditCampaignShape;
  minDailyBudget?: number; minDays?: number; maxDays?: number;
  save: (body: object) => Promise<any>;
  loadDraft: () => Promise<{ headline: string; primaryText: string; description: string }>;
  onClose: () => void; onSaved: (c: any) => void;
}> = ({ campaign, minDailyBudget = 1, minDays = 1, maxDays = 60, save, loadDraft, onClose, onSaved }) => {
  const launched = campaign.platforms.some((p) => campaign[p]?.campaignId);
  const canBudget = campaign.status === 'awaiting_payment';
  const today = new Date().toISOString().slice(0, 10);
  const startIso = campaign.startDate ? new Date(campaign.startDate).toISOString().slice(0, 10) : today;
  const [form, setForm] = useState({
    startDate: !launched && startIso < today ? today : startIso,
    days: campaign.days, dailyBudget: campaign.dailyBudget, radiusKm: campaign.radiusKm,
    headline: campaign.headline || '', primaryText: campaign.primaryText || '', description: campaign.description || '', offer: campaign.offer || ''
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(!launched && startIso < today ? 'The old start date has passed, so it is set to today. Change it if you like.' : '');
  const set = (o: Partial<typeof form>) => setForm((f) => ({ ...f, ...o }));
  const DAY = 86400000;
  const addDays = (iso: string, n: number) => new Date(new Date(iso).getTime() + n * DAY).toISOString().slice(0, 10);
  const endIso = addDays(form.startDate, form.days);
  // After payment the paid ad budget is spread over the chosen days.
  const paidBudget = !canBudget && campaign.mode === 'managed' ? campaign.pricing?.adBudget || 0 : 0;
  const dailyShown = paidBudget ? Math.floor(paidBudget / Math.max(1, form.days)) : form.dailyBudget;
  const setEnd = (iso: string) => {
    const days = Math.round((new Date(iso).getTime() - new Date(form.startDate).getTime()) / DAY);
    if (days >= 1) set({ days });
  };
  const input = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500';

  const refill = async () => {
    setError(''); setInfo('');
    try {
      const d = await loadDraft();
      set({ headline: d.headline, primaryText: d.primaryText, description: d.description });
      setInfo('Filled from the latest project details (price, size, location). Check it and click Save.');
    } catch (err: any) { setError(err.message); }
  };

  const submit = async () => {
    setBusy(true); setError('');
    const body: Record<string, unknown> = { headline: form.headline, primaryText: form.primaryText, description: form.description, offer: form.offer };
    if (!launched) { body.startDate = form.startDate; body.endDate = endIso; body.radiusKm = form.radiusKm; }
    if (canBudget) { body.dailyBudget = form.dailyBudget; }
    try {
      const data = await save(body);
      onSaved(data.campaign);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-5 text-sm shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <p className="text-lg font-bold text-slate-900">Edit ad</p>
            <p className="text-xs text-slate-500">{campaign.projectName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        <section className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block font-bold text-slate-800">Start date</span>
            <input type="date" value={form.startDate} min={today} disabled={launched} onChange={(e) => e.target.value && set({ startDate: e.target.value })} className={input} />
          </label>
          <label className="block">
            <span className="mb-1 block font-bold text-slate-800">End date</span>
            <input type="date" value={endIso} min={addDays(form.startDate, minDays)} max={addDays(form.startDate, maxDays)} disabled={launched}
              onChange={(e) => e.target.value && setEnd(e.target.value)} className={input} />
            <span className="text-xs text-slate-500">{form.days} day{form.days === 1 ? '' : 's'}</span>
          </label>
          <label className="block">
            <span className="mb-1 block font-bold text-slate-800">Show within (km)</span>
            <input type="number" min={2} max={80} value={form.radiusKm} disabled={launched} onChange={(e) => set({ radiusKm: Number(e.target.value) || 15 })} className={input} />
          </label>
          <label className="block">
            <span className="mb-1 block font-bold text-slate-800">Daily budget (₹)</span>
            <input type="number" min={minDailyBudget} value={canBudget ? form.dailyBudget : dailyShown} disabled={!canBudget} onChange={(e) => set({ dailyBudget: Number(e.target.value) || 0 })} className={input} />
          </label>
          <label className="block">
            <span className="mb-1 block font-bold text-slate-800">Number of days</span>
            <input type="number" min={minDays} max={maxDays} value={form.days} disabled={!canBudget} onChange={(e) => set({ days: Number(e.target.value) || 0 })} className={input} />
          </label>
        </section>
        <p className="mt-1 text-xs text-slate-500">
          {launched ? 'The ad has started, so dates and area are fixed. ' : ''}
          {canBudget
            ? 'Changing budget, days or end date changes the amount to pay.'
            : paidBudget
              ? `Paid ad budget ₹${paidBudget.toLocaleString('en-IN')} is spread over the dates: ₹${dailyShown.toLocaleString('en-IN')}/day.${dailyShown < minDailyBudget ? ` Minimum is ₹${minDailyBudget}/day – choose an earlier end date.` : ''}`
              : 'Daily budget is fixed after payment.'}
        </p>

        <section className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold text-slate-800">The ad</p>
            <button type="button" onClick={refill} className="flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline">
              <RefreshCw className="h-3.5 w-3.5" /> Use latest project details
            </button>
          </div>
          <input value={form.headline} maxLength={80} onChange={(e) => set({ headline: e.target.value })} placeholder="Headline" className={input} />
          <textarea value={form.primaryText} maxLength={600} rows={4} onChange={(e) => set({ primaryText: e.target.value })} placeholder="Main text (project details, price, size…)" className={input} />
          <input value={form.description} maxLength={120} onChange={(e) => set({ description: e.target.value })} placeholder="Short description" className={input} />
          <input value={form.offer} maxLength={60} onChange={(e) => set({ offer: e.target.value })} placeholder="Offer (optional)" className={input} />
        </section>

        <p className="mt-3 rounded-lg bg-blue-50 p-2 text-xs text-blue-900">
          {launched
            ? 'Your running ad switches to the new text. Facebook checks a changed ad again (usually a few hours); it keeps its budget, dates and leads.'
            : 'The changes are used when the ad goes live.'}
          {' '}To change the banner or video, use “Change banner / video”.
        </p>
        {info && <p className="mt-2 rounded-lg bg-teal-50 p-2 text-xs font-semibold text-teal-800">{info}</p>}
        {error && <p className="mt-2 rounded-lg bg-red-50 p-2 text-xs font-semibold text-red-700">{error}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 font-semibold">Cancel</button>
          <button type="button" disabled={busy || !form.headline.trim() || !form.primaryText.trim()} onClick={submit}
            className="rounded-lg bg-teal-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      </div>
    </div>
  );
};

const MEDIA_NOTE_CLS: Record<string, string> = {
  saved: 'text-slate-600', applying: 'text-blue-700', updated: 'text-green-700', needs_admin: 'text-amber-700', failed: 'text-amber-700'
};


// "Your ad money": paid ad budget vs what Facebook/Google spent so far.
const BudgetBar: React.FC<{ b: Budget; live: boolean; endDate?: string | null }> = ({ b, live, endDate }) => {
  const used = Math.min(100, b.usedPercent ?? 0);
  const over = b.left < 0;
  return (
    <div className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <span className="font-bold text-slate-800">Your ad money</span>
        <span>Paid for ads <b>{rupees(b.paid)}</b></span>
        <span>Spent <b>{rupees(b.spent)}</b></span>
        <span>Left <b className={over ? 'text-slate-900' : 'text-green-700'}>{rupees(Math.max(0, b.left))}</b></span>
        {live && !over && b.daysCovered != null && <span className="text-slate-500">≈ {Math.floor(b.daysCovered)} more day{Math.floor(b.daysCovered) === 1 ? '' : 's'} of ads</span>}
      </div>
      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
        <div className={`h-full ${used >= 90 ? 'bg-amber-500' : 'bg-teal-600'}`} style={{ width: `${used}%` }} />
      </div>
      {over && <p className="mt-1 text-slate-600">Your paid ad budget is fully used.</p>}
      {live && b.shortfall > 0 && (
        <p className="mt-1 font-semibold text-amber-800">
          To keep ads running{endDate ? ` till ${new Date(endDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}` : ''}, add about {rupees(b.shortfall)} with "Add funds / Extend days".
        </p>
      )}
    </div>
  );
};

const AdCampaignsPanel: React.FC<{ onOpenLeads?: (propertyId: string) => void; refreshKey?: number }> = ({ onOpenLeads, refreshKey }) => {
  const [campaigns, setCampaigns] = useState<AdCampaign[] | null>(null);
  const [cfg, setCfg] = useState<AdsConfig | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<AdCampaign | null>(null);
  const [editingAd, setEditingAd] = useState<AdCampaign | null>(null);
  const [extending, setExtending] = useState<AdCampaign | null>(null);
  const [carry, setCarry] = useState<Carry | null>(null);

  const load = async () => {
    try {
      const [c, conf] = await Promise.all([api('/campaigns'), api('/config')]);
      setCampaigns(c.campaigns);
      setCarry(c.carry || null);
      setCfg(conf);
    } catch (err: any) {
      setError(err.message);
    }
  };
  useEffect(() => { load(); }, [refreshKey]);
  // While a new banner/video is being put on a running ad, check every 15 s.
  const applying = (campaigns || []).some((c) => c.mediaChange?.status === 'applying');
  useEffect(() => {
    if (!applying) return undefined;
    const t = window.setInterval(() => { api('/campaigns').then((c) => setCampaigns(c.campaigns)).catch(() => {}); }, 15000);
    return () => window.clearInterval(t);
  }, [applying]);
  // Back from Facebook / Google sign-in.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const p = q.get('adsConnect');
    if (!p) return;
    const name = p === 'meta' ? 'Facebook' : 'Google Ads';
    setNotice(q.get('status') === 'ok' ? `${name} connected. Choose the ad account below if asked.` : q.get('status') === 'cancelled' ? `${name} sign-in was cancelled.` : `${name} could not be connected: ${q.get('message') || 'unknown error'}`);
    window.history.replaceState({}, '', window.location.pathname);
  }, []);

  const act = async (c: AdCampaign, fn: () => Promise<any>) => {
    setBusyId(c._id); setNotice('');
    try {
      const r = await fn();
      if (r?.manual) setNotice('Saved. HomeFeet will pause/resume the ads for you shortly.');
      await load();
    } catch (err: any) {
      setNotice(err.message);
    } finally {
      setBusyId('');
    }
  };

  const totals = useMemo(() => (campaigns || []).reduce((t, c) => {
    for (const p of c.platforms) { t.spend += c[p].spend || 0; t.clicks += c[p].clicks || 0; }
    t.leads += c.leadCount || 0;
    return t;
  }, { spend: 0, clicks: 0, leads: 0 }), [campaigns]);

  if (error) return <p className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{error}</p>;
  if (!campaigns || !cfg) return <p className="p-4 text-sm text-slate-500">Loading…</p>;

  return (
    <div className="space-y-4">
      {notice && <p className="rounded-lg bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-900">{notice}</p>}
      {editing && (
        <ChangeMediaModal campaign={editing} onClose={() => setEditing(null)}
          onSaved={(c) => { setEditing(null); setNotice(c.mediaChange?.note || 'Saved.'); load(); }} />
      )}
      {extending && (
        <ExtendModal campaign={extending} cfg={cfg.pricing} carry={carry} onClose={() => setExtending(null)}
          onDone={(m) => { setExtending(null); setNotice(m); load(); }} />
      )}
      {editingAd && (
        <EditCampaignModal campaign={editingAd} minDailyBudget={cfg.pricing.minDailyBudget} minDays={cfg.pricing.minDays} maxDays={cfg.pricing.maxDays}
          save={(body) => api(`/campaigns/${editingAd._id}/edit`, 'POST', body)}
          loadDraft={async () => (await api(`/draft/${editingAd.propertyId}`)).draft}
          onClose={() => setEditingAd(null)}
          onSaved={(c) => { setEditingAd(null); setNotice(c?.mediaChange?.kind === 'text' && c.mediaChange.note ? c.mediaChange.note : 'Saved.'); load(); }} />
      )}

      {carry && carry.amount !== 0 && (
        <div className={`rounded-xl p-3 text-sm ring-1 ${carry.amount > 0 ? 'bg-amber-50 text-amber-900 ring-amber-200' : 'bg-green-50 text-green-900 ring-green-200'}`}>
          <p className="font-bold">
            {carry.amount > 0
              ? `Facebook/Google spent ${rupees(carry.amount)} more than you paid. It will be added to your next ad payment.`
              : `${rupees(-carry.amount)} of your ad budget was not used. It will be taken off your next ad payment.`}
          </p>
          <div className="mt-1 space-y-0.5 text-xs">
            {carry.items.map((i) => (
              <p key={i.campaignId}>{i.projectName}: {i.amount > 0 ? `spent ${rupees(i.amount)} extra` : `${rupees(-i.amount)} unused (campaign ended)`}</p>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[['Campaigns', campaigns.length], ['Leads received', totals.leads], ['Spend so far', rupees(totals.spend)], ['Cost per lead', totals.leads ? rupees(totals.spend / totals.leads) : '–']].map(([l, v]) => (
          <div key={String(l)} className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
            <p className="text-xl font-black text-slate-900">{v}</p>
            <p className="text-xs font-semibold text-slate-500">{l}</p>
          </div>
        ))}
      </div>

      {campaigns.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
          <Megaphone className="mx-auto mb-2 h-8 w-8 text-teal-600" />
          No ad campaigns yet. Open <b>Posted Properties</b> and click <b>Promote</b> on a project to run lead ads on Facebook, Instagram and Google.
        </div>
      ) : (
        campaigns.map((c) => {
          const st = STATUS[c.status] || { label: c.status, cls: 'bg-slate-100' };
          const spend = c.platforms.reduce((s, p) => s + (c[p].spend || 0), 0);
          return (
            <div key={c._id} className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-base font-bold text-slate-900">{c.projectName}</p>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${st.cls}`}>{st.label}</span>
                {c.platforms.map((p) => <span key={p} className="rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-semibold text-indigo-700">{PLATFORM_LABEL[p]}</span>)}
                <span className="text-xs text-slate-500">{c.mode === 'own_account' ? 'Your ad account' : 'Run by HomeFeet'}{c.mode !== 'own_account' && c.platforms.includes('meta') && c.meta?.campaignId ? ` · Page: ${c.metaPage?.name || 'HomeFeet.in'}` : ''}</span>
                <span className="ml-auto text-xs text-slate-500">{day(c.startDate)} – {day(c.endDate)}</span>
              </div>
              {c.statusNote && <p className="mt-1 text-xs font-semibold text-red-700"><LinkText text={c.statusNote} /></p>}
              <p className="mt-1 text-xs text-slate-600">{rupees(c.dailyBudget)}/day × {c.days} days · within {c.radiusKm} km · paid {rupees(c.pricing.total)}{c.payment.status === 'created' ? ' (not yet)' : ''}</p>

              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                {[['Leads in HomeFeet', c.leadCount], ['Spend', rupees(spend)], ['Shown', c.platforms.reduce((s, p) => s + (c[p].impressions || 0), 0).toLocaleString('en-IN')],
                  ['Clicks', c.platforms.reduce((s, p) => s + (c[p].clicks || 0), 0).toLocaleString('en-IN')], ['Cost per lead', c.leadCount ? rupees(spend / c.leadCount) : '–']].map(([l, v]) => (
                  <div key={String(l)} className="rounded-lg bg-slate-50 px-2 py-1.5">
                    <p className="font-bold text-slate-900">{v}</p>
                    <p className="text-[11px] text-slate-500">{l}</p>
                  </div>
                ))}
              </div>
              {c.budget && c.budget.paid > 0 && <BudgetBar b={c.budget} live={c.status === 'live'} endDate={c.endDate} />}
              {c.platforms.some((p) => c[p].error) && (
                <p className="mt-1 text-xs text-amber-700"><LinkText text={c.platforms.filter((p) => c[p].error).map((p) => `${PLATFORM_LABEL[p]}: ${c[p].error}`).join(' · ')} /></p>
              )}
              {c.mediaChange?.status && c.mediaChange.note && (
                <p className={`mt-1 text-xs font-semibold ${MEDIA_NOTE_CLS[c.mediaChange.status] || 'text-slate-600'}`}>
                  {c.mediaChange.status === 'applying' && <RefreshCw className="mr-1 inline h-3 w-3 animate-spin" />}
                  {c.mediaChange.kind === 'text' ? 'Ad text changed' : `New ${c.mediaType === 'video' ? 'video' : 'banner'}`} ({day(c.mediaChange.at || undefined)}): {c.mediaChange.note}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {MEDIA_EDITABLE.includes(c.status) && (
                  <button type="button" disabled={c.mediaChange?.status === 'applying'} onClick={() => setEditing(c)}
                    className="flex items-center gap-1 rounded-lg border border-teal-300 px-3 py-1.5 font-semibold text-teal-700 disabled:opacity-50">
                    <ImagePlus className="h-4 w-4" /> Change banner / video
                  </button>
                )}
                {MEDIA_EDITABLE.includes(c.status) && (
                  <button type="button" disabled={c.mediaChange?.status === 'applying'} onClick={() => setEditingAd(c)}
                    className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 disabled:opacity-50">
                    <Pencil className="h-4 w-4" /> Edit ad (dates, text, price)
                  </button>
                )}
                {c.status === 'awaiting_payment' && (
                  <button type="button" disabled={busyId === c._id} onClick={() => act(c, () => payForCampaign(c))}
                    className="rounded-lg bg-teal-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50">Pay {rupees(c.pricing.total)}</button>
                )}
                {c.status === 'live' && (
                  <button type="button" disabled={busyId === c._id} onClick={() => act(c, () => api(`/campaigns/${c._id}/pause`, 'POST'))}
                    className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 font-semibold"><Pause className="h-4 w-4" /> Pause</button>
                )}
                {c.status === 'paused' && (
                  <button type="button" disabled={busyId === c._id} onClick={() => act(c, () => api(`/campaigns/${c._id}/resume`, 'POST'))}
                    className="flex items-center gap-1 rounded-lg border border-green-300 px-3 py-1.5 font-semibold text-green-700"><Play className="h-4 w-4" /> Resume</button>
                )}
                {['live', 'paused', 'ended'].includes(c.status) && c.platforms.some((p) => c[p]?.campaignId) && (
                  <button type="button" disabled={busyId === c._id} onClick={() => setExtending(c)}
                    className="flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50">
                    <CalendarPlus className="h-4 w-4" /> {c.mode === 'own_account' ? 'Extend / add days' : 'Add funds / Extend days'}
                  </button>
                )}
                {c.mode === 'own_account' && c.links?.metaBilling && (
                  <a href={c.links.metaBilling} target="_blank" rel="noreferrer"
                    title="Opens your Facebook ad account's Billing & payments page"
                    className="flex items-center gap-1 rounded-lg border border-blue-300 px-3 py-1.5 font-semibold text-blue-700">
                    <Wallet className="h-4 w-4" /> Add funds on Facebook
                  </a>
                )}
                {['live', 'paused', 'ended'].includes(c.status) && (
                  <button type="button" disabled={busyId === c._id} onClick={() => act(c, () => api(`/campaigns/${c._id}/refresh`, 'POST'))}
                    className="flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline">
                    <RefreshCw className={`h-3.5 w-3.5 ${busyId === c._id ? 'animate-spin' : ''}`} /> Refresh results
                  </button>
                )}
                {onOpenLeads && c.leadCount > 0 && (
                  <button type="button" onClick={() => onOpenLeads(c.propertyId)} className="flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline">
                    <BarChart3 className="h-3.5 w-3.5" /> See the leads
                  </button>
                )}
                {c.links?.meta && <a href={c.links.meta} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"><ExternalLink className="h-3 w-3" /> Open in Facebook Ads Manager</a>}
                {c.links?.google && <a href={c.links.google} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"><ExternalLink className="h-3 w-3" /> Open in Google Ads</a>}
                {c.imageUrl && <a href={c.imageUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-slate-500 hover:underline"><ExternalLink className="h-3 w-3" /> Ad image</a>}
                {c.videoUrl && <a href={c.videoUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-slate-500 hover:underline"><ExternalLink className="h-3 w-3" /> Ad video</a>}
              </div>
            </div>
          );
        })
      )}

      <OwnPageCard key={`${cfg.myPage?.input || ''}|${cfg.myPage?.status || ''}`} page={cfg.myPage} businessId={cfg.homefeetBusinessId} onChange={load} />

      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="font-bold text-slate-900">Your own ad accounts (optional)</p>
        <p className="mb-3 text-xs text-slate-500">Connect them to run campaigns from your own Facebook / Google Ads account. Ad spend is then billed to you by Facebook / Google.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {(['meta', 'google'] as const).map((p) => (
            <ConnectionCard key={p} platform={p} conn={cfg.connections[p]} canConnect={cfg.canConnect[p]} onChange={load} />
          ))}
        </div>
      </div>
    </div>
  );
};

export default AdCampaignsPanel;
