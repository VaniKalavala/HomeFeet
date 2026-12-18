// Admin: Site Visits - each visit's IP address, city / region / country,
// the page, where the visitor came from, device and time.
import React, { useEffect, useState } from 'react';
import { Download, MapPin, RefreshCw, Search } from 'lucide-react';
import { API_BASE } from '../lib/api';

type Visit = {
  id: string; ip: string; city: string; region: string; country: string; located: boolean;
  path: string; source: string; referrer: string; device: string; userAgent: string; visitedAt: string;
  user: { name: string; phone: string; accountType: string; company: string } | null;
};
type CityRow = { city: string; region: string; country: string; visits: number; visitors: number };
type Data = { total: number; uniqueVisitors: number; cities: CityRow[]; visits: Visit[] };

const RANGES = [['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'All (180 days)']] as const;

const when = (d: string) => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const place = (r: { city: string; region: string; country: string }) => [r.city, r.region, r.country].filter(Boolean).join(', ');

const AdminSiteVisits: React.FC = () => {
  const [range, setRange] = useState<string>('7');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    setBusy(true);
    setError('');
    try {
      const params = new URLSearchParams({ range, q: query });
      const res = await fetch(`${API_BASE}/admin/site-visits?${params}`, { headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` } });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      setData(d);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load site visits');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => { load(); }, [range, query]); // eslint-disable-line react-hooks/exhaustive-deps

  const downloadCsv = () => {
    if (!data) return;
    const cell = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
    const rows = [['Date & time (IST)', 'IP address', 'City', 'Region', 'Country', 'Page', 'Came from', 'Referrer', 'Device', 'Logged-in user'],
      ...data.visits.map((v) => [when(v.visitedAt), v.ip, v.city, v.region, v.country, v.path, v.source, v.referrer, v.device, v.user ? [v.user.name, v.user.phone].filter(Boolean).join(' ') : ''])];
    const blob = new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `homefeet-site-visits-${range}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="mb-6 rounded-lg bg-white p-6 shadow-sm">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Site Visits</h2>
          <p className="text-sm text-slate-500">Each visit to homefeet.in (one per browser session) with the visitor's IP address and the city found from it. The city is approximate: mobile networks often show the operator's nearest big city. Kept for 180 days.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={load} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button type="button" onClick={downloadCsv} disabled={!data?.visits.length} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
            <Download className="h-4 w-4" /> Download CSV
          </button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {RANGES.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setRange(key)}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold ${range === key ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
            {label}
          </button>
        ))}
        <form onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }} className="ml-auto flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search IP, city, page, source"
              className="w-64 rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-sm focus:border-teal-500 focus:outline-none" />
          </div>
          <button type="submit" className="rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-900">Search</button>
        </form>
      </div>

      {error && <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {data && (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 p-3"><p className="text-xs font-bold uppercase text-slate-500">Visits</p><p className="text-2xl font-black text-slate-900">{data.total.toLocaleString('en-IN')}</p></div>
            <div className="rounded-lg border border-slate-200 p-3"><p className="text-xs font-bold uppercase text-slate-500">Unique visitors (IP)</p><p className="text-2xl font-black text-slate-900">{data.uniqueVisitors.toLocaleString('en-IN')}</p></div>
            <div className="rounded-lg border border-slate-200 p-3"><p className="text-xs font-bold uppercase text-slate-500">Top city</p><p className="truncate text-2xl font-black text-slate-900">{data.cities.find((c) => c.city)?.city || '-'}</p></div>
          </div>

          {data.cities.length > 0 && (
            <div className="mb-5">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-700"><MapPin className="h-4 w-4 text-teal-600" /> Visits by city</h3>
              <div className="flex flex-wrap gap-2">
                {data.cities.map((c) => (
                  <button key={place(c) || 'unknown'} type="button" onClick={() => { if (c.city) { setQ(c.city); setQuery(c.city); } }}
                    title={`${c.visitors} unique visitor(s)`}
                    className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-sm text-slate-700 hover:border-teal-400">
                    {place(c) || 'Location not found'} <span className="font-bold text-slate-900">{c.visits}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {data.visits.length === 0 ? (
            <p className="text-sm text-slate-500">No visits in this period{query ? ` matching "${query}"` : ''}.</p>
          ) : (
            <div className="max-h-[640px] overflow-auto pr-2">
              <p className="mb-2 text-xs text-slate-500">Showing the newest {data.visits.length} of {data.total} visits.</p>
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-3">Date &amp; time</th>
                    <th className="py-2 pr-3">IP address</th>
                    <th className="py-2 pr-3">City / location</th>
                    <th className="py-2 pr-3">Page</th>
                    <th className="py-2 pr-3">Came from</th>
                    <th className="py-2 pr-3">Device</th>
                    <th className="py-2 pr-3">User</th>
                  </tr>
                </thead>
                <tbody>
                  {data.visits.map((v) => (
                    <tr key={v.id} className="border-b border-slate-100 align-top">
                      <td className="whitespace-nowrap py-2 pr-3 text-slate-600">{when(v.visitedAt)}</td>
                      <td className="py-2 pr-3 font-mono text-xs text-slate-800">{v.ip || '-'}</td>
                      <td className="py-2 pr-3 text-slate-800">
                        {v.city ? <span className="font-semibold">{v.city}</span> : <span className="text-slate-400">{v.located ? 'Not found' : 'Finding…'}</span>}
                        {(v.region || v.country) && <span className="block text-xs text-slate-500">{[v.region, v.country].filter(Boolean).join(', ')}</span>}
                      </td>
                      <td className="max-w-[200px] truncate py-2 pr-3 text-slate-600" title={v.path}>{v.path}</td>
                      <td className="max-w-[180px] py-2 pr-3 text-slate-600">
                        {v.source || '-'}
                        {v.referrer && v.source !== 'Direct' && <span className="block truncate text-xs text-slate-400" title={v.referrer}>{v.referrer}</span>}
                      </td>
                      <td className="max-w-[180px] truncate py-2 pr-3 text-slate-600" title={v.userAgent}>{v.device}</td>
                      <td className="py-2 pr-3 text-slate-600">
                        {v.user ? (
                          <>
                            <span className="font-semibold text-slate-800">{v.user.company || v.user.name || 'User'}</span>
                            <span className="block text-xs text-slate-500">{[v.user.phone, v.user.accountType].filter(Boolean).join(' · ')}</span>
                          </>
                        ) : <span className="text-slate-400">Guest</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {!data && busy && <p className="text-sm text-slate-500">Loading site visits…</p>}
    </div>
  );
};

export default AdminSiteVisits;
