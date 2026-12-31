// HomeFeet balance: what the builder paid, what they used, and what HomeFeet
// refunds if they ask now. Used on the Billing page (builder) and in the
// admin's Balances & Refunds page (read-only there).
import React, { useState } from 'react';
import { Ban, Pause, Play, RefreshCw, Undo2, Wallet } from 'lucide-react';

export interface BalanceStatement {
  refundDays: number;
  plan: { paid: number; refundable: number; windowEndsAt: string | null; afterTrial: boolean };
  ads: {
    paid: number; used: number; refundable: number; heldWhileRunning: number; waiting?: number; running?: number;
    campaigns: Array<{ campaignId: string; projectName: string; status: string; running: boolean; stopped?: boolean; stopReason?: string; stoppedAt?: string | null; stopMode?: string; refunded?: boolean; endDate?: string | null; refundableFrom?: string | null; paid: number; used: number; left: number; refundable: number }>;
  };
  ai: { paid: number; minutesBought: number; minutesUsed: number; minutesLeft: number; perMinute: number; refundableMinutes: number; refundable: number; paidMinutesUsed?: number; usedValue?: number; creditMinutes?: number; creditUsed?: number; creditRate?: number; creditCharge?: number };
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

export const BalanceStatementView: React.FC<{ s: BalanceStatement; onVoidCharge?: (id: string) => void }> = ({ s, onVoidCharge }) => {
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
        {(s.ai.paidMinutesUsed ?? s.ai.minutesUsed) > 0 || !s.ai.creditUsed
          ? <Row label={`AI calling (${(s.ai.paidMinutesUsed ?? s.ai.minutesUsed).toLocaleString('en-IN')} min)`} note={s.ai.creditUsed ? 'paid minutes' : undefined} value={s.ai.usedValue ?? Math.round(s.ai.minutesUsed * s.ai.perMinute * 100) / 100} minus />
          : null}
        {(s.ai.creditUsed || 0) > 0 && <Row label={`AI calling added by HomeFeet (${(s.ai.creditUsed || 0).toLocaleString('en-IN')} min × ₹${(s.ai.creditRate || 0).toFixed(2)})`} note="with GST, from your HomeFeet balance" value={s.ai.creditCharge || 0} minus />}
        <Row label={`WhatsApp (${s.whatsapp.messages.toLocaleString('en-IN')} messages × ₹${s.whatsapp.rate.toFixed(2)})`} value={s.whatsapp.amount} minus />
        {s.charges.list.map((c) => (onVoidCharge ? (
          <div key={c.id} className="flex items-baseline justify-between gap-3 py-1 text-slate-700">
            <span>{c.label}<span className="ml-1 text-xs font-normal text-slate-500">{[c.note, day(c.at)].filter(Boolean).join(' · ')}</span>
              <button type="button" onClick={() => onVoidCharge(c.id)} className="ml-2 text-xs font-semibold text-red-600 hover:underline">Remove</button>
            </span>
            <span className="whitespace-nowrap tabular-nums">- {inr(c.amount)}</span>
          </div>
        ) : <Row key={c.id} label={c.label} note={[c.note, day(c.at)].filter(Boolean).join(' · ')} value={c.amount} minus />))}
        <div className="mt-1 border-t border-slate-200 pt-1"><Row label="Total used" value={s.totals.used} strong /></div>
      </div>
      <div className="rounded-lg bg-teal-50 p-3">
        <p className="mb-1 text-xs font-bold uppercase tracking-wide text-teal-800">Left</p>
        {left}
        {s.ads.heldWhileRunning > 0 && <p className="mt-1 text-xs text-slate-600">{inr(s.ads.heldWhileRunning)} of ad budget is in campaigns that are not stopped. It can be refunded only after the campaign is stopped completely, and 14 days after its payment. Paused campaigns keep their money for when you resume.</p>}
        {s.ads.campaigns.filter((c) => c.stopped && !c.refundable && c.left > 0).map((c) => (
          <p key={c.campaignId} className="mt-1 text-xs font-semibold text-amber-800">{c.projectName}: {inr(c.left)} unspent, for your next campaign or refundable from {day(c.refundableFrom)}</p>
        ))}
        <div className="mt-1 border-t border-teal-200 pt-1"><Row label="Refund if asked now" value={s.refundableNow} strong /></div>
      </div>
    </div>
  );
};

