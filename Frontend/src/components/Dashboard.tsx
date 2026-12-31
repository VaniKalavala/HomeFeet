import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { AlertCircle, Check, ChevronDown, KeyRound, Lock, Mail, Megaphone, MapPin, Pencil, Phone, Users } from 'lucide-react';
import ListingsSidebar from './ListingsSidebar';
import LoginModal from './LoginModal';
import MarketingLeadsPanel, { MarketingLead, MarketingProject, Workspace, Assignee, ROLE_SHORT } from './MarketingLeadsPanel';
import TeamPanel from './TeamPanel';
import { AiCallingPanel, AiCallingPlan, type AiCallingInfo } from './AiCalling';
import AdCampaignsPanel, { PromoteProjectModal } from './AdCampaigns';
import AdminCampaignReport from './AdminCampaignReport';
import { API_BASE, API_ORIGIN } from '../lib/api';
import { RAZORPAY_CHECKOUT_URL, razorpayConfig } from '../config/razorpay.config';
import { isAdminUser } from '../lib/admin';
import AdVideoMaker from './AdVideoMaker';
import BannerMaker from './BannerMaker';
import InteriorStudio from './InteriorStudio';
import DirectLeadAdd, { AddableProject } from './DirectLeadAdd';
import { PlanTier, PLAN_TIERS, FEATURE_ROWS, BUYER_CONTACT_PACKS, CampaignPlan, CAMPAIGN_PLANS, CAMPAIGN_FEATURE_ROWS, withPlanGst } from '../lib/plans';

const COMMERCIAL_TYPES = ['office-space', 'retail', 'hospitality', 'industrial', 'commercial-plot'];

// Social Media Marketing comparison: rows kept visible when the table is
// collapsed (the rest sit behind "Show all plan details").
const SMM_SUMMARY_ROWS = ['Plan validity', 'Price with GST', 'Works out to', 'Projects you can advertise'];

const SUB_CATEGORY_LABELS: Record<string, string> = {
  development: 'Development',
  sell: 'Sell',
  buy: 'Buy Requirement'
};

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  expired: 'Expired',
  under_review: 'Under Review',
  rejected: 'Rejected'
};

// Direct Leads (builder CRM) - the requester's own pipeline for an Interest,
// independent of the real requested/accepted/rejected status.
const CRM_STAGE_OPTIONS: { value: string; label: string }[] = [
  { value: 'new', label: 'New Lead' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'site_visit', label: 'Site Visit' },
  { value: 'negotiation', label: 'Negotiation' },
  { value: 'won', label: 'Deal Closed' },
  { value: 'lost', label: 'Not Interested' }
];

const CRM_STAGE_STYLES: Record<string, string> = {
  new: 'border-slate-300 bg-slate-100 text-slate-700',
  contacted: 'border-sky-300 bg-sky-100 text-sky-700',
  site_visit: 'border-amber-300 bg-amber-100 text-amber-700',
  negotiation: 'border-purple-300 bg-purple-100 text-purple-700',
  won: 'border-green-300 bg-green-100 text-green-700',
  lost: 'border-red-300 bg-red-100 text-red-700'
};

const timelineLabels: Record<string, string> = {
  immediate: 'Property Looking Immediately',
  '3_months': '3 Months Time',
  '1_year': '1 Year Time'
};

type StatusBucket = 'active' | 'expired' | 'under_review' | 'rejected';

const fallbackImage = 'https://images.unsplash.com/photo-1500382017468-9049fed747ef?auto=format&fit=crop&w=800&q=80';
const isDisplayableImage = (url = '') => Boolean(url) && !url.toLowerCase().includes('.pdf');
const getCardImageUrl = (property: any) =>
  property.imageUrl || (isDisplayableImage(property.plotDiagramUrl) ? property.plotDiagramUrl : '');
const isGeneratedDiagramPreview = (property: any) => !property.imageUrl && Boolean(getCardImageUrl(property));

const formatPrice = (price: unknown) => {
  if (!price) return 'Price on request';
  const num = parseInt(String(price).replace(/,/g, ''), 10);
  if (Number.isNaN(num)) return 'Price on request';
  if (num >= 10000000) return `₹${(num / 10000000).toFixed(1)} Cr`;
  if (num >= 100000) return `₹${(num / 100000).toFixed(1)} L`;
  return `₹${num.toLocaleString('en-IN')}`;
};

const getDisplayPrice = (property: any) => {
  if (property.totalBudget) return formatPrice(property.totalBudget);
  if (property.squareFeetPrice) return formatPrice(property.squareFeetPrice);
  if (property.squareYardPrice) return formatPrice(property.squareYardPrice);
  if (property.goodwill) return formatPrice(property.goodwill);
  return 'Price on request';
};

const getStatusBucket = (property: any): StatusBucket => {
  if (property.status === 'pending') return 'under_review';
  if (property.status === 'rejected') return 'rejected';
  if (property.expiresAt && new Date(property.expiresAt) <= new Date()) return 'expired';
  return 'active';
};

const getCategory = (property: any): 'residential' | 'commercial' =>
  COMMERCIAL_TYPES.includes(String(property.developmentType || '').toLowerCase()) ? 'commercial' : 'residential';

const getSubCategory = (property: any): string => property.listingIntent || 'development';

