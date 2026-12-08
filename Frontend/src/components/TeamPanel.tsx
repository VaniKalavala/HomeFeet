import React, { useEffect, useState } from 'react';
import { Pencil, Trash2, UserPlus, Users } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { ROLE_SHORT } from './MarketingLeadsPanel';

// Dashboard > Team: the builder (or a team Admin) adds employees with a role.
// They log in with their own mobile number (OTP) and see the leads assigned
// to them. Admin / Sales Manager also see the team's work.

type Member = {
  id: string; name: string; phone: string; role: string; roleLabel: string; projectIds: string[];
  joined: boolean; lastSeenAt?: string | null; createdAt?: string;
};
type Stat = { total: number; due: number; byStage: Record<string, number> };
type TeamData = {
  workspace: { canManageTeam: boolean; memberId: string; role: string };
  builder: { id: string; name: string; phone: string };
  members: Member[];
  projects: { id: string; name: string; locality: string }[];
  stats: Record<string, Stat>;
  roles: { value: string; label: string }[];
  settings?: { roundRobin: boolean; roundRobinSince?: string; autoHandover: boolean };
};

const ROLE_HELP: Record<string, string> = {
  admin: 'Everything the builder can do: team, assigning, all leads.',
  sales_manager: 'Sees all leads, assigns them, follows up the team.',
  telecaller: 'Only leads assigned to them. Calls, notes, follow-ups; can move a lead up to Site Visit or Not Interested.',
  site_executive: 'Only leads assigned to them. Site visits; can move a lead to Negotiation or Not Interested.'
};

