// GST tax invoices and credit notes: list, printable document (Print / Save
// as PDF), and the builder's GST details form.
import React, { useState } from 'react';
import { FileText, Printer } from 'lucide-react';

type Party = { name?: string; company?: string; gstin?: string; address?: string; stateCode?: string; stateName?: string; phone?: string; email?: string };
type Line = { description: string; sac: string; taxable: number; rate: number; cgst: number; sgst: number; igst: number; amount: number };
export interface TaxDoc {
  _id: string; type: 'invoice' | 'credit_note'; number: string; date: string;
  seller: Party; buyer: Party; placeOfSupply: { code: string; name: string }; interState: boolean;
  lines: Line[]; totals: { taxable: number; cgst: number; sgst: number; igst: number; gst: number; total: number };
  refInvoice?: { number: string; date: string } | null;
}
export type GstDetails = { gstin?: string; legalName?: string; address?: string };

const money = (n: number) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d?: string) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');
const esc = (s?: string) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string));

// Amount in words (Indian system), for the invoice footer.
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const three = (n: number) => `${n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${n % 100 ? two(n % 100) : ''}`;
export const inWords = (amount: number) => {
  let n = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - n) * 100);
  if (!n && !paise) return 'Zero Rupees';
  const parts: string[] = [];
  for (const [size, label] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']] as const) {
    if (n >= size) { parts.push(`${three(Math.floor(n / size))} ${label}`); n %= size; }
  }
  if (n) parts.push(three(n));
  return `${parts.join(' ')} Rupees${paise ? ` and ${two(paise)} Paise` : ''} Only`;
};

export const printTaxDocument = (d: TaxDoc) => {
  const w = window.open('', '_blank', 'width=860,height=960');
  if (!w) { alert('Please allow pop-ups to open the invoice.'); return; }
  const credit = d.type === 'credit_note';
  const title = credit ? 'Credit Note' : 'Tax Invoice';
  const s = d.seller; const b = d.buyer;
  const taxCols = d.interState ? '<th class="r">IGST</th>' : '<th class="r">CGST</th><th class="r">SGST</th>';
  const rows = d.lines.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.description)}</td><td>${esc(l.sac)}</td><td class="r">${money(l.taxable)}</td><td class="r">${l.rate}%</td>${d.interState ? `<td class="r">${money(l.igst)}</td>` : `<td class="r">${money(l.cgst)}</td><td class="r">${money(l.sgst)}</td>`}<td class="r">${money(l.amount)}</td></tr>`).join('');
  const t = d.totals;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title} ${esc(d.number)}</title>
<style>body{font-family:system-ui,Segoe UI,Arial,sans-serif;color:#0f172a;margin:32px;max-width:780px;font-size:13px}
h1{font-size:20px;margin:0}.muted{color:#64748b}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:16px}
.box{border:1px solid #cbd5e1;border-radius:8px;padding:10px}table{width:100%;border-collapse:collapse;margin-top:16px}
th,td{border:1px solid #cbd5e1;padding:6px;text-align:left;vertical-align:top}th{background:#f1f5f9;font-size:12px}.r{text-align:right}
.tot td{font-weight:700}.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:10px}
@media print{button{display:none}body{margin:12mm}}</style></head><body>
<div class="head"><div><h1>${esc(s.company)}</h1><div class="muted">${esc(s.name || '')}${s.name ? ' · ' : ''}www.homefeet.in</div>
<div>${esc(s.address) || '<span style="color:#b91c1c">Registered address not set (Admin &gt; Balances &amp; Refunds &gt; GST settings)</span>'}</div>
<div><b>GSTIN:</b> ${esc(s.gstin)} · <b>State:</b> ${esc(s.stateName)} (${esc(s.stateCode)})</div></div>
<div style="text-align:right"><h1>${title}</h1><div><b>No:</b> ${esc(d.number)}</div><div><b>Date:</b> ${day(d.date)}</div>
${credit && d.refInvoice ? `<div><b>Against invoice:</b> ${esc(d.refInvoice.number)} dated ${day(d.refInvoice.date)}</div>` : ''}</div></div>
<div class="grid"><div class="box"><b>${credit ? 'Issued to' : 'Bill to'}</b><br>${esc(b.company || b.name)}${b.company && b.name && b.company !== b.name ? `<br>${esc(b.name)}` : ''}
${b.address ? `<br>${esc(b.address)}` : ''}<br>${b.gstin ? `<b>GSTIN:</b> ${esc(b.gstin)}` : 'Unregistered (no GSTIN)'}${b.phone ? `<br>${esc(b.phone)}` : ''}${b.email ? ` · ${esc(b.email)}` : ''}</div>
<div class="box"><b>Place of supply:</b> ${esc(d.placeOfSupply?.name)} (${esc(d.placeOfSupply?.code)})<br><b>Tax:</b> ${d.interState ? 'IGST (inter-state)' : 'CGST + SGST (intra-state)'}<br><b>Reverse charge:</b> No</div></div>
<table><tr><th>#</th><th>Description</th><th>SAC</th><th class="r">Taxable value</th><th class="r">Rate</th>${taxCols}<th class="r">Amount</th></tr>${rows}
<tr class="tot"><td></td><td colspan="2">Total</td><td class="r">${money(t.taxable)}</td><td></td>${d.interState ? `<td class="r">${money(t.igst)}</td>` : `<td class="r">${money(t.cgst)}</td><td class="r">${money(t.sgst)}</td>`}<td class="r">₹${money(t.total)}</td></tr></table>
<p><b>${credit ? 'Amount credited' : 'Amount'} in words:</b> ${inWords(t.total)}</p>
${credit ? '<p class="muted">This credit note reduces the taxable value and GST of the invoice above for the amount refunded.</p>' : '<p class="muted">Paid online through Razorpay.</p>'}
<p style="margin-top:40px;text-align:right">For ${esc(s.company)}<br><br><span class="muted">Computer-generated document; no signature needed.</span></p>
<button onclick="window.print()" style="margin-top:12px;padding:8px 16px">Print / Save as PDF</button></body></html>`);
  w.document.close();
};

