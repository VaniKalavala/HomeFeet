import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Mail, MapPin, Phone, UserRound, X } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { BUYER_CONTACT_PACKS, withPlanGst } from '../lib/plans';

// Properties > Buyer, for registered builders: people who enquired about
// other builders' projects on HomeFeet (marketing leads). What they looked
// for is shown; the mobile number only after paying (membership or a
// contact-reveal credit). The builder's own leads are never listed.
type Enquiry = { bhk: string[]; locality: string; city: string; type: string; size: string; budget: string; possession: string; at: string | null };
type LeadBuyer = { key: string; name: string; lastEnquiryAt: string | null; enquiries: Enquiry[]; unlocked: boolean; contact: { phone: string; email?: string } | null };
type Pack = { packSize: number; price: number; label: string };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
// Words that mean the same kind of home, so "villa" also finds duplex / independent houses.
const ALIASES: Record<string, string[]> = {
  villa: ['villa', 'duplex', 'independenthouse', 'rowhouse'],
  villas: ['villa', 'duplex', 'independenthouse', 'rowhouse'],
  flat: ['standalone', 'highrise', 'gatedcommunity', 'apartment', 'flat'],
  apartment: ['standalone', 'highrise', 'gatedcommunity', 'apartment', 'flat'],
  plot: ['plotted', 'plot'],
  ready: ['readytomove', 'ready']
};
const typeLabel = (t: string) => {
  const x = norm(t);
  if (!x) return '';
  if (x.includes('villa')) return 'villa';
  if (x.includes('plot')) return 'plot';
  if (['standalone', 'highrise', 'gatedcommunity', 'groupHouse'.toLowerCase()].includes(x)) return 'flat';
  return t.replace(/-/g, ' ');
};
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const rupees = (v: string) => {
  const n = Number(String(v).replace(/[^\d.]/g, ''));
  if (!n) return v;
  const s = n >= 1e7 ? `₹${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1).replace(/\.0$/, '')} L` : `₹${n.toLocaleString('en-IN')}`;
  return /onwards/i.test(v) ? `${s} onwards` : s;
};

