// Admin: refund requests (approve / reject), design / voice-over charges,
// and any account's HomeFeet balance.
import React, { useEffect, useState } from 'react';
import { Download, FileText, RefreshCw, Search, Undo2 } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { BalanceStatementView, inr, type BalanceStatement } from './BalancePanel';
import LinkText from './LinkText';
import { TaxDocList, type TaxDoc } from './TaxDocuments';

type Account = { _id: string; firstName?: string; lastName?: string; phone?: string; builderCompanyName?: string; accountType?: string };
type Refund = {
  id: string; status: string; amount: number; createdAt: string; user: Account | null; statement: BalanceStatement | null;
  refund?: { requestedAt?: string; decidedAt?: string; decidedBy?: string; reason?: string; snapshot?: { refundableNow: number; paused: number } | null; parts?: Array<{ label: string; paymentId: string; amount: number; refundId: string; error: string }> };
};

const call = async (path: string, method = 'GET', body?: unknown) => {
  const res = await fetch(`${API_BASE}/admin${path}`, { method, headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
  return d;
};
const when = (d?: string) => (d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '');
const who = (u?: Account | null) => (u ? [u.builderCompanyName, [u.firstName, u.lastName].filter(Boolean).join(' '), u.phone].filter(Boolean).join(' · ') : 'Unknown account');
const STATUS_CLS: Record<string, string> = { requested: 'bg-amber-100 text-amber-800', partial: 'bg-red-100 text-red-700', paid: 'bg-green-100 text-green-800', rejected: 'bg-slate-100 text-slate-600' };

const AdminBalances: React.FC = () => {
  const [refunds, setRefunds] = useState<Refund[]>([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [phone, setPhone] = useState('');
  const [account, setAccount] = useState<{ user: Account; statement: BalanceStatement } | null>(null);
  const [charge, setCharge] = useState({ service: 'design', amount: '', note: '' });
  const [docs, setDocs] = useState<TaxDoc[]>([]);
  const [seller, setSeller] = useState<Record<string, string> | null>(null);
  const [month, setMonth] = useState(() => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7));
  const [exportInfo, setExportInfo] = useState('');
  const [monthDocs, setMonthDocs] = useState<{ documents: TaxDoc[]; summary: { invoices: number; creditNotes: number; invoiced: number; credited: number; taxable: number; gst: number } } | null>(null);
  const [docType, setDocType] = useState<'all' | 'invoice' | 'credit_note'>('all');
  const [docSearch, setDocSearch] = useState('');
  const [docsBusy, setDocsBusy] = useState(false);
  useEffect(() => {
    setDocsBusy(true);
    call(`/gst/invoices?month=${month}`).then(setMonthDocs).catch((err) => { setMonthDocs(null); setExportInfo(err.message); }).finally(() => setDocsBusy(false));
  }, [month]);
  const shownDocs = (monthDocs?.documents || []).filter((d) => {
    if (docType !== 'all' && d.type !== docType) return false;
    const q = docSearch.trim().toLowerCase();
    if (!q) return true;
    return [d.number, d.buyer?.company, d.buyer?.name, d.buyer?.phone, d.buyer?.gstin, ...d.lines.map((l) => l.description)].some((x) => String(x || '').toLowerCase().includes(q));
  });
  useEffect(() => { call('/gst/settings').then((d) => setSeller(d.settings)).catch(() => {}); }, []);
  const saveSeller = async () => {
    if (!seller) return;
    setBusy('seller'); setMsg('');
    try { setSeller((await call('/gst/settings', 'PUT', seller)).settings); setMsg('GST settings saved. New invoices and credit notes use them.'); } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  const exportCsv = async () => {
    setBusy('export'); setExportInfo('');
    try {
      const d = await call(`/gst/export?month=${month}`);
      const blob = new Blob([d.csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `homefeet-gst-${month}.csv`; a.click();
      setExportInfo(`${d.summary.invoices} invoice(s), ${d.summary.creditNotes} credit note(s) · net taxable ${inr(d.summary.taxable)} · net GST ${inr(d.summary.gst)}`);
    } catch (err: any) { setExportInfo(err.message); } finally { setBusy(''); }
  };

  const load = async () => {
    setBusy('load');
    try { setRefunds((await call('/balances/refunds')).refunds); } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  useEffect(() => { load(); }, []);

  const approve = async (r: Refund) => {
    const amt = r.statement ? inr(r.statement.refundableNow) : inr(r.amount);
    if (!window.confirm(`Refund about ${amt} to ${who(r.user)} through Razorpay now?\n\nThe final ad spend is checked again first. The plan is cancelled if its 14-day refund is included.`)) return;
    setBusy(r.id); setMsg('');
    try { setMsg((await call(`/balances/refunds/${r.id}/approve`, 'POST')).message); await load(); } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  const reject = async (r: Refund) => {
    const reason = window.prompt('Why is this refund not approved? (shown to the builder)');
    if (reason === null) return;
    setBusy(r.id); setMsg('');
    try { await call(`/balances/refunds/${r.id}/reject`, 'POST', { reason }); await load(); } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  const lookup = async () => {
    setBusy('lookup'); setMsg('');
    try {
      setAccount(await call(`/balances/account?phone=${encodeURIComponent(phone)}`));
      setDocs((await call(`/gst/documents?phone=${encodeURIComponent(phone)}`)).documents);
    } catch (err: any) { setAccount(null); setDocs([]); setMsg(err.message); } finally { setBusy(''); }
  };
  const addCharge = async () => {
    if (!account) return;
    if (!window.confirm(`Charge ${inr(Number(charge.amount))} (${charge.service === 'voiceover' ? 'voice-over' : charge.service}) to ${who(account.user)}? It comes from their HomeFeet balance.`)) return;
    setBusy('charge'); setMsg('');
    try {
      setAccount(await call('/balances/charges', 'POST', { phone: account.user.phone, ...charge, amount: Number(charge.amount) }));
      setCharge({ service: charge.service, amount: '', note: '' });
      setMsg('Charge added.');
    } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  const removeCharge = async (id: string) => {
    if (!account) return;
    if (!window.confirm('Remove this charge from the builder\u2019s bill? It stops counting against their HomeFeet balance.')) return;
    setBusy(`void-${id}`); setMsg('');
    try {
      setAccount(await call(`/balances/charges/${id}/void`, 'POST', { phone: account.user.phone }));
      setMsg('Charge removed from the bill.');
    } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };

  const open = refunds.filter((r) => ['requested', 'partial'].includes(r.status));
  const done = refunds.filter((r) => !['requested', 'partial'].includes(r.status));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold"><Undo2 className="h-5 w-5 text-teal-600" /> Balances &amp; Refunds</h2>
        <button type="button" onClick={load} disabled={Boolean(busy)} className="flex items-center gap-1 text-sm font-semibold text-teal-700 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${busy === 'load' ? 'animate-spin' : ''}`} /> Refresh</button>
      </div>
      <p className="text-sm text-slate-600">
        Builders get back what they paid minus what they used: ad spend (+ fee + GST), AI minutes, WhatsApp (₹0.80 a message) and design / voice-over charges.
        The plan itself is refundable for 14 days after the first plan payment (not after a free trial). Refunds go out only when you approve them.
      </p>
      {msg && <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-800"><LinkText text={msg} /></p>}

      <section className="space-y-3">
        <h3 className="font-bold text-slate-900">Refund requests {open.length > 0 && <span className="ml-1 rounded-full bg-amber-500 px-2 py-0.5 text-xs text-white">{open.length}</span>}</h3>
        {!open.length && <p className="text-sm text-slate-500">No refund requests waiting.</p>}
        {open.map((r) => (
          <div key={r.id} className="rounded-xl border border-amber-200 bg-white p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-slate-900">{who(r.user)}</p>
              <span className="text-xs text-slate-500">asked {when(r.refund?.requestedAt || r.createdAt)}{r.refund?.snapshot?.paused ? ` · ${r.refund.snapshot.paused} ad(s) paused` : ''}</span>
            </div>
            {r.statement && <BalanceStatementView s={r.statement} />}
            {(r.statement?.ads.campaigns || []).filter((c) => c.stopReason).map((c) => (
              <p key={c.campaignId} className="mt-1 text-xs text-slate-700"><b>{c.projectName}</b> stopped {when(c.stoppedAt || undefined)} · reason: {c.stopReason}</p>
            ))}
            {(r.refund?.parts || []).length > 0 && (
              <ul className="mt-2 text-xs">
                {r.refund!.parts!.map((p, i) => <li key={i} className={p.error ? 'text-red-700' : 'text-green-700'}>{p.label}: {inr(p.amount)} {p.error ? `– failed: ${p.error}` : `– refunded (${p.refundId})`}</li>)}
              </ul>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={Boolean(busy)} onClick={() => approve(r)} className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
                {busy === r.id ? 'Refunding…' : `Approve & refund ${r.statement ? inr(r.statement.refundableNow) : ''}`}
              </button>
              {r.status === 'requested' && <button type="button" disabled={Boolean(busy)} onClick={() => reject(r)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-red-600 disabled:opacity-50">Reject</button>}
            </div>
            <p className="mt-1 text-xs text-slate-500">Facebook reports ad spend a few hours late: approve at least a few hours after the request.</p>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h3 className="mb-2 flex items-center gap-2 font-bold text-slate-900"><FileText className="h-4 w-4 text-teal-600" /> Tax invoices &amp; credit notes</h3>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-semibold text-slate-700">Month
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>
          <label className="text-xs font-semibold text-slate-700">Show
            <select value={docType} onChange={(e) => setDocType(e.target.value as typeof docType)} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="all">Invoices + credit notes</option>
              <option value="invoice">Tax invoices</option>
              <option value="credit_note">Credit notes</option>
            </select>
          </label>
          <label className="min-w-[12rem] flex-1 text-xs font-semibold text-slate-700">Search
            <input value={docSearch} onChange={(e) => setDocSearch(e.target.value)} placeholder="Number, name, phone, GSTIN or item" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>
          <button type="button" disabled={Boolean(busy)} onClick={exportCsv} className="flex items-center gap-1 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Download className="h-4 w-4" /> {busy === 'export' ? 'Preparing…' : 'GST export (CSV)'}</button>
        </div>
        {monthDocs && (
          <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <div className="rounded-lg bg-teal-50 p-2"><p className="text-xs font-semibold text-teal-800">Invoices</p><p className="font-black text-slate-900">{monthDocs.summary.invoices} · {inr(monthDocs.summary.invoiced)}</p></div>
            <div className="rounded-lg bg-amber-50 p-2"><p className="text-xs font-semibold text-amber-800">Credit notes</p><p className="font-black text-slate-900">{monthDocs.summary.creditNotes} · {inr(monthDocs.summary.credited)}</p></div>
            <div className="rounded-lg bg-slate-50 p-2"><p className="text-xs font-semibold text-slate-600">Net taxable value</p><p className="font-black text-slate-900">{inr(monthDocs.summary.taxable)}</p></div>
            <div className="rounded-lg bg-slate-50 p-2"><p className="text-xs font-semibold text-slate-600">Net GST</p><p className="font-black text-slate-900">{inr(monthDocs.summary.gst)}</p></div>
          </div>
        )}
        {exportInfo && <p className="mt-2 text-xs text-slate-600">{exportInfo}</p>}
        <div className="mt-3">
          {docsBusy ? <p className="text-sm text-slate-500">Loading…</p> : <TaxDocList docs={shownDocs} showBuyer empty={docSearch || docType !== 'all' ? 'Nothing matches.' : 'No tax invoices or credit notes in this month.'} />}
        </div>
        <p className="mt-2 text-xs text-slate-500">Download opens the invoice to print or save as PDF. The GST export has one row per line (taxable value, CGST / SGST / IGST, SAC, buyer GSTIN) for GSTR-1: give it to your accountant.</p>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h3 className="mb-2 font-bold text-slate-900">Account balance &amp; design / voice-over charges</h3>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-semibold text-slate-700">Builder's phone
            <input value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && lookup()} placeholder="10-digit number" className="mt-1 block w-44 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>
          <button type="button" disabled={Boolean(busy) || phone.replace(/\D/g, '').length < 10} onClick={lookup} className="flex items-center gap-1 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Search className="h-4 w-4" /> Show balance</button>
        </div>
        {account && (
          <div className="mt-3 space-y-3">
            <p className="font-semibold text-slate-900">{who(account.user)}</p>
            <BalanceStatementView s={account.statement} onVoidCharge={removeCharge} />
            <div className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-3">
              <label className="text-xs font-semibold text-slate-700">Service
                <select value={charge.service} onChange={(e) => setCharge({ ...charge, service: e.target.value })} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm">
                  <option value="design">Design service</option>
                  <option value="voiceover">Voice-over service</option>
                  <option value="other">Other service</option>
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-700">Amount (₹, with GST)
                <input type="number" min={1} value={charge.amount} onChange={(e) => setCharge({ ...charge, amount: e.target.value })} className="mt-1 block w-32 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <label className="min-w-[12rem] flex-1 text-xs font-semibold text-slate-700">Note (shown to the builder)
                <input value={charge.note} onChange={(e) => setCharge({ ...charge, note: e.target.value })} placeholder="e.g. 2 banners for Vaarahi Heights" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </label>
              <button type="button" disabled={Boolean(busy) || !(Number(charge.amount) > 0)} onClick={addCharge} className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy === 'charge' ? 'Adding…' : 'Add charge'}</button>
            </div>
            <p className="text-sm font-semibold text-slate-800">Tax invoices &amp; credit notes</p>
            <TaxDocList docs={docs} empty="No tax invoices for this account yet." />
          </div>
        )}
      </section>


      {seller && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="mb-2 font-bold text-slate-900">GST settings (printed on every invoice)</h3>
          {!seller.address && <p className="mb-2 rounded bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">Add the registered address: GST invoices need it.</p>}
          <div className="grid gap-2 text-xs font-semibold text-slate-700 sm:grid-cols-2">
            {([['legalName', 'Legal name'], ['tradeName', 'Trade name'], ['gstin', 'GSTIN'], ['address', 'Registered address'], ['email', 'Email on invoices'], ['phone', 'Phone on invoices'], ['invoicePrefix', 'Invoice number prefix'], ['creditNotePrefix', 'Credit note prefix']] as const).map(([k, label]) => (
              <label key={k} className={k === 'address' ? 'sm:col-span-2' : ''}>{label}
                <input value={seller[k] || ''} onChange={(e) => setSeller({ ...seller, [k]: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">Numbers run per financial year, e.g. {seller.invoicePrefix}/2026-27/0001 and {seller.creditNotePrefix}/2026-27/0001. SAC 998361 (plans, ad campaigns) and 998399 (AI calling, balance top-ups); 18% GST.</p>
          <button type="button" disabled={Boolean(busy)} onClick={saveSeller} className="mt-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy === 'seller' ? 'Saving…' : 'Save GST settings'}</button>
        </section>
      )}

      {done.length > 0 && (
        <section>
          <h3 className="mb-2 font-bold text-slate-900">Past refunds</h3>
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
            {done.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STATUS_CLS[r.status] || ''}`}>{r.status}</span>
                <span className="font-semibold">{who(r.user)}</span>
                <span className="text-slate-600">{inr(r.amount)}</span>
                <span className="text-xs text-slate-500">{when(r.refund?.decidedAt)}{r.refund?.decidedBy ? ` by ${r.refund.decidedBy}` : ''}{r.refund?.reason ? ` · ${r.refund.reason}` : ''}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export default AdminBalances;
