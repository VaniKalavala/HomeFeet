import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUpDown,
  BadgeCheck,
  Bath,
  Bike,
  Car,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Clapperboard,
  Compass,
  Download,
  Drama,
  Droplet,
  Dumbbell,
  ExternalLink,
  FireExtinguisher,
  Flower2,
  Heart,
  IndianRupee,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Share2,
  Shield,
  ShieldCheck,
  Snowflake,
  Sofa,
  Sparkles,
  Sprout,
  Tag,
  Trees,
  Trophy,
  Users,
  UtensilsCrossed,
  Waves,
  X,
  Zap
} from 'lucide-react';
import { API_BASE, API_ORIGIN } from '../lib/api';
import LoginModal from './LoginModal';

const formatMoney = (value?: string) => {
  const rawValue = String(value || '');
  const rangeParts = rawValue.match(/\d[\d,]*/g);
  if (rangeParts && rangeParts.length >= 2 && /-|to/i.test(rawValue)) {
    return `${formatMoney(rangeParts[0])} to ${formatMoney(rangeParts[1])}`;
  }
  const num = Number(rawValue.replace(/,/g, '') || 0);
  if (!num) return '';
  return `Rs. ${num.toLocaleString('en-IN')}`;
};

const cleanType = (value?: string) =>
  value ? value.replace(/-/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase()) : 'Development';

const commercialDevelopmentTypes = ['commercial-plot', 'office-space', 'retail', 'hospitality', 'industrial'];
const apartmentLikeTypes = ['apartment', 'standalone', 'high-rise', 'gated-community', 'group-house'];

const propertyNumberPrefix = (property: any) => {
  const intent = String(property?.listingIntent || 'development').toLowerCase();
  const type = String(property?.developmentType || '').toLowerCase();
  if (commercialDevelopmentTypes.includes(type)) return 'CP';
  if (intent === 'sell' && apartmentLikeTypes.includes(type)) return 'SF';
  if (intent === 'buy') return 'BY';
  if (intent === 'sell') return 'SP';
  return 'DP';
};

const propertyStatePrefix = (property: any) => {
  const state = String(property?.state || property?.city || 'Telangana').replace(/[^a-z]/gi, '').toUpperCase();
  return (state || 'TEL').slice(0, 3).padEnd(3, 'X');
};

const propertyNumber = (property: any) => {
  const id = String(property?._id || '');
  const stableNumber = id
    .split('')
    .reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return `${propertyStatePrefix(property)}-${propertyNumberPrefix(property)}-${101 + (stableNumber % 900)}`;
};

const fallbackPropertyImage = 'https://images.unsplash.com/photo-1600607687920-4e2a09cf159d?auto=format&fit=crop&w=900&q=80';
const isDisplayableImage = (url = '') => url && !url.toLowerCase().includes('.pdf');

const AMENITY_ICONS: Record<string, typeof Sparkles> = {
  'Single Parking': Car,
  'Double Parking': Car,
  'Bike Parking': Bike,
  Lift: ArrowUpDown,
  'Power Backup': Zap,
  Security: Shield,
  Gym: Dumbbell,
  Clubhouse: Users,
  'Water Supply': Droplet,
  Park: Trees,
  'Swimming Pool': Waves,
  'Badminton Court': Trophy,
  'Cricket Court': CircleDot,
  'Food Court': UtensilsCrossed,
  'Waiting Lounge': Sofa,
  Amphitheater: Drama,
  'Sauna Bath': Bath,
  Spa: Flower2,
  'Skating Rink': Snowflake,
  'Vastu Compliant': Compass,
  'Landscaping & Tree Park': Sprout,
  'Mini Theatre': Clapperboard,
  'Fire Fighting System': FireExtinguisher
};

const AMENITY_PREVIEW_COUNT = 11;

