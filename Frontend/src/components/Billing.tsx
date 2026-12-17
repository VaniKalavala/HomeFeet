// Billing & payments: every payment the builder / owner made to HomeFeet
// (Social Media Marketing plans, ad campaigns, AI calling minutes, listing
// plans, membership, contact packs), what is running now, CSV download and a
// printable receipt for each payment.
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Download, Megaphone, Printer, Receipt, Share2, Sparkles } from 'lucide-react';
import { API_BASE } from '../lib/api';
import ListingsSidebar from './ListingsSidebar';
import BalancePanel, { type BalanceStatement } from './BalancePanel';
import { GstDetailsForm, TaxDocList, type GstDetails, type TaxDoc } from './TaxDocuments';
import { RAZORPAY_CHECKOUT_URL, razorpayConfig } from '../config/razorpay.config';

const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem('token') || ''}`, 'Content-Type': 'application/json' });
const balanceApi = async (path: string, method = 'GET', body?: unknown) => {
  const res = await fetch(`${API_BASE}${path}`, { method, headers: authHeaders(), body: body ? JSON.stringify(body) : undefined });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
  return d;
};
const loadRazorpay = () => new Promise<void>((resolve, reject) => {
  if ((window as any).Razorpay) return resolve();
  const s = document.createElement('script');
  s.src = RAZORPAY_CHECKOUT_URL;
  s.onload = () => resolve();
  s.onerror = () => reject(new Error('Could not load the payment window'));
  document.body.appendChild(s);
});
// Add money to the HomeFeet balance through Razorpay; resolves with the new statement.
const payTopup = async (amount: number): Promise<BalanceStatement> => {
  await loadRazorpay();
  const order = await balanceApi('/my-balance/topup', 'POST', { amount });
  const Rzp = (window as any).Razorpay;
  if (!Rzp) throw new Error('Payment window is not available');
  return new Promise((resolve, reject) => {
    new Rzp({
      key: order.keyId || razorpayConfig.keyId, amount: order.order.amount, currency: order.order.currency || 'INR',
      name: razorpayConfig.businessName, description: 'HomeFeet balance', image: `${window.location.origin}${razorpayConfig.logoPath}`,
      order_id: order.order.id,
      prefill: { name: localStorage.getItem('name') || '', email: localStorage.getItem('email') || '', contact: localStorage.getItem('phone') ? `+91${localStorage.getItem('phone')}` : '' },
      notes: { homefeetBalance: String(amount), address: razorpayConfig.notesAddress },
      theme: { color: razorpayConfig.themeColor },
      handler: async (response: any) => {
        try { resolve((await balanceApi('/my-balance/topup/verify', 'POST', response)).statement); } catch (err) { reject(err); }
      },
      modal: { ondismiss: () => reject(new Error('Payment was cancelled.')) }
    }).open();
  });
};

interface Item {
  date: string; category: string; title: string; detail: string; amount: number;
  status: 'paid' | 'pending' | 'mandate'; reference: string; breakdown: Record<string, number> | null;
}
interface BillingData {
  account: { name: string; company: string; phone: string; email: string };
  categories: Record<string, string>;
  summary: { totalPaid: number; thisYear: number; payments: number; byCategory: Record<string, number> };
  current: {
    socialMedia: { label: string; status: string; expiresAt: string | null; autoRenew: boolean; nextTier: string; nextStartsAt: string | null; projects: number; limit: number } | null;
    ads: { live: number; total: number; awaitingPayment: number };
    aiCalling: { minutesBalance: number; minutesUsed: number; used30Days: number; pricePerMinute: number; paused: boolean } | null;
    listing: { label: string; expiresAt: string } | null;
  };
  items: Item[];
}

const inr = (n: number) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—');
const SHORT: Record<string, string> = { socialMedia: 'Social Media plan', ads: 'Ad campaign', aiCalling: 'AI calling', listing: 'Listing plan', membership: 'Membership', contacts: 'Contact pack' };
const CAT_CLS: Record<string, string> = {
  socialMedia: 'bg-pink-50 text-pink-700', ads: 'bg-blue-50 text-blue-700', aiCalling: 'bg-violet-50 text-violet-700',
  listing: 'bg-teal-50 text-teal-700', membership: 'bg-amber-50 text-amber-800', contacts: 'bg-slate-100 text-slate-700'
};
const STATUS: Record<Item['status'], { label: string; cls: string }> = {
  paid: { label: 'Paid', cls: 'bg-green-50 text-green-700 ring-green-200' },
  pending: { label: 'Waiting for payment', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  mandate: { label: 'Auto-debit set up', cls: 'bg-sky-50 text-sky-700 ring-sky-200' }
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

// Printable receipt in a new window (Print / Save as PDF).
const printReceipt = (it: Item, data: BillingData) => {
  const w = window.open('', '_blank', 'width=720,height=860');
  if (!w) { alert('Please allow pop-ups to print the receipt.'); return; }
  const rows = it.breakdown ? Object.entries(it.breakdown).filter(([, v]) => v).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${inr(v)}</td></tr>`).join('') : '';
  const a = data.account;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>HomeFeet receipt</title>