const call = async (path: string, method = 'GET', body?: object) => {
  const token = localStorage.getItem('token');
  const res = await fetch(`${API_BASE}${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
};

const emptyForm = { name: '', phone: '', role: 'telecaller', projectIds: [] as string[] };

const TeamPanel: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const [data, setData] = useState<TeamData | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try { setData(await call('/my-team')); setError(''); } catch (err) { setError((err as Error).message); }
  };
  useEffect(() => { load(); }, []);

  const save = async () => {
    setBusy(true);
    try {
      if (editingId) await call(`/my-team/${editingId}`, 'PATCH', { name: form.name, role: form.role, projectIds: form.projectIds });
      else await call('/my-team', 'POST', form);
      setForm(emptyForm); setEditingId(''); setShowForm(false);
      await load(); onChanged?.();
    } catch (err) { alert((err as Error).message); } finally { setBusy(false); }
  };
  const remove = async (m: Member) => {
    if (!window.confirm(`Remove ${m.name} from your team? Their leads become "Not assigned" and they can no longer see your leads.`)) return;
    setBusy(true);
    try { await call(`/my-team/${m.id}`, 'DELETE'); await load(); onChanged?.(); } catch (err) { alert((err as Error).message); } finally { setBusy(false); }
  };

  const setSetting = async (key: 'roundRobin' | 'autoHandover', on: boolean) => {
    setBusy(true);
    try { await call('/my-team-settings', 'PATCH', { [key]: on }); await load(); } catch (err) { alert((err as Error).message); } finally { setBusy(false); }
  };

  if (error) return <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading team…</p>;
  const canManage = data.workspace.canManageTeam;
  const projectName = (id: string) => data.projects.find((p) => p.id === id)?.name || 'Project';
  const statRow = (key: string) => data.stats[key] || { total: 0, due: 0, byStage: {} };
  const rows: { key: string; name: string; role: string; member?: Member }[] = [
    { key: 'owner', name: data.builder.name, role: 'owner' },
    ...data.members.map((m) => ({ key: m.id, name: m.name, role: m.role, member: m })),
    { key: '', name: 'Not assigned', role: '' }
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black text-slate-950"><Users className="h-6 w-6 text-teal-600" /> Team</h1>
          <p className="mt-1 text-sm text-slate-600">
            Add your employees. They log in at homefeet.in with <b>their own mobile number</b> (OTP) and work the leads you assign them.
            No team? You keep doing everything yourself, nothing changes.
          </p>
        </div>
        {canManage && !showForm && (
          <button type="button" onClick={() => { setForm(emptyForm); setEditingId(''); setShowForm(true); }}
            className="ml-auto flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-bold text-white hover:bg-teal-700">
            <UserPlus className="h-4 w-4" /> Add member
          </button>
        )}
      </div>

      {showForm && (
        <div className="rounded-xl border border-teal-200 bg-white p-4 shadow-sm">
          <p className="mb-3 font-bold text-slate-900">{editingId ? 'Edit member' : 'Add a team member'}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm">
              <span className="mb-1 block font-semibold text-slate-700">Name</span>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="e.g. Ravi Kumar" />
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-semibold text-slate-700">Mobile number (their login)</span>
              <input value={form.phone} disabled={Boolean(editingId)} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                inputMode="numeric" className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100" placeholder="10-digit mobile" />
            </label>
            <label className="text-sm">
              <span className="mb-1 block font-semibold text-slate-700">Role</span>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2">
                {data.roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </label>
          </div>
          <p className="mt-1 text-xs text-slate-500">{ROLE_HELP[form.role]}</p>
          {data.projects.length > 1 && (
            <div className="mt-3 text-sm">
              <p className="mb-1 font-semibold text-slate-700">Projects <span className="font-normal text-slate-500">(none ticked = all projects)</span></p>
              <div className="flex flex-wrap gap-3">
                {data.projects.map((p) => (
                  <label key={p.id} className="flex items-center gap-1.5">
                    <input type="checkbox" checked={form.projectIds.includes(p.id)}
                      onChange={(e) => setForm({ ...form, projectIds: e.target.checked ? [...form.projectIds, p.id] : form.projectIds.filter((x) => x !== p.id) })} />
                    {p.name}{p.locality ? <span className="text-slate-400">· {p.locality}</span> : null}
                  </label>
                ))}
              </div>
            </div>
          )}
          <div className="mt-4 flex gap-2">
            <button type="button" disabled={busy || !form.name.trim() || (!editingId && form.phone.length !== 10)} onClick={save}
              className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {busy ? 'Saving…' : editingId ? 'Save' : 'Add member'}
            </button>
            <button type="button" onClick={() => { setShowForm(false); setEditingId(''); }} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold">Cancel</button>
          </div>
        </div>
      )}

      {data.settings && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
          <p className="mb-2 font-bold text-slate-900">Automatic work sharing</p>
          <label className="flex items-start gap-2 py-1">
            <input type="checkbox" className="mt-1" disabled={!canManage || busy} checked={data.settings.roundRobin} onChange={(e) => setSetting('roundRobin', e.target.checked)} />
            <span>
              <b>Share new leads among telecallers (round-robin)</b>
              <span className="block text-xs text-slate-500">
                Each new Marketing Lead goes to the next telecaller of that project, in turn. Without a telecaller it stays "Not assigned".
                {data.settings.roundRobin && data.settings.roundRobinSince ? ` For leads from ${new Date(data.settings.roundRobinSince).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} on.` : ''}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 py-1">
            <input type="checkbox" className="mt-1" disabled={!canManage || busy} checked={data.settings.autoHandover} onChange={(e) => setSetting('autoHandover', e.target.checked)} />
            <span>
              <b>Send Site Visit leads to the Site Executive</b>
              <span className="block text-xs text-slate-500">
                When a lead is moved to Site Visit, it goes to the project's Site Executive (in turn if there are several).
                The telecaller can still see it, read-only.
              </span>
            </span>
          </label>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              {['Person', 'Role', 'Projects', 'Leads', 'Follow-ups due', 'Contacted', 'Site Visit', 'Negotiation', 'Deal Closed', ''].map((h) => (
                <th key={h} className="px-3 py-2 font-semibold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const st = statRow(r.key);
              const m = r.member;
              return (
                <tr key={r.key || 'none'} className="border-t border-slate-100">
                  <td className="px-3 py-2">
                    <p className="font-bold text-slate-900">{r.name}</p>
                    {m && <p className="text-xs text-slate-500">{m.phone} · {m.joined ? <span className="text-green-700">logged in{m.lastSeenAt ? ` ${new Date(m.lastSeenAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}` : ''}</span> : <span className="text-amber-700">not logged in yet</span>}</p>}
                  </td>
                  <td className="px-3 py-2">{r.role ? ROLE_SHORT[r.role] : '–'}</td>
                  <td className="px-3 py-2 text-xs">{m ? (m.projectIds.length ? m.projectIds.map(projectName).join(', ') : 'All') : r.role === 'owner' ? 'All' : '–'}</td>
                  <td className="px-3 py-2 font-bold">{st.total}</td>
                  <td className={`px-3 py-2 ${st.due ? 'font-bold text-amber-700' : ''}`}>{st.due}</td>
                  <td className="px-3 py-2">{st.byStage.contacted || 0}</td>
                  <td className="px-3 py-2">{st.byStage.site_visit || 0}</td>
                  <td className="px-3 py-2">{st.byStage.negotiation || 0}</td>
                  <td className="px-3 py-2 font-semibold text-green-700">{st.byStage.won || 0}</td>
                  <td className="px-3 py-2">
                    {m && canManage && m.id !== data.workspace.memberId && (
                      <div className="flex gap-2">
                        <button type="button" title="Edit" disabled={busy}
                          onClick={() => { setForm({ name: m.name, phone: m.phone, role: m.role, projectIds: m.projectIds }); setEditingId(m.id); setShowForm(true); }}
                          className="text-slate-500 hover:text-teal-700"><Pencil className="h-4 w-4" /></button>
                        <button type="button" title="Remove" disabled={busy} onClick={() => remove(m)} className="text-slate-500 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        Counts cover Marketing Leads and Direct Leads. Assign leads from the Marketing Leads / Direct Leads tabs: the person dropdown on each lead, or tick several and "Assign to…".
      </p>
    </div>
  );
};

export default TeamPanel;
