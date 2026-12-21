import React, { useMemo, useState } from 'react';
import { Mail, MapPin, MessageCircle, Pencil, Phone, Plus, Search, Share2, Trash2, Footprints, X } from 'lucide-react';
import { API_BASE } from '../lib/api';

// Builder Contacts -> builders admin met on social media or as walk-ins,
// kept apart from the imported city lists. Facebook-ad leads count as
// social media.
export type SourceContact = {
  _id: string;
  city: string;
  companyName: string;
  contactPersonName?: string;
  mobile?: string;
  email?: string;
  location?: string;
  contactSource?: string;
  portalCampaignName?: string;
  adLeadAt?: string | null;
  createdAt?: string;
};
type Source = 'social_media' | 'walk_in';

const TABS: { key: Source; label: string; icon: React.ElementType; hint: string }[] = [
  { key: 'social_media', label: 'Social Media', icon: Share2, hint: 'Builders who came from Facebook, Instagram, WhatsApp or other social media.' },
  { key: 'walk_in', label: 'Walk-In', icon: Footprints, hint: 'Builders you met in person - office visits, site visits, events.' }
];

export const sourceOf = (c: SourceContact): Source | '' => {
  if (c.contactSource === 'social_media' || c.contactSource === 'walk_in') return c.contactSource;
  return c.adLeadAt || c.portalCampaignName ? 'social_media' : '';
};

const EMPTY = { contactPersonName: '', companyName: '', mobile: '', email: '', location: '', city: '' };
const fmtDate = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');

