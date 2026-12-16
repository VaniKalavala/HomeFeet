import React, { useEffect, useState } from 'react';
import { ExternalLink, Pause, Play, Plus, RefreshCw, Rocket, Square, Trash2, Upload, Users } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { uploadAdFile, uploadStageText, videoWithCover, type UploadProgress } from './AdCampaigns';
import LinkText from './LinkText';

// Admin > Ad Campaigns > "Promote HomeFeet to builders": HomeFeet's own
// Facebook / Instagram lead campaign. No payment, no review: Launch puts it
// live on HomeFeet's Page. Leads land in Builder contacts.

type Funnel = { leads: number; demos: number; interested: number; signedUp: number };
type PortalCampaign = {
  _id: string; name: string; cities: string[]; dailyBudget: number; startDate: string; endDate: string;
  headline: string; primaryText: string; description: string; mediaType: 'image' | 'video'; imageUrl: string; videoUrl: string;
  autoAiCall: boolean; status: 'draft' | 'live' | 'paused' | 'ended' | 'failed'; statusNote?: string; launchedAt?: string;
  metaPage?: { id?: string; name?: string; instagramId?: string };
  defaultPageId?: string;
  meta?: { pageId?: string; campaignId?: string; formId?: string; adId?: string; spend?: number; impressions?: number; clicks?: number; leads?: number; syncedAt?: string };
  history?: { at?: string; reason?: string; meta?: { campaignId?: string } }[];
  links?: { meta?: string; metaAd?: string; metaBilling?: string };
  totalSpend?: number;
  leadCount: number; lastLeadAt?: string; funnel: Funnel;
};

const STATUS_CLS: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700', live: 'bg-green-100 text-green-800', paused: 'bg-amber-100 text-amber-800',
  ended: 'bg-slate-200 text-slate-600', failed: 'bg-red-100 text-red-700'
};
const rupees = (n?: number) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;
const dayText = (v?: string) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const isoDay = (d: Date) => new Date(d.getTime() + 5.5 * 3600000).toISOString().slice(0, 10);

