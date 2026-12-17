// HomeFeet balance: what the builder paid, what they used, and what HomeFeet
// refunds if they ask now. Used on the Billing page (builder) and in the
// admin's Balances & Refunds page (read-only there).
import React, { useState } from 'react';
import { RefreshCw, Undo2, Wallet } from 'lucide-react';

export interface BalanceStatement {
  refundDays: number;
  plan: { paid: number; refundable: number; windowEndsAt: string | null; afterTrial: boolean };
  ads: { paid: number; used: number; refundable: number; heldWhileRunning: number; campaigns: Array<{ campaignId: string; projectName: string; status: string; running: boolean; paid: number; used: number; left: number; refundable: number }> };
  ai: { paid: number; minutesBought: number; minutesUsed: number; minutesLeft: number; perMinute: number; refundableMinutes: number; refundable: number };
  whatsapp: { messages: number; rate: number; amount: number; from: string };
  topups: { paid: number; refunded: number; list: Array<{ id: string; amount: number; at: string; refunded: number }> };
  charges: { total: number; list: Array<{ id: string; service: string; label: string; amount: number; note: string; at: string }> };
  settled: number;
  balance: number;
  totals: { paid: number; used: number };
  refundableNow: number;
  pendingRefund: { _id: string; status: string; amount: number; createdAt: string } | null;
  refunds: Array<{ id: string; status: string; amount: number; at: string; decidedAt: string | null; reason: string; parts: Array<{ label: string; amount: number; error: string }> }>;
}

export const inr = (n: number) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');
const REFUND_STATUS: Record<string, string> = { requested: 'Asked – HomeFeet is checking', partial: 'Partly refunded – HomeFeet is finishing it', paid: 'Refunded', rejected: 'Not approved' };

const Row: React.FC<{ label: React.ReactNode; value: number; minus?: boolean; strong?: boolean; note?: string }> = ({ label, value, minus, strong, note }) => (
  <div className={`flex items-baseline justify-between gap-3 py-1 ${strong ? 'font-bold text-slate-900' : 'text-slate-700'}`}>
    <span>{label}{note && <span className="ml-1 text-xs font-normal text-slate-500">{note}</span>}</span>
    <span className="whitespace-nowrap tabular-nums">{minus && value ? '- ' : ''}{inr(value)}</span>
  </div>
);

export const BalanceStatementView: React.FC<{ s: BalanceStatement }> = ({ s }) => {
  const left = (
    <>
      {s.plan.refundable > 0 && <Row label="Plan (refund window)" note={`until ${day(s.plan.windowEndsAt)}`} value={s.plan.refundable} />}
      {s.ads.refundable > 0 && <Row label="Unspent ad budget" note="ads stopped" value={s.ads.refundable} />}
      {s.ai.refundable > 0 && <Row label={`AI calling: ${s.ai.refundableMinutes.toLocaleString('en-IN')} min left`} value={s.ai.refundable} />}
      <Row label={s.balance < 0 ? 'HomeFeet balance due' : 'HomeFeet balance'} value={Math.abs(s.balance)} minus={s.balance < 0} />
    </>
  );
  return (
    <div className="grid gap-4 text-sm md:grid-cols-3">
      <div className="rounded-lg bg-slate-50 p-3">
        <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">Paid to HomeFeet</p>
        {s.plan.paid > 0 && <Row label="Social Media Marketing plan" value={s.plan.paid} />}
        {s.ads.paid > 0 && <Row label="Ad budgets (with fee + GST)" value={s.ads.paid} />}
        {s.ai.paid > 0 && <Row label={`AI calling (${s.ai.minutesBought.toLocaleString('en-IN')} min)`} value={s.ai.paid} />}
        <Row label="Added to HomeFeet balance" value={s.topups.paid} />
        <div className="mt-1 border-t border-slate-200 pt-1"><Row label="Total paid" value={s.totals.paid} strong /></div>
      </div>
      <div className="rounded-lg bg-slate-50 p-3">
        <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">Used</p>
        <Row label="Facebook / Instagram / Google ads" note="spend + fee + GST" value={s.ads.used} minus />
        <Row label={`AI calling (${s.ai.minutesUsed.toLocaleString('en-IN')} min)`} value={Math.round(s.ai.minutesUsed * s.ai.perMinute * 100) / 100} minus />
        <Row label={`WhatsApp (${s.whatsapp.messages.toLocaleString('en-IN')} messages × ₹${s.whatsapp.rate.toFixed(2)})`} value={s.whatsapp.amount} minus />
        {s.charges.list.map((c) => <Row key={c.id} label={c.label} note={[c.note, day(c.at)].filter(Boolean).join(' · ')} value={c.amount} minus />)}
        <div className="mt-1 border-t border-slate-200 pt-1"><Row label="Total used" value={s.totals.used} strong /></div>
      </div>
      <div className="rounded-lg bg-teal-50 p-3">
        <p className="mb-1 text-xs font-bold uppercase tracking-wide text-teal-800">Left</p>
        {left}
        {s.ads.heldWhileRunning > 0 && <p className="mt-1 text-xs text-slate-600">{inr(s.ads.heldWhileRunning)} of ad budget is in running ads. If you ask for a refund the ads stop, and what is not spent comes back.</p>}
        <div className="mt-1 border-t border-teal-200 pt-1"><Row label={s.ads.heldWhileRunning > 0 ? 'Refund if asked now (about)' : 'Refund if asked now'} value={refundPossible(s)} strong /></div>
      </div>
    </div>
  );
};

