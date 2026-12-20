// Direct Leads: the builder (or a team member) adds a buyer lead by hand -
// a walk-in at the site office, someone from the HomeFeet portal, another
// campaign, or a referral. The lead joins the project's pipeline, so WhatsApp
// follow-ups, the brochure / location message and AI calling work on it.
import React, { useState } from 'react';
import { UserPlus, X } from 'lucide-react';
import { API_BASE } from '../lib/api';
import type { MarketingLead } from './MarketingLeadsPanel';

export interface AddableProject { propertyId: string; projectName: string; city?: string; units?: string[] }

// used when the project has no unit types saved
const COMMON_UNITS = ['1 BHK', '2 BHK', '2.5 BHK', '3 BHK', '3.5 BHK', '4 BHK', 'Villa', 'Plot'];

const SOURCES: [string, string][] = [
  ['site_visit', 'Site visit (walk-in)'],
  ['portal', 'HomeFeet portal'],
  ['campaign', 'Other campaign'],
  ['referral', 'Referral'],
  ['other', 'Other']
];

const input = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:border-teal-500 focus:outline-none';
const label = 'mb-1 block text-xs font-bold text-slate-600';

const DirectLeadAdd: React.FC<{ projects: AddableProject[]; onAdded: (lead: MarketingLead, merged: boolean) => void }> = ({ projects, onAdded }) => {
  const [open, setOpen] = useState(false);
  const blank = { propertyId: projects.length === 1 ? projects[0].propertyId : '', name: '', phone: '', email: '', leadSource: 'site_visit', campaignName: '', note: '', sendWelcome: false, aiCall: false, lookingFor: [] as string[], otherUnit: '' };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof typeof blank, v: string | boolean) => { setF((x) => ({ ...x, [k]: v })); if (msg && !msg.ok) setMsg(null); };
  const units = projects.find((p) => p.propertyId === f.propertyId)?.units?.length ? projects.find((p) => p.propertyId === f.propertyId)!.units! : COMMON_UNITS;
  const toggleUnit = (u: string) => setF((x) => ({ ...x, lookingFor: x.lookingFor.includes(u) ? x.lookingFor.filter((y) => y !== u) : [...x.lookingFor, u] }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const digits = f.phone.replace(/\D/g, '').slice(-10);
    if (!f.propertyId) return setMsg({ ok: false, text: 'Choose the project.' });
    if (!f.name.trim()) return setMsg({ ok: false, text: 'Enter the customer name.' });
    if (!/^[6-9]\d{9}$/.test(digits)) return setMsg({ ok: false, text: 'Enter a valid 10-digit mobile number.' });
    if (f.leadSource === 'campaign' && !f.campaignName.trim()) return setMsg({ ok: false, text: 'Enter the campaign name.' });
    setBusy(true);
    try {
      const r = await fetch(`${API_BASE}/my-marketing-leads/manual`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token') || ''}` },
        body: JSON.stringify({ ...f, otherUnit: undefined, phone: digits, lookingFor: [...f.lookingFor, ...f.otherUnit.split(',').map((x) => x.trim()).filter(Boolean)] })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not save the lead.');
      onAdded(d.lead, Boolean(d.merged));
      setMsg({ ok: true, text: d.merged ? `${d.lead?.name || 'This customer'} was already a lead of this project - updated that lead (no duplicate).` : `${f.name.trim()} added.` });
      setF({ ...blank, propertyId: f.propertyId, leadSource: f.leadSource });
      setOpen(false); // collapse after saving; "Add lead" opens it again
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not save the lead.' });
    }
    setBusy(false);
  };

  if (!projects.length) return null;
  if (!open) {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => { setOpen(true); setMsg(null); }} className="inline-flex items-center gap-2 rounded-full bg-teal-600 px-4 py-2 text-sm font-bold text-white hover:bg-teal-700">
          <UserPlus className="h-4 w-4" /> Add lead
        </button>
        <span className="text-xs text-slate-500">Walk-in at the site, HomeFeet portal, another campaign or a referral.</span>
        {msg?.ok && <span role="status" className="text-xs font-semibold text-green-700">{msg.text}</span>}
      </div>
    );
  }
  return (
    <form onSubmit={save} className="mt-4 rounded-xl border border-teal-200 bg-teal-50/40 p-4" aria-label="Add lead">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-black text-slate-900"><UserPlus className="h-4 w-4 text-teal-700" /> Add a lead</p>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-full p-1 text-slate-500 hover:bg-white"><X className="h-4 w-4" /></button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block"><span className={label}>Project</span>
          <select value={f.propertyId} onChange={(e) => set('propertyId', e.target.value)} className={input} aria-label="Project">
            <option value="">Choose project</option>
            {projects.map((p) => <option key={p.propertyId} value={p.propertyId}>{p.projectName}{p.city ? ` · ${p.city}` : ''}</option>)}
          </select></label>
        <label className="block"><span className={label}>Customer name</span>
          <input value={f.name} onChange={(e) => set('name', e.target.value)} className={input} aria-label="Customer name" maxLength={100} /></label>
        <label className="block"><span className={label}>Mobile number</span>
          <input value={f.phone} onChange={(e) => set('phone', e.target.value)} inputMode="tel" className={input} aria-label="Mobile number" placeholder="10-digit mobile" maxLength={16} /></label>
        <label className="block"><span className={label}>Email ID (optional)</span>
          <input value={f.email} onChange={(e) => set('email', e.target.value)} type="email" className={input} aria-label="Email ID" maxLength={120} /></label>
        <label className="block"><span className={label}>Came from</span>
          <select value={f.leadSource} onChange={(e) => set('leadSource', e.target.value)} className={input} aria-label="Came from">
            {SOURCES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
          </select></label>
        {f.leadSource === 'campaign' && (
          <label className="block"><span className={label}>Campaign name</span>
            <input value={f.campaignName} onChange={(e) => set('campaignName', e.target.value)} className={input} aria-label="Campaign name" placeholder="e.g. Newspaper ad, Hoarding, Expo" maxLength={80} /></label>
        )}
        <div className="sm:col-span-2 lg:col-span-3" role="group" aria-label="Looking for">
          <span className={label}>Looking for (optional, pick one or more)</span>
          <div className="flex flex-wrap gap-2">
            {units.map((u) => (
              <button key={u} type="button" onClick={() => toggleUnit(u)} aria-pressed={f.lookingFor.includes(u)}
                className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${f.lookingFor.includes(u) ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-teal-400'}`}>{u}</button>
            ))}
            <input value={f.otherUnit} onChange={(e) => set('otherUnit', e.target.value)} aria-label="Other unit type" placeholder="Other (e.g. 4.5 BHK, duplex)" maxLength={40}
              className="w-48 rounded-full border border-slate-300 px-3 py-1.5 text-sm focus:border-teal-500 focus:outline-none" />
          </div>
        </div>
        <label className="block sm:col-span-2 lg:col-span-3"><span className={label}>Note (optional)</span>
          <textarea value={f.note} onChange={(e) => set('note', e.target.value)} rows={2} className={input} aria-label="Note" placeholder="Budget, flat type, when they want to buy…" maxLength={1000} /></label>
      </div>
      <div className="mt-3 space-y-1.5 text-sm text-slate-700">
        <label className="flex items-start gap-2"><input type="checkbox" checked={f.sendWelcome} onChange={(e) => set('sendWelcome', e.target.checked)} className="mt-0.5 accent-teal-600" />
          <span>Send WhatsApp welcome now <span className="text-slate-500">(project details, brochure and location)</span></span></label>
        <label className="flex items-start gap-2"><input type="checkbox" checked={f.aiCall} onChange={(e) => set('aiCall', e.target.checked)} className="mt-0.5 accent-teal-600" />
          <span>Let the AI call this lead <span className="text-slate-500">(if AI calling is on)</span></span></label>
        {f.leadSource === 'site_visit' && <p className="text-xs text-slate-500">A walk-in is saved at the Site Visit stage with today as the visit day.</p>}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`mt-3 text-sm font-semibold ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={busy} className="rounded-full bg-teal-600 px-5 py-2 text-sm font-bold text-white hover:bg-teal-700 disabled:opacity-60">{busy ? 'Saving…' : 'Save lead'}</button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-full border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-white">Done</button>
      </div>
    </form>
  );
};

export default DirectLeadAdd;