const call = async (path: string, method = 'GET', body?: object) => {
  const res = await fetch(`${API_BASE}/admin/portal-campaigns${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};

const CITY_CHOICES = ['Hyderabad', 'Bengaluru', 'Chennai', 'Pune', 'Mumbai', 'Delhi', 'Gurugram', 'Noida', 'Kolkata', 'Ahmedabad', 'Vijayawada', 'Visakhapatnam'];
const DEFAULT_TEXT = 'Builders: get genuine buyer leads for your projects from Facebook & Instagram. '
  + 'HomeFeet.in gives you a free CRM for your sales team, AI calls every new lead within minutes, '
  + 'and a free project listing. Tap Sign up and our team will call you.';

type Form = {
  name: string; cities: string[]; otherCities: string; dailyBudget: string; startDate: string; endDate: string;
  headline: string; primaryText: string; description: string; mediaType: 'image' | 'video'; imageUrl: string; videoUrl: string; autoAiCall: boolean;
};
const emptyForm = (): Form => {
  const now = new Date();
  return {
    name: '', cities: ['Hyderabad'], otherCities: '', dailyBudget: '500',
    startDate: isoDay(now), endDate: isoDay(new Date(now.getTime() + 14 * 86400000)),
    headline: 'Get more buyer leads for your projects', primaryText: DEFAULT_TEXT,
    description: 'HomeFeet.in - leads, CRM and AI calling for builders',
    mediaType: 'image', imageUrl: '', videoUrl: '', autoAiCall: true
  };
};

const NewCampaignForm: React.FC<{ onSaved: (error?: string) => void; onCancel: () => void }> = ({ onSaved, onCancel }) => {
  const [f, setF] = useState<Form>(emptyForm);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState<UploadProgress | null>(null);
  const set = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }));
  const cities = [...f.cities, ...f.otherCities.split(',').map((c) => c.trim()).filter(Boolean)];
  const days = Math.max(1, Math.round((new Date(f.endDate).getTime() - new Date(f.startDate).getTime()) / 86400000) + 1);
  const total = (Number(f.dailyBudget) || 0) * days;

  const upload = async (file: File | undefined, kind: 'image' | 'video') => {
    if (!file) return;
    setError('');
    setUploading({ name: file.name, percent: 0 });
    try {
      const r = await uploadAdFile(file, (percent, stage) => setUploading({ name: file.name, percent, stage }));
      if (kind === 'video' && r.type !== 'video') throw new Error('Choose an MP4 or MOV video.');
      if (kind === 'image' && r.type !== 'image') throw new Error('Choose a JPG or PNG image.');
      set(kind === 'video' ? { videoUrl: r.url } : { imageUrl: r.url });
    } catch (err: any) { setError(err.message); } finally { setUploading(null); }
  };

  const save = async (launch: boolean) => {
    setBusy(launch ? 'launch' : 'save'); setError('');
    let saved = false;
    try {
      let video = { videoUrl: f.videoUrl, videoSourceUrl: f.videoUrl };
      if (f.mediaType === 'video' && f.videoUrl && f.imageUrl) {
        const r = await videoWithCover(f.videoUrl, f.imageUrl, (percent, stage) => setUploading({ name: 'video', percent, stage }));
        setUploading(null);
        if (r.note) alert(r.note);
        video = { videoUrl: r.url, videoSourceUrl: f.videoUrl };
      }
      const { campaign } = await call('', 'POST', { ...f, ...video, cities });
      saved = true;
      if (launch) {
        if (!window.confirm(`Launch "${f.name}" now on HomeFeet's Facebook Page?\n\n${rupees(Number(f.dailyBudget))} a day in ${cities.join(', ')} till ${dayText(f.endDate)} (about ${rupees(total)} + GST, charged to HomeFeet's ad account).`)) { onSaved(); return; }
        await call(`/${campaign._id}/launch`, 'POST');
      }
      onSaved();
    } catch (err: any) {
      // Not saved (form error): stay on the form. Saved but launch failed: show it on the list.
      if (saved) onSaved(err.message); else setError(err.message);
    } finally { setBusy(''); }
  };

  const input = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm';
  return (
    <div className="space-y-3 rounded-xl border border-teal-200 bg-teal-50/40 p-4">
      <p className="font-semibold text-slate-800">New campaign for builders</p>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm"><span className="font-medium">Campaign name</span>
          <input className={input} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Hyderabad builders - December" />
        </label>
        <label className="text-sm"><span className="font-medium">Daily budget (₹)</span>
          <input className={input} type="number" min={100} step={50} value={f.dailyBudget} onChange={(e) => set({ dailyBudget: e.target.value })} />
        </label>
        <div className="text-sm md:col-span-2"><span className="font-medium">Cities</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {CITY_CHOICES.map((c) => {
              const on = f.cities.includes(c);
              return (
                <button key={c} type="button" onClick={() => set({ cities: on ? f.cities.filter((x) => x !== c) : [...f.cities, c] })}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${on ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-700'}`}>{c}</button>
              );
            })}
          </div>
          <input className={`${input} mt-2`} value={f.otherCities} onChange={(e) => set({ otherCities: e.target.value })} placeholder="Other cities, separated by commas (optional)" />
        </div>
        <label className="text-sm"><span className="font-medium">Start date</span>
          <input className={input} type="date" value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} />
        </label>
        <label className="text-sm"><span className="font-medium">End date</span>
          <input className={input} type="date" value={f.endDate} onChange={(e) => set({ endDate: e.target.value })} />
        </label>
        <label className="text-sm md:col-span-2"><span className="font-medium">Ad text</span>
          <textarea className={input} rows={4} value={f.primaryText} onChange={(e) => set({ primaryText: e.target.value })} />
        </label>
        <label className="text-sm"><span className="font-medium">Headline</span>
          <input className={input} value={f.headline} onChange={(e) => set({ headline: e.target.value })} />
        </label>
        <label className="text-sm"><span className="font-medium">Description (below the headline)</span>
          <input className={input} value={f.description} onChange={(e) => set({ description: e.target.value })} />
        </label>
        <div className="text-sm md:col-span-2">
          <span className="font-medium">Banner or video</span>
          <div className="mt-1 flex gap-4">
            {(['image', 'video'] as const).map((t) => (
              <label key={t} className="flex items-center gap-1.5"><input type="radio" checked={f.mediaType === t} onChange={() => set({ mediaType: t })} /> {t === 'image' ? 'Banner image' : 'Video'}</label>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-start gap-3">
            <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">
              <Upload className="h-4 w-4" /> {f.mediaType === 'video' ? 'Cover image' : 'Banner'} (JPG/PNG, 1080×1080 best)
              <input type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => upload(e.target.files?.[0], 'image')} />
            </label>
            {f.mediaType === 'video' && (
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">
                <Upload className="h-4 w-4" /> Video (MP4/MOV, up to 500 MB; the cover is added for 3 s at the end)
                <input type="file" accept="video/mp4,video/quicktime" className="hidden" onChange={(e) => upload(e.target.files?.[0], 'video')} />
              </label>
            )}
            {f.imageUrl && <img src={f.imageUrl} alt="Banner" className="h-20 w-20 rounded-lg border object-cover" />}
            {f.videoUrl && <span className="self-center text-xs font-semibold text-green-700">✓ Video uploaded</span>}
            {uploading && <span className="self-center text-xs text-slate-600">{uploadStageText(uploading)}</span>}
          </div>
        </div>
        <label className="flex items-start gap-2 text-sm md:col-span-2">
          <input type="checkbox" className="mt-1" checked={f.autoAiCall} onChange={(e) => set({ autoAiCall: e.target.checked })} />
          <span>Queue every new lead for the AI intro call (the AI agent calls the builder and explains HomeFeet)</span>
        </label>
      </div>
      <div className="rounded-lg bg-white p-3 text-xs text-slate-600">
        <p className="font-semibold text-slate-700">Lead form questions (made automatically)</p>
        <p>Full name · Mobile · Company / builder name · City · How many projects are ongoing? (1 / 2-3 / 4 or more / Planning a new project) · What do you need? (More buyer leads / Free CRM / AI calling / Free listing)</p>
        <p className="mt-1">Runs {days} day{days === 1 ? '' : 's'}: about <b>{rupees(total)}</b> + GST, from HomeFeet's Meta ad account. No payment step and no review.</p>
      </div>
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700"><LinkText text={error} /></p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!!busy || !!uploading} onClick={() => save(true)} className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
          <Rocket className="h-4 w-4" /> {busy === 'launch' ? 'Launching…' : 'Launch now'}
        </button>
        <button type="button" disabled={!!busy || !!uploading} onClick={() => save(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50">
          {busy === 'save' ? 'Saving…' : 'Save as draft'}
        </button>
        <button type="button" onClick={onCancel} className="px-2 text-sm text-slate-600 hover:underline">Cancel</button>
      </div>
    </div>
  );
};

const CampaignCard: React.FC<{ c: PortalCampaign; onChanged: () => void; onError: (m: string) => void }> = ({ c, onChanged, onError }) => {
  const [busy, setBusy] = useState('');
  const act = async (key: string, fn: () => Promise<unknown>, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(key); onError('');
    try { await fn(); } catch (err: any) { onError(err.message); } finally { setBusy(''); onChanged(); }
  };
  const fn = c.funnel || { leads: 0, demos: 0, interested: 0, signedUp: 0 };
  const ratio = fn.leads ? Math.round((fn.signedUp / fn.leads) * 1000) / 10 : 0;
  const spend = c.totalSpend ?? c.meta?.spend ?? 0;
  const launched = Boolean(c.meta?.campaignId) || Boolean(c.history?.length);
  const continueSame = () => {
    const answer = window.prompt(`Continue the SAME campaign "${c.name}"?\n\nSame Facebook campaign, ad, lead form and results - nothing new is created. `
      + 'Use this after the Facebook balance ran out (add funds first) or when it ended.\n\nHow many days to add (from today, or from the end date if it is still ahead)?', '7');
    if (answer === null) return;
    const days = Math.round(Number(answer) || 0);
    if (days < 1) { onError('Enter a number of days (1 or more).'); return; }
    act('continue', () => call(`/${c._id}/continue`, 'POST', { days }));
  };
  const launchAgain = () => {
    const reason = window.prompt(`Launch "${c.name}" again as a NEW Facebook campaign?\n\nOnly for an ad that was deleted, rejected or never ran. `
      + '(Stopped because Facebook funds ran out? Cancel and use "Continue same campaign".)\n\nThe old campaign is switched off; its leads and spend stay here. Reason:', 'Ad did not run');
    if (reason === null) return;
    const days = window.prompt('Run the new campaign for how many days from today?', String(Math.max(1, Math.ceil((new Date(c.endDate).getTime() - Date.now()) / 86400000)) || 7));
    if (days === null) return;
    act('relaunch', () => call(`/${c._id}/relaunch`, 'POST', { reason, days: Number(days) || 0 }));
  };
  const setPage = () => {
    const input = window.prompt('Facebook Page for this campaign - Page link or Page ID\n(e.g. https://www.facebook.com/HomeFeet.in or 1235544666302575).\n\nHomeFeet\'s Facebook token must be able to use the Page (assigned to the system user).', c.metaPage?.id || '');
    if (input && input.trim()) act('page', () => call(`/${c._id}/page`, 'POST', { input: input.trim() }));
  };
  const clearPage = () => act('page', () => call(`/${c._id}/page`, 'POST', { input: '' }), 'Use HomeFeet\'s default Page (from Render) for this campaign?');
  // Page the next launch uses vs the Page the running Facebook campaign was made on.
  const nextPageId = c.metaPage?.id || c.defaultPageId || '';
  const pageChanged = Boolean(c.meta?.campaignId && c.meta?.pageId && nextPageId && c.meta.pageId !== nextPageId);
  const btn = 'flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50';
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start gap-3">
        {c.imageUrl && <img src={c.imageUrl} alt="" className="h-16 w-16 rounded-lg border object-cover" />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-slate-900">{c.name}</p>
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_CLS[c.status] || ''}`}>{c.status}</span>
            {c.autoAiCall && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-800">AI intro call on</span>}
          </div>
          <p className="text-xs text-slate-600">{c.cities.join(', ')} · {rupees(c.dailyBudget)}/day · {dayText(c.startDate)} – {dayText(c.endDate)}</p>
          {c.statusNote && <p className="mt-1 text-xs text-red-700"><LinkText text={c.statusNote} /></p>}
        </div>
        <div className="order-last w-full rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <b>Facebook Page:</b>
            {c.metaPage?.id
              ? <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700">{c.metaPage.name || c.metaPage.id}{c.metaPage.instagramId ? ' + Instagram' : ''}</span>
              : <span className="text-slate-500">HomeFeet's default Page{c.defaultPageId ? ` (${c.defaultPageId})` : ''}</span>}
            <button type="button" disabled={!!busy} onClick={setPage} className="font-semibold text-teal-700 hover:underline disabled:opacity-50">
              {busy === 'page' ? 'Checking…' : c.metaPage?.id ? 'Change Page' : '+ Choose Page'}
            </button>
            {c.metaPage?.id && <button type="button" disabled={!!busy} onClick={clearPage} className="font-semibold text-slate-500 hover:underline disabled:opacity-50">Use default</button>}
          </div>
          <p className="mt-0.5 text-slate-500">
            {pageChanged
              ? 'The running ad was made on another Page. Facebook cannot move it: use "Launch again (new campaign)" to run under this Page.'
              : c.meta?.campaignId
                ? `The ad runs under this Page${c.meta?.pageId ? '' : ' (Page used at launch not recorded)'}. A new Page applies on "Launch again".`
                : 'The ad and its lead form will be made on this Page when you launch.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {['draft', 'failed', 'ended'].includes(c.status) && !c.meta?.campaignId && (
            <button type="button" className={`${btn} border-teal-600 text-teal-700`} disabled={!!busy}
              onClick={() => act('launch', () => call(`/${c._id}/launch`, 'POST'), `Launch "${c.name}" now on ${c.metaPage?.name || "HomeFeet's default Facebook Page"}?`)}>
              <Rocket className="h-3.5 w-3.5" /> {busy === 'launch' ? 'Launching…' : c.status === 'failed' ? 'Try again' : 'Launch'}
            </button>
          )}
          {c.status === 'live' && <button type="button" className={btn} disabled={!!busy} onClick={() => act('pause', () => call(`/${c._id}/pause`, 'POST'))}><Pause className="h-3.5 w-3.5" /> Pause</button>}
          {c.status === 'paused' && <button type="button" className={btn} disabled={!!busy} onClick={() => act('resume', () => call(`/${c._id}/resume`, 'POST'))}><Play className="h-3.5 w-3.5" /> Resume</button>}
          {['live', 'paused'].includes(c.status) && (
            <button type="button" className={btn} disabled={!!busy} onClick={() => act('end', () => call(`/${c._id}/end`, 'POST'), `End "${c.name}"? The ad stops for good.`)}><Square className="h-3.5 w-3.5" /> End</button>
          )}
          {['live', 'paused'].includes(c.status) && (
            <button type="button" className={btn} disabled={!!busy} onClick={() => act('ai', () => call(`/${c._id}`, 'PATCH', { autoAiCall: !c.autoAiCall }))}>{c.autoAiCall ? 'Turn AI call off' : 'Turn AI call on'}</button>
          )}
          {!['live', 'paused'].includes(c.status) && (!launched || (!(c.totalSpend || 0) && !(c.leadCount || 0))) && (
            <button type="button" title="Delete" className={`${btn} text-red-700`} disabled={!!busy}
              onClick={() => act('del', () => call(`/${c._id}`, 'DELETE'), launched
                ? `Delete "${c.name}"? It spent nothing and got no leads. It is removed from HomeFeet and its Facebook campaign is deleted too.`
                : `Delete "${c.name}"?`)}><Trash2 className="h-3.5 w-3.5" />{launched ? ' Delete' : ''}</button>
          )}
        </div>
      </div>
      {launched && (
        <div className="mt-3 grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
          {[
            ['Spent', rupees(spend)],
            ['Leads', String(fn.leads)],
            ['Cost / lead', fn.leads && spend ? rupees(spend / fn.leads) : '–'],
            ['Demos booked', String(fn.demos)],
            ['Signed up', String(fn.signedUp)],
            ['Success ratio', `${ratio}%`]
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-slate-50 px-2 py-1.5">
              <p className="text-[11px] text-slate-500">{k}</p>
              <p className="text-sm font-bold text-slate-900">{v}</p>
            </div>
          ))}
        </div>
      )}
      {c.meta?.campaignId && (
        <p className="mt-2 text-sm text-slate-700">
          <b>Facebook/Instagram:</b>{' '}
          {c.links?.meta ? <a href={c.links.meta} target="_blank" rel="noreferrer" className="font-semibold text-teal-700 hover:underline">campaign {c.meta.campaignId}</a> : `campaign ${c.meta.campaignId}`}
          {c.meta.formId ? ` · form ${c.meta.formId}` : ''} · spend {rupees(c.meta.spend)} · shown {(c.meta.impressions || 0).toLocaleString('en-IN')} · clicks {(c.meta.clicks || 0).toLocaleString('en-IN')} · leads {c.meta.leads || 0}
        </p>
      )}
      {launched && (
        <p className="mt-1 text-[11px] text-slate-500">
          {c.meta?.syncedAt ? `Updated ${new Date(c.meta.syncedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : 'Not updated yet'}
          {c.lastLeadAt ? ` · last lead ${dayText(c.lastLeadAt)}` : ''}
          {c.history?.length ? ` · launched ${c.history.length + (c.meta?.campaignId ? 1 : 0)} times (spend includes earlier campaigns)` : ''}
          {' '}· leads are in Builder contacts, tagged "Facebook ad: {c.name}"
        </p>
      )}
      {launched && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          {c.meta?.campaignId && ['live', 'paused', 'ended'].includes(c.status) && (
            <button type="button" disabled={!!busy} onClick={continueSame} className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
              {busy === 'continue' ? 'Continuing…' : 'Continue same campaign'}
            </button>
          )}
          {c.links?.metaBilling && (
            <a href={c.links.metaBilling} target="_blank" rel="noreferrer" title="Billing & payments of HomeFeet's ad account" className="flex items-center gap-1 rounded-lg border border-blue-300 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50">
              <ExternalLink className="h-3.5 w-3.5" /> Add funds on Facebook
            </a>
          )}
          <button type="button" disabled={!!busy} onClick={launchAgain} className="rounded-lg border border-green-300 px-3 py-1.5 text-xs font-semibold text-green-700 hover:bg-green-50 disabled:opacity-50">
            {busy === 'relaunch' ? 'Launching…' : 'Launch again (new campaign)'}
          </button>
          {c.links?.meta && (
            <a href={c.links.meta} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-lg border border-blue-300 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-50">
              <ExternalLink className="h-3.5 w-3.5" /> Open in Facebook Ads Manager
            </a>
          )}
          {c.links?.metaAd && (
            <a href={c.links.metaAd} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline">
              <ExternalLink className="h-3.5 w-3.5" /> See the ad
            </a>
          )}
          {c.meta?.campaignId && (
            <button type="button" disabled={!!busy} onClick={() => act('sync', () => call(`/${c._id}/sync`, 'POST'))} className="flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline">
              <RefreshCw className={`h-3.5 w-3.5 ${busy === 'sync' ? 'animate-spin' : ''}`} /> Sync results
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const AdminPortalCampaigns: React.FC = () => {
  const [list, setList] = useState<PortalCampaign[] | null>(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const load = async () => {
    try { const d = await call(''); setList(d.campaigns || []); } catch (err: any) { setError(err.message); setList((x) => x || []); }
  };
  useEffect(() => { load(); }, []);
  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold"><Users className="h-5 w-5 text-teal-600" /> Promote HomeFeet to builders</h2>
        <p className="text-xs text-slate-600">HomeFeet's own Facebook & Instagram lead ads. Leads go to Builder contacts.</p>
        {!creating && (
          <button type="button" onClick={() => setCreating(true)} className="ml-auto flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-700">
            <Plus className="h-4 w-4" /> New campaign
          </button>
        )}
      </div>
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700"><LinkText text={error} /></p>}
      {creating && <NewCampaignForm onCancel={() => setCreating(false)} onSaved={(err) => { setCreating(false); setError(err || ''); load(); }} />}
      {!list ? <p className="text-sm text-slate-500">Loading…</p>
        : list.length === 0 && !creating ? <p className="text-sm text-slate-500">No campaigns yet. Click "New campaign" to find builders on Facebook and Instagram.</p>
        : list.map((c) => <CampaignCard key={c._id} c={c} onChanged={load} onError={setError} />)}
    </div>
  );
};

export default AdminPortalCampaigns;
