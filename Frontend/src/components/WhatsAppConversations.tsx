import React, { useEffect, useState } from 'react';
import { MessageCircle, RefreshCw } from 'lucide-react';
import { API_BASE } from '../lib/api';

// A project's WhatsApp conversations: one thread per customer (marketing
// lead) and the builder/owner's alerts and replies. Used in the Admin Panel
// and on the owner's Marketing Leads tab; `path` is the API path to load.
type ConvMessage = { direction: 'in' | 'out'; kind: string; text: string; at: string; status?: string; error?: string; name?: string; phone?: string };
type ConvThread = { leadId: string; name: string; phone: string; messages: ConvMessage[]; lastAt?: string; replies: number };

const CONV_KIND: Record<string, string> = {
  welcome: 'Welcome message',
  reminder: 'Follow-up reminder',
  reply_alert: 'Reply alert to builder',
  new_lead_alert: 'New lead alert to builder',
  reply: 'Reply',
  button: 'Tapped a button'
};
// Sent = Meta accepted it; delivered/read = reached the phone; failed = Meta
// accepted it but could not deliver (the reason follows).
const DELIVERY: Record<string, { text: string; cls: string }> = {
  sent: { text: '✓ sent', cls: 'text-slate-500' },
  delivered: { text: '✓✓ delivered', cls: 'text-green-700' },
  read: { text: '✓✓ read', cls: 'text-sky-700' },
  failed: { text: 'not delivered', cls: 'text-red-600' },
  skipped: { text: 'not sent', cls: 'text-amber-700' }
};

const convTime = (v?: string) =>
  v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : '';

// "Welcome message: …" texts already carry their label; don't repeat it.
const withLabel = (m: ConvMessage) => {
  const label = CONV_KIND[m.kind] || m.kind;
  return m.text.toLowerCase().startsWith(label.toLowerCase()) ? m.text : `${label}: ${m.text}`;
};

const ConvBubble: React.FC<{ m: ConvMessage; theirLabel: string }> = ({ m, theirLabel }) => {
  const mine = m.direction === 'out';
  const label = CONV_KIND[m.kind] || m.kind;
  // The header already names the kind, so drop a leading "Welcome message:"
  // (or "Welcome message (sent by admin):") from the text.
  const text = m.text.toLowerCase().startsWith(label.toLowerCase())
    ? m.text.slice(label.length).replace(/^\s*(\([^)]*\))?\s*:\s*/, '') || m.text
    : m.text;
  return (
    <div className="flex justify-start">
      <div className={`max-w-[85%] rounded-lg px-2.5 py-1.5 ${mine ? 'bg-teal-50 text-slate-800 ring-1 ring-teal-100' : 'bg-white text-slate-800 ring-1 ring-slate-200'}`}>
        <p className="text-[11px] font-semibold text-slate-500">
          {mine ? 'HomeFeet' : theirLabel} · {label} · {convTime(m.at)}
          {mine && m.status && (() => {
            // Meta's delivery report for this message.
            const st = DELIVERY[m.status] || { text: m.status, cls: 'text-red-600' };
            return <span className={st.cls}> · {st.text}{(m.status === 'failed' || !DELIVERY[m.status]) && m.error ? `: ${m.error}` : ''}</span>;
          })()}
        </p>
        <p className="whitespace-pre-wrap break-words">{text}</p>
      </div>
    </div>
  );
};

