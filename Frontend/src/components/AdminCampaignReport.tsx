import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Download, RefreshCw } from 'lucide-react';
import { API_BASE } from '../lib/api';

// Admin "Campaign Report": builder, project, amount spent, leads, success ratio.
type Row = {
  id: string; kind: 'homefeet' | 'sheet' | 'portal'; builder: string; project: string; campaign: string; status: string;
  startDate: string | null; endDate: string | null; paid: number | null; spent: number;
  spentSource: 'meta_google' | 'entered' | 'unknown'; leads: number; visits: number; won: number;
  successRatio: number; costPerLead: number | null;
};
type Totals = { spent: number; leads: number; visits: number; won: number; successRatio: number; costPerLead: number | null };

const call = async (path: string, method = 'GET', body?: object) => {
  const token = localStorage.getItem('token');
  const res = await fetch(`${API_BASE}/admin/campaign-report${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};

const rs = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `₹${Math.round(n).toLocaleString('en-IN')}`);
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const ratioCls = (r: number, leads: number) => (!leads ? 'text-slate-400' : r >= 20 ? 'text-green-700' : r >= 8 ? 'text-amber-700' : 'text-red-700');

// What one sheet campaign cost, typed by the admin (HomeFeet does not know it).
const SpendInput: React.FC<{ row: Row; onSaved: () => void }> = ({ row, onSaved }) => {
  const [value, setValue] = useState(row.spentSource === 'entered' ? String(row.spent) : '');
  const [state, setState] = useState('');
  useEffect(() => { setValue(row.spentSource === 'entered' ? String(row.spent) : ''); }, [row.spent, row.spentSource]);
  const save = async () => {
    const was = row.spentSource === 'entered' ? String(row.spent) : '';
    if (value.trim() === was) return;
    setState('saving');
    try { await call('/spend', 'PUT', { id: row.id, amount: value.trim() }); setState(''); onSaved(); } catch (err: any) { setState(err.message); }
  };
  return (
    <div>
      <div className="flex items-center justify-end gap-1">
        <span className="text-slate-400">₹</span>
        <input value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d]/g, ''))} onBlur={save}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          placeholder="Enter" inputMode="numeric" aria-label={`Amount spent on ${row.campaign}`}
          className="w-24 rounded border border-slate-300 px-2 py-1 text-right text-sm" />
      </div>
      <p className="mt-0.5 text-right text-[11px] text-slate-400">{state === 'saving' ? 'Saving…' : state || (row.spentSource === 'entered' ? 'entered by admin' : 'not known - type it')}</p>
    </div>
  );
};

const AdminCampaignReport: React.FC = () => {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [builder, setBuilder] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString();
      const d = await call(q ? `?${q}` : '');
      setRows(d.rows || []); setError('');
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  const builders = useMemo(() => [...new Set((rows || []).map((r) => r.builder).filter(Boolean))].sort(), [rows]);
  const shown = useMemo(() => (rows || []).filter((r) => (!builder || r.builder === builder)
    && (!search || `${r.builder} ${r.project} ${r.campaign}`.toLowerCase().includes(search.toLowerCase()))), [rows, builder, search]);
  const totals: Totals = useMemo(() => {
    const sum = (k: 'spent' | 'leads' | 'visits' | 'won') => shown.reduce((t, r) => t + (r[k] || 0), 0);
    const t = { spent: sum('spent'), leads: sum('leads'), visits: sum('visits'), won: sum('won') };
    // Cost per lead only over campaigns whose spend is known.
    const pricedLeads = shown.filter((r) => r.spentSource !== 'unknown').reduce((n, r) => n + r.leads, 0);
    // Success: site visits; for HomeFeet's own builder campaigns, builders who signed up.
    const wins = shown.reduce((n, r) => n + (r.kind === 'portal' ? r.won : r.visits), 0);
    return { ...t, successRatio: t.leads ? Math.round((wins / t.leads) * 1000) / 10 : 0, costPerLead: t.spent && pricedLeads ? Math.round(t.spent / pricedLeads) : null };
  }, [shown]);

  const downloadCsv = () => {
    const head = ['Builder', 'Project', 'Campaign', 'Type', 'Start', 'End', 'Amount spent (Rs)', 'Spend source', 'Leads', 'Site visits / demos', 'Booked / signed up', 'Success ratio %', 'Cost per lead (Rs)'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = shown.map((r) => [r.builder, r.project, r.campaign, r.kind === 'homefeet' ? 'HomeFeet ad' : r.kind === 'portal' ? 'HomeFeet builder ad' : 'Sheet campaign', day(r.startDate), day(r.endDate),
      r.spentSource === 'unknown' ? '' : r.spent, r.spentSource === 'meta_google' ? 'Meta/Google' : r.spentSource === 'entered' ? 'Entered by admin' : 'Not known',
      r.leads, r.visits, r.won, r.successRatio, r.costPerLead ?? ''].map(esc).join(','));
    lines.push(['Total', '', '', '', '', '', totals.spent, '', totals.leads, totals.visits, totals.won, totals.successRatio, totals.costPerLead ?? ''].map(esc).join(','));
    const blob = new Blob([`﻿${[head.map(esc).join(','), ...lines].join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `campaign-report${from || to ? `-${from || 'start'}-to-${to || 'today'}` : ''}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const tiles: [string, string, string?][] = [
    ['Amount spent', rs(totals.spent)],
    ['Leads generated', totals.leads.toLocaleString('en-IN')],
    ['Site visits', totals.visits.toLocaleString('en-IN'), `${totals.won} booked`],
    ['Success ratio', `${totals.successRatio}%`, 'site visits ÷ leads'],
    ['Cost per lead', rs(totals.costPerLead), shown.some((r) => r.spentSource === 'unknown') ? 'campaigns with known spend' : undefined]
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold text-slate-950"><BarChart3 className="h-5 w-5 text-teal-600" /> Marketing Campaign Report</h2>
        <button type="button" onClick={load} disabled={loading} className="flex items-center gap-1 text-sm font-semibold text-teal-700 hover:underline disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
        <button type="button" onClick={downloadCsv} disabled={!shown.length} className="ml-auto flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-800 hover:border-teal-600 disabled:opacity-50">
          <Download className="h-4 w-4" /> Download Excel (CSV)
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-3 text-sm">
        <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate-500">Leads from</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded border border-slate-300 px-2 py-1" /></label>
        <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate-500">to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded border border-slate-300 px-2 py-1" /></label>
        <label className="flex flex-col gap-1"><span className="text-xs font-semibold text-slate-500">Builder</span>
          <select value={builder} onChange={(e) => setBuilder(e.target.value)} className="rounded border border-slate-300 px-2 py-1">
            <option value="">All builders</option>
            {builders.map((b) => <option key={b} value={b}>{b}</option>)}
          </select></label>
        <label className="flex min-w-[180px] flex-1 flex-col gap-1"><span className="text-xs font-semibold text-slate-500">Search</span>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Project or campaign name" className="rounded border border-slate-300 px-2 py-1" /></label>
        {(from || to || builder || search) && (
          <button type="button" onClick={() => { setFrom(''); setTo(''); setBuilder(''); setSearch(''); }} className="pb-1 text-sm font-semibold text-teal-700 hover:underline">Clear</button>
        )}
      </div>

      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map(([label, value, sub]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-xs font-semibold text-slate-500">{label}</p>
            <p className="mt-1 text-xl font-bold text-slate-950">{value}</p>
            {sub && <p className="text-xs text-slate-500">{sub}</p>}
          </div>
        ))}
      </div>

      {!rows ? <p className="text-sm text-slate-500">Loading…</p>
        : shown.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">No campaigns{from || to || builder || search ? ' for this filter' : ' yet'}.</p>
        : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Builder</th>
                  <th className="px-3 py-2">Project</th>
                  <th className="px-3 py-2">Campaign</th>
                  <th className="px-3 py-2 text-right">Amount spent</th>
                  <th className="px-3 py-2 text-right">Leads</th>
                  <th className="px-3 py-2 text-right">Site visits / demos</th>
                  <th className="px-3 py-2 text-right">Booked / signed up</th>
                  <th className="px-3 py-2 text-right">Success ratio</th>
                  <th className="px-3 py-2 text-right">Cost / lead</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="px-3 py-2 font-semibold text-slate-900">{r.builder || '—'}</td>
                    <td className="px-3 py-2 text-slate-800">{r.project || '—'}</td>
                    <td className="max-w-[280px] px-3 py-2">
                      <p className="text-slate-800">{r.campaign}</p>
                      <p className="text-xs text-slate-500">
                        {r.kind === 'homefeet' ? `HomeFeet ad${r.status ? ` · ${r.status.replace('_', ' ')}` : ''}` : r.kind === 'portal' ? `Builders for HomeFeet${r.status ? ` · ${r.status}` : ''}` : 'From leads sheet'}
                        {r.startDate && ` · ${day(r.startDate)}${r.endDate && day(r.endDate) !== day(r.startDate) ? ` – ${day(r.endDate)}` : ''}`}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {r.kind === 'sheet' ? <SpendInput row={r} onSaved={load} /> : (
                        <>
                          <p className="font-semibold text-slate-900">{rs(r.spent)}</p>
                          {r.paid !== null && <p className="text-xs text-slate-500">paid {rs(r.paid)}</p>}
                        </>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">{r.leads}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-800">{r.visits}{r.kind === 'portal' && <p className="text-[11px] font-normal text-slate-500">demos</p>}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-800">{r.won}{r.kind === 'portal' && <p className="text-[11px] font-normal text-slate-500">signed up</p>}</td>
                    <td className={`px-3 py-2 text-right font-bold tabular-nums ${ratioCls(r.successRatio, r.leads)}`}>{r.leads ? `${r.successRatio}%` : '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-800">{rs(r.costPerLead)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                <tr>
                  <td className="px-3 py-2" colSpan={3}>Total ({shown.length} campaign{shown.length === 1 ? '' : 's'})</td>
                  <td className="px-3 py-2 text-right tabular-nums">{rs(totals.spent)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{totals.leads}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{totals.visits}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{totals.won}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{totals.successRatio}%</td>
                  <td className="px-3 py-2 text-right tabular-nums">{rs(totals.costPerLead)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      <p className="text-xs text-slate-500">
        <b>Success ratio</b> = leads that reached a site visit (stage Site Visit, Negotiation or Won, or a visit date set) ÷ leads generated. <b>Booked</b> = stage Won. For HomeFeet's own builder campaigns (Facebook ad: …) the columns show demos booked and builders who signed up; success ratio = signed up ÷ leads.
        HomeFeet ads show the amount Meta / Google actually spent. For campaigns from a leads sheet HomeFeet does not know the spend: type it in and press Enter.
      </p>
    </div>
  );
};

export default AdminCampaignReport;
