// AI Calling analytics (charts) and "Improve the AI" suggestions for the
// builder's AI Calling tab. Charts are plain SVG/HTML: one hue for single
// series, blue (connected) + orange (not reached) for the one two-series
// chart, with a legend, direct labels, hover details and a table view.
import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Lightbulb, RefreshCw, Table2, BarChart3 } from 'lucide-react';
import { API_BASE } from '../lib/api';

interface Analytics {
  days: number;
  totals: { calls: number; connected: number; connectRate: number; positive: number; positiveRate: number; siteVisits: number; visitRate: number; wantsHuman: number; avgTalkSec: number; minutes: number; leadsCalled: number; leadsReached: number };
  daily: { date: string; connected: number; notConnected: number }[];
  funnel: { label: string; value: number }[];
  outcomes: { key: string; label: string; calls: number }[];
  byHour: { hour: number; calls: number; connected: number; rate: number }[];
  byLanguage: { language: string; calls: number; connected: number; positive: number; siteVisits: number; positiveRate: number }[];
  byLength: { label: string; calls: number; positive: number; positiveRate: number }[];
  byAttempt: { attempt: string; calls: number; connected: number; rate: number }[];
  notReached: { no_answer: number; busy: number; failed: number };
  topics: { key: string; label: string; calls: number; share: number; wantsHuman: number; positiveRate: number; tip: string }[];
  objections: { key: string; label: string; calls: number; script: string }[];
  suggestions: { level: 'fix' | 'improve' | 'good'; title: string; detail: string; script?: string }[];
  checklist: { title: string; detail: string }[];
}

const C1 = '#257de0'; // series 1: connected / main measure
const C2 = '#f47230'; // series 2: not reached
const hour12 = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;
const dayLabel = (iso: string) => new Date(`${iso}T12:00:00+05:30`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
const mmss = (s: number) => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;

const useAnalytics = (days: number) => {
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/my-ai-calling/analytics?days=${days}`, { headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` } });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not load analytics');
      setData(d); setError('');
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [days]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, loading, reload: load };
};

// ---------- building blocks ----------
const Card: React.FC<{ title: string; subtitle?: string; table?: { head: string[]; rows: (string | number)[][] }; children: React.ReactNode; className?: string }> = ({ title, subtitle, table, children, className = '' }) => {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className={`rounded-xl border border-slate-200 bg-white p-4 ${className}`}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
        </div>
        {table && (
          <button type="button" onClick={() => setAsTable(!asTable)} className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100" aria-pressed={asTable}>
            {asTable ? <><BarChart3 className="h-3.5 w-3.5" /> Chart</> : <><Table2 className="h-3.5 w-3.5" /> Table</>}
          </button>
        )}
      </div>
      {asTable && table ? (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-white text-slate-500"><tr>{table.head.map((h) => <th key={h} className="py-1 pr-3 font-semibold">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">{table.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j} className="py-1 pr-3">{v}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : children}
    </section>
  );
};

// Horizontal bars, one hue, value labelled at the end.
const HBars: React.FC<{ rows: { label: string; value: number; text?: string; note?: string }[]; max?: number }> = ({ rows, max }) => {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label} title={`${r.label}: ${r.text ?? r.value}${r.note ? ` · ${r.note}` : ''}`}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-700">{r.label}</span>
            <span className="shrink-0 font-bold text-slate-900">{r.text ?? r.value}{r.note && <span className="ml-1 font-normal text-slate-500">{r.note}</span>}</span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-slate-100">
            <div className="h-2.5 rounded-full" style={{ width: `${r.value > 0 ? Math.max(2, (r.value / top) * 100) : 0}%`, background: C1 }} />
          </div>
        </li>
      ))}
    </ul>
  );
};