const formatDate = (value?: string | null) => {
  if (!value) return 'No expiry';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'No expiry';
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

// The dashboard tab that was open before a page refresh (this browser tab only); plan pages are not kept.
const savedDashboardTab = () => {
  try {
    const t = sessionStorage.getItem(`dashboardTab:${localStorage.getItem('phone') || ''}`) || '';
    return ['posted', 'shortlisted', 'contacted', 'prospectBuyers', 'myLeads', 'marketingLeads', 'adCampaigns', 'adVideo', 'bannerMaker', 'interiorStudio', 'team', 'aiCalling', 'campaignReport'].includes(t) ? t : '';
  } catch { return ''; }
};

const Dashboard: React.FC = () => {
  const navigate = useNavigate();
  const paymentInProgressRef = useRef(false);
  // Phone tab row: glides slowly on its own (about 30 px a second), rests a
  // moment at each end and glides back. Tapping a tab pauses it for 2 s,
  // a swipe for 4 s; then it carries on from where it is.
  const tabsRowRef = useRef<HTMLDivElement>(null);
  const tabsNextMoveAt = useRef(Date.now() + 1500);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const SPEED = 30; // px per second
    let pos = -1;     // exact position (scrollLeft alone can drop fractions)
    let dir = 1;
    let last = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const row = tabsRowRef.current;
      const max = row ? row.scrollWidth - row.clientWidth : 0;
      if (!row || max <= 4 || document.hidden || Date.now() < tabsNextMoveAt.current) {
        if (row) pos = row.scrollLeft; // follow taps / swipes while paused
      } else {
        if (pos < 0 || Math.abs(pos - row.scrollLeft) > 2) pos = row.scrollLeft;
        pos += dir * SPEED * dt;
        if (pos >= max) { pos = max; dir = -1; tabsNextMoveAt.current = Date.now() + 1200; }
        if (pos <= 0) { pos = 0; dir = 1; tabsNextMoveAt.current = Date.now() + 1200; }
        row.scrollLeft = pos;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, []);
  const pickTab = (e: React.MouseEvent<HTMLDivElement>) => {
    const tab = (e.target as HTMLElement).closest('button');
    if (!tab) return;
    tabsNextMoveAt.current = Date.now() + 2000;
    tab.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    if (tab.textContent?.trim().startsWith('Marketing Leads')) scrollToLeads();
  };
  // Marketing Leads tab: scroll up so the lead counts, stages and leads start at the top of the screen
  const scrollToLeads = () => {
    let tries = 0;
    const go = () => {
      const el = document.getElementById('ml-top');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else if (tries++ < 10) setTimeout(go, 100);
    };
    setTimeout(go, 120);
  };
  const pauseTabs = () => { tabsNextMoveAt.current = Math.max(tabsNextMoveAt.current, Date.now() + 4000); };
  const isAdmin = isAdminUser(localStorage.getItem('phone'), localStorage.getItem('accountType'), localStorage.getItem('email'));

  const [activeTab, setActiveTab] = useState<'posted' | 'subscription' | 'socialMedia' | 'shortlisted' | 'contacted' | 'prospectBuyers' | 'myLeads' | 'marketingLeads' | 'adCampaigns' | 'adVideo' | 'bannerMaker' | 'interiorStudio' | 'team' | 'aiCalling' | 'aiPlan' | 'campaignReport'>(
    // Back from Facebook / Google sign-in for ads: open the Ad Campaigns tab.
    () => {
      if (new URLSearchParams(window.location.search).get('adsConnect')) return 'adCampaigns';
      // Links from the Billing page: /dashboard?tab=socialMedia etc.
      const askedTab = new URLSearchParams(window.location.search).get('tab');
      if (askedTab && ['subscription', 'socialMedia', 'aiPlan', 'adCampaigns', 'aiCalling'].includes(askedTab)) return askedTab as 'subscription';
      // Page refreshed: open the tab that was open (kept for this browser tab only)
      const kept = savedDashboardTab();
      if (kept) return kept as 'posted';
      // A builder's team member (remembered on this device) starts on Marketing Leads.
      try {
        const cached = JSON.parse(localStorage.getItem(`workspace:${localStorage.getItem('phone') || ''}`) || 'null');
        if (cached?.isTeamMember) return 'marketingLeads';
      } catch { /* ignore */ }
      // Admin: no Posted Properties / Marketing Leads tabs here (they are in the Admin Panel).
      return isAdmin ? 'campaignReport' : 'posted';
    }
  );
  // remember the open tab, so a refresh comes back to it
  useEffect(() => { try { sessionStorage.setItem(`dashboardTab:${localStorage.getItem('phone') || ''}`, activeTab); } catch { /* ignore */ } }, [activeTab]);
  // Account Desk > Subscription Plans (and Billing links) change ?tab= while this page is open.
  const location = useLocation();
  useEffect(() => {
    const askedTab = new URLSearchParams(location.search).get('tab');
    if (askedTab && ['subscription', 'socialMedia', 'aiPlan', 'adCampaigns', 'aiCalling'].includes(askedTab)) setActiveTab(askedTab as 'subscription');
    // Account Desk > Dashboard (plain /dashboard) from a plan tab: back to the usual first tab.
    else if (!askedTab) setActiveTab((t) => (['subscription', 'socialMedia', 'aiPlan'].includes(t) ? (isAdmin ? 'campaignReport' : localStorage.getItem('accountType') === 'buyer' ? 'shortlisted' : 'posted') : t));
  }, [location.search, location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Promote" form for a project, and a counter to reload the campaigns list.
  const [promotePropertyId, setPromotePropertyId] = useState('');
  const [adCampaignsKey, setAdCampaignsKey] = useState(0);
  const [defaultTabApplied, setDefaultTabApplied] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [accountType, setAccountType] = useState('owner');
  const [currentTier, setCurrentTier] = useState('none');
  const [currentExpiresAt, setCurrentExpiresAt] = useState('');
  const [loadingTier, setLoadingTier] = useState('');
  const [message, setMessage] = useState('');
  // Social Media Marketing plan: unlocks Promote for 1 / 2 / 3 projects.
  const [campaignPlanSending, setCampaignPlanSending] = useState('');
  const [campaignPlanMessage, setCampaignPlanMessage] = useState('');
  // Disclaimer shown before Razorpay opens for a plan.
  const [planDisclaimer, setPlanDisclaimer] = useState<CampaignPlan | null>(null);
  // Mobile plan cards: which ones show their full feature list.
  // Posted Properties filters: Sub-Category / Status sections fold (folded at start on phones).
  const [openFilterSections, setOpenFilterSections] = useState(() => {
    const wide = typeof window === 'undefined' || window.innerWidth >= 640;
    return { subCategory: wide, status: wide };
  });
  const toggleFilterSection = (key: 'subCategory' | 'status') => setOpenFilterSections((prev) => ({ ...prev, [key]: !prev[key] }));
  const [openPlanCards, setOpenPlanCards] = useState<Record<string, boolean>>({});
  const togglePlanCard = (key: string) => setOpenPlanCards((prev) => ({ ...prev, [key]: !prev[key] }));
  const [planAgreed, setPlanAgreed] = useState(false);
  const [campaignPlan, setCampaignPlan] = useState<{
    admin?: boolean; active: boolean; status?: 'trial' | 'active'; tier?: string; label?: string; expiresAt?: string | null; daysLeft?: number;
    limit?: number | null; projectIds: string[]; trialAvailable?: boolean; trialDays?: number; autoRenew?: boolean; nextTier?: string; nextStartsAt?: string | null;
  }>({ active: false, projectIds: [] });
  const loadCampaignPlan = async () => {
    const token = localStorage.getItem('token');
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/ads/plan`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (res.ok && data.plan) setCampaignPlan(data.plan);
    } catch {
      // keep the last known plan
    }
  };
  useEffect(() => { loadCampaignPlan(); }, []);
  const canPromote = (propertyId: string) =>
    isAdmin || campaignPlan.admin || (campaignPlan.active && (campaignPlan.projectIds.includes(String(propertyId)) || campaignPlan.projectIds.length < Number(campaignPlan.limit || 0)));
  const showCampaignPlans = (note: string) => {
    setActiveTab('socialMedia');
    setCampaignPlanMessage(note);
    setTimeout(() => document.getElementById('social-media-plans')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const [properties, setProperties] = useState<any[]>([]);
  const [interestCounts, setInterestCounts] = useState<Record<string, number>>({});
  const [loadingProperties, setLoadingProperties] = useState(true);
  const [propertiesError, setPropertiesError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'residential' | 'commercial'>('all');
  const [subCategoryFilter, setSubCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | StatusBucket>('all');
  const [localityFilter, setLocalityFilter] = useState('All');
  const [propertyTypeFilter, setPropertyTypeFilter] = useState('All');
  const [bhkFilter, setBhkFilter] = useState('All');
  const [buyerFreeContactUsed, setBuyerFreeContactUsed] = useState(false);
  const [buyerContactCredits, setBuyerContactCredits] = useState(0);
  const [loadingPack, setLoadingPack] = useState(0);
  const [buyerPlanMessage, setBuyerPlanMessage] = useState('');
  const buyerPaymentInProgressRef = useRef(false);
  const [shortlistEntries, setShortlistEntries] = useState<any[]>([]);
  const [loadingShortlist, setLoadingShortlist] = useState(true);
  const [contactedEntries, setContactedEntries] = useState<any[]>([]);
  const [loadingContacted, setLoadingContacted] = useState(true);
  const [prospectBuyers, setProspectBuyers] = useState<any[]>([]);
  const [loadingProspectBuyers, setLoadingProspectBuyers] = useState(true);
  const [prospectBuyersAccessRequired, setProspectBuyersAccessRequired] = useState(false);
  const [myLeads, setMyLeads] = useState<any[]>([]);
  const [loadingMyLeads, setLoadingMyLeads] = useState(true);
  const [savingLeadId, setSavingLeadId] = useState('');
  const [noteDraftByLead, setNoteDraftByLead] = useState<Record<string, string>>({});
  // Marketing leads imported from the admin-linked Google Sheet per project.
  const [marketingProjects, setMarketingProjects] = useState<MarketingProject[]>([]);
  const [marketingLeads, setMarketingLeads] = useState<MarketingLead[]>([]);
  // Leads added by hand (walk-ins, portal, other campaigns) show in Direct Leads, the rest in Marketing Leads.
  const adLeads = useMemo(() => marketingLeads.filter((l) => l.source !== 'manual'), [marketingLeads]);
  const handLeads = useMemo(() => marketingLeads.filter((l) => l.source === 'manual'), [marketingLeads]);
  const [addableProjects, setAddableProjects] = useState<AddableProject[]>([]);
  const [directProjectFilter, setDirectProjectFilter] = useState('all');
  const [aiCalling, setAiCalling] = useState<AiCallingInfo | null>(null);
  // Builder team: who is working (builder or employee) and who leads can be assigned to.
  // Remembered per phone on this device, so a team member never sees the
  // builder's tabs while the page loads.
  const workspaceKey = `workspace:${localStorage.getItem('phone') || ''}`;
  const [workspace, setWorkspaceState] = useState<Workspace | null>(() => {
    try { return JSON.parse(localStorage.getItem(workspaceKey) || 'null'); } catch { return null; }
  });
  const [workspaceReady, setWorkspaceReady] = useState(() => Boolean(localStorage.getItem(workspaceKey)));
  const setWorkspace = (w: Workspace) => {
    setWorkspaceState(w);
    setWorkspaceReady(true);
    try { localStorage.setItem(workspaceKey, JSON.stringify(w)); } catch { /* ignore */ }
  };
  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) { setWorkspaceReady(true); return; }
    fetch(`${API_BASE}/my-workspace`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data?.workspace) setWorkspace(data.workspace); else setWorkspaceReady(true); })
      .catch(() => setWorkspaceReady(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [assignees, setAssignees] = useState<Assignee[]>([]);
  const isTeamMember = Boolean(workspace?.isTeamMember);
  const [loadingMarketingLeads, setLoadingMarketingLeads] = useState(true);
  const [marketingProjectFilter, setMarketingProjectFilter] = useState('all');

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      navigate('/');
      return;
    }
    const storedAccountType = localStorage.getItem('accountType') || 'owner';
    setAccountType(storedAccountType);
    setCurrentTier(localStorage.getItem('ownerPlanTier') || 'none');
    setCurrentExpiresAt(localStorage.getItem('ownerPlanExpiresAt') || '');
    setBuyerFreeContactUsed(localStorage.getItem('buyerFreeContactUsed') === 'true');
    setBuyerContactCredits(Number(localStorage.getItem('buyerContactCredits') || 0));
    if (!defaultTabApplied) {
      setDefaultTabApplied(true);
      if (storedAccountType === 'buyer' && !['shortlisted', 'contacted'].includes(savedDashboardTab())) setActiveTab('shortlisted');
    }
  }, [navigate, defaultTabApplied]);

  const fetchProperties = async () => {
    try {
      setLoadingProperties(true);
      const token = localStorage.getItem('token');
      if (!token) {
        setPropertiesError('Please log in again.');
        return;
      }

      let res = await fetch(`${API_BASE}/user-properties`, {
        headers: { Authorization: `Bearer ${token}` }
      });

      if (!res.ok) {
        const phone = localStorage.getItem('phone');
        if (phone) {
          res = await fetch(`${API_BASE}/user-properties-by-phone/${phone}`, { headers: { Authorization: `Bearer ${token}` } });
        }
        if (!res.ok) {
          res = await fetch(`${API_BASE}/all`);
          const all = await res.json();
          const filtered = all.filter((p: any) => p.phone === phone || p.contactPhone === phone);
          setProperties(filtered);
          setPropertiesError(null);
          return;
        }
      }

      const data = await res.json();
      setProperties(data);
      setPropertiesError(null);
    } catch (err) {
      console.error('Error fetching properties:', err);
      setPropertiesError('Failed to fetch properties. Please try again.');
    } finally {
      setLoadingProperties(false);
    }
  };

  const fetchInterestCounts = async () => {
    try {
      const token = localStorage.getItem('token');
      if (!token) return;
      const res = await fetch(`${API_BASE}/my-interests?as=owner`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) return;
      const interests = await res.json();
      const counts: Record<string, number> = {};
      interests.forEach((interest: any) => {
        const propertyId = interest.propertyId?._id || interest.propertyId;
        if (!propertyId) return;
        counts[propertyId] = (counts[propertyId] || 0) + 1;
      });
      setInterestCounts(counts);
    } catch (err) {
      console.error('Error fetching interest counts:', err);
    }
  };

  const fetchShortlist = async () => {
    try {
      setLoadingShortlist(true);
      const token = localStorage.getItem('token');
      if (!token) return;
      const res = await fetch(`${API_BASE}/my-shortlist`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) return;
      setShortlistEntries(await res.json());
    } catch (err) {
      console.error('Error fetching shortlist:', err);
    } finally {
      setLoadingShortlist(false);
    }
  };

  const removeFromShortlist = async (propertyId: string) => {
    const token = localStorage.getItem('token');
    if (!token) return;
    try {
      await fetch(`${API_BASE}/shortlist/${propertyId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      setShortlistEntries((prev) => prev.filter((entry) => entry.property?._id !== propertyId));
    } catch (err) {
      console.error('Error removing shortlist entry:', err);
    }
  };

  const fetchContacted = async () => {
    try {
      setLoadingContacted(true);
      const token = localStorage.getItem('token');
      if (!token) return;
      const res = await fetch(`${API_BASE}/my-interests?as=buyer`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) return;
      setContactedEntries(await res.json());
    } catch (err) {
      console.error('Error fetching contacted properties:', err);
    } finally {
      setLoadingContacted(false);
    }
  };

  const fetchProspectBuyers = async () => {
    try {
      setLoadingProspectBuyers(true);
      setProspectBuyersAccessRequired(false);
      const token = localStorage.getItem('token');
      if (!token) return;
      const res = await fetch(`${API_BASE}/prospect-buyers`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.status === 403) {
        const data = await res.json().catch(() => ({}));
        if (data.accessRequired === 'owner_plan_required') {
          setProspectBuyersAccessRequired(true);
        }
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      setProspectBuyers(data.buyers || []);
    } catch (err) {
      console.error('Error fetching prospect buyers:', err);
    } finally {
      setLoadingProspectBuyers(false);
    }
  };

  // Direct Leads (builder CRM) - reuses the same /my-interests?as=buyer feed
  // that Owners You Contacted (InterestShown.tsx) already shows, but adds
  // the requester's own pipeline stage, follow-up reminder, and notes on
  // top of each record.
  const fetchMyLeads = async () => {
    try {
      setLoadingMyLeads(true);
      const token = localStorage.getItem('token');
      if (!token) return;
      const res = await fetch(`${API_BASE}/my-interests?as=buyer`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      setMyLeads(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Error fetching leads:', err);
    } finally {
      setLoadingMyLeads(false);
    }
  };

  const updateLeadCrm = async (id: string, update: { crmStage?: string; nextFollowUpAt?: string | null }) => {
    setSavingLeadId(id);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE}/interests/${id}/crm`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(update)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update lead');
      setMyLeads((prev) => prev.map((lead) => (lead._id === id ? data.interest : lead)));
    } catch (err: any) {
      alert(err.message || 'Failed to update lead');
    } finally {
      setSavingLeadId('');
    }
  };

  const addLeadNote = async (id: string) => {
    const text = (noteDraftByLead[id] || '').trim();
    if (!text) return;
    setSavingLeadId(id);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE}/interests/${id}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add note');
      setMyLeads((prev) => prev.map((lead) => (lead._id === id ? data.interest : lead)));
      setNoteDraftByLead((prev) => ({ ...prev, [id]: '' }));
    } catch (err: any) {
      alert(err.message || 'Failed to add note');
    } finally {
      setSavingLeadId('');
    }
  };

  const fetchMarketingLeads = async () => {
    try {
      const token = localStorage.getItem('token');
      if (!token) return;
      const res = await fetch(`${API_BASE}/my-marketing-leads`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      setMarketingProjects(Array.isArray(data.projects) ? data.projects : []);
      setMarketingLeads(Array.isArray(data.leads) ? data.leads : []);
      setAddableProjects(Array.isArray(data.addableProjects) ? data.addableProjects : []);
      if (data.workspace) setWorkspace(data.workspace);
      setAssignees(Array.isArray(data.assignees) ? data.assignees : []);
      setAiCalling(data.aiCalling || null);
    } catch (err) {
      console.error('Error fetching marketing leads:', err);
    } finally {
      setLoadingMarketingLeads(false);
    }
  };

  useEffect(() => {
    if (workspace?.isTeamMember && !['marketingLeads', 'myLeads', 'team', 'aiCalling'].includes(activeTab)) setActiveTab('marketingLeads');
  }, [workspace]); // eslint-disable-line react-hooks/exhaustive-deps

  const assignDirectLead = async (id: string, assignTo: string) => {
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${API_BASE}/interests/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ leadIds: [id], assignTo })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to assign');
      const byId = Object.fromEntries((data.interests || []).map((i: any) => [i._id, i]));
      setMyLeads((prev) => prev.map((lead) => byId[lead._id] || lead));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to assign');
    }
  };

  const openMarketingLeads = (propertyId = 'all') => {
    setMarketingProjectFilter(propertyId);
    setActiveTab('marketingLeads');
    scrollToLeads();
  };

  useEffect(() => {
    fetchProperties();
    fetchInterestCounts();
    fetchShortlist();
    fetchContacted();
    fetchProspectBuyers();
    fetchMyLeads();
    fetchMarketingLeads();
  }, []);

  const handleCloseDeal = async (id: string) => {
    const token = localStorage.getItem('token');
    if (!token) {
      alert('Please log in to close the deal.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/properties/${id}/close`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (data.success) {
        setProperties((prev) => prev.map((p) => (p._id === id ? { ...p, dealStatus: 'closed' } : p)));
      } else {
        alert(data.error || 'Failed to close deal.');
      }
    } catch (err) {
      console.error('Error closing deal:', err);
      alert('Error closing the deal. Please try again.');
    }
  };

  const handleDeleteProperty = async (id: string) => {
    const token = localStorage.getItem('token');
    if (!token) {
      alert('Please log in to delete the property.');
      return;
    }
    if (!confirm('Are you sure you want to delete this property? This action cannot be undone.')) return;
    try {
      const res = await fetch(`${API_BASE}/properties/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (data.success) {
        setProperties((prev) => prev.filter((p) => p._id !== id));
      } else {
        alert(data.error || 'Failed to delete property.');
      }
    } catch (err) {
      console.error('Error deleting property:', err);
      alert('Error deleting the property. Please try again.');
    }
  };

  const categoryCounts = useMemo(() => ({
    all: properties.length,
    residential: properties.filter((p) => getCategory(p) === 'residential').length,
    commercial: properties.filter((p) => getCategory(p) === 'commercial').length
  }), [properties]);

  const propertiesInCategory = useMemo(
    () => properties.filter((p) => categoryFilter === 'all' || getCategory(p) === categoryFilter),
    [properties, categoryFilter]
  );

  const subCategoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: propertiesInCategory.length };
    propertiesInCategory.forEach((p) => {
      const key = getSubCategory(p);
      counts[key] = (counts[key] || 0) + 1;
    });
    return counts;
  }, [propertiesInCategory]);

  const propertiesInSubCategory = useMemo(
    () => propertiesInCategory.filter((p) => subCategoryFilter === 'all' || getSubCategory(p) === subCategoryFilter),
    [propertiesInCategory, subCategoryFilter]
  );

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: propertiesInSubCategory.length, active: 0, expired: 0, under_review: 0, rejected: 0 };
    propertiesInSubCategory.forEach((p) => {
      const bucket = getStatusBucket(p);
      counts[bucket] = (counts[bucket] || 0) + 1;
    });
    return counts;
  }, [propertiesInSubCategory]);

  const propertiesInStatus = useMemo(
    () => propertiesInSubCategory.filter((p) => statusFilter === 'all' || getStatusBucket(p) === statusFilter),
    [propertiesInSubCategory, statusFilter]
  );

  const localityOptions = useMemo(
    () => Array.from(new Set(propertiesInStatus.map((p) => p.locality).filter(Boolean))),
    [propertiesInStatus]
  );
  const propertyTypeOptions = useMemo(
    () => Array.from(new Set(propertiesInStatus.map((p) => p.developmentType).filter(Boolean))),
    [propertiesInStatus]
  );
  const bhkOptions = useMemo(
    () => Array.from(new Set(propertiesInStatus.map((p) => p.bedrooms).filter(Boolean))),
    [propertiesInStatus]
  );

  const visibleProperties = useMemo(
    () => propertiesInStatus.filter((p) =>
      (localityFilter === 'All' || p.locality === localityFilter) &&
      (propertyTypeFilter === 'All' || p.developmentType === propertyTypeFilter) &&
      (bhkFilter === 'All' || p.bedrooms === bhkFilter)
    ),
    [propertiesInStatus, localityFilter, propertyTypeFilter, bhkFilter]
  );

  const resetFilters = () => {
    setCategoryFilter('all');
    setSubCategoryFilter('all');
    setStatusFilter('all');
    setLocalityFilter('All');
    setPropertyTypeFilter('All');
    setBhkFilter('All');
  };

  const isActiveTier = (tierValue: string) =>
    currentTier === tierValue && currentExpiresAt && new Date(currentExpiresAt) > new Date();

  const hasActiveOwnerPlan = currentTier !== 'none' && Boolean(currentExpiresAt) && new Date(currentExpiresAt) > new Date();

  const loadRazorpayCheckout = () =>
    new Promise<void>((resolve, reject) => {
      if (window.Razorpay) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = RAZORPAY_CHECKOUT_URL;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('Unable to load Razorpay Checkout'));
      document.body.appendChild(script);
    });

  const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
  const planCall = async (path: string, body?: object) => {
    const res = await fetch(`${API_BASE}/ads/plan${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token') || ''}` },
      body: JSON.stringify(body || {})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    return data;
  };

  // 30-day free trial: 1 project, no payment.
  const startCampaignTrial = async (plan: CampaignPlan) => {
    if (!localStorage.getItem('token')) { setShowLoginModal(true); return; }
    setCampaignPlanSending(`trial-${plan.value}`);
    setCampaignPlanMessage('');
    try {
      const data = await planCall('/trial', { tier: plan.value });
      setCampaignPlan(data.plan);
      setCampaignPlanMessage('Your 30-day free trial has started. You can promote 1 project from Posted Properties. Like it? Choose a plan and click Continue before the trial ends.');
    } catch (e) {
      setCampaignPlanMessage(e instanceof Error ? e.message : 'Could not start the trial');
    } finally {
      setCampaignPlanSending('');
    }
  };

  // Paid plan with auto-debit (Razorpay Subscription: UPI Autopay, card or bank mandate).
  // During the trial the first charge happens when the trial ends.
  const subscribeCampaignPlan = async (plan: CampaignPlan) => {
    if (!localStorage.getItem('token')) { setShowLoginModal(true); return; }
    setCampaignPlanSending(plan.value);
    setCampaignPlanMessage('');
    try {
      await loadRazorpayCheckout();
      const data = await planCall('/subscribe', { tier: plan.value });
      if (!window.Razorpay) throw new Error('Razorpay Checkout is not available');
      const checkout = new window.Razorpay({
        key: data.keyId || razorpayConfig.keyId,
        subscription_id: data.subscriptionId,
        name: razorpayConfig.businessName,
        description: data.startsAt
          ? `${plan.label} plan - Rs. ${Number(data.amount).toLocaleString('en-IN')}/month incl. GST${plan.months > 1 ? ` for ${plan.months} months` : ''}, from ${fmtDate(data.startsAt)}`
          : `${plan.label} plan - Rs. ${Number(data.amount).toLocaleString('en-IN')}/month incl. GST${plan.months > 1 ? ` for ${plan.months} months` : ', renews monthly'}`,
        image: `${window.location.origin}${razorpayConfig.logoPath}`,
        prefill: {
          name: localStorage.getItem('name') || 'HomeFeet User',
          email: localStorage.getItem('email') || '',
          contact: localStorage.getItem('phone') ? `+91${localStorage.getItem('phone')}` : ''
        },
        notes: { campaignPlan: plan.value, address: razorpayConfig.notesAddress },
        theme: { color: razorpayConfig.themeColor },
        handler: async (response) => {
          try {
            const v = await planCall('/subscribe/verify', response);
            setCampaignPlan(v.plan);
            setCampaignPlanMessage(data.startsAt
              ? `Auto-debit is set up. Your ${plan.label} plan starts when your trial ends on ${fmtDate(data.startsAt)}, then Rs. ${Number(data.amount).toLocaleString('en-IN')} (incl. 18% GST) is debited each month${plan.months > 1 ? ` for ${plan.months} months` : ''}.`
              : `Your ${plan.label} plan is active. Rs. ${Number(data.amount).toLocaleString('en-IN')} (incl. GST) auto-debits each month${plan.months > 1 ? ` for ${plan.months} months` : ''}. You can cancel auto-debit anytime here.`);
          } catch (e) {
            setCampaignPlanMessage(e instanceof Error ? e.message : 'Payment verification failed');
          } finally {
            setCampaignPlanSending('');
          }
        },
        modal: { ondismiss: () => setCampaignPlanSending('') }
      });
      checkout.open();
    } catch (e) {
      setCampaignPlanMessage(e instanceof Error ? e.message : 'Could not start the payment');
      setCampaignPlanSending('');
    }
  };

  const cancelCampaignAutoDebit = async () => {
    const pending = campaignPlan.status === 'trial';
    if (!window.confirm(pending
      ? 'Cancel auto-debit? Nothing will be charged, and Promote locks when your trial ends.'
      : `Cancel auto-debit? Your plan stays active until ${fmtDate(campaignPlan.expiresAt)} and will not renew.`)) return;
    setCampaignPlanSending('cancel');
    try {
      const data = await planCall('/cancel-autodebit');
      setCampaignPlan(data.plan);
      setCampaignPlanMessage('Auto-debit cancelled.');
    } catch (e) {
      setCampaignPlanMessage(e instanceof Error ? e.message : 'Could not cancel auto-debit');
    } finally {
      setCampaignPlanSending('');
    }
  };

  const handleUpgrade = async (tier: PlanTier) => {
    if (paymentInProgressRef.current) return;

    const token = localStorage.getItem('token');
    if (!token) {
      setShowLoginModal(true);
      return;
    }

    if (!['owner', 'mediator', 'builder'].includes(accountType)) {
      setMessage('These plans are available for Owner, Agent (Mediator), and Builder accounts only.');
      return;
    }

    paymentInProgressRef.current = true;
    setLoadingTier(tier.value);
    setMessage('');

    try {
      await loadRazorpayCheckout();

      const orderResponse = await fetch(`${API_BASE}/owner-plan-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ tier: tier.value })
      });
      const orderData = await orderResponse.json();
      if (!orderResponse.ok) {
        throw new Error(orderData.message || 'Failed to create Razorpay order');
      }
      if (!window.Razorpay) {
        throw new Error('Razorpay Checkout is not available');
      }

      const checkout = new window.Razorpay({
        key: orderData.keyId || razorpayConfig.keyId,
        amount: orderData.order.amount,
        currency: orderData.order.currency || 'INR',
        name: razorpayConfig.businessName,
        description: `${tier.label} Plan`,
        image: `${window.location.origin}${razorpayConfig.logoPath}`,
        order_id: orderData.order.id,
        prefill: {
          name: localStorage.getItem('name') || 'HomeFeet User',
          email: localStorage.getItem('email') || '',
          contact: localStorage.getItem('phone') ? `+91${localStorage.getItem('phone')}` : ''
        },
        notes: {
          tier: tier.value,
          address: razorpayConfig.notesAddress
        },
        theme: {
          color: razorpayConfig.themeColor
        },
        handler: async (response) => {
          try {
            const verifyResponse = await fetch(`${API_BASE}/owner-plan-payment/verify`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${localStorage.getItem('token') || ''}`
              },
              body: JSON.stringify(response)
            });
            const verifyData = await verifyResponse.json();
            if (!verifyResponse.ok) {
              throw new Error(verifyData.message || 'Payment verification failed');
            }

            localStorage.setItem('ownerPlanTier', verifyData.user.ownerPlanTier || 'none');
            localStorage.setItem('ownerPlanExpiresAt', verifyData.user.ownerPlanExpiresAt || '');
            setCurrentTier(verifyData.user.ownerPlanTier || 'none');
            setCurrentExpiresAt(verifyData.user.ownerPlanExpiresAt || '');
            setMessage('Payment successful. Your plan is now active.');
          } catch (error) {
            setMessage(error instanceof Error ? error.message : 'Payment verification failed');
          } finally {
            paymentInProgressRef.current = false;
            setLoadingTier('');
          }
        },
        modal: {
          ondismiss: () => {
            paymentInProgressRef.current = false;
            setLoadingTier('');
          }
        }
      });

      checkout.open();
    } catch (error) {
      paymentInProgressRef.current = false;
      setLoadingTier('');
      setMessage(error instanceof Error ? error.message : 'Unable to start Razorpay payment');
    }
  };

  const handleBuyPack = async (pack: { packSize: number; price: number; label: string }) => {
    if (buyerPaymentInProgressRef.current) return;
    const token = localStorage.getItem('token');
    if (!token) {
      setShowLoginModal(true);
      return;
    }

    buyerPaymentInProgressRef.current = true;
    setLoadingPack(pack.packSize);
    setBuyerPlanMessage('');

    try {
      await loadRazorpayCheckout();

      const orderResponse = await fetch(`${API_BASE}/buyer-contact-order`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ packSize: pack.packSize })
      });
      const orderData = await orderResponse.json();
      if (!orderResponse.ok) throw new Error(orderData.message || 'Failed to create Razorpay order');
      if (!window.Razorpay) throw new Error('Razorpay Checkout is not available');

      const checkout = new window.Razorpay({
        key: orderData.keyId || razorpayConfig.keyId,
        amount: orderData.order.amount,
        currency: orderData.order.currency || 'INR',
        name: razorpayConfig.businessName,
        description: `Contact Access - ${pack.label}`,
        image: `${window.location.origin}${razorpayConfig.logoPath}`,
        order_id: orderData.order.id,
        prefill: {
          name: localStorage.getItem('name') || 'HomeFeet User',
          email: localStorage.getItem('email') || '',
          contact: localStorage.getItem('phone') ? `+91${localStorage.getItem('phone')}` : ''
        },
        notes: {
          packSize: String(pack.packSize),
          address: razorpayConfig.notesAddress
        },
        theme: { color: razorpayConfig.themeColor },
        handler: async (response) => {
          try {
            const verifyResponse = await fetch(`${API_BASE}/buyer-contact-payment/verify`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token') || ''}` },
              body: JSON.stringify(response)
            });
            const verifyData = await verifyResponse.json();
            if (!verifyResponse.ok) throw new Error(verifyData.message || 'Payment verification failed');

            localStorage.setItem('buyerContactCredits', String(verifyData.user.buyerContactCredits || 0));
            localStorage.setItem('buyerFreeContactUsed', String(Boolean(verifyData.user.buyerFreeContactUsed)));
            setBuyerContactCredits(verifyData.user.buyerContactCredits || 0);
            setBuyerFreeContactUsed(Boolean(verifyData.user.buyerFreeContactUsed));
            setBuyerPlanMessage(`Payment successful. You now have ${verifyData.user.buyerContactCredits || 0} contact-reveal credit(s).`);
          } catch (error) {
            setBuyerPlanMessage(error instanceof Error ? error.message : 'Payment verification failed');
          } finally {
            buyerPaymentInProgressRef.current = false;
            setLoadingPack(0);
          }
        },
        modal: {
          ondismiss: () => {
            buyerPaymentInProgressRef.current = false;
            setLoadingPack(0);
          }
        }
      });

      checkout.open();
    } catch (error) {
      buyerPaymentInProgressRef.current = false;
      setLoadingPack(0);
      setBuyerPlanMessage(error instanceof Error ? error.message : 'Unable to start Razorpay payment');
    }
  };

  // Upgrade button under a Subscription plan (table on desktop, cards on mobile).
  const renderTierButton = (tier: (typeof PLAN_TIERS)[number]) => (
    <button
      type="button"
      disabled={loadingTier === tier.value || Boolean(isActiveTier(tier.value))}
      onClick={() => handleUpgrade(tier)}
      className={`mt-3 w-full rounded-lg px-4 py-2 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-60 ${
        tier.mostPopular ? 'bg-[#0AA6A6] text-white hover:bg-[#088f8f]' : 'border border-[#0AA6A6] text-[#0AA6A6] hover:bg-teal-50'
      }`}
    >
      {isActiveTier(tier.value) ? 'Current Plan' : loadingTier === tier.value ? 'Processing...' : 'Upgrade'}
    </button>
  );

  // Buttons under a Social Media Marketing plan (table on desktop, cards on mobile).
  const renderCampaignPlanActions = (plan: CampaignPlan) => {
    const solid = 'mt-3 w-full rounded-lg bg-[#0AA6A6] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#088f8f] disabled:cursor-not-allowed disabled:opacity-60';
    const outline = 'mt-2 w-full rounded-lg border border-[#0AA6A6] px-4 py-2 text-sm font-bold text-[#0AA6A6] transition hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-60';
    const busy = Boolean(campaignPlanSending);
    const opening = campaignPlanSending === plan.value ? 'Opening Razorpay...' : '';
    if (campaignPlan.admin) return <p className="mt-3 text-xs text-slate-500">Admins can promote without a plan.</p>;
    if (campaignPlan.autoRenew) {
      const mine = campaignPlan.nextTier ? campaignPlan.nextTier === plan.value : campaignPlan.tier === plan.value;
      return <button type="button" disabled className={mine ? solid : outline}>{mine ? 'Your plan (auto-debit on)' : 'Cancel auto-debit to switch'}</button>;
    }
    if (campaignPlan.trialAvailable) {
      return (
        <>
          <button type="button" disabled={busy} onClick={() => startCampaignTrial(plan)} className={`${outline} mt-3`}>
            {campaignPlanSending === `trial-${plan.value}` ? 'Starting...' : 'Start 30-day free trial'}
          </button>
          <button type="button" disabled={busy} onClick={() => { setPlanDisclaimer(plan); setPlanAgreed(false); }} className={`${solid} mt-2`}>{opening || 'Subscribe now'}</button>
        </>
      );
    }
    if (campaignPlan.status === 'trial') {
      return (
        <>
          <button type="button" disabled={busy} onClick={() => { setPlanDisclaimer(plan); setPlanAgreed(false); }} className={solid}>{opening || `Continue with ${plan.label}`}</button>
          <p className="mt-1 text-[11px] text-slate-500">First auto-debit on {fmtDate(campaignPlan.expiresAt)}</p>
        </>
      );
    }
    return (
      <>
        <button type="button" disabled={busy} onClick={() => { setPlanDisclaimer(plan); setPlanAgreed(false); }} className={solid}>{opening || 'Subscribe now'}</button>
        {campaignPlan.active && <p className="mt-1 text-[11px] text-slate-500">Starts after your current plan, {fmtDate(campaignPlan.expiresAt)}</p>}
      </>
    );
  };

  // Account Desk > Subscription Plans: three kinds of plan on one tab.
  const showMarketingPlans = isAdmin || ['owner', 'mediator', 'builder'].includes(accountType);
  const showAiPlan = !isAdmin && (['builder', 'owner'].includes(accountType) || (accountType !== 'buyer' && Boolean(aiCalling?.enabled || aiCalling?.hasCalls)));
  const planTabs = ([['subscription', 'Subscription Plans'], ...(showMarketingPlans ? [['socialMedia', 'Social Media Marketing Plans']] : []),
    ...(showAiPlan ? [['aiPlan', '🤖 AI Calling Plan']] : [])] as [typeof activeTab, string][]);
  const inPlans = !isTeamMember && ['subscription', 'socialMedia', 'aiPlan'].includes(activeTab);

  // Ad Campaigns, AD Video Maker, Team and AI Calling tabs stay visible to everyone, but their
  // contents unlock only once the owner/builder has a property approved (gone live after review).
  // Admins and agents (team members, who work under an already-approved builder) are never gated.
  const hasApprovedProperty = properties.some((p) => p?.status === 'approved');
  const growthUnlocked = isAdmin || isTeamMember || hasApprovedProperty;
  const lockedNotice = (title: string, blurb: string) => (
    <div className="rounded-xl border border-slate-200 bg-white p-10 text-center shadow-sm">
      <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-amber-50 text-amber-600"><Lock className="h-7 w-7" /></div>
      <h1 className="text-2xl font-black text-slate-950">{title}</h1>
      <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">{blurb}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">It unlocks automatically once you post a property and our team approves it.</p>
      <button type="button" onClick={() => navigate('/post-property')} className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#0AA6A6] px-5 py-2.5 text-sm font-bold text-white hover:bg-teal-700">
        Post a property
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 pb-8 pt-3">
        <ListingsSidebar activePage={inPlans ? 'plans' : 'dashboard'} flush />
        <main className="min-w-0 flex-1">
          {!workspaceReady ? (
            <div className="space-y-4" aria-busy="true">
              <div className="flex gap-4 border-b border-slate-200 pb-3">
                {[0, 1, 2].map((i) => <div key={i} className="h-5 w-32 animate-pulse rounded bg-slate-200" />)}
              </div>
              <div className="h-40 animate-pulse rounded-lg bg-slate-100" />
            </div>
          ) : (<>
          {isTeamMember && workspace && (
            <div className="mb-3 rounded-lg bg-teal-50 px-4 py-2 text-sm text-teal-900 ring-1 ring-teal-200">
              Working for <b>{workspace.builderName}</b> as <b>{workspace.roleLabel}</b>
              {!workspace.seesAll && ' · you see the leads assigned to you'}
            </div>
          )}
          {inPlans ? (
            <div className="-mx-4 mb-6 flex items-end gap-1 overflow-x-auto border-b border-slate-200 px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:gap-2 sm:px-0 [&::-webkit-scrollbar]:hidden [&>button]:shrink-0 [&>button]:whitespace-nowrap">
              {planTabs.map(([key, label]) => (
                <button key={key} type="button" onClick={() => navigate(`/dashboard?tab=${key}`)}
                  className={key === 'socialMedia'
                    // Social Media Marketing Plans stands out.
                    ? `mb-1 rounded-t-lg px-4 py-2 text-sm font-black transition ${activeTab === key ? 'border-b-2 border-pink-600 bg-pink-50 text-pink-700' : 'bg-pink-50/70 text-pink-600 hover:bg-pink-100'}`
                    : `px-4 py-2 text-sm font-bold transition ${activeTab === key ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'}`}>
                  {key === 'socialMedia' ? <>★ {label}</> : label}
                </button>
              ))}
              <button type="button" onClick={() => { setActiveTab(isAdmin ? 'campaignReport' : accountType === 'buyer' ? 'shortlisted' : 'posted'); navigate('/dashboard'); }}
                className="mb-1.5 ml-auto text-sm font-semibold text-teal-700 hover:underline">← Back to dashboard</button>
            </div>
          ) : (
          <div ref={tabsRowRef} onClickCapture={pickTab} onTouchStart={pauseTabs} onPointerDown={pauseTabs} onWheel={pauseTabs} className="-mx-4 mb-6 flex items-end gap-1 overflow-x-auto border-b border-slate-200 px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:gap-2 sm:px-0 [&::-webkit-scrollbar]:hidden [&>button]:shrink-0 [&>button]:whitespace-nowrap">
            {isTeamMember ? (
              <>
                {([['marketingLeads', `Marketing Leads${adLeads.length ? ` (${adLeads.length})` : ''}`], ['myLeads', `Direct Leads${myLeads.length + handLeads.length ? ` (${myLeads.length + handLeads.length})` : ''}`],
                  ...(workspace?.seesAll ? [['team', 'Team']] : []), ...(workspace?.seesAll && (aiCalling?.enabled || aiCalling?.hasCalls) ? [['aiCalling', '🤖 AI Calling']] : [])] as [typeof activeTab, string][]).map(([key, label]) => (
                  <button key={key} type="button" onClick={() => setActiveTab(key)}
                    className={`px-4 py-2 text-sm font-bold transition ${activeTab === key ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'}`}>
                    {label}
                  </button>
                ))}
              </>
            ) : (<>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('campaignReport')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'campaignReport' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Campaign Report
              </button>
            )}
            {accountType === 'buyer' ? (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab('shortlisted')}
                  className={`px-4 py-2 text-sm font-bold transition ${
                    activeTab === 'shortlisted' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Shortlisted Properties
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('contacted')}
                  className={`px-4 py-2 text-sm font-bold transition ${
                    activeTab === 'contacted' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Contacted Properties
                </button>
              </>
            ) : !isAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('posted')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'posted' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Posted Properties
              </button>
            )}
            {['owner', 'mediator', 'builder'].includes(accountType) && (
              <button
                type="button"
                onClick={() => setActiveTab('prospectBuyers')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'prospectBuyers' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Prospect Buyers
              </button>
            )}
            {accountType === 'builder' && (
              <button
                type="button"
                onClick={() => setActiveTab('myLeads')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'myLeads' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Direct Leads{myLeads.length + handLeads.length > 0 && ` (${myLeads.length + handLeads.length})`}
              </button>
            )}
            {accountType !== 'buyer' && !isAdmin && (
              <button
                type="button"
                onClick={() => openMarketingLeads('all')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'marketingLeads' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Marketing Leads{adLeads.length > 0 && ` (${adLeads.length})`}
              </button>
            )}
            {accountType !== 'buyer' && (
              <button
                type="button"
                onClick={() => setActiveTab('adCampaigns')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'adCampaigns' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Ad Campaigns
              </button>
            )}
            {accountType !== 'buyer' && (
              <button
                type="button"
                onClick={() => setActiveTab('adVideo')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'adVideo' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                AD Video Maker
              </button>
            )}
            {accountType !== 'buyer' && (
              <button
                type="button"
                onClick={() => setActiveTab('bannerMaker')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'bannerMaker' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Banner & Brochure
              </button>
            )}
            {accountType !== 'buyer' && (
              <button
                type="button"
                onClick={() => setActiveTab('interiorStudio')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'interiorStudio' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Interior & Walkthrough
              </button>
            )}
            {accountType === 'builder' && (
              <button
                type="button"
                onClick={() => setActiveTab('team')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'team' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Team
              </button>
            )}
            {/* Builders and owners always (they can buy minutes here); agents once AI calling is on. */}
            {(['builder', 'owner'].includes(accountType) || (accountType !== 'buyer' && (aiCalling?.enabled || aiCalling?.hasCalls))) && (
              <button
                type="button"
                onClick={() => setActiveTab('aiCalling')}
                className={`px-4 py-2 text-sm font-bold transition ${
                  activeTab === 'aiCalling' ? 'border-b-2 border-[#0AA6A6] text-[#0AA6A6]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                🤖 AI Calling
              </button>
            )}
            </>)}
            {activeTab === 'posted' && !isTeamMember && (
              <button
                type="button"
                onClick={() => navigate('/post-property')}
                className="mb-1.5 ml-auto hidden rounded-lg bg-[#0AA6A6] px-4 py-2 text-sm font-bold text-white hover:bg-teal-700 lg:block"
              >
                + Post New Property
              </button>
            )}
          </div>
          )}

          {activeTab === 'posted' && (
            <div>

              {loadingProperties ? (
                <div className="flex h-64 items-center justify-center">
                  <div className="text-center">
                    <div className="mx-auto h-12 w-12 animate-spin rounded-full border-b-2 border-teal-600" />
                    <p className="mt-4 text-gray-600">Loading your properties...</p>
                  </div>
                </div>
              ) : propertiesError ? (
                <div className="rounded-lg border border-slate-200 bg-white p-10 text-center shadow-sm">
                  <p className="mb-4 text-red-600">{propertiesError}</p>
                  <button onClick={fetchProperties} className="rounded bg-teal-600 px-4 py-2 text-white hover:bg-teal-700">
                    Try Again
                  </button>
                </div>
              ) : properties.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white p-10 text-center shadow-sm">
                  <p className="mb-4 text-lg text-gray-600">You haven't posted any properties yet.</p>
                  <button onClick={() => navigate('/post-property')} className="ld-btn-primary">
                    Post Your First Property
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-4 lg:flex-row">
                  <aside className="w-full shrink-0 rounded-lg border border-slate-200 bg-white p-4 lg:w-60">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Show</p>
                      {/* on phones / tablets the button sits here, where it is seen (on wide screens it is in the tab bar) */}
                      {!isTeamMember && (
                        <button
                          type="button"
                          onClick={() => navigate('/post-property')}
                          className="rounded-lg bg-[#0AA6A6] px-3 py-1.5 text-sm font-bold text-white hover:bg-teal-700 lg:hidden"
                        >
                          + Post New Property
                        </button>
                      )}
                    </div>
                    <div className="space-y-2 text-sm font-semibold text-slate-700">
                      {(['all', 'residential', 'commercial'] as const).map((value) => (
                        <label key={value} className="flex items-center gap-2">
                          <input
                            type="radio"
                            name="category"
                            checked={categoryFilter === value}
                            onChange={() => { setCategoryFilter(value); setSubCategoryFilter('all'); }}
                            className="accent-[#0AA6A6]"
                          />
                          {value === 'all' ? 'All Properties' : value === 'residential' ? 'Residential Properties' : 'Commercial Properties'}
                          <span className="text-slate-400">({categoryCounts[value]})</span>
                        </label>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleFilterSection('subCategory')}
                      aria-expanded={openFilterSections.subCategory}
                      className="mb-2 mt-5 flex w-full items-center justify-between gap-2 text-left text-xs font-bold uppercase tracking-wide text-slate-500 hover:text-slate-800"
                    >
                      <span>Sub-Category{!openFilterSections.subCategory && <span className="ml-2 normal-case tracking-normal text-[#0AA6A6]">· {subCategoryFilter === 'all' ? 'All' : SUB_CATEGORY_LABELS[subCategoryFilter] || subCategoryFilter}</span>}</span>
                      <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${openFilterSections.subCategory ? 'rotate-180' : ''}`} />
                    </button>
                    {openFilterSections.subCategory && (
                    <div className="space-y-1.5 text-sm">
                      <button
                        type="button"
                        onClick={() => setSubCategoryFilter('all')}
                        className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left font-semibold ${
                          subCategoryFilter === 'all' ? 'bg-teal-50 text-[#0AA6A6]' : 'text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        All <span>({subCategoryCounts.all || 0})</span>
                      </button>
                      {Object.entries(SUB_CATEGORY_LABELS).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setSubCategoryFilter(value)}
                          className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left font-semibold ${
                            subCategoryFilter === value ? 'bg-teal-50 text-[#0AA6A6]' : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {label} <span>({subCategoryCounts[value] || 0})</span>
                        </button>
                      ))}
                    </div>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleFilterSection('status')}
                      aria-expanded={openFilterSections.status}
                      className="mb-2 mt-5 flex w-full items-center justify-between gap-2 text-left text-xs font-bold uppercase tracking-wide text-slate-500 hover:text-slate-800"
                    >
                      <span>Status{!openFilterSections.status && <span className="ml-2 normal-case tracking-normal text-[#0AA6A6]">· {statusFilter === 'all' ? 'All' : STATUS_LABELS[statusFilter] || statusFilter}</span>}</span>
                      <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${openFilterSections.status ? 'rotate-180' : ''}`} />
                    </button>
                    {openFilterSections.status && (
                    <div className="space-y-1.5 text-sm">
                      <button
                        type="button"
                        onClick={() => setStatusFilter('all')}
                        className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left font-semibold ${
                          statusFilter === 'all' ? 'bg-teal-50 text-[#0AA6A6]' : 'text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        All <span>({statusCounts.all || 0})</span>
                      </button>
                      {Object.entries(STATUS_LABELS).map(([value, label]) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setStatusFilter(value as StatusBucket)}
                          className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left font-semibold ${
                            statusFilter === value ? 'bg-teal-50 text-[#0AA6A6]' : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {label} <span>({statusCounts[value] || 0})</span>
                        </button>
                      ))}
                    </div>
                    )}
                  </aside>

                  <div className="min-w-0 flex-1">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={localityFilter}
                          onChange={(e) => setLocalityFilter(e.target.value)}
                          className="rounded-full border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700"
                        >
                          <option value="All">Locality</option>
                          {localityOptions.map((locality) => (
                            <option key={locality} value={locality}>{locality}</option>
                          ))}
                        </select>
                        <select
                          value={propertyTypeFilter}
                          onChange={(e) => setPropertyTypeFilter(e.target.value)}
                          className="rounded-full border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700"
                        >
                          <option value="All">Property Type</option>
                          {propertyTypeOptions.map((type) => (
                            <option key={type} value={type}>{type}</option>
                          ))}
                        </select>
                        <select
                          value={bhkFilter}
                          onChange={(e) => setBhkFilter(e.target.value)}
                          className="rounded-full border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700"
                        >
                          <option value="All">BHK</option>
                          {bhkOptions.map((bhk) => (
                            <option key={bhk} value={bhk}>{bhk}</option>
                          ))}
                        </select>
                        <button type="button" onClick={resetFilters} className="text-sm font-semibold text-teal-700 underline-offset-2 hover:underline">
                          Reset
                        </button>
                      </div>
                      <p className="text-sm font-semibold text-slate-600">
                        Showing {visibleProperties.length} of {properties.length} properties
                      </p>
                    </div>

                    {visibleProperties.length === 0 ? (
                      <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-sm font-semibold text-slate-500">
                        No properties match these filters.
                      </div>
                    ) : (
                      <div className="flex flex-col gap-4">
                        {visibleProperties.map((property) => {
                          const bucket = getStatusBucket(property);
                          const statusStyles: Record<StatusBucket, string> = {
                            active: 'bg-emerald-100 text-emerald-700',
                            expired: 'bg-slate-200 text-slate-600',
                            under_review: 'bg-amber-100 text-amber-700',
                            rejected: 'bg-red-100 text-red-700'
                          };
                          const interestedCount = interestCounts[property._id] || 0;
                          return (
                            <div key={property._id} className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm sm:flex">
                              <div className="relative h-44 w-full shrink-0 sm:h-auto sm:w-56">
                                <img
                                  src={getCardImageUrl(property) ? `${API_ORIGIN}${getCardImageUrl(property)}` : fallbackImage}
                                  alt={property.projectName || 'Property'}
                                  className={`h-full w-full ${isGeneratedDiagramPreview(property) ? 'bg-white object-contain p-2' : 'object-cover'}`}
                                  onError={(e) => {
                                    e.currentTarget.src = fallbackImage;
                                    e.currentTarget.className = 'h-full w-full object-cover';
                                  }}
                                />
                              </div>
                              <div className="flex-1 p-4">
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <p className="text-xs font-semibold text-slate-400">ID: {String(property._id).slice(-8).toUpperCase()}</p>
                                    <h3 className="text-lg font-bold text-slate-950">{property.projectName || 'Untitled Property'}</h3>
                                  </div>
                                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${statusStyles[bucket]}`}>
                                    {STATUS_LABELS[bucket]}
                                  </span>
                                </div>
                                <div className="mt-1 flex items-center gap-1 text-sm text-slate-500">
                                  <MapPin className="h-4 w-4 shrink-0" />
                                  <span className="truncate">{property.locality}, {property.city}</span>
                                </div>
                                <p className="mt-2 text-lg font-black text-orange-600">{getDisplayPrice(property)}</p>

                                {property.status === 'rejected' && (
                                  <div className="mt-2 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                                    <p>{property.rejectionReason || 'This listing was rejected by admin. Please edit and resubmit.'}</p>
                                  </div>
                                )}

                                <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-slate-500">
                                  <span>Posted: {formatDate(property.createdAt)}</span>
                                  <span>Expiring On: {formatDate(property.expiresAt)}</span>
                                  {interestedCount > 0 && (
                                    <Link to="/interested-in-your-properties" className="font-semibold text-teal-700 hover:underline">
                                      {interestedCount} interested buyer{interestedCount === 1 ? '' : 's'}
                                    </Link>
                                  )}
                                  {marketingProjects.some((p) => p.propertyId === property._id) && (
                                    <button
                                      type="button"
                                      onClick={() => openMarketingLeads(property._id)}
                                      className="font-semibold text-teal-700 hover:underline"
                                    >
                                      {marketingLeads.filter((l) => l.propertyId === property._id).length} marketing leads
                                    </button>
                                  )}
                                </div>

                                <div className="mt-3 flex flex-wrap gap-2">
                                  <Link to={`/project/${property._id}`} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                                    Advanced Details
                                  </Link>
                                  <button
                                    onClick={() => navigate(`/edit-property/${property._id}`)}
                                    className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-white hover:bg-amber-600"
                                  >
                                    <Pencil className="h-3.5 w-3.5" /> Edit
                                  </button>
                                  {property.status === 'approved' && (canPromote(property._id) ? (
                                    <button
                                      type="button"
                                      onClick={() => setPromotePropertyId(property._id)}
                                      title="Run lead ads on Facebook, Instagram and Google"
                                      className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-700"
                                    >
                                      <Megaphone className="h-3.5 w-3.5" /> Promote
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => showCampaignPlans(campaignPlan.active
                                        ? `Your ${campaignPlan.label} plan covers ${campaignPlan.limit} project${campaignPlan.limit === 1 ? '' : 's'}, already in use. Choose a bigger plan to promote this project.`
                                        : 'Promote needs a Social Media Marketing plan. Start the 30-day free trial (1 project, no payment) or choose a plan: Monthly covers 1 project, Quarterly 2 and Half-Yearly 3.')}
                                      title="Needs a Social Media Marketing plan"
                                      className="flex items-center gap-1.5 rounded-lg border border-teal-600 bg-white px-3 py-1.5 text-sm font-semibold text-teal-700 hover:bg-teal-50"
                                    >
                                      <Lock className="h-3.5 w-3.5" /> Promote
                                    </button>
                                  ))}
                                  {property.dealStatus === 'open' ? (
                                    <button
                                      onClick={() => handleCloseDeal(property._id)}
                                      className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700"
                                    >
                                      Close Deal
                                    </button>
                                  ) : (
                                    <button disabled className="cursor-not-allowed rounded-lg bg-slate-400 px-3 py-1.5 text-sm font-semibold text-white">
                                      Closed
                                    </button>
                                  )}
                                  <button
                                    onClick={() => handleDeleteProperty(property._id)}
                                    className="rounded-lg bg-slate-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800"
                                  >
                                    Delete
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'shortlisted' && (
            <div>
              <div className="mb-6 flex flex-col justify-between gap-4 rounded-lg bg-slate-950 p-6 text-white shadow-xl md:flex-row md:items-center">
                <div>
                  <p className="text-sm font-bold uppercase tracking-wide text-amber-300">Buyer Desk</p>
                  <h1 className="mt-1 text-2xl font-black">Shortlisted Properties</h1>
                  <p className="mt-2 text-slate-300">Properties you've saved for later. Use the heart icon on any property page to add more.</p>
                </div>
              </div>

              {loadingShortlist ? (
                <div className="flex h-64 items-center justify-center">
                  <div className="mx-auto h-12 w-12 animate-spin rounded-full border-b-2 border-teal-600" />
                </div>
              ) : shortlistEntries.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white p-10 text-center shadow-sm">
                  <p className="text-lg text-gray-600">You haven't shortlisted any properties yet.</p>
                  <button onClick={() => navigate('/properties')} className="ld-btn-primary mt-4">
                    Browse Properties
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {shortlistEntries.map((entry) => {
                    const property = entry.property || {};
                    return (
                      <div key={entry._id} className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
                        <div className="relative h-40 w-full overflow-hidden bg-slate-100">
                          <img
                            src={getCardImageUrl(property) ? `${API_ORIGIN}${getCardImageUrl(property)}` : fallbackImage}
                            alt={property.projectName || 'Property'}
                            className={`h-full w-full ${isGeneratedDiagramPreview(property) ? 'bg-white object-contain p-2' : 'object-cover'}`}
                            onError={(e) => { e.currentTarget.src = fallbackImage; e.currentTarget.className = 'h-full w-full object-cover'; }}
                          />
                        </div>
                        <div className="p-4">
                          <h3 className="text-base font-bold text-slate-950">{property.projectName || 'Untitled Property'}</h3>
                          <p className="mt-1 flex items-center gap-1 text-sm text-slate-500">
                            <MapPin className="h-3.5 w-3.5 shrink-0" /> {property.locality}, {property.city}
                          </p>
                          <p className="mt-2 text-base font-black text-orange-600">{getDisplayPrice(property)}</p>
                          <div className="mt-3 flex gap-2">
                            <Link to={`/property/${property._id}`} className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-center text-sm font-semibold text-slate-700 hover:bg-slate-50">
                              View Details
                            </Link>
                            <button
                              onClick={() => removeFromShortlist(property._id)}
                              className="rounded-lg bg-slate-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'contacted' && (
            <div>
              <div className="mb-6 flex flex-col justify-between gap-4 rounded-lg bg-slate-950 p-6 text-white shadow-xl md:flex-row md:items-center">
                <div>
                  <p className="text-sm font-bold uppercase tracking-wide text-amber-300">Buyer Desk</p>
                  <h1 className="mt-1 text-2xl font-black">Contacted Properties</h1>
                  <p className="mt-2 text-slate-300">Owners you've requested contact for, and the status of each request.</p>
                </div>
              </div>

              {loadingContacted ? (
                <div className="flex h-64 items-center justify-center">
                  <div className="mx-auto h-12 w-12 animate-spin rounded-full border-b-2 border-teal-600" />
                </div>
              ) : contactedEntries.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-white p-10 text-center shadow-sm">
                  <p className="text-lg text-gray-600">You haven't requested owner contact for any property yet.</p>
                  <button onClick={() => navigate('/properties')} className="ld-btn-primary mt-4">
                    Browse Properties
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {contactedEntries.map((entry) => {
                    const property = entry.propertyId || {};
                    const statusStyles: Record<string, string> = {
                      requested: 'bg-amber-100 text-amber-700',
                      accepted: 'bg-emerald-100 text-emerald-700',
                      rejected: 'bg-red-100 text-red-700'
                    };
                    return (
                      <div key={entry._id} className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
                        <div className="relative h-40 w-full overflow-hidden bg-slate-100">
                          <img
                            src={getCardImageUrl(property) ? `${API_ORIGIN}${getCardImageUrl(property)}` : fallbackImage}
                            alt={property.projectName || 'Property'}
                            className={`h-full w-full ${isGeneratedDiagramPreview(property) ? 'bg-white object-contain p-2' : 'object-cover'}`}
                            onError={(e) => { e.currentTarget.src = fallbackImage; e.currentTarget.className = 'h-full w-full object-cover'; }}
                          />
                          <span className={`absolute left-2 top-2 rounded-full px-2.5 py-1 text-xs font-bold ${statusStyles[entry.status] || 'bg-slate-200 text-slate-600'}`}>
                            {entry.status}
                          </span>
                        </div>
                        <div className="p-4">
                          <h3 className="text-base font-bold text-slate-950">{property.projectName || 'Untitled Property'}</h3>
                          <p className="mt-1 flex items-center gap-1 text-sm text-slate-500">
                            <MapPin className="h-3.5 w-3.5 shrink-0" /> {property.locality}, {property.city}
                          </p>
                          {entry.contact?.phone && (
                            <p className="mt-2 text-sm font-bold text-teal-700">{entry.contact.phone}</p>
                          )}
                          <div className="mt-3 flex gap-2">
                            <Link to={`/property/${property._id}`} className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-center text-sm font-semibold text-slate-700 hover:bg-slate-50">
                              View Details
                            </Link>
                            {entry.contactUnlocked && (
                              <Link to={`/chat/${entry._id}`} className="rounded-lg bg-slate-950 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-800">
                                Chat
                              </Link>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'prospectBuyers' && (
            <div>
              <h1 className="text-2xl font-black text-slate-950">Prospect Buyers</h1>
              <p className="mt-1 text-sm text-slate-600">Buyer requirements that match your listings, newest first.</p>

              {loadingProspectBuyers ? (
                <div className="mt-6 rounded-lg border border-slate-200 bg-white p-10 text-center shadow-sm">
                  <p className="text-sm text-slate-500">Loading...</p>
                </div>
              ) : prospectBuyersAccessRequired || !hasActiveOwnerPlan ? (
                <div className="mt-6 rounded-lg border border-slate-200 bg-white p-10 text-center shadow-sm">
                  <Users className="mx-auto h-8 w-8 text-teal-700" />
                  <p className="mt-3 text-lg font-bold text-slate-800">Upgrade to see matching buyers</p>
                  <p className="mt-2 text-sm text-slate-500">
                    Subscribe to an Owner Plan (Basic/Standard/Premium) to unlock prospect buyer
                    contact details matched to your listings.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('subscription')}
                    className="mt-4 inline-flex items-center justify-center rounded-lg bg-[#0AA6A6] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#088f8f]"
                  >
                    View Plans
                  </button>
                </div>
              ) : (
                <div>
                  <div className="mt-4 rounded-lg bg-teal-50 p-4 text-sm font-semibold text-teal-800">
                    Your {PLAN_TIERS.find((tier) => tier.value === currentTier)?.label || currentTier} plan is active
                    {currentExpiresAt ? ` until ${formatDate(currentExpiresAt)}` : ''}.
                  </div>

                  {prospectBuyers.length === 0 ? (
                    <div className="mt-6 rounded-lg border border-slate-200 bg-white p-10 text-center shadow-sm">
                      <p className="text-sm text-slate-500">No matching buyer requirements yet. Check back soon.</p>
                    </div>
                  ) : (
                    <div className="mt-5 space-y-4">
                      {prospectBuyers.map((buyer) => (
                        <div key={buyer._id} className="overflow-hidden rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                                <MapPin className="h-4 w-4 text-slate-400" />
                                {buyer.locality}, {buyer.city}
                              </p>
                              <p className="mt-1 text-sm text-slate-600">
                                Looking for {buyer.totalArea} {buyer.areaUnit} · {buyer.developmentType}
                                {buyer.bedrooms ? ` · ${buyer.bedrooms}` : ''}
                              </p>
                              {(buyer.squareYardPrice || buyer.squareFeetPrice || buyer.totalBudget) && (
                                <p className="mt-1 text-sm font-semibold text-teal-700">
                                  Budget: {(buyer.squareYardPrice || buyer.squareFeetPrice || buyer.totalBudget)
                                    .split('-')
                                    .map((value: string) => formatPrice(value.trim()))
                                    .join(' – ')}
                                </p>
                              )}
                              {buyer.purchaseTimeline && (
                                <p className="mt-1 text-xs font-semibold text-slate-500">
                                  {timelineLabels[buyer.purchaseTimeline] || buyer.purchaseTimeline}
                                </p>
                              )}
                              {buyer.matchedListings?.length > 0 && (
                                <p className="mt-2 inline-block rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
                                  Matches your listing: {buyer.matchedListings[0].projectName || buyer.matchedListings[0].locality}
                                </p>
                              )}
                            </div>
                            <div className="flex flex-col items-end gap-1.5">
                              {buyer.phone && (
                                <a href={`tel:${buyer.phone}`} className="flex items-center gap-1.5 text-sm font-bold text-teal-700 hover:underline">
                                  <Phone className="h-4 w-4" /> {buyer.phone}
                                </a>
                              )}
                              {(buyer.contactEmail || buyer.email) && (
                                <a href={`mailto:${buyer.contactEmail || buyer.email}`} className="flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:underline">
                                  <Mail className="h-4 w-4" /> {buyer.contactEmail || buyer.email}
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'campaignReport' && isAdmin && <AdminCampaignReport />}
          {activeTab === 'adVideo' && accountType !== 'buyer' && (growthUnlocked
            ? <AdVideoMaker isAdmin={isAdmin} />
            : lockedNotice('AD Video Maker', 'Make an ad video for your project from your photos and clips.'))}
          {activeTab === 'bannerMaker' && accountType !== 'buyer' && <BannerMaker properties={properties} />}
          {activeTab === 'interiorStudio' && accountType !== 'buyer' && <InteriorStudio properties={properties} />}
          {activeTab === 'adCampaigns' && accountType !== 'buyer' && (growthUnlocked ? (
            <div>
              <h1 className="text-2xl font-black text-slate-950">Ad Campaigns</h1>
              <p className="mb-4 mt-1 text-sm text-slate-600">
                Lead ads for your projects on Facebook, Instagram and Google. Every lead lands in Marketing Leads and gets your project details on WhatsApp.
              </p>
              <AdCampaignsPanel refreshKey={adCampaignsKey} onOpenLeads={(id) => openMarketingLeads(id)} />
            </div>
          ) : lockedNotice('Ad Campaigns', 'Run lead ads for your projects on Facebook, Instagram and Google.'))}

          {promotePropertyId && (
            <PromoteProjectModal
              propertyId={promotePropertyId}
              onClose={() => setPromotePropertyId('')}
              onDone={() => {
                setPromotePropertyId('');
                loadCampaignPlan();
                setAdCampaignsKey((k) => k + 1);
                setActiveTab('adCampaigns');
              }}
            />
          )}

          {activeTab === 'marketingLeads' && (
            <MarketingLeadsPanel
              projects={marketingProjects}
              leads={adLeads}
              loading={loadingMarketingLeads}
              projectFilter={marketingProjectFilter}
              onProjectFilterChange={setMarketingProjectFilter}
              onLeadUpdated={(updated) =>
                setMarketingLeads((prev) => prev.map((l) => (l._id === updated._id ? updated : l)))
              }
              workspace={workspace}
              assignees={assignees}
              aiCalling={aiCalling}
              onLeadsUpdated={(updated) => {
                const byId = Object.fromEntries(updated.map((l) => [l._id, l]));
                setMarketingLeads((prev) => prev.map((l) => byId[l._id] || l));
              }}
            />
          )}

          {activeTab === 'team' && (accountType === 'builder' || workspace?.seesAll) && (growthUnlocked
            ? <TeamPanel onChanged={fetchMarketingLeads} />
            : lockedNotice('Team', 'Add agents and teammates, and share leads with them.'))}

          {activeTab === 'aiCalling' && (['builder', 'owner'].includes(accountType) || workspace?.seesAll || aiCalling?.enabled || aiCalling?.hasCalls) && (growthUnlocked
            ? <AiCallingPanel />
            : lockedNotice('AI Calling', 'An AI voice agent calls every new lead within minutes, in their language.'))}

          {activeTab === 'aiPlan' && showAiPlan && <AiCallingPlan onOpenCalls={() => { setActiveTab('aiCalling'); navigate('/dashboard'); }} />}

          {activeTab === 'myLeads' && (accountType === 'builder' || isTeamMember) && (
            <div>
              <h1 className="text-2xl font-black text-slate-950">Direct Leads</h1>
              <p className="mt-1 text-sm text-slate-600">
                Buyers you add yourself (site visits, HomeFeet portal, other campaigns, referrals) and owners you've requested contact for.
              </p>
              <DirectLeadAdd
                projects={addableProjects}
                onAdded={(lead, merged) => {
                  if (merged || !marketingProjects.some((p) => p.propertyId === lead.propertyId)) { fetchMarketingLeads(); return; }
                  setMarketingLeads((prev) => [lead, ...prev]);
                }}
              />
              {handLeads.length > 0 && (
                <div className="mt-5">
                  <h2 className="mb-3 text-lg font-black text-slate-900">Leads you added ({handLeads.length})</h2>
                  <MarketingLeadsPanel
                    projects={marketingProjects.filter((p) => handLeads.some((l) => l.propertyId === p.propertyId))}
                    leads={handLeads}
                    loading={false}
                    projectFilter={directProjectFilter}
                    onProjectFilterChange={setDirectProjectFilter}
                    onLeadUpdated={(updated) => setMarketingLeads((prev) => prev.map((l) => (l._id === updated._id ? updated : l)))}
                    workspace={workspace}
                    assignees={assignees}
                    aiCalling={aiCalling}
                    onLeadsUpdated={(updated) => {
                      const byId = Object.fromEntries(updated.map((l) => [l._id, l]));
                      setMarketingLeads((prev) => prev.map((l) => byId[l._id] || l));
                    }}
                  />
                </div>
              )}
              <h2 className="mt-6 text-lg font-black text-slate-900">Owners you contacted{myLeads.length > 0 && ` (${myLeads.length})`}</h2>

              {loadingMyLeads ? (
                <div className="mt-6 rounded-lg border border-slate-200 bg-white p-10 text-center shadow-sm">
                  <p className="text-sm text-slate-500">Loading...</p>
                </div>
              ) : myLeads.length === 0 ? (
                <div className="mt-6 rounded-lg border border-slate-200 bg-white p-10 text-center shadow-sm">
                  <Users className="mx-auto h-8 w-8 text-teal-700" />
                  <p className="mt-3 text-sm text-slate-500">
                    You haven't requested contact for any owners yet. Once you do, they'll show up here to track.
                  </p>
                </div>
              ) : (
                <div className="mt-5 space-y-4">
                  {myLeads.map((lead) => {
                    const property = lead.propertyId || {};
                    const isSaving = savingLeadId === lead._id;
                    const followUpDue = Boolean(lead.nextFollowUpAt) && new Date(lead.nextFollowUpAt) <= new Date();
                    const stage = lead.crmStage || 'new';
                    // A lead this team member handed over: view only.
                    const leadReadOnly = Boolean(workspace && !workspace.seesAll && lead.assignedTo !== workspace.memberId);
                    return (
                      <div
                        key={lead._id}
                        className={`overflow-hidden rounded-lg border bg-white p-5 shadow-sm ${followUpDue ? 'border-amber-400' : 'border-slate-200'}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                              <MapPin className="h-4 w-4 text-slate-400" />
                              {property.societyName || property.locality || 'Property'}
                            </p>
                            <p className="mt-0.5 text-sm text-slate-600">{property.locality}, {property.city}</p>
                            <p className="mt-1 text-xs font-semibold text-slate-500">
                              Requested {lead.timestamp ? formatDate(lead.timestamp) : ''} · Owner response: <span className="capitalize">{lead.status}</span>
                            </p>
                            {lead.contact && (
                              <div className="mt-1.5 flex flex-wrap gap-3 text-xs">
                                {lead.contact.phone && (
                                  <a href={`tel:${lead.contact.phone}`} className="flex items-center gap-1 font-bold text-teal-700 hover:underline">
                                    <Phone className="h-3.5 w-3.5" /> {lead.contact.phone}
                                  </a>
                                )}
                                {lead.contact.email && (
                                  <a href={`mailto:${lead.contact.email}`} className="flex items-center gap-1 font-semibold text-slate-600 hover:underline">
                                    <Mail className="h-3.5 w-3.5" /> {lead.contact.email}
                                  </a>
                                )}
                              </div>
                            )}
                          </div>
                          <select
                            value={stage}
                            disabled={isSaving || leadReadOnly}
                            onChange={(e) => updateLeadCrm(lead._id, { crmStage: e.target.value })}
                            className={`rounded-full border px-3 py-1.5 text-xs font-bold uppercase tracking-wide disabled:cursor-not-allowed disabled:opacity-60 ${CRM_STAGE_STYLES[stage] || CRM_STAGE_STYLES.new}`}
                          >
                            {CRM_STAGE_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}
                                disabled={Boolean(workspace) && !workspace!.stages.includes(option.value) && option.value !== stage}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        {workspace?.canAssign && assignees.length > 1 ? (
                          <select
                            value={lead.assignedTo || ''}
                            onChange={(e) => assignDirectLead(lead._id, e.target.value)}
                            className={`mt-2 rounded-full border px-2.5 py-1 text-xs font-semibold ${lead.assignedTo ? 'border-teal-300 bg-teal-50 text-teal-800' : 'border-dashed border-slate-300 text-slate-500'}`}
                          >
                            <option value="">👤 Not assigned</option>
                            {assignees.map((a) => <option key={a.id} value={a.id}>👤 {a.name} · {ROLE_SHORT[a.role] || a.role}</option>)}
                          </select>
                        ) : leadReadOnly ? (
                          <span className="mt-2 inline-block rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
                            ↪ Handed over to {lead.assignedToName || 'someone'} · view only
                          </span>
                        ) : lead.assignedToName ? (
                          <span className="mt-2 inline-block rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800">
                            👤 {lead.assignedTo === workspace?.memberId ? 'You' : lead.assignedToName}
                          </span>
                        ) : null}

                        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                          <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                            Follow-up date:
                            <input
                              type="date"
                              value={lead.nextFollowUpAt ? String(lead.nextFollowUpAt).slice(0, 10) : ''}
                              disabled={isSaving || leadReadOnly}
                              onChange={(e) => updateLeadCrm(lead._id, { nextFollowUpAt: e.target.value || null })}
                              className="rounded-lg border border-slate-200 px-2 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                            />
                          </label>
                          {followUpDue && (
                            <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800">Follow-up due</span>
                          )}
                        </div>

                        {Array.isArray(lead.notes) && lead.notes.length > 0 && (
                          <div className="mt-3 space-y-1.5 rounded-lg bg-slate-50 p-3">
                            {lead.notes.map((note: any, index: number) => (
                              <p key={index} className="text-xs leading-5 text-slate-600">
                                <span className="font-semibold text-slate-800">{note.createdBy || 'You'}</span>
                                {' · '}{note.createdAt ? new Date(note.createdAt).toLocaleDateString() : ''}: {note.text}
                              </p>
                            ))}
                          </div>
                        )}

                        {!leadReadOnly && <div className="mt-3 flex gap-2">
                          <input
                            type="text"
                            value={noteDraftByLead[lead._id] || ''}
                            onChange={(e) => setNoteDraftByLead((prev) => ({ ...prev, [lead._id]: e.target.value }))}
                            placeholder="Add a note about this lead..."
                            className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                            disabled={isSaving}
                          />
                          <button
                            type="button"
                            onClick={() => addLeadNote(lead._id)}
                            disabled={isSaving || !(noteDraftByLead[lead._id] || '').trim()}
                            className="shrink-0 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Add Note
                          </button>
                        </div>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {!isAdmin && activeTab === 'subscription' && ['owner', 'mediator', 'buyer'].includes(accountType) && (
            <div>
              <h1 className="text-2xl font-black text-slate-950">Owner Contact Access</h1>
              <p className="mt-1 text-sm text-slate-600">
                Your first property's owner contact number is free. After that, send a request and wait for the owner
                to approve it, or buy a contact-reveal pack below for instant access without waiting.
              </p>

              <div className="mt-4 rounded-lg bg-teal-50 p-4 text-sm font-semibold text-teal-800">
                {buyerFreeContactUsed
                  ? 'Your free reveal has been used.'
                  : 'Your free reveal is available for your next property.'}
                {' '}You have {buyerContactCredits} paid credit{buyerContactCredits === 1 ? '' : 's'} remaining.
              </div>

              {buyerPlanMessage && (
                <div className="mt-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm font-semibold text-teal-800">
                  {buyerPlanMessage}
                </div>
              )}

              <div className="mt-5 grid gap-4 sm:grid-cols-3">
                {BUYER_CONTACT_PACKS.map((pack) => (
                  <div key={pack.packSize} className="flex flex-col rounded-lg border border-slate-200 bg-white p-5 text-center shadow-sm">
                    <KeyRound className="mx-auto h-6 w-6 text-teal-700" />
                    <p className="mt-3 text-sm font-bold uppercase tracking-wide text-slate-500">{pack.label}</p>
                    <p className="mt-2 text-2xl font-black text-slate-950">Rs. {pack.price.toLocaleString('en-IN')} <span className="text-xs font-bold text-slate-500">+ GST</span></p>
                    <p className="text-[11px] font-semibold text-slate-500">Rs. {withPlanGst(pack.price).toLocaleString('en-IN')} with 18% GST</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Rs. {Math.round(pack.price / pack.packSize).toLocaleString('en-IN')} per property + GST
                    </p>
                    <button
                      type="button"
                      disabled={loadingPack === pack.packSize}
                      onClick={() => handleBuyPack(pack)}
                      className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0AA6A6] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#088f8f] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {loadingPack === pack.packSize ? 'Processing...' : <><Check className="h-4 w-4" /> Buy</>}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!isAdmin && activeTab === 'subscription' && !['owner', 'mediator', 'buyer', 'builder'].includes(accountType) && (
            <div>
              <h1 className="text-2xl font-black text-slate-950">Subscription Plans</h1>
              <div className="mt-6 rounded-lg border border-slate-200 bg-white p-10 text-center shadow-sm">
                <p className="text-lg font-bold text-slate-800">Coming soon</p>
                <p className="mt-2 text-sm text-slate-500">Subscription plan details are not available to view yet. Check back soon.</p>
              </div>
            </div>
          )}

          {activeTab === 'subscription' && (isAdmin || ['owner', 'mediator', 'builder'].includes(accountType)) && (
            <div>
              <h1 className="text-2xl font-black text-slate-950">Subscription Plans</h1>
              <p className="mt-1 text-sm text-slate-600">Boost your property's visibility with a plan built for Owners and Agents.</p>

              {message && (
                <div className="mt-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm font-semibold text-teal-800">
                  {message}
                </div>
              )}

              <div className="mt-6 space-y-4 sm:hidden">
                {PLAN_TIERS.map((tier) => (
                  <div key={`m-${tier.value}`} className={`rounded-xl bg-white p-4 shadow-sm ${tier.mostPopular ? 'ring-2 ring-[#0AA6A6]' : 'ring-1 ring-slate-200'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-lg font-black text-slate-950">{tier.label}</p>
                        <p className="text-xs font-semibold text-teal-700">{tier.visibility} Listing Visibility</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xl font-black text-slate-950">Rs. {tier.price.toLocaleString('en-IN')} <span className="text-xs font-bold text-slate-500">+ GST</span></p>
                        <p className="text-[11px] font-semibold text-slate-500">Rs. {withPlanGst(tier.price).toLocaleString('en-IN')} with 18% GST</p>
                        {tier.mostPopular && <span className="mt-1 inline-block rounded-full bg-pink-100 px-2 py-0.5 text-[10px] font-bold uppercase text-pink-600">Most Popular</span>}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => togglePlanCard(`sub-${tier.value}`)}
                      aria-expanded={Boolean(openPlanCards[`sub-${tier.value}`])}
                      className="mt-3 flex w-full items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm font-bold text-teal-700 hover:bg-teal-50"
                    >
                      {openPlanCards[`sub-${tier.value}`] ? 'Hide plan details' : 'Show plan details'}
                      <ChevronDown className={`h-4 w-4 transition-transform ${openPlanCards[`sub-${tier.value}`] ? 'rotate-180' : ''}`} />
                    </button>
                    {openPlanCards[`sub-${tier.value}`] && (
                    <dl className="mt-2 divide-y divide-slate-100 border-t border-slate-100 text-sm">
                      {FEATURE_ROWS.map((row) => (
                        <div key={row.label} className="flex items-start justify-between gap-3 py-2">
                          <dt className="text-slate-500">{row.label}</dt>
                          <dd className="max-w-[55%] text-right font-semibold text-slate-800">{row.render(tier)}</dd>
                        </div>
                      ))}
                    </dl>
                    )}
                    {renderTierButton(tier)}
                  </div>
                ))}
              </div>
              <div className="mt-6 hidden overflow-x-auto sm:block">
                <div className="grid min-w-[800px] grid-cols-[220px_repeat(3,1fr)] gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200">
                  <div className="bg-white p-4" />
                  {PLAN_TIERS.map((tier) => (
                    <div
                      key={tier.value}
                      className={`relative bg-white p-4 text-center ${tier.mostPopular ? 'ring-2 ring-[#0AA6A6]' : ''}`}
                    >
                      {tier.mostPopular && (
                        <span className="absolute left-1/2 top-2 -translate-x-1/2 rounded-full bg-pink-100 px-2 py-0.5 text-[10px] font-bold uppercase text-pink-600">
                          Most Popular
                        </span>
                      )}
                      <p className="mt-3 text-lg font-black text-slate-950">{tier.label}</p>
                      <p className="mt-1 text-xs font-semibold text-teal-700">{tier.visibility} Listing Visibility</p>
                    </div>
                  ))}

                  {FEATURE_ROWS.map((row) => (
                    <React.Fragment key={row.label}>
                      <div className="bg-white p-4 text-sm font-semibold text-slate-700">{row.label}</div>
                      {PLAN_TIERS.map((tier) => (
                        <div key={`${row.label}-${tier.value}`} className="bg-white p-4 text-center text-sm text-slate-700">
                          {row.render(tier)}
                        </div>
                      ))}
                    </React.Fragment>
                  ))}

                  <div className="bg-white p-4" />
                  {PLAN_TIERS.map((tier) => (
                    <div key={`${tier.value}-price`} className="bg-white p-4 text-center">
                      <p className="text-xl font-black text-slate-950">Rs. {tier.price.toLocaleString('en-IN')} <span className="text-xs font-bold text-slate-500">+ GST</span></p>
                        <p className="text-[11px] font-semibold text-slate-500">Rs. {withPlanGst(tier.price).toLocaleString('en-IN')} with 18% GST</p>
                      {renderTierButton(tier)}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'socialMedia' && (isAdmin || ['owner', 'mediator', 'builder'].includes(accountType)) && (
            <div>
              <h1 id="social-media-plans" className="scroll-mt-24 text-2xl font-black text-slate-950">Social Media Marketing Plans</h1>
              <p className="mt-1 text-sm text-slate-600">
                We run Facebook, Instagram and Google ads for your project and send the leads to you. The ad budget is additional, as per your budget.
              </p>
              {!campaignPlan.admin && !campaignPlan.active && campaignPlan.trialAvailable && (
                <p className="mt-4 text-sm font-semibold text-amber-700">
                  New here? Try it free for 30 days: 1 project, no payment. Like it? Continue with a plan and pay by auto-debit when the trial ends.
                </p>
              )}
              {campaignPlan.active && !campaignPlan.admin && (
                <div className="mt-5 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200 lg:flex lg:items-center lg:gap-6">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-white ${campaignPlan.status === 'trial' ? 'bg-amber-500' : 'bg-teal-600'}`}><Check className="h-6 w-6" /></span>
                  <div className="min-w-0 flex-1">
                    <p className={`text-xs font-bold uppercase tracking-wide ${campaignPlan.status === 'trial' ? 'text-amber-700' : 'text-teal-700'}`}>
                      {campaignPlan.status === 'trial' ? `Free trial: ${campaignPlan.daysLeft} day${campaignPlan.daysLeft === 1 ? '' : 's'} left` : 'Your active plan'}
                    </p>
                    <p className="text-lg font-black text-slate-950">{campaignPlan.status === 'trial' ? '30-Day Free Trial' : `${campaignPlan.label} Plan`}</p>
                    <p className="text-xs text-slate-600">
                      {campaignPlan.autoRenew
                        ? (campaignPlan.nextTier
                          ? `Auto-debit set: ${CAMPAIGN_PLANS.find((p) => p.value === campaignPlan.nextTier)?.label} plan starts ${fmtDate(campaignPlan.nextStartsAt)}.`
                          : `Auto-debit on: renews ${fmtDate(campaignPlan.expiresAt)}.`)
                        : campaignPlan.status === 'trial'
                          ? 'Like it? Choose a plan below and click Continue. Nothing is charged until the trial ends.'
                          : 'No auto-renewal: the plan ends on the date shown. Subscribe again to continue.'}
                      {campaignPlan.autoRenew && (
                        <button type="button" onClick={cancelCampaignAutoDebit} disabled={campaignPlanSending === 'cancel'} className="ml-2 font-semibold text-red-600 underline hover:text-red-700 disabled:opacity-60">
                          Cancel auto-debit
                        </button>
                      )}
                    </p>
                  </div>
                  </div>
                  <div className="mt-4 grid shrink-0 grid-cols-2 gap-3 lg:mt-0 lg:flex">
                  <div className="rounded-lg bg-white px-4 py-2 text-center shadow-sm ring-1 ring-teal-100">
                    <p className="text-xl font-black text-teal-700">{campaignPlan.projectIds.length} of {campaignPlan.limit}</p>
                    <p className="text-xs font-semibold text-slate-600">projects in use</p>
                  </div>
                  {campaignPlan.expiresAt && (
                    <div className="rounded-lg bg-white px-4 py-2 text-center shadow-sm ring-1 ring-amber-100">
                      <p className="text-xl font-black text-amber-600">{fmtDate(campaignPlan.expiresAt)}</p>
                      <p className="text-xs font-semibold text-slate-600">{campaignPlan.status === 'trial' ? 'trial ends' : campaignPlan.autoRenew ? 'next renewal' : 'valid till'}</p>
                    </div>
                  )}
                  </div>
                </div>
              )}
              {campaignPlanMessage && (
                <div className="mt-4 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm font-semibold text-teal-800">{campaignPlanMessage}</div>
              )}
              <div className="mt-6 space-y-4 sm:hidden">
                {CAMPAIGN_PLANS.map((plan) => (
                  <div key={`m-${plan.value}`} className={`rounded-xl bg-white p-4 shadow-sm ${plan.mostPopular ? 'ring-2 ring-[#0AA6A6]' : 'ring-1 ring-slate-200'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[16.2px] font-black text-slate-950">{plan.label}</p>
                        <p className="text-[10.8px] font-semibold text-teal-700">{plan.months === 1 ? 'per month' : `for ${plan.months} months`}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-[18px] font-black text-slate-950">Rs. {plan.price.toLocaleString('en-IN')} <span className="text-[10.8px] font-bold text-slate-500">+ GST</span></p>
                        <p className="text-[10px] font-semibold text-slate-500">Rs. {withPlanGst(plan.price).toLocaleString('en-IN')} with 18% GST</p>
                        {plan.mostPopular && <span className="mt-1 inline-block rounded-full bg-pink-100 px-2 py-0.5 text-[9px] font-bold uppercase text-pink-600">Most Popular</span>}
                      </div>
                    </div>
                    {campaignPlan.active && campaignPlan.status === 'active' && campaignPlan.tier === plan.value && (
                      <span className="mt-2 inline-block rounded-full bg-teal-600 px-3 py-0.5 text-[10px] font-bold uppercase text-white">Your plan</span>
                    )}
                    {campaignPlan.nextTier === plan.value && (
                      <span className="mt-2 inline-block rounded-full bg-amber-500 px-3 py-0.5 text-[10px] font-bold uppercase text-white">Starts {fmtDate(campaignPlan.nextStartsAt)}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => togglePlanCard(`sm-${plan.value}`)}
                      aria-expanded={Boolean(openPlanCards[`sm-${plan.value}`])}
                      className="mt-3 flex w-full items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-[12.6px] font-bold text-teal-700 hover:bg-teal-50"
                    >
                      {openPlanCards[`sm-${plan.value}`] ? 'Hide plan details' : 'Show plan details'}
                      <ChevronDown className={`h-4 w-4 transition-transform ${openPlanCards[`sm-${plan.value}`] ? 'rotate-180' : ''}`} />
                    </button>
                    {openPlanCards[`sm-${plan.value}`] && (
                    <dl className="mt-2 divide-y divide-slate-100 border-t border-slate-100 text-[12.6px]">
                      {CAMPAIGN_FEATURE_ROWS.map((row) => (
                        <div key={row.label} className="flex items-start justify-between gap-3 py-2">
                          <dt className="text-slate-500">{row.label}</dt>
                          <dd className="max-w-[55%] text-right font-semibold text-slate-800">{row.render(plan)}</dd>
                        </div>
                      ))}
                    </dl>
                    )}
                    {renderCampaignPlanActions(plan)}
                  </div>
                ))}
              </div>
              <div className="mt-6 hidden overflow-x-auto sm:block">
                <div className="grid min-w-[800px] grid-cols-[220px_repeat(3,1fr)] gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200">
                  <div className="bg-white p-4" />
                  {CAMPAIGN_PLANS.map((plan) => (
                    <div key={plan.value} className={`relative bg-white p-4 text-center ${plan.mostPopular ? 'ring-2 ring-[#0AA6A6]' : ''}`}>
                      {plan.mostPopular && (
                        <span className="absolute left-1/2 top-2 -translate-x-1/2 rounded-full bg-pink-100 px-2 py-0.5 text-[9px] font-bold uppercase text-pink-600">
                          Most Popular
                        </span>
                      )}
                      <p className="mt-3 text-[16.2px] font-black text-slate-950">{plan.label}</p>
                      <p className="mt-1 text-[10.8px] font-semibold text-teal-700">{plan.months === 1 ? 'per month' : `for ${plan.months} months`}</p>
                      {campaignPlan.active && campaignPlan.status === 'active' && campaignPlan.tier === plan.value && (
                        <span className="mt-2 inline-block rounded-full bg-teal-600 px-3 py-0.5 text-[10px] font-bold uppercase text-white">Your plan</span>
                      )}
                      {campaignPlan.nextTier === plan.value && (
                        <span className="mt-2 inline-block rounded-full bg-amber-500 px-3 py-0.5 text-[10px] font-bold uppercase text-white">Starts {fmtDate(campaignPlan.nextStartsAt)}</span>
                      )}
                    </div>
                  ))}

                  {CAMPAIGN_FEATURE_ROWS.filter((row) => SMM_SUMMARY_ROWS.includes(row.label)).map((row) => (
                    <React.Fragment key={row.label}>
                      <div className="bg-white p-4 text-[12.6px] font-semibold text-slate-700">{row.label}</div>
                      {CAMPAIGN_PLANS.map((plan) => (
                        <div key={`${row.label}-${plan.value}`} className="bg-white p-4 text-center text-[12.6px] text-slate-700">
                          {row.render(plan)}
                        </div>
                      ))}
                    </React.Fragment>
                  ))}

                  <button
                    type="button"
                    onClick={() => togglePlanCard('sm-table')}
                    aria-expanded={Boolean(openPlanCards['sm-table'])}
                    className="col-span-4 flex items-center justify-center gap-2 bg-white p-3 text-[12.6px] font-bold text-teal-700 hover:bg-teal-50"
                  >
                    {openPlanCards['sm-table'] ? 'Hide plan details' : 'Show all plan details'}
                    <ChevronDown className={`h-4 w-4 transition-transform ${openPlanCards['sm-table'] ? 'rotate-180' : ''}`} />
                  </button>

                  {openPlanCards['sm-table'] && CAMPAIGN_FEATURE_ROWS.filter((row) => !SMM_SUMMARY_ROWS.includes(row.label)).map((row) => (
                    <React.Fragment key={row.label}>
                      <div className="bg-white p-4 text-[12.6px] font-semibold text-slate-700">{row.label}</div>
                      {CAMPAIGN_PLANS.map((plan) => (
                        <div key={`${row.label}-${plan.value}`} className="bg-white p-4 text-center text-[12.6px] text-slate-700">
                          {row.render(plan)}
                        </div>
                      ))}
                    </React.Fragment>
                  ))}

                  <div className="bg-white p-4" />
                  {CAMPAIGN_PLANS.map((plan) => (
                    <div key={`${plan.value}-price`} className="bg-white p-4 text-center">
                      <p className="text-[18px] font-black text-slate-950">Rs. {plan.price.toLocaleString('en-IN')} <span className="text-[10.8px] font-bold text-slate-500">+ GST</span></p>
                      <p className="text-[10px] font-semibold text-slate-500">Rs. {withPlanGst(plan.price).toLocaleString('en-IN')} with 18% GST</p>
                      {renderCampaignPlanActions(plan)}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          </>)}
        </main>
      </div>

      {planDisclaimer && (() => {
        const plan = planDisclaimer;
        const later = campaignPlan.active && !campaignPlan.admin && campaignPlan.expiresAt ? fmtDate(campaignPlan.expiresAt) : '';
        const price = `Rs. ${withPlanGst(plan.price).toLocaleString('en-IN')} (Rs. ${plan.price.toLocaleString('en-IN')} + 18% GST)`;
        const perMonth = `Rs. ${withPlanGst(Math.round(plan.price / plan.months)).toLocaleString('en-IN')}`;
        const span = plan.months === 1 ? 'month' : `${plan.months} months`;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="plan-disclaimer-title">
            <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
              <h2 id="plan-disclaimer-title" className="text-xl font-black text-slate-950">Before you subscribe: {plan.label} plan</h2>
              <p className="mt-1 text-sm text-slate-600">Please read these terms. Razorpay opens after you click Continue.</p>
              <ul className="mt-4 space-y-2.5 text-sm text-slate-700">
                <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" /><span><strong>{price}</strong> for {span}: promote {plan.value === 'monthly' ? '1 project' : plan.value === 'quarterly' ? 'up to 2 projects' : 'up to 3 projects'} for {plan.months * 30} days.</span></li>
                {plan.value === 'monthly' ? (
                  <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" /><span><strong>Auto-debit every month for 12 months</strong> by UPI Autopay, card or bank mandate. You can cancel anytime on this page; the month already paid runs to its end. After 12 months, subscribe again to continue.</span></li>
                ) : (
                  <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" /><span><strong>Auto-debit every month for {plan.months} months</strong> by UPI Autopay, card or bank mandate — <strong>{perMonth}/month</strong> (the {price} plan price split across {plan.months} months). You can cancel anytime on this page; the month already paid runs to its end. After {plan.months} months it ends — subscribe again to continue.</span></li>
                )}
                {later ? (
                  <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" /><span>Razorpay charges a <strong>refundable Rs. 5</strong> now to set up the mandate. <strong>{perMonth}</strong> is then debited each month{plan.months > 1 ? ` for ${plan.months} months` : ''}, starting <strong>{later}</strong> when your {campaignPlan.status === 'trial' ? 'free trial' : 'current plan'} ends, and the {plan.label} plan starts then.</span></li>
                ) : (
                  <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" /><span><strong>{perMonth}</strong> is charged now for the first month and the plan starts at once{plan.months > 1 ? `; the same is auto-debited each month for ${plan.months} months in all` : ''}.</span></li>
                )}
                <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" /><span>The <strong>ad budget is extra</strong>, paid separately for each campaign.</span></li>
                <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" /><span>Ad results (views, clicks and leads) depend on Facebook, Instagram and Google and are <strong>not guaranteed</strong>.</span></li>
              </ul>
              <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-lg bg-slate-50 p-3 text-sm font-semibold text-slate-800">
                <input type="checkbox" checked={planAgreed} onChange={(e) => setPlanAgreed(e.target.checked)} className="mt-0.5 h-5 w-5 accent-teal-600" />
                I have read and agree to these terms.
              </label>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => setPlanDisclaimer(null)} className="min-h-11 rounded-lg border border-slate-300 px-5 text-sm font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
                <button
                  type="button"
                  disabled={!planAgreed}
                  onClick={() => { setPlanDisclaimer(null); subscribeCampaignPlan(plan); }}
                  className="min-h-11 rounded-lg bg-[#0AA6A6] px-6 text-sm font-bold text-white hover:bg-[#088f8f] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Continue to payment
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {showLoginModal && (
        <LoginModal stayOnPage onClose={() => setShowLoginModal(false)} onLoginSuccess={() => setShowLoginModal(false)} />
      )}
    </div>
  );
};

export default Dashboard;
