import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Mail, MapPin, Phone, ShieldCheck, Users } from 'lucide-react';
import BrandName from './BrandName';
import { API_BASE } from '../lib/api';

// Where this visit came from, for the admin's Site Visits list.
const visitSource = () => {
  const q = new URLSearchParams(window.location.search);
  if (q.get('gclid') || q.get('gbraid') || q.get('wbraid')) return 'Google Ads';
  if (q.get('fbclid')) return 'Facebook / Instagram';
  const utm = q.get('utm_source');
  if (utm) return utm.slice(0, 60);
  try {
    const host = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : '';
    if (!host || host === window.location.hostname.replace(/^www\./, '')) return 'Direct';
    if (/google\./.test(host)) return 'Google search';
    if (/facebook\.|fb\.|instagram\./.test(host)) return 'Facebook / Instagram';
    if (/whatsapp/.test(host)) return 'WhatsApp';
    return host;
  } catch {
    return 'Direct';
  }
};

export default function Footer() {
  const [visitorCounts, setVisitorCounts] = useState({ dailyCount: 0, uniqueDailyCount: 0, totalCount: 0, uniqueTotalCount: 0 });

  useEffect(() => {
    let cancelled = false;

    const loadVisitorCounts = async () => {
      try {
        const hasTrackedThisSession = sessionStorage.getItem('homefeetVisitorTracked') === 'true';
        const token = localStorage.getItem('token');
        const response = await fetch(`${API_BASE}/visitors/${hasTrackedThisSession ? 'stats' : 'track'}`, hasTrackedThisSession ? { method: 'GET' } : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ path: window.location.pathname, source: visitSource(), referrer: document.referrer })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Unable to load visitor counts');
        if (!hasTrackedThisSession) sessionStorage.setItem('homefeetVisitorTracked', 'true');
        if (!cancelled) {
          setVisitorCounts({
            dailyCount: Number(data.dailyCount || 0),
            uniqueDailyCount: Number(data.uniqueDailyCount || 0),
            totalCount: Number(data.totalCount || 0),
            uniqueTotalCount: Number(data.uniqueTotalCount || 0)
          });
        }
      } catch (error) {
        console.error('Visitor count error:', error);
      }
    };

    loadVisitorCounts();
    return () => {
      cancelled = true;
    };
  }, []);

  const formatCount = (value: number) => value.toLocaleString('en-IN');

  return (
    <footer className="bg-slate-950 text-white">
      <div className="ld-container py-14">
        <div className="grid gap-10 lg:grid-cols-[1.3fr_0.7fr_0.6fr_0.8fr]">
          <div>
            <div className="flex items-center gap-1.5">
              <img src="/HomeFeet_logo.png" alt="HomeFeet" className="h-[3.6rem] w-[3.6rem] rounded-lg bg-white p-1" />
              <div>
                <p className="text-2xl font-black"><BrandName /></p>
                <p className="text-sm text-teal-200">Verified marketplace for apartments, commercial space & buyers</p>
              </div>
            </div>
            <p className="mt-5 max-w-xl text-sm leading-7 text-slate-300">
              A professional platform for owners, builders, and administrators to manage verified apartment sales and commercial space opportunities with moderated listings, trust signals, private contact reveal, and chat.
            </p>
            <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-teal-400/30 bg-teal-400/10 px-4 py-2 text-sm font-semibold text-teal-100">
              <ShieldCheck className="h-4 w-4" />
              Admin-reviewed marketplace
            </div>
            <div className="mt-4 flex flex-wrap gap-3 text-sm">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-slate-200">
                <Users className="h-4 w-4 text-teal-300" />
                Daily Visitors: <span className="font-bold text-white">{formatCount(visitorCounts.dailyCount)}</span>
              </div>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-slate-200">
                <Users className="h-4 w-4 text-teal-300" />
                Daily Unique Visitors: <span className="font-bold text-white">{formatCount(visitorCounts.uniqueDailyCount)}</span>
              </div>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-slate-200">
                <Users className="h-4 w-4 text-teal-300" />
                Total Visitors: <span className="font-bold text-white">{formatCount(visitorCounts.totalCount)}</span>
              </div>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-slate-200">
                <Users className="h-4 w-4 text-teal-300" />
                Total Unique Visitors: <span className="font-bold text-white">{formatCount(visitorCounts.uniqueTotalCount)}</span>
              </div>
            </div>
          </div>

          <div>
            <p className="mb-4 text-xs font-black uppercase tracking-wider text-teal-300">Explore</p>
            <div className="space-y-3.5 text-sm text-slate-300">
              <a className="block transition hover:translate-x-0.5 hover:text-white" href="/homes">Homes for Sale by Area</a>
              <a className="block transition hover:translate-x-0.5 hover:text-white" href="/homes/flats-for-sale-in-hyderabad">Flats for Sale in Hyderabad</a>
              <a className="block transition hover:translate-x-0.5 hover:text-white" href="/homes/villas-for-sale-in-hyderabad">Villas for Sale in Hyderabad</a>
              <Link className="block transition hover:translate-x-0.5 hover:text-white" to="/post-property">Post Property</Link>
              <Link className="block transition hover:translate-x-0.5 hover:text-white" to="/about">About</Link>
              <Link className="block transition hover:translate-x-0.5 hover:text-white" to="/subscription-plans">Subscription Plans</Link>
              <Link className="block transition hover:translate-x-0.5 hover:text-white" to="/testimonials">Testimonials</Link>
              <Link className="block transition hover:translate-x-0.5 hover:text-white" to="/contact">Contact</Link>
            </div>
          </div>

          <div>
            <p className="mb-4 text-xs font-black uppercase tracking-wider text-teal-300">Legal</p>
            <div className="space-y-3.5 text-sm text-slate-300">
              <Link className="block transition hover:translate-x-0.5 hover:text-white" to="/terms-and-conditions">Terms and Conditions</Link>
              <Link className="block transition hover:translate-x-0.5 hover:text-white" to="/privacy-policy">Privacy Policy</Link>
              <Link className="block transition hover:translate-x-0.5 hover:text-white" to="/refund-and-cancellation">Refund and Cancellation</Link>
            </div>
          </div>

          <div>
            <p className="mb-4 text-xs font-black uppercase tracking-wider text-teal-300">Contact</p>
            <div className="space-y-3 text-sm text-slate-300">
              <p className="flex gap-2"><Phone className="h-4 w-4 text-teal-300" /> +91 80190 08351</p>
              <p className="flex gap-2"><Phone className="h-4 w-4 text-teal-300" /> +91 90140 11885</p>
              <p className="flex gap-2"><Mail className="h-4 w-4 text-teal-300" /> contact@homefeet.in</p>
              <p className="flex gap-2"><MapPin className="h-4 w-4 text-teal-300" /> 11-13-1181/3 Flat-406, Vaishnovi TNR, Vasavi Colony, RK Puram, Saroon Nagar, Hyderabad-500035</p>
              <p className="flex gap-2"><Building2 className="h-4 w-4 text-teal-300" /> Owner and builder operations</p>
            </div>
          </div>
        </div>

        <div className="mt-10 border-t border-white/10 pt-6 text-xs leading-6 text-slate-400">
          <p>"HomeFeet" trademark is owned by Inventor Heads Animation Studios Pvt. Ltd. and licensed to its affiliates and subsidiaries.</p>
          <p className="mt-1">All rights to this website, including copyright in content represented thereat, vest in Inventor Heads Animation Studios Pvt. Ltd. and/or its respective affiliates and subsidiaries. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}