// Stacked daily bars: connected (blue) + not reached (orange), 2px gap, hover tooltip.
const DailyChart: React.FC<{ daily: Analytics['daily'] }> = ({ daily }) => {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...daily.map((d) => d.connected + d.notConnected));
  const H = 140;
  const step = daily.length > 45 ? 7 : daily.length > 14 ? 5 : 1;
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-4 text-xs text-slate-600">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C1 }} /> Picked up</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: C2 }} /> Not reached</span>
        <span className="ml-auto text-slate-400">most in a day: {max}</span>
      </div>
      <div className="relative">
        <div className="flex items-end gap-[2px] border-b border-slate-200" style={{ height: H }} onMouseLeave={() => setHover(null)}>
          {daily.map((d, i) => {
            const t = d.connected + d.notConnected;
            const hc = (d.connected / max) * H;
            const hn = (d.notConnected / max) * H;
            return (
              <button key={d.date} type="button" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)}
                aria-label={`${dayLabel(d.date)}: ${d.connected} picked up, ${d.notConnected} not reached`}
                className={`flex h-full min-w-0 flex-1 flex-col justify-end ${hover === i ? 'bg-slate-50' : ''}`}>
                {t > 0 && <>
                  {d.notConnected > 0 && <span className="block w-full rounded-t-[4px]" style={{ height: hn, background: C2, marginBottom: d.connected > 0 ? 2 : 0 }} />}
                  {d.connected > 0 && <span className={`block w-full ${d.notConnected > 0 ? '' : 'rounded-t-[4px]'}`} style={{ height: hc, background: C1 }} />}
                </>}
              </button>
            );
          })}
        </div>
        {hover !== null && (
          <div className="pointer-events-none absolute -top-2 z-10 -translate-y-full rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-white shadow-lg"
            style={{ left: `clamp(0px, calc(${((hover + 0.5) / daily.length) * 100}% - 60px), calc(100% - 130px))` }}>
            <p className="font-bold">{dayLabel(daily[hover].date)}</p>
            <p>{daily[hover].connected} picked up · {daily[hover].notConnected} not reached</p>
          </div>
        )}
        <div className="mt-1 flex gap-[2px] text-[10px] text-slate-400">
          {daily.map((d, i) => <span key={d.date} className="min-w-0 flex-1 truncate text-center">{(daily.length - 1 - i) % step === 0 ? dayLabel(d.date).split(' ')[0] : ''}</span>)}
        </div>
      </div>
    </div>
  );
};

// Pick-up rate by hour: one hue, bar height = %, faded when there are few calls.
const HourChart: React.FC<{ byHour: Analytics['byHour'] }> = ({ byHour }) => {
  const [hover, setHover] = useState<number | null>(null);
  const H = 120;
  const best = byHour.filter((h) => h.calls >= 3).sort((a, b) => b.rate - a.rate)[0];
  return (
    <div>
      <div className="relative">
        <div className="flex items-end gap-[2px] border-b border-slate-200" style={{ height: H }} onMouseLeave={() => setHover(null)}>
          {byHour.map((h, i) => (
            <button key={h.hour} type="button" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)}
              aria-label={`${hour12(h.hour)}: ${h.connected} of ${h.calls} picked up`}
              className={`relative flex h-full min-w-0 flex-1 flex-col items-center justify-end ${hover === i ? 'bg-slate-50' : ''}`}>
              {h.calls > 0 && <>
                <span className="mb-0.5 text-[10px] font-semibold text-slate-600">{h.rate}%</span>
                <span className="block w-full rounded-t-[4px]" style={{ height: Math.max(2, (h.rate / 100) * (H - 16)), background: C1, opacity: h.calls < 3 ? 0.45 : 1 }} />
              </>}
            </button>
          ))}
        </div>
        {hover !== null && byHour[hover] && (
          <div className="pointer-events-none absolute -top-2 z-10 -translate-y-full rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-white shadow-lg"
            style={{ left: `clamp(0px, calc(${((hover + 0.5) / byHour.length) * 100}% - 60px), calc(100% - 130px))` }}>
            <p className="font-bold">{hour12(byHour[hover].hour)} – {hour12(byHour[hover].hour + 1)}</p>
            <p>{byHour[hover].connected} of {byHour[hover].calls} calls picked up</p>
          </div>
        )}
        <div className="mt-1 flex gap-[2px] text-[10px] text-slate-400">
          {byHour.map((h) => <span key={h.hour} className="min-w-0 flex-1 text-center">{h.hour % 2 === 1 ? hour12(h.hour).replace(' ', '') : ''}</span>)}
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {best ? <>Best time so far: <b className="text-slate-800">{hour12(best.hour)}</b> ({best.rate}% picked up). </> : null}
        Faded bars have fewer than 3 calls.
      </p>
    </div>
  );
};

const Tile: React.FC<{ label: string; value: string | number; sub?: string }> = ({ label, value, sub }) => (
  <div className="rounded-xl border border-slate-200 bg-white p-3">
    <p className="text-xs font-semibold text-slate-500">{label}</p>
    <p className="text-2xl font-black text-slate-900">{value}</p>
    {sub && <p className="text-xs text-slate-500">{sub}</p>}
  </div>
);