<style>body{font-family:system-ui,Segoe UI,Arial,sans-serif;color:#0f172a;margin:40px;max-width:620px}h1{font-size:22px;margin:0;color:#0a8f8f}
.m{color:#64748b;font-size:13px}table{width:100%;border-collapse:collapse;margin-top:18px;font-size:14px}td{padding:8px 0;border-bottom:1px solid #e2e8f0}
.r{text-align:right}.t td{font-weight:700;font-size:16px;border-bottom:2px solid #0f172a}.box{margin-top:22px;padding:14px;border:1px solid #e2e8f0;border-radius:10px;font-size:13px}
@media print{button{display:none}}</style></head><body>
<h1>HomeFeet</h1><p class="m">Payment receipt · www.homefeet.in</p>
<div class="box"><b>${esc(a.company || a.name || 'Customer')}</b>${a.company && a.name ? `<br>${esc(a.name)}` : ''}<br>${esc(a.phone || '')}${a.email ? ` · ${esc(a.email)}` : ''}</div>
<table><tr><td>Date</td><td class="r">${day(it.date)}</td></tr>
<tr><td>For</td><td class="r">${esc(SHORT[it.category] || it.category)}: ${esc(it.title)}</td></tr>
${it.detail ? `<tr><td>Details</td><td class="r">${esc(it.detail)}</td></tr>` : ''}
${rows}
<tr class="t"><td>Amount ${it.status === 'paid' ? 'paid' : ''}</td><td class="r">${inr(it.amount)}</td></tr>
<tr><td>Status</td><td class="r">${STATUS[it.status].label}</td></tr>
${it.reference ? `<tr><td>Payment reference</td><td class="r">${esc(it.reference)}</td></tr>` : ''}</table>
<p class="m" style="margin-top:24px">This is a payment receipt generated from your HomeFeet account. For a GST invoice, contact HomeFeet with the payment reference.</p>
<button onclick="window.print()" style="margin-top:16px;padding:10px 18px;border:0;border-radius:8px;background:#0AA6A6;color:#fff;font-weight:700;cursor:pointer">Print / Save as PDF</button>
</body></html>`);
  w.document.close();
};

const downloadCsv = (items: Item[]) => {
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Date', 'Category', 'Item', 'Details', 'Amount (INR)', 'Status', 'Reference'].join(',')]
    .concat(items.map((x) => [day(x.date), SHORT[x.category] || x.category, x.title, x.detail, x.amount, STATUS[x.status].label, x.reference].map(q).join(',')));
  const url = URL.createObjectURL(new Blob([`﻿${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `homefeet-payments-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  URL.revokeObjectURL(url);
};

const PlanCard: React.FC<{ icon: React.ElementType; title: string; accent: string; children: React.ReactNode; to?: string; link?: string }> = ({ icon: Icon, title, accent, children, to, link }) => (
  <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-4">
    <div className="mb-2 flex items-center gap-2">
      <span className={`grid h-8 w-8 place-items-center rounded-lg ${accent}`}><Icon className="h-4 w-4" /></span>
      <p className="text-sm font-bold text-slate-900">{title}</p>
    </div>
    <div className="flex-1 text-sm text-slate-700">{children}</div>
    {to && <Link to={to} className="mt-3 text-xs font-bold text-teal-700 hover:underline">{link} →</Link>}
  </div>
);

const Billing: React.FC = () => {
  const [data, setData] = useState<BillingData | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [balance, setBalance] = useState<BalanceStatement | null>(null);
  useEffect(() => { balanceApi('/my-balance').then(setBalance).catch(() => {}); }, []);
  const [tax, setTax] = useState<{ documents: TaxDoc[]; gstDetails: GstDetails; company: string } | null>(null);
  useEffect(() => { balanceApi('/my-invoices').then((d) => { if (Array.isArray(d?.documents)) setTax({ ...d, gstDetails: d.gstDetails || {} }); }).catch(() => {}); }, [balance]);
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/my-billing`, { headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` } });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || 'Could not load billing');
        setData(d);
      } catch (err: any) { setError(err.message); }
    })();
  }, []);
  const shown = useMemo(() => (data?.items || []).filter((x) => filter === 'all' || x.category === filter), [data, filter]);
  const cats = useMemo(() => Object.keys(data?.categories || {}).filter((k) => (data?.items || []).some((x) => x.category === k)), [data]);

  const body = () => {
    if (error) return <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>;
    if (!data) return <div className="flex h-60 items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-teal-600" /></div>;
    const c = data.current;
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <div className="col-span-2 rounded-xl bg-gradient-to-br from-teal-600 to-cyan-700 p-4 text-white md:col-span-1">
            <p className="text-xs font-semibold opacity-90">Total paid to HomeFeet</p>
            <p className="text-2xl font-black">{inr(data.summary.totalPaid)}</p>
            <p className="text-xs opacity-90">{data.summary.payments} payment{data.summary.payments === 1 ? '' : 's'}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold text-slate-500">Paid this year</p>
            <p className="text-2xl font-black text-slate-900">{inr(data.summary.thisYear)}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-semibold text-slate-500">Biggest spend</p>
            {(() => {
              const top = Object.entries(data.summary.byCategory).sort((a, b) => b[1] - a[1])[0];
              return top && top[1] > 0
                ? <><p className="text-2xl font-black text-slate-900">{inr(top[1])}</p><p className="text-xs text-slate-500">{SHORT[top[0]]}</p></>
                : <p className="text-2xl font-black text-slate-300">—</p>;
            })()}
          </div>
        </div>

        <div>
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-500">Your plans now</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <PlanCard icon={Share2} title="Social Media Marketing" accent="bg-pink-50 text-pink-600" to="/dashboard?tab=socialMedia" link={c.socialMedia ? 'Manage plan' : 'See plans'}>
              {c.socialMedia ? (<>
                <p className="font-bold text-slate-900">{c.socialMedia.label}</p>
                <p>{c.socialMedia.status === 'trial' ? 'Trial ends' : c.socialMedia.autoRenew ? 'Renews' : 'Valid till'} <b>{day(c.socialMedia.expiresAt)}</b></p>
                <p className="text-xs text-slate-500">{c.socialMedia.projects} of {c.socialMedia.limit} project{c.socialMedia.limit === 1 ? '' : 's'} in use{c.socialMedia.autoRenew ? ' · auto-debit on' : ''}</p>
                {c.socialMedia.nextTier && <p className="text-xs text-slate-500">Next: {c.socialMedia.nextTier} from {day(c.socialMedia.nextStartsAt)}</p>}
              </>) : <p className="text-slate-500">No plan yet. Start with a 30-day free trial.</p>}
            </PlanCard>
            <PlanCard icon={Megaphone} title="Ad campaigns (Meta / Google)" accent="bg-blue-50 text-blue-600" to="/dashboard?tab=adCampaigns" link="Open Ad Campaigns">
              {c.ads.total ? (<>
                <p className="font-bold text-slate-900">{c.ads.live} live</p>
                <p className="text-xs text-slate-500">{c.ads.total} campaign{c.ads.total === 1 ? '' : 's'} in total</p>
                {c.ads.awaitingPayment > 0 && <p className="mt-1 text-xs font-semibold text-amber-700">{c.ads.awaitingPayment} waiting for payment</p>}
              </>) : <p className="text-slate-500">No campaigns yet.</p>}
            </PlanCard>
            <PlanCard icon={Bot} title="AI calling" accent="bg-violet-50 text-violet-600" to="/dashboard?tab=aiCalling" link={c.aiCalling ? "Open AI Calling / buy minutes" : "Buy AI calling minutes"}>
              {c.aiCalling ? (<>
                <p className="font-bold text-slate-900">{c.aiCalling.minutesBalance} minutes left</p>
                <p className="text-xs text-slate-500">{c.aiCalling.used30Days} used in the last 30 days · {c.aiCalling.minutesUsed} in total</p>
                {c.aiCalling.pricePerMinute > 0 && <p className="text-xs text-slate-500">{inr(c.aiCalling.pricePerMinute)} per minute</p>}
                {c.aiCalling.minutesBalance <= 30 && <p className="mt-1 text-xs font-semibold text-amber-700">Running low: buy more in the AI Calling tab</p>}
              </>) : <p className="text-slate-500">Not active. Buy minutes online: ₹3.50 per minute + GST.</p>}
            </PlanCard>
            <PlanCard icon={Sparkles} title="Listing plan" accent="bg-teal-50 text-teal-600" to="/dashboard?tab=subscription" link={c.listing ? 'See plans' : 'Upgrade'}>
              {c.listing ? (<>
                <p className="font-bold text-slate-900">{c.listing.label}</p>
                <p>Valid till <b>{day(c.listing.expiresAt)}</b></p>
              </>) : <p className="text-slate-500">Free listing.</p>}
            </PlanCard>
          </div>
        </div>

        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-3">
            <h2 className="font-bold text-slate-900">Payment history</h2>
            {data.items.length > 0 && (
              <button type="button" onClick={() => downloadCsv(shown)} className="flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                <Download className="h-3.5 w-3.5" /> Download (Excel / CSV)
              </button>
            )}
          </div>
          {cats.length > 1 && (
            <div className="flex gap-2 overflow-x-auto border-b border-slate-100 px-3 py-2 [scrollbar-width:none]">
              {['all', ...cats].map((k) => (
                <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k}
                  className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${filter === k ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}>
                  {k === 'all' ? `All · ${inr(data.summary.totalPaid)}` : `${SHORT[k]} · ${inr(data.summary.byCategory[k] || 0)}`}
                </button>
              ))}
            </div>
          )}
          {shown.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate-500">No payments yet. Plans and campaigns you pay for will show here.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {shown.map((it, i) => (
                <li key={`${it.reference}-${i}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-3 text-sm md:grid-cols-[7.5rem_minmax(0,1fr)_9.5rem_7.5rem_8rem_6.5rem]">
                  <span className="order-2 text-right text-xs text-slate-500 md:order-1 md:text-left">{day(it.date)}</span>
                  <span className="order-1 min-w-0 md:order-2">
                    <span className="block truncate font-semibold text-slate-900">{it.title}</span>
                    {it.detail && <span className="block truncate text-xs text-slate-500">{it.detail}</span>}
                  </span>
                  <span className="order-3 md:order-3"><span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ${CAT_CLS[it.category] || 'bg-slate-100 text-slate-700'}`}>{SHORT[it.category] || it.category}</span></span>
                  <span className="order-4 text-right font-black text-slate-900 md:order-4">{it.status === 'mandate' && !it.amount ? '—' : inr(it.amount)}</span>
                  <span className="order-5 md:order-5"><span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${STATUS[it.status].cls}`}>{STATUS[it.status].label}</span></span>
                  <span className="order-6 text-right md:order-6">
                    {it.status === 'paid' && (
                      <button type="button" onClick={() => printReceipt(it, data)} className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline">
                        <Printer className="h-3.5 w-3.5" /> Receipt
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <p className="text-xs text-slate-500">Ad campaign amounts include the ad budget paid to Meta / Google, the HomeFeet service fee and GST. Open a receipt to see the split.</p>
      </div>
    );
  };

  return (
    <div className="bg-slate-50">
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-7xl flex-col">
        <ListingsSidebar activePage="billing" />
        <main className="w-full px-4 py-6 sm:px-6 lg:px-8">
          <div className="mb-5 flex items-center gap-3">
            <Receipt className="h-7 w-7 text-teal-700" />
            <div>
              <h1 className="text-2xl font-black text-slate-950">Billing &amp; payments</h1>
              <p className="text-sm text-slate-600">Your plans and every payment to HomeFeet, with receipts.</p>
            </div>
          </div>
          <BalancePanel statement={balance} api={balanceApi} onChange={setBalance} payTopup={payTopup} />
          {tax && (
            <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <h2 className="mb-1 text-lg font-bold text-slate-900">GST tax invoices &amp; credit notes</h2>
              <p className="mb-3 text-xs text-slate-500">One tax invoice for every payment from 17 Dec 2026, and a credit note for every refund. Add your GSTIN to claim input tax credit.</p>
              <GstDetailsForm value={tax.gstDetails} company={tax.company} save={async (v) => (await balanceApi('/my-gst-details', 'PUT', v)).gstDetails} />
              <div className="mt-3"><TaxDocList docs={tax.documents} empty="No tax invoices yet. They appear here after your next payment." /></div>
            </section>
          )}
          {body()}
        </main>
      </div>
    </div>
  );
};

export default Billing;