// What a refund request could return: refundable now + ad budget in running ads
// (asking stops the ads; the final spend is taken off before the refund).
export const refundPossible = (s: BalanceStatement) => Math.max(0, Math.round((s.refundableNow + (s.ads.heldWhileRunning || 0)) * 100) / 100);

type Api = (path: string, method?: string, body?: unknown) => Promise<any>;

// Builder side: statement + Add money + Ask for refund.
const BalancePanel: React.FC<{ statement: BalanceStatement | null; api: Api; onChange: (s: BalanceStatement) => void; payTopup: (amount: number) => Promise<BalanceStatement> }> = ({ statement: s, api, onChange, payTopup }) => {
  const [amount, setAmount] = useState('1000');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  if (!s) return null;
  const pending = s.pendingRefund;
  const topup = async () => {
    setBusy('topup'); setMsg('');
    try { onChange(await payTopup(Number(amount))); setMsg(`✅ ${inr(Number(amount))} added to your HomeFeet balance.`); } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  const refund = async () => {
    const lines = [
      `Ask HomeFeet for a refund of about ${inr(refundPossible(s))}?`, '',
      s.ads.heldWhileRunning > 0 ? '• Your running HomeFeet ads stop now. The ad budget not yet spent is refunded.' : '• Your HomeFeet ads will be paused now.',
      s.plan.refundable > 0 ? '• Your Social Media Marketing plan will be cancelled.' : '',
      s.ai.refundable > 0 ? '• Unused AI calling minutes will be refunded (AI calling stops).' : '',
      '• HomeFeet checks the final ad spend and refunds within 2 working days, to the same card / UPI / bank.'
    ].filter(Boolean);
    if (!window.confirm(lines.join('\n'))) return;
    setBusy('refund'); setMsg('');
    try { const d = await api('/my-balance/refund', 'POST'); onChange(d.statement); setMsg(d.message); } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  return (
    <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><Wallet className="h-5 w-5 text-teal-600" /> HomeFeet balance</h2>
        {s.plan.windowEndsAt && (
          <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
            {s.refundDays}-day refund: cancel by {day(s.plan.windowEndsAt)} and get back everything except what you used
          </span>
        )}
      </div>
      <BalanceStatementView s={s} />
      <p className="mt-2 text-xs text-slate-500">
        WhatsApp messages to your leads cost ₹{s.whatsapp.rate.toFixed(2)} each and design / voice-over services are charged when HomeFeet provides them – both come from your HomeFeet balance.
        {s.balance < 0 ? ` Your balance is ${inr(-s.balance)} below zero: please add money.` : ''}
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-slate-700">Add money (₹)
          <input type="number" min={100} step={100} value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-1 block w-32 rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </label>
        <button type="button" disabled={Boolean(busy) || !(Number(amount) >= 100)} onClick={topup} className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">
          {busy === 'topup' ? 'Opening payment…' : 'Add money'}
        </button>
        {pending
          ? <span className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">Refund {REFUND_STATUS[pending.status] || pending.status} (asked {day(pending.createdAt)})</span>
          : refundPossible(s) >= 1 && (
            <button type="button" disabled={Boolean(busy)} onClick={refund} className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">
              {busy === 'refund' ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Ask for refund (about {inr(refundPossible(s))})
            </button>
          )}
      </div>
      {msg && <p className="mt-2 text-sm font-semibold text-slate-800">{msg}</p>}
      {s.refunds.filter((r) => r.status !== 'requested').length > 0 && (
        <div className="mt-3 text-xs text-slate-600">
          {s.refunds.filter((r) => r.status !== 'requested').map((r) => (
            <p key={r.id}>{day(r.at)}: {REFUND_STATUS[r.status] || r.status}{r.amount ? ` – ${inr(r.amount)}` : ''}{r.reason ? ` (${r.reason})` : ''}</p>
          ))}
        </div>
      )}
    </section>
  );
};

export default BalancePanel;