const PeriodPicker: React.FC<{ days: number; setDays: (d: number) => void; loading: boolean; reload: () => void }> = ({ days, setDays, loading, reload }) => (
  <div className="flex flex-wrap items-center gap-2">
    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-semibold">
      {[7, 30, 90].map((d) => (
        <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d}
          className={`rounded-md px-3 py-1.5 ${days === d ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
          Last {d} days
        </button>
      ))}
    </div>
    <button type="button" onClick={reload} disabled={loading} className="flex items-center gap-1 text-xs font-semibold text-violet-700 hover:underline disabled:opacity-50">
      <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
    </button>
  </div>
);

// ---------- Analytics tab ----------
export const AiCallingAnalytics: React.FC = () => {
  const [days, setDays] = useState(30);
  const { data, error, loading, reload } = useAnalytics(days);
  if (error) return <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>;
  if (!data) return <div className="flex h-40 items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-violet-600" /></div>;
  const t = data.totals;
  const funnelRows = data.funnel.map((f, i) => ({
    label: f.label, value: f.value,
    note: i === 0 ? '' : `${data.funnel[i - 1].value ? Math.round((f.value / data.funnel[i - 1].value) * 100) : 0}% of previous`
  }));
  return (
    <div className="space-y-4">
      <PeriodPicker days={days} setDays={setDays} loading={loading} reload={reload} />
      {t.calls === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">No AI calls in the last {days} days yet. Charts appear after the first calls.</p>
      ) : (<>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Tile label="Calls made" value={t.calls} sub={`${t.leadsCalled} leads`} />
          <Tile label="Picked up" value={`${t.connectRate}%`} sub={`${t.connected} calls`} />
          <Tile label="Interested or call back" value={`${t.positiveRate}%`} sub={`${t.positive} of picked-up`} />
          <Tile label="Site visits booked" value={t.siteVisits} sub={`${t.visitRate}% of picked-up`} />
          <Tile label="Average talk time" value={mmss(t.avgTalkSec)} sub="answered calls" />
          <Tile label="Minutes used" value={t.minutes} sub={`last ${days} days`} />
        </div>

        <Card title="Calls per day" subtitle="Picked up vs not reached (no answer, busy, failed)"
          table={{ head: ['Date', 'Picked up', 'Not reached'], rows: data.daily.filter((d) => d.connected + d.notConnected).map((d) => [dayLabel(d.date), d.connected, d.notConnected]) }}>
          <DailyChart daily={data.daily} />
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="From call to site visit" subtitle="How many leads reach each step"
            table={{ head: ['Step', 'Leads'], rows: data.funnel.map((f) => [f.label, f.value]) }}>
            <HBars rows={funnelRows} />
          </Card>
          <Card title="What customers said" subtitle="Result of the answered calls"
            table={{ head: ['Result', 'Calls'], rows: data.outcomes.map((o) => [o.label, o.calls]) }}>
            <HBars rows={data.outcomes.map((o) => ({ label: o.label, value: o.calls, note: t.connected ? `${Math.round((o.calls / t.connected) * 100)}%` : '' }))} />
          </Card>
          <Card title="Best time to call" subtitle="Pick-up rate by hour (IST)"
            table={{ head: ['Hour', 'Calls', 'Picked up', 'Rate'], rows: data.byHour.filter((h) => h.calls).map((h) => [hour12(h.hour), h.calls, h.connected, `${h.rate}%`]) }}>
            <HourChart byHour={data.byHour} />
          </Card>
          <Card title="What customers talk about" subtitle="Share of answered calls that mention each topic"
            table={{ head: ['Topic', 'Calls', 'Share', 'Wanted a person'], rows: data.topics.map((x) => [x.label, x.calls, `${x.share}%`, x.wantsHuman]) }}>
            <HBars max={100} rows={data.topics.filter((x) => x.calls > 0).slice(0, 7).map((x) => ({ label: x.label, value: x.share, text: `${x.share}%`, note: `(${x.calls})` }))} />
            {data.topics.every((x) => x.calls === 0) && <p className="text-xs text-slate-500">Topics appear once calls have transcripts.</p>}
          </Card>
          <Card title="Call length and result" subtitle="Answered calls by length · how many turned positive"
            table={{ head: ['Length', 'Calls', 'Interested / visit', 'Rate'], rows: data.byLength.map((b) => [b.label, b.calls, b.positive, `${b.positiveRate}%`]) }}>
            <HBars rows={data.byLength.map((b) => ({ label: b.label, value: b.calls, note: b.calls ? `· ${b.positiveRate}% positive` : '' }))} />
          </Card>
          <Card title="By language" subtitle="Calls and how many turned positive"
            table={{ head: ['Language', 'Calls', 'Picked up', 'Positive', 'Site visits'], rows: data.byLanguage.map((l) => [l.language, l.calls, l.connected, `${l.positiveRate}%`, l.siteVisits]) }}>
            <HBars rows={data.byLanguage.map((l) => ({ label: l.language, value: l.calls, note: l.connected ? `· ${l.positiveRate}% positive · ${l.siteVisits} visits` : '· none picked up' }))} />
          </Card>
          <Card title="Retries" subtitle="Pick-up rate on the 1st, 2nd and 3rd try"
            table={{ head: ['Try', 'Calls', 'Picked up', 'Rate'], rows: data.byAttempt.map((a) => [a.attempt, a.calls, a.connected, `${a.rate}%`]) }}>
            <HBars max={100} rows={data.byAttempt.map((a) => ({ label: `${a.attempt} try`, value: a.rate, text: `${a.rate}%`, note: `(${a.connected}/${a.calls})` }))} />
          </Card>
          <Card title="Why calls did not connect" subtitle="Calls not picked up">
            <HBars rows={[
              { label: 'Not answered', value: data.notReached.no_answer },
              { label: 'Busy', value: data.notReached.busy },
              { label: 'Failed (switched off, DND, wrong number)', value: data.notReached.failed }
            ]} />
          </Card>
        </div>
      </>)}
    </div>
  );
};

// ---------- Improve the AI tab ----------
const LEVEL = {
  fix: { label: 'Fix first', icon: AlertTriangle, cls: 'border-red-200 bg-red-50', badge: 'bg-red-100 text-red-800' },
  improve: { label: 'Improve', icon: Lightbulb, cls: 'border-amber-200 bg-amber-50', badge: 'bg-amber-100 text-amber-800' },
  good: { label: 'Working well', icon: CheckCircle2, cls: 'border-green-200 bg-green-50', badge: 'bg-green-100 text-green-800' }
} as const;

export const AiCallingImprove: React.FC = () => {
  const [days, setDays] = useState(30);
  const { data, error, loading, reload } = useAnalytics(days);
  const topicTips = useMemo(() => (data?.topics || []).filter((x) => x.calls > 0).slice(0, 5), [data]);
  if (error) return <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>;
  if (!data) return <div className="flex h-40 items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-b-2 border-violet-600" /></div>;
  return (
    <div className="space-y-4">
      <PeriodPicker days={days} setDays={setDays} loading={loading} reload={reload} />
      <p className="text-sm text-slate-600">
        Suggestions from your last {days} days of AI calls ({data.totals.connected} answered). Give them to HomeFeet, or change the agent's script and project facts in the Sarvam dashboard.
      </p>

      <div className="space-y-3">
        {data.suggestions.map((s, i) => {
          const L = LEVEL[s.level];
          const Icon = L.icon;
          return (
            <div key={i} className={`rounded-xl border p-4 ${L.cls}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${L.badge}`}><Icon className="h-3.5 w-3.5" /> {L.label}</span>
                <p className="font-bold text-slate-900">{s.title}</p>
              </div>
              <p className="mt-1.5 text-sm text-slate-700">{s.detail}</p>
              {s.script && <p className="mt-2 rounded-lg bg-white/80 px-3 py-2 text-sm italic text-slate-800 ring-1 ring-slate-200">Say: {s.script}</p>}
            </div>
          );
        })}
      </div>

      {data.objections.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-bold text-slate-900">Why customers said no — and what the AI can say</h3>
          <div className="mt-3 space-y-3">
            {data.objections.map((o) => (
              <div key={o.key}>
                <p className="text-sm font-semibold text-slate-800">{o.label} <span className="font-normal text-slate-500">({o.calls} call{o.calls === 1 ? '' : 's'})</span></p>
                <p className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-sm italic text-slate-700">{o.script}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {topicTips.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-bold text-slate-900">Add these answers to the project facts</h3>
          <p className="text-xs text-slate-500">What customers ask most. When the AI has a clear answer, fewer customers ask for a person.</p>
          <ul className="mt-3 space-y-2">
            {topicTips.map((x) => (
              <li key={x.key} className="text-sm">
                <span className="font-semibold text-slate-800">{x.label}</span>
                <span className="text-slate-500"> · {x.share}% of calls{x.wantsHuman ? ` · ${x.wantsHuman} wanted a person` : ''}</span>
                <p className="text-slate-700">{x.tip}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-xl border border-violet-200 bg-violet-50/60 p-4">
        <h3 className="text-sm font-bold text-violet-900">Script checklist for a convincing AI call</h3>
        <ol className="mt-3 space-y-2">
          {data.checklist.map((c, i) => (
            <li key={c.title} className="flex gap-3 text-sm">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-violet-600 text-xs font-bold text-white">{i + 1}</span>
              <span><b className="text-slate-900">{c.title}.</b> <span className="text-slate-700">{c.detail}</span></span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
};