type Api = (path: string, method?: string, body?: unknown) => Promise<any>;

// Builder side: statement + Add money + Ask for refund.
const BalancePanel: React.FC<{ statement: BalanceStatement | null; api: Api; onChange: (s: BalanceStatement) => void; payTopup: (amount: number) => Promise<BalanceStatement> }> = ({ statement: s, api, onChange, payTopup }) => {
  const [amount, setAmount] = useState('1000');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [stopping, setStopping] = useState<{ campaignId: string; projectName: string; refundableFrom?: string | null; status: string } | null>(null);
  const [stopMode, setStopMode] = useState<'pause' | 'end'>('pause');
  const [reason, setReason] = useState('');
  const [why, setWhy] = useState('');
  if (!s) return null;
  const pending = s.pendingRefund;
  const liveAds = s.ads.campaigns.filter((c) => c.running);
  // Campaigns the builder can pause / stop / resume: not stopped yet, or stopped by them and not refunded.
  const notStopped = s.ads.campaigns.filter((c) => (!c.stopped && ['live', 'paused', 'in_review'].includes(c.status)) || (c.status === 'ended' && c.stoppedAt && !c.refunded && c.left > 0));
  const canResume = (c: BalanceStatement['ads']['campaigns'][number]) => !pending && (c.status === 'paused' || (c.status === 'ended' && !!c.stoppedAt && !c.refunded && (!c.endDate || new Date(c.endDate) > new Date())));
  const openStop = (c: BalanceStatement['ads']['campaigns'][number]) => { setStopping(c); setStopMode(c.status === 'live' ? 'pause' : 'end'); setReason(''); setWhy(''); };
  const resume = async (c: BalanceStatement['ads']['campaigns'][number]) => {
    if (!window.confirm(`Resume ${c.projectName}? The ads start running again with the budget left (${inr(c.left)}).`)) return;
    setBusy(`resume-${c.campaignId}`); setMsg('');
    try { const d = await api('/my-balance/resume-campaign', 'POST', { campaignId: c.campaignId }); onChange(d.statement); setMsg(d.message); } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  const stopNow = async () => {
    if (!stopping) return;
    const text = [reason, why.trim()].filter(Boolean).join(': ');
    setBusy('stop'); setMsg('');
    try {
      const d = await api('/my-balance/stop-campaign', 'POST', { campaignId: stopping.campaignId, reason: text, mode: stopMode });
      onChange(d.statement); setMsg(d.message); setStopping(null); setReason(''); setWhy('');
    } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  const topup = async () => {
    setBusy('topup'); setMsg('');
    try { onChange(await payTopup(Number(amount))); setMsg(`✅ ${inr(Number(amount))} added to your HomeFeet balance.`); } catch (err: any) { setMsg(err.message); } finally { setBusy(''); }
  };
  const refund = async () => {
    const lines = [
      `Ask HomeFeet for a refund of about ${inr(s.refundableNow)}?`, '',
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
        WhatsApp messages to your leads cost ₹{s.whatsapp.rate.toFixed(2)} each and design / voice-over services are charged when HomeFeet provides them{(s.ai.creditMinutes || 0) > 0 ? `, and AI calling minutes added by HomeFeet cost ₹${(s.ai.creditRate || 0).toFixed(2)} a minute (with GST) as they are used` : ''} – all come from your HomeFeet balance.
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
          : !liveAds.length && s.refundableNow >= 1 && (
            <button type="button" disabled={Boolean(busy)} onClick={refund} className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">
              {busy === 'refund' ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Ask for refund ({inr(s.refundableNow)})
            </button>
          )}
      </div>
      {liveAds.length > 0 && !pending && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
          Your ads are running, so a refund can't be asked now. Below you can pause a campaign and keep the money with HomeFeet (resume any time), or stop it completely: the unspent budget then goes to your next project, or is refunded on request 14 days after the campaign payment.
        </p>
      )}
      {notStopped.length > 0 && (
        <div className="mt-3 rounded-lg border border-slate-200 p-3">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Your HomeFeet ad campaigns</p>
          <ul className="divide-y divide-slate-100 text-sm">
            {notStopped.map((c) => {
              const stoppedForGood = c.status === 'ended';
              const label = c.status === 'live' ? 'Running' : c.status === 'paused' ? 'Paused' : c.status === 'in_review' ? 'In review' : 'Stopped';
              return (
                <li key={c.campaignId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="min-w-0">
                    <span className="font-semibold text-slate-900">{c.projectName}</span>
                    <span className="ml-2 text-xs text-slate-500">{label} · {inr(c.left)} not spent{c.stopReason ? ` · reason: ${c.stopReason}` : ''}</span>
                    {stoppedForGood && c.left > 0 && (
                      <span className="block text-xs text-teal-700">
                        Kept with HomeFeet: taken off your next ad campaign automatically{c.refundableFrom && new Date(c.refundableFrom) > new Date() ? `, or refundable from ${day(c.refundableFrom)}` : ', or refunded if you ask'}.
                      </span>
                    )}
                  </span>
                  <span className="flex flex-wrap gap-2">
                    {canResume(c) && (
                      <button type="button" disabled={Boolean(busy)} onClick={() => resume(c)} className="flex items-center gap-1 rounded-lg border border-teal-300 px-3 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-50">
                        <Play className="h-3.5 w-3.5" /> {busy === `resume-${c.campaignId}` ? 'Resuming…' : 'Resume'}
                      </button>
                    )}
                    {!stoppedForGood && (
                      <button type="button" disabled={Boolean(busy)} onClick={() => openStop(c)} className="flex items-center gap-1 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
                        {c.status === 'live' ? <><Pause className="h-3.5 w-3.5" /> Pause or stop</> : <><Ban className="h-3.5 w-3.5" /> Stop completely</>}
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {stopping && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">{stopping.status === 'live' ? `Pause or stop ${stopping.projectName}?` : `Stop ${stopping.projectName} completely?`}</h3>
            <div className="mt-3 space-y-2 text-sm">
              {stopping.status === 'live' && (
                <label className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${stopMode === 'pause' ? 'border-teal-500 bg-teal-50' : 'border-slate-200'}`}>
                  <input type="radio" name="stopmode" checked={stopMode === 'pause'} onChange={() => setStopMode('pause')} className="mt-1" />
                  <span><b className="text-slate-900">Pause and keep the money with HomeFeet</b><span className="block text-xs text-slate-600">The ads pause now. Resume this campaign any time; the budget left stays for it.</span></span>
                </label>
              )}
              <label className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${stopMode === 'end' ? 'border-red-400 bg-red-50' : 'border-slate-200'}`}>
                <input type="radio" name="stopmode" checked={stopMode === 'end'} onChange={() => setStopMode('end')} className="mt-1" />
                <span><b className="text-slate-900">Stop the campaign completely</b><span className="block text-xs text-slate-600">
                  The ads stop now. The budget not spent is taken off your next ad campaign (future projects), or refunded if you ask {stopping.refundableFrom && new Date(stopping.refundableFrom) > new Date() ? `from ${day(stopping.refundableFrom)} (14 days after payment)` : '(after HomeFeet checks the final spend)'}. You can still resume it until it is refunded.
                </span></span>
              </label>
            </div>
            <label className="mt-4 block text-xs font-semibold text-slate-700">Why are you {stopMode === 'pause' ? 'pausing' : 'stopping'} it?
              <select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                <option value="">Choose a reason</option>
                <option>Not getting enough leads</option>
                <option>Leads are not good quality</option>
                <option>Project sold out / bookings closed</option>
                <option>Budget reasons</option>
                <option>Moving to another agency / platform</option>
                <option>Other</option>
              </select>
            </label>
            <label className="mt-3 block text-xs font-semibold text-slate-700">More details {reason === 'Other' ? '(required)' : '(optional)'}
              <textarea value={why} onChange={(e) => setWhy(e.target.value)} rows={3} maxLength={400} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </label>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setStopping(null)} disabled={busy === 'stop'} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700">Keep running</button>
              <button type="button" onClick={stopNow} disabled={busy === 'stop' || !reason || (reason === 'Other' && why.trim().length < 3)} className={`rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${stopMode === 'pause' ? 'bg-teal-600 hover:bg-teal-700' : 'bg-red-600 hover:bg-red-700'}`}>
                {busy === 'stop' ? 'Saving…' : stopMode === 'pause' ? 'Pause campaign' : 'Stop completely'}
              </button>
            </div>
          </div>
        </div>
      )}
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