const BuilderSourceContacts: React.FC<{ contacts: SourceContact[]; cities: string[]; city: string; onChanged: () => void }> = ({ contacts, cities, city, onChanged }) => {
  const [tab, setTab] = useState<Source>(() => (localStorage.getItem('builderSourceTab') === 'walk_in' ? 'walk_in' : 'social_media'));
  const defaultCity = city !== 'all' ? city : 'Hyderabad';
  const [form, setForm] = useState({ ...EMPTY, city: defaultCity });
  const [editing, setEditing] = useState<SourceContact | null>(null);
  const [editSource, setEditSource] = useState<Source>(tab);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [query, setQuery] = useState('');

  const counts = useMemo(() => {
    const n = { social_media: 0, walk_in: 0 };
    contacts.forEach((c) => { const s = sourceOf(c); if (s) n[s] += 1; });
    return n;
  }, [contacts]);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return contacts
      .filter((c) => sourceOf(c) === tab)
      .filter((c) => !q || [c.companyName, c.contactPersonName, c.email, c.location, c.city].some((v) => String(v || '').toLowerCase().includes(q)) || (digits.length >= 3 && String(c.mobile || '').includes(digits)))
      .sort((a, b) => String(b.adLeadAt || b.createdAt || '').localeCompare(String(a.adLeadAt || a.createdAt || '')));
  }, [contacts, tab, query]);

  const pickTab = (t: Source) => {
    setTab(t);
    localStorage.setItem('builderSourceTab', t);
    if (!editing) setMessage(null);
  };
  const reset = () => { setEditing(null); setForm({ ...EMPTY, city: defaultCity }); };
  const startEdit = (c: SourceContact) => {
    setEditing(c);
    setEditSource(sourceOf(c) || tab);
    setForm({ contactPersonName: c.contactPersonName || '', companyName: c.companyName, mobile: c.mobile || '', email: c.email || '', location: c.location || '', city: c.city || defaultCity });
    setMessage(null);
  };

  const api = async (method: string, path: string, body?: object) => {
    const token = localStorage.getItem('token');
    const res = await fetch(`${API_BASE}/admin/builder-contacts${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Failed (HTTP ${res.status})`);
    return data;
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = form.mobile.replace(/\D/g, '');
    if (!form.companyName.trim()) return setMessage({ ok: false, text: 'Enter the company name.' });
    if (!digits && !form.email.trim()) return setMessage({ ok: false, text: 'Enter a contact number or email ID.' });
    if (digits && digits.slice(-10).length !== 10) return setMessage({ ok: false, text: 'Contact number must have 10 digits.' });
    setBusy(true);
    setMessage(null);
    try {
      if (editing) {
        await api('PATCH', `/${editing._id}`, { ...form, mobile: digits.slice(-10), contactSource: editSource });
        if (editSource !== tab) pickTab(editSource);
        setMessage({ ok: true, text: `${form.companyName.trim()} updated.` });
      } else {
        const data = await api('POST', '/manual', { ...form, mobile: digits.slice(-10), source: tab });
        setMessage({ ok: true, text: data.updated ? `${data.contact.companyName} was already saved - details updated and moved to ${tab === 'walk_in' ? 'Walk-In' : 'Social Media'}.` : `${data.contact.companyName} added.` });
      }
      reset();
      onChanged();
    } catch (err: any) {
      setMessage({ ok: false, text: err.message || 'Failed' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (c: SourceContact) => {
    if (!window.confirm(`Delete ${c.companyName} from Builder Contacts?`)) return;
    try {
      await api('DELETE', `/${c._id}`);
      if (editing?._id === c._id) reset();
      setMessage({ ok: true, text: `${c.companyName} deleted.` });
      onChanged();
    } catch (err: any) {
      setMessage({ ok: false, text: err.message || 'Failed' });
    }
  };

  const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500';
  const active = TABS.find((t) => t.key === tab)!;

  return (
    <div className="rounded-lg bg-white p-4 shadow-sm sm:p-6" id="builder-source-contacts">
      <h2 className="text-xl font-semibold">Social Media & Walk-In Contacts</h2>
      <p className="mt-1 text-sm text-gray-600">Builders you add yourself. Kept separate from the imported city lists.</p>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:inline-grid sm:grid-cols-2">
        {TABS.map((t) => {
          const Icon = t.icon;
          const on = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => pickTab(t.key)}
              className={`flex items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-bold transition ${on ? 'border-teal-600 bg-teal-600 text-white' : 'border-gray-200 bg-white text-slate-700 hover:bg-slate-50'}`}
            >
              <Icon className="h-4 w-4" /> {t.label}
              <span className={`rounded-full px-2 text-xs ${on ? 'bg-white/25' : 'bg-slate-100'}`}>{counts[t.key]}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-slate-500">{active.hint}</p>

      <form onSubmit={save} className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="text-sm font-bold text-slate-800">
            {editing ? `Edit ${editing.companyName}` : `Add a ${active.label} builder`}
          </p>
          {editing && (
            <button type="button" onClick={reset} className="flex items-center gap-1 text-xs font-semibold text-slate-600 hover:underline">
              <X className="h-3.5 w-3.5" /> Cancel edit
            </button>
          )}
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
          <input aria-label="Builder executive name" placeholder="Builder executive name" value={form.contactPersonName} onChange={(e) => setForm({ ...form, contactPersonName: e.target.value })} className={input} />
          <input aria-label="Company name" placeholder="Company name *" value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} className={input} />
          <input aria-label="Contact number" placeholder="Contact number" inputMode="tel" value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} className={input} />
          <input aria-label="Email ID" placeholder="Email ID" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={input} />
          <input aria-label="Location" placeholder="Location (area / office)" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className={input} />
          <select aria-label="City" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className={input}>
            {cities.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {editing && (
            <select aria-label="Contact type" value={editSource} onChange={(e) => setEditSource(e.target.value as Source)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm">
              {TABS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          )}
          <button type="submit" disabled={busy} className="flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50">
            {editing ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {busy ? 'Saving...' : editing ? 'Save changes' : `Add to ${active.label}`}
          </button>
          <span className="text-xs text-slate-500">Company name and a contact number or email ID are needed.</span>
        </div>
        {message && <p className={`mt-2 text-sm font-semibold ${message.ok ? 'text-green-700' : 'text-red-600'}`}>{message.text}</p>}
      </form>

      <div className="mt-4 flex items-center gap-2">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${active.label} contacts`} className={`${input} pl-9`} />
        </div>
        <span className="shrink-0 text-xs text-slate-500">{list.length} shown{city !== 'all' ? ` · ${city}` : ''}</span>
      </div>

      {list.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500">
          {query ? 'No contacts match your search.' : `No ${active.label} contacts${city !== 'all' ? ` in ${city}` : ''} yet.`}
        </p>
      ) : (
        <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((c) => (
            <div key={c._id} className={`rounded-lg border p-3 ${editing?._id === c._id ? 'border-teal-500 ring-1 ring-teal-500' : 'border-gray-200'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-black text-slate-950">{c.companyName}</p>
                  {c.contactPersonName && <p className="truncate text-sm font-semibold text-slate-700">{c.contactPersonName}</p>}
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                    {[c.location, c.city].filter(Boolean).join(', ')}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button type="button" onClick={() => startEdit(c)} aria-label={`Edit ${c.companyName}`} className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-teal-700"><Pencil className="h-4 w-4" /></button>
                  <button type="button" onClick={() => remove(c)} aria-label={`Delete ${c.companyName}`} className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
              <div className="mt-2 space-y-1 text-sm text-slate-700">
                {c.mobile && (
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <a href={`tel:+91${c.mobile}`} className="flex items-center gap-1.5 hover:text-teal-700"><Phone className="h-4 w-4 text-teal-700" /> {c.mobile}</a>
                    <a href={`https://wa.me/91${c.mobile}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-semibold text-green-700 hover:underline"><MessageCircle className="h-3.5 w-3.5" /> WhatsApp</a>
                  </p>
                )}
                {c.email && <a href={`mailto:${c.email}`} className="flex items-center gap-1.5 break-all hover:text-teal-700"><Mail className="h-4 w-4 shrink-0 text-teal-700" /> {c.email}</a>}
              </div>
              <p className="mt-2 text-xs text-slate-400">
                {c.portalCampaignName ? `Facebook ad: ${c.portalCampaignName} · ` : ''}
                Added {fmtDate(c.adLeadAt || c.createdAt)}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default BuilderSourceContacts;