const LeadBuyerCards: React.FC<{
  query: string;
  buyPack: (pack: Pack) => void;
  loadingPack: number;
  packMessage: string;
}> = ({ query, buyPack, loadingPack, packMessage }) => {
  const isBuilder = typeof window !== 'undefined' && localStorage.getItem('accountType') === 'builder';
  const [buyers, setBuyers] = useState<LeadBuyer[]>([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [payFor, setPayFor] = useState<{ key: string; message: string } | null>(null);

  const load = async () => {
    const token = localStorage.getItem('token');
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/lead-buyers`, { headers: { Authorization: `Bearer ${token}` } });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not load buyers');
      setBuyers(Array.isArray(d.buyers) ? d.buyers : []);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load buyers');
    } finally {
      setLoaded(true);
    }
  };
  useEffect(() => { if (isBuilder) load(); }, [isBuilder]);
  // After a pack is bought, try the buyer again.
  useEffect(() => { if (payFor && /successful/i.test(packMessage)) unlock(payFor.key); }, [packMessage]); // eslint-disable-line react-hooks/exhaustive-deps

  const unlock = async (key: string) => {
    setBusyKey(key);
    try {
      const res = await fetch(`${API_BASE}/lead-buyers/${key}/unlock`, { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
      const d = await res.json().catch(() => ({}));
      if (res.status === 402 || d.paymentRequired) { setPayFor({ key, message: d.message || 'Buy a contact-reveal pack to see this number.' }); return; }
      if (!res.ok) throw new Error(d.error || 'Could not show the contact');
      if (typeof d.credits === 'number') localStorage.setItem('buyerContactCredits', String(d.credits));
      setBuyers((list) => list.map((b) => (b.key === key ? { ...b, unlocked: true, name: d.contact?.name || b.name, contact: d.contact } : b)));
      setPayFor(null);
    } catch (err) {
      setPayFor({ key, message: err instanceof Error ? err.message : 'Could not show the contact' });
    } finally {
      setBusyKey('');
    }
  };

  // Search box: "2bhk", "3 BHK", a locality, "villa", "ready"...
  const shown = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean).map(norm).filter(Boolean);
    // "2 bhk" typed with a space: join the number and "bhk" into one token.
    const joined: string[] = [];
    tokens.forEach((t) => { if (t === 'bhk' && joined.length && /^\d+$/.test(joined[joined.length - 1])) joined[joined.length - 1] += 'bhk'; else joined.push(t); });
    if (!joined.length) return buyers;
    return buyers.filter((b) => {
      // Every word must match the SAME enquiry: "4bhk villa" finds a 4 BHK villa enquiry.
      return b.enquiries.some((e) => {
        const text = norm([e.bhk.join(' '), e.locality, e.city, e.type, typeLabel(e.type), e.possession].join(' '));
        return joined.every((t) => (ALIASES[t] || [t]).some((a) => text.includes(a)));
      });
    });
  }, [buyers, query]);

  if (!isBuilder || !loaded) return null;
  if (error) return <p className="w-full rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{error}</p>;
  if (!buyers.length) return null;

  return (
    <div className="w-full">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-black text-slate-950">Buyers who enquired on HomeFeet <span className="font-semibold text-slate-500">({shown.length})</span></h3>
        <p className="text-[11px] text-slate-500">Search “2bhk”, “4bhk villa”, “3 BHK flat” or an area. Contact number: 1 contact-reveal credit per buyer.</p>
      </div>
      {!shown.length && <p className="rounded-lg border border-slate-200 bg-white p-4 text-center text-sm text-slate-500">No enquiries match “{query}”.</p>}
      <div className="flex flex-wrap gap-3">
        {shown.map((b) => (
          <article key={b.key} className="flex w-full flex-col gap-2 rounded-xl border border-slate-100 bg-white p-3 shadow-sm sm:w-[calc(50%-6px)]">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-teal-50 text-teal-700"><UserRound className="h-5 w-5" /></span>
                <div>
                  <p className="text-sm font-black capitalize text-slate-950">{b.name}</p>
                  <p className="text-[11px] text-slate-500">Last enquiry {day(b.lastEnquiryAt)}</p>
                </div>
              </div>
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-black uppercase text-blue-800">Buyer</span>
            </div>
            {b.enquiries.slice(0, 3).map((e, i) => (
              <div key={i} className="rounded-lg bg-slate-50 p-2 text-[12px] text-slate-700">
                <p className="font-bold text-slate-900">Looking for {[e.bhk.join(' / '), typeLabel(e.type) || (e.bhk.length ? '' : 'property')].filter(Boolean).join(' ')}</p>
                <p className="mt-0.5 flex items-center gap-1"><MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />{[e.locality, e.city].filter(Boolean).join(', ')}</p>
                <p className="mt-0.5 text-slate-500">{[e.size && `${e.size} sq ft`, e.budget && rupees(e.budget), e.possession].filter(Boolean).join(' · ')}</p>
              </div>
            ))}
            {b.enquiries.length > 3 && <p className="text-[11px] text-slate-500">+{b.enquiries.length - 3} more enquiries</p>}
            {b.unlocked && b.contact ? (
              <div className="space-y-1 rounded-lg border border-teal-100 bg-teal-50 p-2 text-sm font-bold text-slate-900">
                <a href={`tel:+91${b.contact.phone}`} className="flex items-center gap-2"><Phone className="h-4 w-4 text-teal-700" />+91 {b.contact.phone}</a>
                {b.contact.email && <p className="flex items-center gap-2 break-all"><Mail className="h-4 w-4 text-teal-700" />{b.contact.email}</p>}
              </div>
            ) : (
              <button type="button" onClick={() => unlock(b.key)} disabled={busyKey === b.key}
                className="mt-auto flex items-center justify-center gap-2 rounded-lg bg-gradient-to-br from-teal-600 to-cyan-700 px-3 py-2 text-sm font-bold text-white shadow-sm transition hover:from-teal-700 hover:to-cyan-800 disabled:opacity-60">
                <Lock className="h-4 w-4" />{busyKey === b.key ? 'Opening…' : 'Contact Number'}
              </button>
            )}
          </article>
        ))}
      </div>

      {payFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-lg bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-black text-slate-950">Buyer contact</h3>
              <button type="button" onClick={() => setPayFor(null)} aria-label="Close"><X className="h-5 w-5 text-slate-500" /></button>
            </div>
            <p className="mt-3 text-sm text-slate-600">{payFor.message}</p>
            {packMessage && <div className="mt-3 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm font-semibold text-teal-800">{packMessage}</div>}
            <p className="mt-4 text-sm font-black text-slate-900">Buy a contact-reveal pack</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {BUYER_CONTACT_PACKS.map((pack) => (
                <div key={pack.packSize} className="flex flex-col rounded-lg border border-slate-200 p-3 text-center">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{pack.label}</p>
                  <p className="mt-1 text-base font-black text-slate-950">Rs. {pack.price.toLocaleString('en-IN')} <span className="text-[10px] font-bold text-slate-500">+ GST</span></p>
                  <p className="text-[10px] font-semibold text-slate-500">Rs. {withPlanGst(pack.price).toLocaleString('en-IN')} with GST</p>
                  <button type="button" disabled={loadingPack === pack.packSize} onClick={() => buyPack(pack)}
                    className="mt-2 rounded-md bg-[#0AA6A6] px-2 py-1.5 text-xs font-bold text-white hover:bg-[#088f8f] disabled:opacity-60">
                    {loadingPack === pack.packSize ? '...' : 'Buy'}
                  </button>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setPayFor(null)} className="ld-btn-ghost mt-4 w-full">Close</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default LeadBuyerCards;
