// Pay / charge for a self-made creative download (Banner & Brochure Maker and
// AD Video Maker). The server decides how each download is settled:
//   free     — one per plan period for an active Social Media Marketing plan
//   balance  — charged to the builder's HomeFeet balance (like WhatsApp)
//   razorpay — builders with no plan pay upfront
// Making & previewing is free; this only runs when the builder downloads.
import { API_BASE } from './api';
import { RAZORPAY_CHECKOUT_URL, razorpayConfig } from '../config/razorpay.config';

declare global { interface Window { Razorpay?: any } }

export type CreativeKind = 'banner' | 'brochure' | 'video' | 'interior' | 'walkthrough' | 'match' | 'aibg';
export type CreativePlan = { mode: 'free' | 'balance' | 'razorpay'; price: number; freeRemaining: boolean };
export type CreativePrices = { banner: number; brochure: number; video: number; interior: number; walkthrough: number; match?: number; aibg?: number; currency?: string };

const api = async (path: string, method = 'GET', body?: object) => {
  const token = localStorage.getItem('token');
  const res = await fetch(`${API_BASE}/ads${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || (res.status === 404 ? 'Not available yet.' : `HTTP ${res.status}`));
  return data;
};

export const fetchCreativePrices = (): Promise<CreativePrices> => api('/creative/prices');
export const fetchCreativePlan = (kind: CreativeKind): Promise<CreativePlan> => api('/creative/plan', 'POST', { kind });

const loadRazorpay = () => new Promise<void>((resolve, reject) => {
  if (window.Razorpay) return resolve();
  const s = document.createElement('script');
  s.src = RAZORPAY_CHECKOUT_URL;
  s.onload = () => resolve();
  s.onerror = () => reject(new Error('Could not load the payment window'));
  document.body.appendChild(s);
});

const payRazorpay = (kind: CreativeKind, label: string): Promise<boolean> => new Promise(async (resolve, reject) => {
  try {
    await loadRazorpay();
    const order = await api('/creative/order', 'POST', { kind });
    if (!window.Razorpay) throw new Error('Payment window is not available');
    const checkout = new window.Razorpay({
      key: order.keyId || razorpayConfig.keyId,
      amount: order.order.amount,
      currency: order.order.currency || 'INR',
      name: razorpayConfig.businessName,
      description: label,
      image: `${window.location.origin}${razorpayConfig.logoPath}`,
      order_id: order.order.id,
      prefill: {
        name: localStorage.getItem('name') || '',
        email: localStorage.getItem('email') || '',
        contact: localStorage.getItem('phone') ? `+91${localStorage.getItem('phone')}` : ''
      },
      notes: { purpose: 'creative_download', kind, address: razorpayConfig.notesAddress },
      theme: { color: razorpayConfig.themeColor },
      handler: async (response: any) => {
        try { await api('/creative/claim', 'POST', { kind, ...response }); resolve(true); } catch (e) { reject(e); }
      },
      modal: { ondismiss: () => resolve(false) }
    });
    checkout.open();
  } catch (e) { reject(e); }
});

const KIND_LABEL: Record<CreativeKind, string> = { banner: 'Banner', brochure: 'Brochure PDF', video: 'Promo video', interior: 'Interior design', walkthrough: 'Walkthrough video', match: 'AI reference match', aibg: 'AI banner background' };

// Like payRazorpay but resolves with the raw payment response (the server-side
// generation route verifies + records it), instead of claiming here.
const payRazorpayCapture = (kind: CreativeKind, label: string): Promise<any> => new Promise(async (resolve, reject) => {
  try {
    await loadRazorpay();
    const order = await api('/creative/order', 'POST', { kind });
    if (!window.Razorpay) throw new Error('Payment window is not available');
    const checkout = new window.Razorpay({
      key: order.keyId || razorpayConfig.keyId,
      amount: order.order.amount,
      currency: order.order.currency || 'INR',
      name: razorpayConfig.businessName,
      description: label,
      image: `${window.location.origin}${razorpayConfig.logoPath}`,
      order_id: order.order.id,
      prefill: {
        name: localStorage.getItem('name') || '', email: localStorage.getItem('email') || '',
        contact: localStorage.getItem('phone') ? `+91${localStorage.getItem('phone')}` : ''
      },
      notes: { purpose: 'creative_generate', kind, address: razorpayConfig.notesAddress },
      theme: { color: razorpayConfig.themeColor },
      handler: (response: any) => resolve(response),
      modal: { ondismiss: () => resolve(null) }
    });
    checkout.open();
  } catch (e) { reject(e); }
});

// For server-side AI generation (interior / walkthrough): settle entitlement and
// return form fields to attach to the generate request. The backend consumes the
// free/balance use (or verifies the razorpay payment) alongside generation.
export const payForGeneration = async (
  kind: CreativeKind,
  opts: { confirmBalance?: (price: number) => boolean | Promise<boolean>; onNote?: (msg: string) => void } = {}
): Promise<{ ok: boolean; fields: Record<string, string>; mode?: CreativePlan['mode'] }> => {
  const info = await fetchCreativePlan(kind);
  if (info.mode === 'free') { opts.onNote?.('Using your free one for this plan period.'); return { ok: true, fields: {}, mode: 'free' }; }
  if (info.mode === 'balance') {
    const ok = opts.confirmBalance
      ? await opts.confirmBalance(info.price)
      : window.confirm(`₹${info.price} will be charged to your HomeFeet balance for this ${KIND_LABEL[kind].toLowerCase()}. Continue?`);
    if (!ok) return { ok: false, fields: {} };
    return { ok: true, fields: { confirmBalance: '1' }, mode: 'balance' };
  }
  const resp = await payRazorpayCapture(kind, KIND_LABEL[kind]);
  if (!resp) return { ok: false, fields: {} };
  opts.onNote?.('Payment received.');
  return { ok: true, fields: { razorpay_order_id: resp.razorpay_order_id, razorpay_payment_id: resp.razorpay_payment_id, razorpay_signature: resp.razorpay_signature }, mode: 'razorpay' };
};

// Settle one download. Returns true if the builder may download now, false if
// they cancelled. `confirmBalance` lets the UI confirm a balance charge (defaults
// to window.confirm); `onNote` reports what happened.
export const authorizeCreativeDownload = async (
  kind: CreativeKind,
  opts: { confirmBalance?: (price: number) => boolean | Promise<boolean>; onNote?: (msg: string) => void } = {}
): Promise<boolean> => {
  const info = await fetchCreativePlan(kind);
  const label = `${KIND_LABEL[kind]} download`;
  if (info.mode === 'free') {
    await api('/creative/claim', 'POST', { kind });
    opts.onNote?.('Used your free download for this plan period.');
    return true;
  }
  if (info.mode === 'balance') {
    const ok = opts.confirmBalance
      ? await opts.confirmBalance(info.price)
      : window.confirm(`₹${info.price} will be charged to your HomeFeet balance for this ${KIND_LABEL[kind].toLowerCase()} download. Continue?`);
    if (!ok) return false;
    await api('/creative/claim', 'POST', { kind });
    opts.onNote?.(`₹${info.price} added to your HomeFeet balance (see Billing).`);
    return true;
  }
  const paid = await payRazorpay(kind, label);
  if (paid) opts.onNote?.('Payment received.');
  return paid;
};

export const creativePriceLabel = (plan: CreativePlan | null, prices: CreativePrices | null, kind: CreativeKind): string => {
  if (!plan) return '';
  if (plan.mode === 'free') return 'Free with your plan';
  const amount = prices ? prices[kind] : plan.price;
  if (plan.mode === 'balance') return `₹${amount} to your HomeFeet balance`;
  return `Pay ₹${amount}`;
};