const PropertyDetails: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [property, setProperty] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showContact, setShowContact] = useState(false);
  const [contact, setContact] = useState<{ phone?: string; email?: string } | null>(null);
  const [interestStatus, setInterestStatus] = useState('');
  const [interestId, setInterestId] = useState('');
  const [showSubscriptionModal, setShowSubscriptionModal] = useState(false);
  const [accessRequired, setAccessRequired] = useState('');
  const [accessListingIntent, setAccessListingIntent] = useState('');
  const [accessPropertyType, setAccessPropertyType] = useState('');
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [compareCandidates, setCompareCandidates] = useState<any[]>([]);
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);
  const [showComparison, setShowComparison] = useState(false);
  const [showAllAmenities, setShowAllAmenities] = useState(false);
  const [showFullDescription, setShowFullDescription] = useState(false);
  const contactCardRef = useRef<HTMLDivElement | null>(null);
  const [activeBhkGroupIndex, setActiveBhkGroupIndex] = useState(0);
  const [isShortlisted, setIsShortlisted] = useState(false);
  const [shortlistLoading, setShortlistLoading] = useState(false);
  const [activeFloorPlanUnitIndex, setActiveFloorPlanUnitIndex] = useState(0);
  const [activeFloorPlanImageIndex, setActiveFloorPlanImageIndex] = useState(0);
  const [floorPlanView, setFloorPlanView] = useState<'3D' | '2D'>('3D');
  const floorPlanSizeTabsRef = useRef<HTMLDivElement | null>(null);

  const token = localStorage.getItem('token');
  const accountType = localStorage.getItem('accountType') || 'owner';
  const isOwnerOrMediator = ['owner', 'mediator', 'buyer'].includes(accountType);
  const buyerFreeContactUsed = localStorage.getItem('buyerFreeContactUsed') === 'true';
  const buyerContactCredits = Number(localStorage.getItem('buyerContactCredits') || 0);
  const buyerHasInstantAccess = !buyerFreeContactUsed || buyerContactCredits > 0;
  const detailListingIntent = String(property?.listingIntent || accessListingIntent || '').toLowerCase();
  const detailPropertyType = String(property?.developmentType || accessPropertyType || '').toLowerCase();
  const isBuyerRequirementListing = detailListingIntent === 'buy';
  const isBuyerMarketplaceListing = detailListingIntent === 'sell' || detailPropertyType === 'commercial-plot';
  const membershipUrl = `/subscription-plans?redirect=${encodeURIComponent(`/property/${id || ''}`)}`;
  const contactPartyLabel = isBuyerRequirementListing ? 'Buyer' : 'Owner';
  const marketplaceAccessCopy = isBuyerRequirementListing
    ? 'Owners and mediators need an active subscription to access buyer requirement details and buyer contact information.'
    : isBuyerMarketplaceListing
      ? 'Buyers and land seekers need an active subscription to explore sell plots, commercial plots, complete details, and owner or mediator contact information.'
      : 'To access complete property details, please upgrade your membership.';
  const continueBrowsing = () => {
    const previousPath = document.referrer && document.referrer.startsWith(window.location.origin)
      ? `${new URL(document.referrer).pathname}${new URL(document.referrer).search}`
      : '';

    if (previousPath && previousPath !== window.location.pathname) {
      navigate(previousPath);
      return;
    }

    navigate(-1);
  };

  useEffect(() => {
    const fetchProperty = async () => {
      if (!token) {
        setLoading(false);
        return;
      }

      setLoading(true);
      setAccessRequired('');
      setAccessListingIntent('');
      setAccessPropertyType('');
      setContact(null);
      setShowContact(false);

      try {
        const res = await fetch(`${API_BASE}/properties/${id}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json();
        if (res.ok) {
          setProperty(data.project);
          setActiveImageIndex(0);
          setAccessRequired('');
          const ownerPhone = data.project?.contactPhone || data.project?.phone;
          const ownerEmail = data.project?.contactEmail;
          if (ownerPhone || ownerEmail) {
            setContact({ phone: ownerPhone, email: ownerEmail });
          }
        } else if (data.accessRequired) {
          setAccessRequired(data.accessRequired);
          setAccessListingIntent(data.listingIntent || '');
          setAccessPropertyType(data.propertyType || '');
          setProperty(null);
        } else {
          console.error('Failed to fetch property:', data.error);
        }
      } catch (err) {
        console.error('Error fetching property:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchProperty();
  }, [id, token]);

  useEffect(() => {
    if (!token || !id) {
      setIsShortlisted(false);
      return;
    }
    let cancelled = false;
    fetch(`${API_BASE}/my-shortlist`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? res.json() : []))
      .then((entries) => {
        if (cancelled || !Array.isArray(entries)) return;
        setIsShortlisted(entries.some((entry: any) => entry.property?._id === id));
      })
      .catch(() => { if (!cancelled) setIsShortlisted(false); });
    return () => { cancelled = true; };
  }, [id, token]);

  const toggleShortlist = async () => {
    if (!token) {
      setShowLoginModal(true);
      return;
    }
    setShortlistLoading(true);
    try {
      if (isShortlisted) {
        await fetch(`${API_BASE}/shortlist/${id}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` }
        });
        setIsShortlisted(false);
      } else {
        await fetch(`${API_BASE}/shortlist`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ propertyId: id })
        });
        setIsShortlisted(true);
      }
    } catch (err) {
      console.error('Unable to update shortlist:', err);
    } finally {
      setShortlistLoading(false);
    }
  };

  useEffect(() => {
    if (!property?.locality) {
      setCompareCandidates([]);
      setSelectedCompareIds([]);
      setShowComparison(false);
      return;
    }
    const fetchCompareCandidates = async () => {
      try {
        const params = new URLSearchParams({ q: property.locality });
        if (property.city) params.set('city', property.city);
        const res = await fetch(`${API_BASE}/search?${params.toString()}`);
        const data = await res.json();
        if (!res.ok || !Array.isArray(data)) return;
        const seenProjects = new Set<string>([
          (property.projectName || property.societyName || '').trim().toLowerCase()
        ].filter(Boolean));
        const candidates = data.filter((candidate: any) => {
          if (candidate._id === property._id) return false;
          const key = (candidate.projectName || candidate.societyName || '').trim().toLowerCase();
          if (!key || seenProjects.has(key)) return false;
          seenProjects.add(key);
          return true;
        }).slice(0, 6);
        setCompareCandidates(candidates);
        setSelectedCompareIds([]);
        setShowComparison(false);
      } catch (err) {
        console.error('Error fetching comparable properties:', err);
      }
    };
    fetchCompareCandidates();
  }, [property?._id, property?.locality, property?.city]);

  const toggleCompareSelection = (propertyId: string) => {
    setSelectedCompareIds(prev =>
      prev.includes(propertyId) ? prev.filter(pid => pid !== propertyId) : [...prev, propertyId].slice(0, 3)
    );
  };

  const comparisonProperties = useMemo(() => {
    if (!property) return [];
    const selected = compareCandidates.filter((candidate) => selectedCompareIds.includes(candidate._id));
    return [property, ...selected];
  }, [property, compareCandidates, selectedCompareIds]);

  const title = useMemo(() => {
    if (!property) return '';
    return property.projectName || property.societyName || `${cleanType(property.developmentType)} opportunity in ${property.locality || property.city || 'Hyderabad'}`;
  }, [property]);

  const location = property?.locality && property?.city
    ? `${property.locality}, ${property.city}`
    : property?.city || property?.location || 'Hyderabad';
  const sharePreviewUrl = property ? `${window.location.origin}/share/property/${property._id}` : '';

  const mapEmbedSrc = useMemo(() => {
    if (!property) return '';
    let lat: number | null = null;
    let lng: number | null = null;
    if (property.coordinates) {
      try {
        const parsed = JSON.parse(property.coordinates);
        if (parsed?.lat && parsed?.lng) {
          lat = Number(parsed.lat);
          lng = Number(parsed.lng);
        }
      } catch {
        // property.coordinates isn't JSON — fall through to the map-link regex below
      }
    }
    if ((lat === null || lng === null) && property.map) {
      const match = property.map.match(/(-?\d{1,3}\.\d+),\s*(-?\d{1,3}\.\d+)/);
      if (match) {
        lat = Number(match[1]);
        lng = Number(match[2]);
      }
    }
    const query = lat !== null && lng !== null && !Number.isNaN(lat) && !Number.isNaN(lng)
      ? `${lat},${lng}`
      : location;
    return `https://www.google.com/maps?q=${encodeURIComponent(query)}&z=15&output=embed`;
  }, [property, location]);
  const whatsappShareUrl = (() => {
    if (!property) return '';
    const priceRange = (() => {
      if (Array.isArray(property.floorPlanUnits) && property.floorPlanUnits.length) {
        const prices = property.floorPlanUnits
          .map((u: any) => Number(String(u.price || '').replace(/,/g, '')))
          .filter((n: number) => n > 0);
        if (prices.length) {
          const min = Math.min(...prices), max = Math.max(...prices);
          return min === max ? formatMoney(String(min)) : `${formatMoney(String(min))} - ${formatMoney(String(max))}`;
        }
      }
      return formatMoney(property.totalBudget) || formatMoney(property.squareFeetPrice) || 'Price on request';
    })();
    const size = property.flatSize
      ? `${property.flatSize} sq.ft.`
      : property.totalArea
        ? `${property.totalArea} ${property.areaUnit || 'Sq Yd'}`
        : '';
    const amenities: string[] = Array.isArray(property.selectedAmenities) ? property.selectedAmenities.slice(0, 3) : [];
    const lines = [
      `🏠 *Don't miss out!*`,
      `We noticed you're searching for amazing projects. Well, guess what? Your search ends here!`,
      ``,
      `📍 Checkout *${title}* in *${location}* - an amazing project worth exploring!`,
      ``,
      `*Key details -*`,
      `💰 Price: ${priceRange}`,
      property.bedrooms ? `🛏️ Type: *${property.bedrooms} ${cleanType(property.developmentType)}*` : `🏘️ Type: *${cleanType(property.developmentType)}*`,
      size ? `📐 Size: ${size}` : '',
      ``,
      `*Additional info -*`,
      property.possessionDate ? `📅 Possession: ${property.possessionDate}` : property.possessionStatus ? `📅 Status: ${property.possessionStatus}` : '',
      amenities.length ? `🎯 Top Amenities: ${amenities.join(', ')}` : '',
      ``,
      `🚀 For floor plans, amenities, and more details visit`,
      sharePreviewUrl,
      ``,
      `🔥 Don't miss out—contact the seller before it's gone! ⏳`,
    ].filter(line => line !== undefined && !(line === '' && false));
    return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
  })();
  const currentUserPhone = localStorage.getItem('phone') || '';
  const isOwnListing = property
    ? Boolean(
        currentUserPhone &&
        (property.phone === currentUserPhone || property.contactPhone === currentUserPhone)
      )
    : false;
  const galleryImages = property
    ? (Array.isArray(property.images) && property.images.length ? property.images : (property.imageUrl ? [property.imageUrl] : []))
    : [];
  const heroImageUrl = property
    ? galleryImages[activeImageIndex] || property.imageUrl || (isDisplayableImage(property.plotDiagramUrl) ? property.plotDiagramUrl : '')
    : '';
  const isGeneratedDiagramHero = property ? !galleryImages.length && !property.imageUrl && Boolean(heroImageUrl) : false;

  useEffect(() => {
    if (!isLightboxOpen || !galleryImages.length) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsLightboxOpen(false);
      if (event.key === 'ArrowRight') setActiveImageIndex((current) => (current + 1) % galleryImages.length);
      if (event.key === 'ArrowLeft') setActiveImageIndex((current) => (current - 1 + galleryImages.length) % galleryImages.length);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLightboxOpen, galleryImages.length]);
  const isKarnatakaListing = property
    ? /\b(?:karnataka|bengaluru|bangalore)\b/i.test(`${property.state || ''} ${property.city || ''} ${property.location || ''}`)
    : false;
  const developerRatioLabel = isKarnatakaListing ? 'JV Ratio (Owner:Builder)' : 'Development Ratio (Owner : Builder)';

  const isApartmentListing = String(property?.developmentType || '').toLowerCase() === 'apartment';
  const apartmentLikeTypes = ['apartment', 'standalone', 'high-rise', 'gated-community', 'group-house'];
  const isApartmentLikeListing = apartmentLikeTypes.includes(String(property?.developmentType || '').toLowerCase());

  const heroAreaText = property
    ? (property.flatSizeMin && property.flatSizeMax
      ? `${property.flatSizeMin}–${property.flatSizeMax} Sq Ft`
      : (property.totalArea && !isApartmentLikeListing
        ? `${property.totalArea} ${property.areaUnit || ''}`
        : (property.flatSize ? `${property.flatSize} Sq Ft` : '')))
    : '';

  const details = property ? [
    { label: 'Project Total Units', value: property.projectTotalUnits },
    { label: 'Total Area', value: isApartmentLikeListing ? '' : (property.totalArea ? `${property.totalArea} ${property.areaUnit || ''}` : '') },
    { label: 'Square Feet Price', value: formatMoney(property.squareFeetPrice) },
    { label: 'Total Budget', value: formatMoney(property.totalBudget) },
    { label: 'Bedrooms', value: property.bedrooms },
    { label: 'Bathrooms', value: property.bathrooms },
    { label: developerRatioLabel, value: isApartmentListing ? '' : property.developerRatio },
    { label: 'Facing', value: isApartmentLikeListing ? '' : property.facing },
    { label: 'Flat Size', value: property.flatSize ? `${property.flatSize} Sq Ft` : '' },
    { label: 'Flat Size Range', value: property.flatSizeMin || property.flatSizeMax ? `${property.flatSizeMin || '-'} to ${property.flatSizeMax || '-'} Sq Ft` : '' },
    { label: 'Flat Facing', value: property.flatFacing },
    { label: 'Floor', value: property.floorNumber ? `${property.floorNumber}${property.totalFloors ? ` of ${property.totalFloors}` : ''}` : '' },
    { label: 'Furnishing', value: property.furnishingStatus },
    { label: 'Road Size', value: property.roadSize ? `${property.roadSize} ft` : '' },
    { label: 'Frontage', value: property.frontageWidth ? `${property.frontageWidth} ft` : '' },
    { label: 'Road Facing Direction', value: property.roadFacingDirection },
    { label: 'Zoning', value: property.zoningClassification },
  ].filter((item) => item.value) : [];

  const amenities: string[] = Array.isArray(property?.selectedAmenities) ? property.selectedAmenities : [];

  const floorPlanUnits: Array<{ bedrooms: string; size: string; price: string; plotSizeSqYd?: string; dimension?: string; unitFacing?: string; imageUrl: string; imageUrls?: string[]; rooms: { name: string; dimension: string }[] }> = property
    ? (Array.isArray(property.floorPlanUnits) && property.floorPlanUnits.length
      ? property.floorPlanUnits
      : (property.floorPlanUrl
        ? [{ bedrooms: (property.bedrooms || '').split(',')[0]?.trim() || '', size: property.flatSize || '', price: property.totalBudget || '', imageUrl: property.floorPlanUrl, imageUrls: [property.floorPlanUrl], rooms: [] }]
        : []))
    : [];

  const floorPlanGroups = floorPlanUnits.reduce((groups: Array<{ label: string; units: typeof floorPlanUnits }>, unit) => {
    const label = unit.bedrooms?.trim() || cleanType(property?.developmentType);
    const existingGroup = groups.find((group) => group.label === label);
    if (existingGroup) {
      existingGroup.units.push(unit);
    } else {
      groups.push({ label, units: [unit] });
    }
    return groups;
  }, []);

  const activeFloorPlanGroup = floorPlanGroups[activeBhkGroupIndex] || floorPlanGroups[0];
  const selectedFloorPlanUnit = activeFloorPlanGroup?.units[activeFloorPlanUnitIndex] || activeFloorPlanGroup?.units[0];
  const localityHighlights = property?.localityHighlights || '';
  const projectHighlights = property?.projectHighlights || '';

  const handleShowContact = async () => {
    const builderStatus = localStorage.getItem('builderVerificationStatus');

    if (!token) {
      setShowLoginModal(true);
      return;
    }
    if (isOwnerOrMediator && (contact || isOwnListing)) {
      setShowContact(true);
      return;
    }
    if (!isOwnerOrMediator && accountType !== 'builder') {
      alert('Only builders, owners, and agents can request owner contact.');
      return;
    }
    if (accountType === 'builder' && builderStatus !== 'approved') {
      alert('Your builder verification must be approved before owner contact access is enabled.');
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/interests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          propertyId: property._id,
          message: `I am interested in ${property.locality || 'this property'}`
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to request contact');

      setInterestStatus(data.interest?.status || 'requested');
      setInterestId(data.interest?._id || '');
      setContact(data.contact);
      setShowContact(Boolean(data.contactUnlocked));
      if (data.subscription) {
        if (isOwnerOrMediator) {
          localStorage.setItem('buyerFreeContactUsed', String(Boolean(data.subscription.buyerFreeContactUsed)));
          localStorage.setItem('buyerContactCredits', String(data.subscription.buyerContactCredits || 0));
        } else {
          localStorage.setItem('builderSubscriptionPlan', data.subscription.plan || 'none');
          localStorage.setItem('builderSubscriptionExpiresAt', data.subscription.expiresAt || '');
          localStorage.setItem('contactUnlocksUsed', String((2 - Number(data.subscription.freeRemaining || 0))));
          localStorage.setItem('buyerContactCredits', String(data.subscription.buyerContactCredits || 0));
        }
      }
      if (data.paymentRequired && !isOwnerOrMediator) {
        setShowSubscriptionModal(true);
      }
      if (!data.contactUnlocked) alert(data.message);
    } catch (err: any) {
      alert(err.message || 'Unable to request contact');
    }
  };

  const goToContactRevealPacks = () => {
    navigate(`/subscription-plans?redirect=${encodeURIComponent(`/property/${id || ''}`)}`);
  };

  if (!token && !loading) {
    return (
      <div className="min-h-screen bg-slate-50 py-16">
        <div className="ld-container">
          <div className="mx-auto max-w-2xl rounded-lg border border-slate-200 bg-white p-8 text-center shadow-xl">
            <Lock className="mx-auto mb-4 h-10 w-10 text-orange-700" />
            <h1 className="text-3xl font-black text-slate-950">Login required</h1>
            <p className="mt-3 text-slate-600">Property details are available only to logged-in users.</p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <button onClick={() => setShowLoginModal(true)} className="ld-btn-primary">Login to View Details</button>
              <Link to="/properties" className="ld-btn-ghost">Back to Properties</Link>
            </div>
          </div>
        </div>
        {showLoginModal && <LoginModal onClose={() => setShowLoginModal(false)} onLoginSuccess={() => window.location.reload()} />}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 py-16">
        <div className="ld-container text-center text-slate-600">Loading property details...</div>
      </div>
    );
  }

  const membershipAccessRequired = accessRequired === 'marketplace_subscription' || accessRequired === 'mediator_subscription' || accessRequired === 'owner_subscription' || accessRequired === 'buyer_subscription';

  if (membershipAccessRequired && !property) {
    return (
      <div className="min-h-screen bg-slate-50 py-16">
        <div className="ld-container">
          <div className="mx-auto w-full max-w-lg rounded-lg border border-slate-200 bg-white p-7 text-center shadow-2xl">
            <Lock className="mx-auto h-11 w-11 text-orange-700" />
            <p className="ld-eyebrow mt-5">Membership Required</p>
            <h1 className="mt-2 text-3xl font-black text-slate-950">Upgrade your membership</h1>
            <p className="mt-4 leading-7 text-slate-600">
              {marketplaceAccessCopy}
            </p>
            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              <Link to={membershipUrl} className="ld-btn-primary">
                Membership <ArrowLeft className="h-5 w-5 rotate-180" />
              </Link>
              <button type="button" onClick={continueBrowsing} className="ld-btn-ghost">
                Continue Browsing
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!property) {
    return (
      <div className="min-h-screen bg-slate-50 py-16">
        <div className="ld-container">
          <div className="mx-auto max-w-2xl rounded-lg border border-slate-200 bg-white p-8 text-center shadow-xl">
            <h2 className="text-2xl font-black text-slate-950">Property Not Found</h2>
            <p className="mt-3 text-slate-600">The property does not exist, is not approved, or is no longer available.</p>
            <Link to="/properties" className="ld-btn-primary mt-6">
              <ArrowLeft className="h-5 w-5" /> Back to Properties
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-8">
      <div className="mx-auto max-w-[1600px] px-4 sm:px-6 lg:px-8">
        <div className="mb-5 flex flex-col justify-between gap-3 md:flex-row md:items-center">
          <Link to="/properties" className="inline-flex items-center gap-2 text-sm font-bold text-[#F97316] hover:text-orange-900">
            <ArrowLeft className="h-4 w-4" />
            Back to Properties
          </Link>
          <span className={`inline-flex w-fit items-center gap-2 rounded-full px-3 py-1 text-sm font-bold ${
            property.dealStatus === 'closed' ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'
          }`}>
            <Tag className="h-4 w-4" />
            {property.dealStatus === 'closed' ? 'Closed' : 'Open'}
          </span>
        </div>

        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="p-6 md:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                {/* Heading with builder logo before the project name */}
                <div className="flex flex-wrap items-center gap-3">
                  {property.companyLogoUrl && (
                    <img
                      src={`${API_ORIGIN}${property.companyLogoUrl}`}
                      alt={property.companyName || 'Builder logo'}
                      className="h-10 w-10 shrink-0 rounded-lg border border-slate-200 object-contain p-1"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                  )}
                  <h1 className="text-3xl font-black leading-tight text-slate-950 md:text-4xl">{title}</h1>
                </div>
                {property.companyName && (
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-600">
                    By {property.companyName}
                    {property.companyProjectCount > 1 && (
                      <span className="text-xs font-bold text-orange-700">
                        · {property.companyProjectCount} Total projects
                      </span>
                    )}
                  </p>
                )}

                {/* Location block */}
                <div className="mt-3 flex flex-wrap items-center gap-2 text-2xl text-slate-600">
                  <span>{location}</span>
                  <MapPin className="h-6 w-6 shrink-0 text-orange-700" />
                  {property.map && (
                    <a
                      href={property.map}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-bold text-orange-700 hover:text-orange-900"
                      title="View on Map"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </a>
                  )}
                  {property.landmark && (
                    <span className="text-slate-500">· Near {property.landmark.replace(/^near\s+/i, '')}</span>
                  )}
                </div>
                {(property.bedrooms || heroAreaText) && (
                  <p className="mt-1 text-[17.5px] font-semibold text-slate-700">
                    {[property.bedrooms, heroAreaText].filter(Boolean).join(' · ')}
                  </p>
                )}

                {/* Project type / Property No */}
                <div className="mt-3 flex flex-wrap gap-2">
                  {property.developmentType && (
                    <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-black uppercase tracking-wide text-[#F97316]">
                      {cleanType(property.developmentType)}
                    </span>
                  )}
                  {property.zoningClassification && (
                    <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-black uppercase tracking-wide text-[#F97316]">
                      {property.zoningClassification}
                    </span>
                  )}
                  <span
                    className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-black uppercase tracking-wide text-blue-800 shadow-sm"
                    title={`Property number ${propertyNumber(property)}`}
                  >
                    Property No: {propertyNumber(property)}
                  </span>
                </div>
              </div>

              {/* Action row */}
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => contactCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                  className="inline-flex items-center gap-2 rounded-full bg-slate-950 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-slate-800"
                >
                  <Phone className="h-4 w-4" />
                  Request Callback
                </button>
                <a
                  href={whatsappShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Share on WhatsApp"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 text-green-700 transition hover:bg-green-50"
                >
                  <Share2 className="h-4 w-4" />
                </a>
                <button
                  type="button"
                  onClick={toggleShortlist}
                  disabled={shortlistLoading}
                  title={isShortlisted ? 'Shortlisted' : 'Shortlist'}
                  className={`inline-flex h-10 w-10 items-center justify-center rounded-full border transition disabled:cursor-not-allowed disabled:opacity-60 ${
                    isShortlisted ? 'border-rose-200 bg-rose-50 text-rose-600' : 'border-slate-200 text-slate-500 hover:bg-rose-50 hover:text-rose-600'
                  }`}
                >
                  <Heart className={`h-4 w-4 ${isShortlisted ? 'fill-rose-600' : ''}`} />
                </button>
              </div>
            </div>

            {/* Gallery: mosaic - big image left, up to 2 stacked top-right, thumbnail row below */}
            <div className="mt-5">
              <div className="grid grid-cols-2 gap-2 h-72 md:h-[420px]">
                <div
                  onClick={() => galleryImages.length && setIsLightboxOpen(true)}
                  className={`relative h-full overflow-hidden rounded-lg bg-slate-200 ${galleryImages.length > 2 ? '' : 'col-span-2'} ${galleryImages.length ? 'cursor-zoom-in' : ''}`}
                >
                  <img
                    src={galleryImages[0] ? `${API_ORIGIN}${galleryImages[0]}` : (heroImageUrl ? `${API_ORIGIN}${heroImageUrl}` : fallbackPropertyImage)}
                    alt={title}
                    className={`h-full w-full ${isGeneratedDiagramHero ? 'bg-white object-contain p-4' : 'object-cover'}`}
                    onError={(e) => {
                      e.currentTarget.src = fallbackPropertyImage;
                      e.currentTarget.className = 'h-full w-full object-cover';
                    }}
                  />
                  <div className="absolute left-4 top-4 flex flex-wrap gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-3 py-1 text-xs font-black text-[#F97316] shadow">
                      <BadgeCheck className="h-4 w-4" /> Verified Listing
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/95 px-3 py-1 text-xs font-black text-slate-800 shadow">
                      <ShieldCheck className="h-4 w-4" /> Admin Reviewed
                    </span>
                  </div>
                </div>

                {galleryImages.length > 1 && (
                  <div className="grid h-full grid-cols-1 gap-2 sm:grid-cols-2">
                    {galleryImages.slice(1, 3).map((url, i) => {
                      const index = i + 1;
                      return (
                        <button
                          key={url}
                          type="button"
                          onClick={() => { setActiveImageIndex(index); setIsLightboxOpen(true); }}
                          className="relative h-full overflow-hidden rounded-lg bg-slate-200"
                        >
                          <img src={`${API_ORIGIN}${url}`} alt={`${title} photo ${index + 1}`} className="h-full w-full object-cover" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {galleryImages.length > 3 && (
                <div className={`mt-2 grid gap-2 ${
                  { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4' }[Math.min(galleryImages.slice(3, 7).length, 4)]
                }`}>
                  {galleryImages.slice(3, 7).map((url, i) => {
                    const index = i + 3;
                    const remaining = galleryImages.length - 7;
                    const isLastVisible = index === 6 && remaining > 0;
                    return (
                      <button
                        key={url}
                        type="button"
                        onClick={() => { setActiveImageIndex(index); setIsLightboxOpen(true); }}
                        className={`relative aspect-square overflow-hidden rounded-lg border-2 ${
                          index === activeImageIndex ? 'border-orange-500' : 'border-transparent'
                        }`}
                      >
                        <img
                          src={`${API_ORIGIN}${url}`}
                          alt={`${title} photo ${index + 1}`}
                          className="h-full w-full object-cover"
                        />
                        {isLastVisible && (
                          <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-sm font-black text-white">
                            +{remaining}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {property.floorToFloorHeight && (
              <div className="mt-3 rounded-lg border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-orange-100 text-orange-700">
                      <ArrowUpDown className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="font-black text-slate-950">Floor to floor height</p>
                      <p className="text-xs text-slate-500">More height means more space</p>
                    </div>
                  </div>
                  <p className="shrink-0 text-lg font-black text-slate-950">{property.floorToFloorHeight} ft</p>
                </div>
                <p className="mt-2 rounded-md bg-orange-50 px-3 py-1.5 text-center text-xs font-semibold text-orange-800">
                  Average height in Indian apartments is 9.8 ft
                </p>
              </div>
            )}

            {property.costSheetUrl && (
              <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <p className="text-xs font-black uppercase tracking-wide text-slate-500">Cost Sheet</p>
                <a
                  href={`${API_ORIGIN}${property.costSheetUrl}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                  className="mt-3 inline-flex items-center gap-2 rounded-lg bg-[#F97316] px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-[#C2410C]"
                >
                  <Download className="h-4 w-4" />
                  Download Cost Sheet
                </a>
              </div>
            )}

            {(property.advance || property.goodwill) && (
              <div className="mt-4 grid gap-3 rounded-lg bg-orange-50 p-4 sm:grid-cols-2">
                {property.goodwill && (
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-orange-700">Goodwill Amount</p>
                    <p className="text-xl font-black text-orange-950">{formatMoney(property.goodwill)}</p>
                  </div>
                )}
                {property.advance && (
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Advance Required</p>
                    <p className="text-xl font-black text-blue-950">{formatMoney(property.advance)}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        <div className="property-detail-grid mt-6 grid gap-6">
          <div className="space-y-6" style={{ gridArea: 'description' }}>
            {property.description && (
              <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-xl font-black text-slate-950">Description</h2>
                <p className={`mt-3 leading-7 text-slate-600 ${showFullDescription ? '' : 'line-clamp-3'}`}>
                  {property.description}
                </p>
                {property.description.length > 220 && (
                  <button
                    type="button"
                    onClick={() => setShowFullDescription((prev) => !prev)}
                    className="mt-2 inline-flex items-center gap-1 text-sm font-bold text-[#F97316] hover:text-orange-900"
                  >
                    {showFullDescription ? 'Read less' : 'Read more'}
                    {showFullDescription ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                  </button>
                )}
              </section>
            )}
          </div>

          <div className="space-y-6" style={{ gridArea: 'rest' }}>
            {details.length > 0 && (
              <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-xl font-black text-slate-950">
                  {property.projectName ? `${property.projectName} Overview` : 'Property Details'}
                </h2>
                <div className="mt-5 grid grid-cols-3 gap-3">
                  {details.map((detail) => (
                    <div key={detail.label}>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{detail.label}</p>
                      <p className="mt-1 text-slate-950">{detail.value}</p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {amenities.length > 0 && (
              <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-xl font-black text-slate-950">{title} Top Amenities</h2>
                <div className="mt-5 grid grid-cols-3 gap-4 sm:grid-cols-4 lg:grid-cols-6">
                  {(showAllAmenities ? amenities : amenities.slice(0, AMENITY_PREVIEW_COUNT)).map((amenity) => {
                    const AmenityIcon = AMENITY_ICONS[amenity] || Sparkles;
                    return (
                      <div key={amenity} className="flex flex-col items-center gap-2 text-center">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-orange-50 text-[#F97316]">
                          <AmenityIcon className="h-5 w-5" />
                        </div>
                        <p className="text-xs font-semibold leading-tight text-slate-700">{amenity}</p>
                      </div>
                    );
                  })}
                  {!showAllAmenities && amenities.length > AMENITY_PREVIEW_COUNT && (
                    <button
                      type="button"
                      onClick={() => setShowAllAmenities(true)}
                      className="flex flex-col items-center justify-center gap-1 rounded-lg border border-orange-200 bg-orange-50 p-3 text-center text-[#F97316] transition hover:bg-orange-100"
                    >
                      <span className="text-sm font-black">+{amenities.length - AMENITY_PREVIEW_COUNT} more</span>
                      <ChevronDown className="h-4 w-4" />
                    </button>
                  )}
                  {showAllAmenities && amenities.length > AMENITY_PREVIEW_COUNT && (
                    <button
                      type="button"
                      onClick={() => setShowAllAmenities(false)}
                      className="flex flex-col items-center justify-center gap-1 rounded-lg border border-orange-200 bg-orange-50 p-3 text-center text-[#F97316] transition hover:bg-orange-100"
                    >
                      <span className="text-sm font-black">Show less</span>
                      <ChevronUp className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </section>
            )}

            {(projectHighlights || localityHighlights) && (
              <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-xl font-black text-slate-950">Highlights</h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  {projectHighlights && (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-[#F97316]">Project Highlights</p>
                      <ul className="mt-1 space-y-1">
                        {projectHighlights.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => (
                          <li key={index} className="flex gap-2 text-sm leading-6 text-slate-700">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-orange-500" />
                            <span>{line.trim()}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {localityHighlights && (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-[#F97316]">Locality Top Highlights</p>
                      <ul className="mt-1 space-y-1">
                        {localityHighlights.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => (
                          <li key={index} className="flex gap-2 text-sm leading-6 text-slate-700">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-orange-500" />
                            <span>{line.trim()}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </section>
            )}

            {floorPlanUnits.length > 0 && (
              <section className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-100 p-6 pb-4">
                  <h2 className="text-xl font-black text-slate-950">{title} Floor Plans and Pricing</h2>
                </div>

                <div className="p-6">
                  {floorPlanGroups.length > 1 && (
                    <div>
                      <p className="mb-2 text-lg font-black text-slate-950">Available Configurations</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => { setActiveBhkGroupIndex(0); setActiveFloorPlanUnitIndex(0); setActiveFloorPlanImageIndex(0); }}
                          title="Show the first configuration"
                          className="rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 transition hover:border-orange-300"
                        >
                          All ({floorPlanUnits.length})
                        </button>
                        {floorPlanGroups.map((group, groupIndex) => (
                          <button
                            key={group.label}
                            type="button"
                            onClick={() => { setActiveBhkGroupIndex(groupIndex); setActiveFloorPlanUnitIndex(0); setActiveFloorPlanImageIndex(0); }}
                            className={`rounded-full border px-4 py-2 text-sm font-bold transition ${
                              groupIndex === activeBhkGroupIndex
                                ? 'border-orange-600 bg-orange-600 text-white'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-orange-300'
                            }`}
                          >
                            {group.label} ({group.units.length})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeFloorPlanGroup && activeFloorPlanGroup.units.length > 1 && (
                    <div className="mt-4 flex items-center gap-2 rounded-lg border border-slate-200 p-2">
                      <button
                        type="button"
                        onClick={() => floorPlanSizeTabsRef.current?.scrollBy({ left: -160, behavior: 'smooth' })}
                        className="shrink-0 rounded-full p-1 text-slate-500 hover:bg-slate-100"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <div ref={floorPlanSizeTabsRef} className="flex flex-1 gap-2 overflow-x-auto scroll-smooth">
                        {activeFloorPlanGroup.units.map((unit, unitIndex) => (
                          <button
                            key={unitIndex}
                            type="button"
                            onClick={() => { setActiveFloorPlanUnitIndex(unitIndex); setActiveFloorPlanImageIndex(0); }}
                            className={`shrink-0 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-bold ${
                              unitIndex === activeFloorPlanUnitIndex
                                ? 'bg-orange-50 text-orange-800 ring-1 ring-orange-600'
                                : 'text-slate-500 hover:bg-slate-50'
                            }`}
                          >
                            {unit.size ? `${unit.size} Sq Ft` : `Unit ${unitIndex + 1}`}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => floorPlanSizeTabsRef.current?.scrollBy({ left: 160, behavior: 'smooth' })}
                        className="shrink-0 rounded-full p-1 text-slate-500 hover:bg-slate-100"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {selectedFloorPlanUnit && (
                    <>
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
                        {formatMoney(selectedFloorPlanUnit.price) && (
                          <p className="text-2xl font-black text-slate-950">{formatMoney(selectedFloorPlanUnit.price)}</p>
                        )}
                        <div className="inline-flex rounded-full border border-slate-200 p-1">
                          {(['3D', '2D'] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => setFloorPlanView(mode)}
                              className={`rounded-full px-3 py-1 text-xs font-bold ${
                                floorPlanView === mode ? 'bg-orange-700 text-white' : 'text-slate-500'
                              }`}
                            >
                              {mode}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="mt-4">
                        {(() => {
                          const allImages = (selectedFloorPlanUnit.imageUrls && selectedFloorPlanUnit.imageUrls.length
                            ? selectedFloorPlanUnit.imageUrls
                            : selectedFloorPlanUnit.imageUrl ? [selectedFloorPlanUnit.imageUrl] : [])
                            .filter(isDisplayableImage);
                          const currentImg = allImages[activeFloorPlanImageIndex] || allImages[0];
                          if (!currentImg && !selectedFloorPlanUnit.imageUrl) return null;
                          if (!currentImg && selectedFloorPlanUnit.imageUrl) {
                            return (
                              <a href={`${API_ORIGIN}${selectedFloorPlanUnit.imageUrl}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-sm font-bold text-orange-700 hover:text-orange-900">
                                <Download className="h-4 w-4" /> View floor plan document
                              </a>
                            );
                          }
                          return (
                            <div className="relative">
                              <img
                                src={`${API_ORIGIN}${currentImg}`}
                                alt={`${title} floor plan ${activeFloorPlanImageIndex + 1}`}
                                className="w-full rounded-lg border border-slate-200 object-contain"
                              />
                              {allImages.length > 1 && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setActiveFloorPlanImageIndex(i => (i - 1 + allImages.length) % allImages.length)}
                                    className="absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-slate-950/60 text-white shadow-lg hover:bg-slate-950/80"
                                    aria-label="Previous image"
                                  >
                                    <ChevronLeft className="h-5 w-5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setActiveFloorPlanImageIndex(i => (i + 1) % allImages.length)}
                                    className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-slate-950/60 text-white shadow-lg hover:bg-slate-950/80"
                                    aria-label="Next image"
                                  >
                                    <ChevronRight className="h-5 w-5" />
                                  </button>
                                  <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1.5">
                                    {allImages.map((_, dotIdx) => (
                                      <button
                                        key={dotIdx}
                                        type="button"
                                        onClick={() => setActiveFloorPlanImageIndex(dotIdx)}
                                        className={`h-2 w-2 rounded-full transition ${dotIdx === activeFloorPlanImageIndex ? 'bg-white' : 'bg-white/40'}`}
                                        aria-label={`Image ${dotIdx + 1}`}
                                      />
                                    ))}
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      {selectedFloorPlanUnit.rooms.length > 0 && (
                        <div className="mt-4 flex gap-3 overflow-x-auto">
                          {selectedFloorPlanUnit.rooms.map((room, roomIndex) => (
                            <div key={roomIndex} className="shrink-0 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2">
                              <p className="text-xs font-semibold text-slate-700">{room.name}</p>
                              <p className="text-xs text-slate-500">{room.dimension}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  {(property.bedrooms || property.bathrooms || property.floorNumber || property.furnishingStatus || property.possessionStatus || selectedFloorPlanUnit?.unitFacing || property.flatFacing || selectedFloorPlanUnit?.size) && (
                    <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                      {[
                        { label: 'Bedrooms', value: activeFloorPlanGroup?.label || property.bedrooms },
                        { label: 'Bathrooms', value: (property.bhkBathrooms && activeFloorPlanGroup?.label && property.bhkBathrooms[activeFloorPlanGroup.label]) || property.bathrooms },
                        { label: isApartmentLikeListing ? 'Flat Size' : 'Villa Unit Size', value: selectedFloorPlanUnit?.size ? `${selectedFloorPlanUnit.size} Sq Ft` : '' },
                        { label: isApartmentLikeListing ? 'UDS (Undivided Share)' : 'Plot Area', value: selectedFloorPlanUnit?.plotSizeSqYd ? `${selectedFloorPlanUnit.plotSizeSqYd} Sq Yd` : '' },
                        { label: 'Facing', value: selectedFloorPlanUnit?.unitFacing || property.flatFacing },
                        { label: 'Floor', value: property.floorNumber ? `${property.floorNumber}${property.totalFloors ? ` of ${property.totalFloors}` : ''}` : '' },
                        { label: 'Furnishing', value: property.furnishingStatus },
                        { label: 'Possession', value: property.possessionStatus },
                      ].filter((item) => item.value).map((item) => (
                        <div key={item.label}>
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{item.label}</p>
                          <p className="mt-1 text-sm text-slate-950">{item.value}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="mb-4 text-xl font-black text-slate-950">Location</h2>
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <iframe
                  title={`${title} location map`}
                  src={mapEmbedSrc}
                  className="h-80 w-full"
                  style={{ border: 0 }}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                />
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-sm text-slate-600">
                <MapPin className="h-4 w-4 shrink-0 text-orange-700" />
                {location}
                {property.landmark && ` · Near ${property.landmark.replace(/^near\s+/i, '')}`}
              </p>
            </section>

            {property.videoUrl && (
              <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="mb-4 text-xl font-black text-slate-950">Video Walkthrough</h2>
                <video controls className="max-h-[520px] w-full rounded-lg border bg-black">
                  <source src={`${API_ORIGIN}${property.videoUrl}`} />
                </video>
              </section>
            )}

            {compareCandidates.length > 0 && (
              <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-xl font-black text-slate-950">Compare Properties in {property.locality}</h2>
                <p className="mt-1 text-sm text-slate-600">Select up to 3 other projects nearby to compare side by side with this one.</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {compareCandidates.map((candidate) => {
                    const checked = selectedCompareIds.includes(candidate._id);
                    return (
                      <label
                        key={candidate._id}
                        className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition ${
                          checked ? 'border-orange-600 bg-orange-50' : 'border-slate-200 hover:border-orange-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCompareSelection(candidate._id)}
                          className="h-4 w-4 accent-orange-700"
                        />
                        <img
                          src={candidate.imageUrl ? `${API_ORIGIN}${candidate.imageUrl}` : fallbackPropertyImage}
                          alt={candidate.projectName || candidate.societyName || 'Property'}
                          className="h-12 w-12 rounded-lg object-cover"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-950">
                            {candidate.projectName || candidate.societyName || cleanType(candidate.developmentType)}
                          </p>
                          <p className="truncate text-xs text-slate-500">
                            {[candidate.locality, candidate.city].filter(Boolean).join(', ')}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>

                {selectedCompareIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowComparison(true)}
                    className="mt-4 inline-flex items-center justify-center rounded-lg bg-orange-700 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-orange-800"
                  >
                    Compare Selected ({comparisonProperties.length})
                  </button>
                )}

                {showComparison && comparisonProperties.length > 1 && (
                  <div className="mt-6 overflow-x-auto">
                    <div className="flex gap-4">
                      {comparisonProperties.map((item) => {
                        const itemAmenities: string[] = Array.isArray(item.selectedAmenities) ? item.selectedAmenities : [];
                        return (
                          <div key={item._id} className="w-56 shrink-0 rounded-lg border border-slate-200 p-4">
                            <img
                              src={item.imageUrl ? `${API_ORIGIN}${item.imageUrl}` : fallbackPropertyImage}
                              alt={item.projectName || item.societyName || 'Property'}
                              className="h-28 w-full rounded-lg object-cover"
                            />
                            <p className="mt-2 truncate text-sm font-black text-slate-950">
                              {item.projectName || item.societyName || cleanType(item.developmentType)}
                            </p>
                            <p className="truncate text-xs text-slate-500">{[item.locality, item.city].filter(Boolean).join(', ')}</p>
                            {item.bedrooms && (
                              <p className="mt-2 text-xs font-semibold text-slate-700">
                                {item.bedrooms}{item.flatSize ? ` - ${item.flatSize} Sq Ft` : ''}
                              </p>
                            )}
                            <p className="mt-2 text-base font-black text-orange-700">{formatMoney(item.totalBudget) || formatMoney(item.squareFeetPrice)}</p>
                            {item.squareFeetPrice && <p className="text-xs text-slate-500">{formatMoney(item.squareFeetPrice)}/sq.ft</p>}
                            <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Status</p>
                            <p className="text-sm font-bold text-slate-900">{item.possessionStatus || '-'}</p>
                            {item.possessionDate && (
                              <>
                                <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Possession By</p>
                                <p className="text-sm font-bold text-slate-900">{item.possessionDate}</p>
                              </>
                            )}
                            {itemAmenities.length > 0 && (
                              <div className="mt-3 grid grid-cols-3 gap-2">
                                {itemAmenities.slice(0, 6).map((amenity) => {
                                  const AmenityIcon = AMENITY_ICONS[amenity] || Sparkles;
                                  return (
                                    <div key={amenity} className="flex flex-col items-center gap-1 text-center">
                                      <AmenityIcon className="h-4 w-4 text-orange-700" />
                                      <p className="text-[10px] leading-tight text-slate-600">{amenity}</p>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                            {itemAmenities.length > 6 && (
                              <p className="mt-1 text-center text-xs font-semibold text-orange-700">+{itemAmenities.length - 6} more</p>
                            )}
                            {item._id !== property._id && (
                              <Link
                                to={`/property/${item._id}`}
                                className="mt-3 block rounded-lg border border-orange-200 px-3 py-1.5 text-center text-xs font-bold text-orange-800 hover:bg-orange-50"
                              >
                                View Details
                              </Link>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>

          <div className="space-y-4 lg:sticky lg:top-28 lg:self-start" style={{ gridArea: 'aside' }}>
            {(property.reraId || property.permissionNo) && (
              <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
                {property.permissionNo && (
                  <div className={property.reraId ? 'border-b border-slate-100 pb-3' : ''}>
                    <p className="text-xs font-black uppercase tracking-wide text-slate-500">Layout / Building / Permission No.</p>
                    <p className="mt-1 font-black text-slate-950">{property.permissionNo}</p>
                  </div>
                )}
                {property.reraId && (
                  <div className={property.permissionNo ? 'pt-3' : ''}>
                    <p className="flex flex-wrap items-center gap-1.5 whitespace-nowrap text-sm">
                      <ShieldCheck className="h-5 w-5 shrink-0 text-slate-500" />
                      <span className="font-black text-slate-500">Rera No:</span>
                      <span className="font-black text-slate-950">{property.reraId}</span>
                    </p>
                  </div>
                )}
              </div>
            )}

            {property.listingIntent === 'lease' && property.rentPerSqFt && (
              <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
                <p className="text-[0.9rem] font-black uppercase tracking-wide text-slate-500">Lease Terms</p>
                <p className="mt-1 text-xl font-black text-[#F97316]">{formatMoney(property.rentPerSqFt)}/sft/month</p>
                <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-sm">
                  {property.leaseDurationYears && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Lease Duration</span>
                      <span className="font-bold text-slate-950">{property.leaseDurationYears} {Number(property.leaseDurationYears) === 1 ? 'Year' : 'Years'}</span>
                    </div>
                  )}
                  {property.securityDeposit && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Security Deposit</span>
                      <span className="font-bold text-slate-950">{formatMoney(property.securityDeposit)}</span>
                    </div>
                  )}
                  {property.depositDuration && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Deposit Duration</span>
                      <span className="font-bold text-slate-950">{property.depositDuration}</span>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleShowContact}
                  className="mx-auto mt-4 block w-4/5 rounded-lg bg-[#F97316] px-4 py-2.5 text-center text-sm font-bold text-white shadow-sm transition hover:bg-[#C2410C]"
                >
                  Request Cost Sheet
                </button>
              </div>
            )}

            {property.totalBudget && (
              <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[0.9rem] font-black uppercase tracking-wide text-slate-500">Price Range</p>
                    <p className="mt-1 text-xl font-black text-[#F97316]">{formatMoney(property.totalBudget)}</p>
                    {(property.squareFeetPrice || property.squareYardPrice) && (
                      <p className="mt-0.5 text-xs font-semibold text-slate-500">
                        {formatMoney(property.squareFeetPrice || property.squareYardPrice)} PER {property.squareFeetPrice ? 'SFT' : 'SQ YD'}
                      </p>
                    )}
                  </div>
                  {property.totalBudgetOnwards && (
                    <span className="shrink-0 rounded-full bg-orange-100 px-2 py-1 text-xs font-bold text-[#F97316]">Minimum</span>
                  )}
                </div>

                {(property.squareFeetPrice || property.squareYardPrice || property.amenitiesChargeExtra) && (
                  <div className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-sm">
                    {(property.squareFeetPrice || property.squareYardPrice) && (
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Base price</span>
                        <span className="font-bold text-slate-950">
                          {formatMoney(property.squareFeetPrice || property.squareYardPrice)}/{property.squareFeetPrice ? 'sft' : 'sq yd'}
                        </span>
                      </div>
                    )}
                    {property.amenitiesChargeExtra && (
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Amenities Charges</span>
                        <span className="font-bold text-slate-950">{property.amenitiesChargeExtra}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">GST</span>
                      <span className="font-bold text-slate-950">As applicable</span>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleShowContact}
                  className="mx-auto mt-4 block w-4/5 rounded-lg bg-[#F97316] px-4 py-2.5 text-center text-sm font-bold text-white shadow-sm transition hover:bg-[#C2410C]"
                >
                  Request Cost Sheet
                </button>

                {(property.possessionStatus || property.possessionDate) && (
                  <div className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-sm">
                    {property.possessionStatus && (
                      <div>
                        <p className="text-xs text-slate-500">Status</p>
                        <p className="text-slate-950">{property.possessionStatus}</p>
                      </div>
                    )}
                    {property.possessionDate && (
                      <div>
                        <p className="text-xs text-slate-500">Possession</p>
                        <p className="text-lg text-slate-950">{property.possessionDate}</p>
                      </div>
                    )}
                  </div>
                )}

                {property.propertyFormUrl && (
                  <a
                    href={`${API_ORIGIN}${property.propertyFormUrl}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    download
                    className="mt-4 flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-800 transition hover:bg-slate-50"
                  >
                    <Download className="h-4 w-4" />
                    Download brochure
                  </a>
                )}
              </div>
            )}

          <aside ref={contactCardRef} className="h-fit rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <h2 className="text-xl font-black text-slate-950">Contact {contactPartyLabel}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              {contactPartyLabel} contact stays locked by default. Active membership is required to access complete contact details from other listings.
            </p>

            {property.dealStatus === 'closed' ? (
              <div className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4 font-semibold text-red-700">
                This deal has been closed.
              </div>
            ) : !showContact ? (
              <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="mb-4 flex gap-3">
                  <Lock className="mt-1 h-5 w-5 shrink-0 text-orange-700" />
                  <div>
                    <h3 className="font-black text-slate-950">
                      {isOwnerOrMediator
                        ? buyerHasInstantAccess
                          ? buyerFreeContactUsed ? 'Use a contact-reveal credit' : 'Your free contact reveal is available'
                          : `${contactPartyLabel} approval required, or buy a contact pack`
                        : `${contactPartyLabel} approval required for free access`}
                    </h3>
                    <p className="text-sm text-slate-600">
                      {isOwnerOrMediator
                        ? buyerHasInstantAccess
                          ? buyerFreeContactUsed
                            ? `You have ${buyerContactCredits} contact-reveal credit(s). Using one unlocks this owner's contact instantly.`
                            : 'Your first owner-contact reveal on the platform is free. Unlock this one now at no cost.'
                          : `${marketplaceAccessCopy} Or send a request and wait for the ${contactPartyLabel.toLowerCase()} to approve it for free.`
                        : `Paid builder members unlock contact immediately. Free builders send a request for ${contactPartyLabel.toLowerCase()} approval.`}
                    </p>
                  </div>
                </div>
                <button onClick={handleShowContact} className="ld-btn-primary mx-auto block w-4/5 text-center bg-[#F97316] hover:bg-[#C2410C]">
                  {isOwnerOrMediator
                    ? buyerHasInstantAccess ? 'Unlock Contact Now' : `Send Request to ${contactPartyLabel}`
                    : `Request / Unlock ${contactPartyLabel} Contact`}
                </button>
                {isOwnerOrMediator && !buyerHasInstantAccess && (
                  <Link to="/profile" className="mt-3 block text-center text-sm font-bold text-orange-700 underline">
                    Buy a contact-reveal pack for instant access
                  </Link>
                )}
                {interestStatus && <p className="mt-3 text-sm font-bold text-amber-700">Request status: {interestStatus}</p>}
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                <div className="rounded-lg bg-slate-50 p-4">
                  <p className="flex items-center gap-2 font-black text-slate-950">
                    <Phone className="h-5 w-5 text-orange-700" />
                    {contact?.phone || `${contactPartyLabel} phone unlocked`}
                  </p>
                </div>
                {contact?.email && (
                  <div className="rounded-lg bg-slate-50 p-4">
                    <p className="flex items-center gap-2 font-black text-slate-950">
                      <Mail className="h-5 w-5 text-orange-700" />
                      {contact.email}
                    </p>
                  </div>
                )}
                {interestId && (
                  <Link to={`/chat/${interestId}`} className="ld-btn-primary w-full bg-slate-950 hover:bg-slate-800">
                    <MessageCircle className="h-5 w-5" /> Open Chat
                  </Link>
                )}
              </div>
            )}
          </aside>
          </div>
        </div>
      </div>
      {showLoginModal && <LoginModal onClose={() => setShowLoginModal(false)} onLoginSuccess={() => window.location.reload()} />}
      {isLightboxOpen && galleryImages.length > 0 && (
        <div className="fixed inset-0 z-[70] flex flex-col bg-black">
          <div className="flex items-center justify-between px-4 py-3 text-white">
            <span className="text-sm font-semibold">{activeImageIndex + 1} / {galleryImages.length}</span>
            <button type="button" onClick={() => setIsLightboxOpen(false)} aria-label="Close" className="rounded-full p-1 hover:bg-white/10">
              <X className="h-6 w-6" />
            </button>
          </div>

          <div className="relative flex flex-1 items-center justify-center overflow-hidden px-4">
            {galleryImages.length > 1 && (
              <button
                type="button"
                onClick={() => setActiveImageIndex((current) => (current - 1 + galleryImages.length) % galleryImages.length)}
                aria-label="Previous photo"
                className="absolute left-2 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:left-6"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
            )}
            <img
              src={`${API_ORIGIN}${galleryImages[activeImageIndex]}`}
              alt={`${title} photo ${activeImageIndex + 1}`}
              className="max-h-full max-w-full object-contain"
            />
            {galleryImages.length > 1 && (
              <button
                type="button"
                onClick={() => setActiveImageIndex((current) => (current + 1) % galleryImages.length)}
                aria-label="Next photo"
                className="absolute right-2 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 sm:right-6"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
            )}
          </div>

          {galleryImages.length > 1 && (
            <div className="flex justify-center gap-2 overflow-x-auto px-4 py-4">
              {galleryImages.map((url, index) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => setActiveImageIndex(index)}
                  className={`h-16 w-16 shrink-0 overflow-hidden rounded-md border-2 ${
                    index === activeImageIndex ? 'border-orange-500' : 'border-transparent opacity-60 hover:opacity-100'
                  }`}
                >
                  <img src={`${API_ORIGIN}${url}`} alt={`${title} thumbnail ${index + 1}`} className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {membershipAccessRequired && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-24 pointer-events-none">
          <div className="pointer-events-auto w-full max-w-lg rounded-lg border border-slate-200 bg-white p-7 text-center shadow-2xl">
            <Lock className="mx-auto h-11 w-11 text-orange-700" />
            <p className="ld-eyebrow mt-5">Membership Required</p>
            <h1 className="mt-2 text-3xl font-black text-slate-950">Upgrade your membership</h1>
            <p className="mt-4 leading-7 text-slate-600">
              {marketplaceAccessCopy}
            </p>
            <div className="mt-7 flex flex-col justify-center gap-3 sm:flex-row">
              <Link to={membershipUrl} className="ld-btn-primary">
                Membership <ArrowLeft className="h-5 w-5 rotate-180" />
              </Link>
              <button type="button" onClick={continueBrowsing} className="ld-btn-ghost">
                Continue Browsing
              </button>
            </div>
          </div>
        </div>
      )}
      {showSubscriptionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
          <div className="pointer-events-auto w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="ld-eyebrow">Marketplace Access</p>
                <h2 className="mt-2 text-2xl font-bold text-slate-950">Unlock more owner contacts</h2>
                <p className="mt-2 text-sm leading-6 text-slate-600">
                  You've used your free contact reveals. Top up with a Contact Reveal Pack to unlock this and other owners' contact details without waiting for owner approval.
                </p>
              </div>
              <button onClick={() => setShowSubscriptionModal(false)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                Close
              </button>
            </div>

            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              <button type="button" onClick={goToContactRevealPacks} className="ld-btn-primary">
                Buy a Contact Reveal Pack <ArrowLeft className="h-5 w-5 rotate-180" />
              </button>
              <button type="button" onClick={() => setShowSubscriptionModal(false)} className="ld-btn-ghost">
                Continue Browsing
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PropertyDetails;