export const TaxDocList: React.FC<{ docs: TaxDoc[]; empty?: string; showBuyer?: boolean }> = ({ docs, empty, showBuyer }) => {
  if (!docs.length) return <p className="text-sm text-slate-500">{empty || 'No tax invoices yet.'}</p>;
  return (
    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
      {docs.map((d) => (
        <div key={d._id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${d.type === 'invoice' ? 'bg-teal-50 text-teal-700' : 'bg-amber-50 text-amber-800'}`}>{d.type === 'invoice' ? 'Tax invoice' : 'Credit note'}</span>
          <span className="font-mono font-semibold">{d.number}</span>
          <span className="text-slate-500">{day(d.date)}</span>
          {showBuyer && <span className="max-w-[16rem] truncate font-semibold text-slate-900" title={[d.buyer?.company, d.buyer?.name, d.buyer?.phone, d.buyer?.gstin].filter(Boolean).join(' · ')}>{d.buyer?.company || d.buyer?.name || d.buyer?.phone || '—'}{d.buyer?.gstin ? <span className="ml-1 font-mono text-[11px] font-normal text-slate-500">{d.buyer.gstin}</span> : null}</span>}
          <span className="min-w-0 flex-1 truncate text-slate-700">{d.lines[0]?.description}{d.lines.length > 1 ? ` + ${d.lines.length - 1} more` : ''}</span>
          <span className="font-semibold tabular-nums">₹{money(d.totals.total)}</span>
          <button type="button" onClick={() => printTaxDocument(d)} className="flex items-center gap-1 font-semibold text-teal-700 hover:underline"><Printer className="h-4 w-4" /> Download</button>
        </div>
      ))}
    </div>
  );
};

// Builder: GST details printed on their invoices.
export const GstDetailsForm: React.FC<{ value: GstDetails; company: string; save: (v: GstDetails) => Promise<GstDetails> }> = ({ value, company, save }) => {
  const [v, setV] = useState<GstDetails>({ gstin: value.gstin || '', legalName: value.legalName || company || '', address: value.address || '' });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setMsg('');
    try { setV(await save({ ...v, gstin: (v.gstin || '').trim().toUpperCase() })); setMsg('Saved. New invoices use these details.'); } catch (err: any) { setMsg(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-3 text-sm">
      <label className="text-xs font-semibold text-slate-700">GSTIN (optional)
        <input value={v.gstin} onChange={(e) => setV({ ...v, gstin: e.target.value })} maxLength={15} placeholder="36ABCDE1234F1Z5" className="mt-1 block w-44 rounded-lg border border-slate-300 px-3 py-2 font-mono uppercase" />
      </label>
      <label className="min-w-[12rem] flex-1 text-xs font-semibold text-slate-700">Legal business name
        <input value={v.legalName} onChange={(e) => setV({ ...v, legalName: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" />
      </label>
      <label className="min-w-[16rem] flex-[2] text-xs font-semibold text-slate-700">Billing address
        <input value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" />
      </label>
      <button type="button" disabled={busy} onClick={submit} className="flex items-center gap-1 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50"><FileText className="h-4 w-4" /> {busy ? 'Saving…' : 'Save GST details'}</button>
      {msg && <p className="w-full text-xs font-semibold text-slate-700">{msg}</p>}
    </div>
  );
};