const WhatsAppConversations: React.FC<{ path: string; title?: string }> = ({ path, title }) => {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'customers' | 'builder'>('customers');
  const [data, setData] = useState<{ customers: ConvThread[]; builder: ConvMessage[] } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [openThread, setOpenThread] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || (res.status === 404 ? 'Not available yet (HTTP 404).' : `HTTP ${res.status}`));
      setData(body);
    } catch (err: any) {
      setError(err.message || 'Could not load conversations');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="text-xs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex items-center gap-1 text-sm font-bold text-slate-700">
          <MessageCircle className="h-4 w-4 text-green-600" /> {title || 'WhatsApp conversations'}
        </span>
        <button
          type="button"
          onClick={() => { const next = !open; setOpen(next); if (next) load(); }}
          className="font-semibold text-teal-700 hover:underline"
        >
          {open ? 'Hide' : 'Show customers & builder'}
        </button>
        {open && (
          <button type="button" disabled={loading} onClick={load} className="flex items-center gap-1 font-semibold text-teal-700 hover:underline disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        )}
      </div>

      {open && (
        <div className="mt-2 rounded-lg bg-white p-2 ring-1 ring-slate-200">
          <div className="mb-2 flex gap-2">
            {(['customers', 'builder'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`rounded-full px-3 py-1 font-semibold ${tab === t ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
              >
                {t === 'customers' ? `Customers (${data?.customers.length ?? 0})` : `Builder (${data?.builder.length ?? 0})`}
              </button>
            ))}
          </div>
          {error && <p className="font-semibold text-red-600">{error}</p>}
          {loading && !data && <p>Loading…</p>}

          {data && tab === 'customers' && (
            data.customers.length === 0 ? (
              <p className="text-slate-500">No WhatsApp messages with this project's customers yet. Welcome messages, reminders and customer replies appear here.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.customers.map((t) => {
                  const key = t.leadId || t.phone;
                  const isOpen = openThread === key;
                  const last = t.messages[t.messages.length - 1];
                  return (
                    <div key={key} className="py-1.5">
                      <button type="button" onClick={() => setOpenThread(isOpen ? '' : key)} className="flex w-full flex-wrap items-center gap-x-3 text-left">
                        <span className="font-bold text-slate-800">{t.name || 'Customer'}</span>
                        <span className="text-slate-500">{t.phone}</span>
                        {t.replies > 0 && <span className="rounded-full bg-green-100 px-2 py-0.5 font-bold text-green-800">{t.replies} repl{t.replies === 1 ? 'y' : 'ies'}</span>}
                        <span className="min-w-0 flex-1 truncate text-slate-500">{last ? withLabel(last) : ''}</span>
                        <span className="text-slate-400">{convTime(t.lastAt)}</span>
                      </button>
                      {isOpen && (
                        <div className="mt-1.5 space-y-1.5 rounded-lg bg-slate-50 p-2">
                          {t.messages.map((m, i) => <ConvBubble key={i} m={m} theirLabel={t.name || 'Customer'} />)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          )}

          {data && tab === 'builder' && (
            data.builder.length === 0 ? (
              <p className="text-slate-500">No WhatsApp messages with the builder yet. Reply alerts sent to the builder, and the builder's replies or button taps, appear here.</p>
            ) : (
              <div className="space-y-1.5 rounded-lg bg-slate-50 p-2">
                {data.builder.map((m, i) => <ConvBubble key={i} m={m} theirLabel={m.name || 'Builder/owner'} />)}
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
};

// One lead's WhatsApp chat, shown inside the lead's card.
export const LeadWhatsAppThread: React.FC<{ leadId: string; leadName?: string }> = ({ leadId, leadName }) => {
  const [messages, setMessages] = useState<ConvMessage[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE}/my-marketing-leads/lead/${leadId}/whatsapp`, { headers: { Authorization: `Bearer ${token}` } });
      const body = await res.json().catch(() => ({}));
      // 404: the lead changed since this page was opened (e.g. updated from the sheet).
      if (res.status === 404) throw new Error('This lead was updated since the page was opened. Refresh the page (F5) to see the chat.');
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setMessages(body.messages || []);
    } catch (err: any) {
      setError(err.message || 'Could not load WhatsApp messages');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [leadId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="mt-2 space-y-1.5 rounded-md bg-green-50/60 p-2 text-xs ring-1 ring-green-100">
      <div className="flex items-center gap-2">
        <span className="flex items-center gap-1 font-bold text-slate-700"><MessageCircle className="h-3.5 w-3.5 text-green-600" /> WhatsApp chat</span>
        <button type="button" disabled={loading} onClick={load} className="flex items-center gap-1 font-semibold text-teal-700 hover:underline disabled:opacity-50">
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>
      {error && <p className="font-semibold text-red-600">{error}</p>}
      {loading && !messages && <p>Loading…</p>}
      {messages && messages.length === 0 && (
        <p className="text-slate-500">No WhatsApp messages with this lead yet. The welcome message, reminders and their replies appear here.</p>
      )}
      {messages && messages.map((m, i) => <ConvBubble key={i} m={m} theirLabel={leadName || 'Customer'} />)}
    </div>
  );
};

export default WhatsAppConversations;
