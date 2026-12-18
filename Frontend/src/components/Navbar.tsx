import React, { useState, useCallback, useEffect } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Building2, ChevronDown, Globe, Home, LayoutDashboard, LogOut, Map as MapIcon, Menu, Plus, Receipt, Shield, Tag, User, UserCircle, Users, X } from 'lucide-react';
import LoginModal from './LoginModal';
import { isAdminUser } from '../lib/admin';
import BrandName from './BrandName';

const NAV_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  Buyer: Home, 'Sale Property': Tag, 'Commercial Space': Building2, 'Find an Agent': Users, 'Properties Map-View': MapIcon
};

// Country -> its cities for the header picker. India first (all listings are in India today).
const COUNTRIES: { name: string; short?: string; cities: string[] }[] = [
  { name: 'India', cities: ['Hyderabad', 'Bengaluru', 'Chennai', 'Mumbai', 'Delhi', 'Kolkata', 'Pune', 'Ahmedabad', 'Jaipur', 'Kochi', 'Lucknow', 'Chandigarh'] },
  { name: 'United Arab Emirates', short: 'UAE', cities: ['Dubai', 'Abu Dhabi', 'Sharjah'] },
  { name: 'United States', short: 'USA', cities: ['New York', 'Dallas', 'San Francisco', 'Chicago'] },
  { name: 'United Kingdom', short: 'UK', cities: ['London', 'Manchester', 'Birmingham'] },
  { name: 'Singapore', cities: ['Singapore'] },
  { name: 'Australia', cities: ['Sydney', 'Melbourne'] },
  { name: 'Canada', cities: ['Toronto', 'Vancouver'] }
];
const countryOfCity = (city: string) => COUNTRIES.find((c) => c.cities.includes(city));

// Country + City dropdowns beside the logo. The city choice is shared with the
// rest of the site through localStorage 'selectedCity' + the 'selectedCityChange' event.
const LocationPicker: React.FC<{ selectedCity: string; onCity: (c: string) => void; wide?: boolean }> = ({ selectedCity, onCity, wide }) => {
  const [open, setOpen] = useState<'' | 'country' | 'city'>('');
  const [country, setCountry] = useState(() => {
    const saved = localStorage.getItem('selectedCountry') || '';
    return COUNTRIES.find((c) => c.name === saved)?.name || countryOfCity(selectedCity)?.name || 'India';
  });
  const current = COUNTRIES.find((c) => c.name === country) || COUNTRIES[0];
  const pickCity = (city: string) => {
    onCity(city);
    localStorage.setItem('selectedCity', city);
    window.dispatchEvent(new CustomEvent('selectedCityChange', { detail: city }));
    setOpen('');
  };
  const pickCountry = (name: string) => {
    setCountry(name);
    localStorage.setItem('selectedCountry', name);
    window.dispatchEvent(new CustomEvent('selectedCountryChange', { detail: name }));
    const next = COUNTRIES.find((c) => c.name === name);
    if (next && !next.cities.includes(selectedCity)) pickCity(next.cities[0]);
    else setOpen('');
  };
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen('');
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [open]);
  const btn = wide
    ? 'inline-flex items-center gap-1 whitespace-nowrap border-l border-slate-200 pl-4 text-sm font-semibold text-slate-800 transition hover:text-teal-700'
    : 'inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-2 text-sm font-semibold text-slate-800 transition hover:text-teal-700';
  const item = (active: boolean) => `block w-full px-4 py-2 text-left text-sm font-semibold hover:bg-slate-50 ${active ? 'text-teal-700' : 'text-slate-700'}`;
  const menu = `absolute z-50 max-h-80 overflow-y-auto rounded-lg border border-slate-200 bg-white py-2 shadow-2xl ${wide ? 'left-3 top-8' : 'right-0 top-11'}`;
  return (
    <div className="flex items-center gap-1.5 sm:gap-3" onClick={(e) => e.stopPropagation()}>
      <div className="relative">
        <button type="button" title="Country" aria-label={`Country: ${current.name}`} onClick={() => setOpen(open === 'country' ? '' : 'country')} className={btn}>
          <Globe className="h-4 w-4 shrink-0 text-teal-700" aria-hidden />
          <span className={wide ? '' : 'hidden sm:inline'}>{current.short || current.name}</span>
          <ChevronDown className="h-4 w-4 shrink-0" />
        </button>
        {open === 'country' && (
          <div className={`${menu} w-56`}>
            <p className="px-4 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">Country</p>
            {COUNTRIES.map((c) => (
              <button key={c.name} type="button" onClick={() => pickCountry(c.name)} className={item(c.name === current.name)}>
                {c.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="relative">
        <button type="button" title="City" onClick={() => setOpen(open === 'city' ? '' : 'city')} className={`${btn} ${wide ? '' : 'max-w-24 sm:max-w-28'}`}>
          <span className="truncate">{selectedCity}</span>
          <ChevronDown className="h-4 w-4 shrink-0" />
        </button>
        {open === 'city' && (
          <div className={`${menu} w-44`}>
            <p className="px-4 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">{current.name}</p>
            {current.cities.map((city) => (
              <button key={city} type="button" onClick={() => pickCity(city)} className={item(selectedCity === city)}>{city}</button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const Navbar: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [userName, setUserName] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedCity, setSelectedCity] = useState(() => localStorage.getItem('selectedCity') || 'Hyderabad');
  const [mobileOpen, setMobileOpen] = useState(false);

  const loadAuthData = useCallback(() => {
    const token = localStorage.getItem('token');
    const name = localStorage.getItem('name');
    setIsLoggedIn(Boolean(token));
    setUserName(name || '');
  }, []);

  useEffect(() => {
    loadAuthData();
    const handleStorageChange = () => loadAuthData();
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [loadAuthData]);

  const closeLogin = () => setShowLoginModal(false);

  const handleLoginSuccess = useCallback(() => {
    loadAuthData();
    setShowLoginModal(false);
    if (localStorage.getItem('redirectToBuyerRequirement') === 'true') {
      localStorage.removeItem('redirectToBuyerRequirement');
      navigate('/buyer-requirement');
    }
  }, [loadAuthData, navigate]);

  // Menu card: close on Escape and whenever the page changes.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen]);
  useEffect(() => { setMobileOpen(false); }, [location.pathname, location.search]);

  const handleLogout = () => {
    localStorage.clear();
    setIsLoggedIn(false);
    setShowDropdown(false);
    setMobileOpen(false);
    navigate('/');
  };

  const selectedCityParam = encodeURIComponent(selectedCity);
  const navLinks = [
    { to: `/properties?view=developers&listingIntent=buy&city=${selectedCityParam}`, label: 'Buyer', intent: 'buy' },
    { to: `/properties?view=developers&listingIntent=sell&city=${selectedCityParam}`, label: 'Sale Property', intent: 'sell' },
    { to: `/properties?view=developers&listingIntent=sell&propertyType=commercial-plot&city=${selectedCityParam}`, label: 'Commercial Space', intent: 'sell', propertyType: 'commercial-plot' },
    { to: '/find-an-agent', label: 'Find an Agent' },
    { to: '/properties-map', label: 'Properties Map-View' },
  ];
  const accountLinks = [
    ['Dashboard', '/dashboard'],
    ['Billing', '/billing'],
    ['My Profile', '/profile'],
  ];

  const isNavLinkActive = (link: { to: string; intent?: string; propertyType?: string }) => {
    if (link.intent) {
      const params = new URLSearchParams(location.search);
      const propertyTypeMatches = link.propertyType
        ? params.get('propertyType') === link.propertyType
        : !params.get('propertyType');
      return location.pathname === '/properties'
        && params.get('view') === 'developers'
        && (params.get('listingIntent') || 'development') === link.intent
        && propertyTypeMatches;
    }
    return location.pathname === link.to;
  };

  const goToPost = () => {
    const token = localStorage.getItem('token');
    setMobileOpen(false);
    if (!token) {
      localStorage.setItem('redirectToPost', 'true');
      setShowLoginModal(true);
      return;
    }
    navigate('/post-property');
    window.setTimeout(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }, 0);
  };

  const goToBuyerRequirement = () => {
    const token = localStorage.getItem('token');
    setMobileOpen(false);
    if (!token) {
      localStorage.setItem('redirectToBuyerRequirement', 'true');
      setShowLoginModal(true);
      return;
    }
    navigate('/buyer-requirement');
    window.setTimeout(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }, 0);
  };

  const buyerRequirementButton = (
    <button onClick={goToBuyerRequirement} className="inline-flex items-center justify-center whitespace-nowrap rounded-lg border border-[#0AA6A6] bg-white px-3.5 py-2 text-sm font-semibold text-[#087f7f] shadow-sm transition hover:bg-teal-50">
      Buyer Requirement
    </button>
  );

  const menuButton = (
    <button onClick={goToPost} className="inline-flex items-center justify-center whitespace-nowrap rounded-lg bg-[#0AA6A6] px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-[#088f8f]">
      Post Property
    </button>
  );

  return (
    <>
      <nav className="sticky top-0 z-50 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur-xl">
        <div className="flex h-11 w-full items-center gap-2 px-3 sm:gap-4 sm:px-8">
          <div className="flex shrink-0 items-center gap-4">
            <Link to="/" className="flex min-w-0 items-center gap-2 text-slate-950 sm:gap-3">
              <img src="/HomeFeet_logo.png" alt="HomeFeet" className="h-8 w-8 rounded-md bg-white object-contain sm:h-11 sm:w-11 lg:h-12 lg:w-12" />
              <p className="whitespace-nowrap text-base font-black tracking-tight sm:text-lg xl:text-xl"><BrandName /></p>
            </Link>

            <div className="hidden 2xl:block">
              <LocationPicker selectedCity={selectedCity} onCity={setSelectedCity} wide />
            </div>
          </div>

          <div className="2xl:hidden">
            <LocationPicker selectedCity={selectedCity} onCity={setSelectedCity} />
          </div>

          <div className="hidden min-w-0 flex-1 items-center justify-end gap-[1rem] 2xl:flex">
            {navLinks.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                className={() =>
                  `whitespace-nowrap border-r border-slate-200 px-[1.1rem] py-1 text-[15px] font-semibold leading-none transition last:border-r-0 ${
                    isNavLinkActive(link) ? 'text-teal-700' : 'text-slate-500 hover:text-teal-700'
                  }`
                }
              >
                {link.label}
              </NavLink>
            ))}
          </div>

          <div className="ml-auto hidden shrink-0 items-center gap-5 2xl:flex">
            {buyerRequirementButton}
            {menuButton}
            {!isLoggedIn ? (
              <button type="button" onClick={() => setShowLoginModal(true)} className="inline-flex items-center justify-center gap-2 whitespace-nowrap px-1 py-2 text-base font-semibold text-slate-600 transition hover:text-teal-700">
                <User className="h-4 w-4" />
                Login
              </button>
            ) : (
              <div className="relative">
                <button onClick={() => setShowDropdown((prev) => !prev)} className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-50">
                  <User className="h-4 w-4" />
                  {userName.split(' ')[0] || 'Account'}
                  <ChevronDown className="h-4 w-4" />
                </button>
                {showDropdown && (
                  <div className="absolute right-0 mt-3 w-56 overflow-hidden rounded-lg border border-slate-200 bg-white py-2 shadow-2xl">
                    {accountLinks.map(([label, to]) => (
                      <button key={to} onClick={() => { setShowDropdown(false); navigate(to); }} className="block w-full px-4 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50">
                        {label}
                      </button>
                    ))}
                    {isAdminUser(localStorage.getItem('phone'), localStorage.getItem('accountType'), localStorage.getItem('email')) && (
                      <button onClick={() => { setShowDropdown(false); navigate('/admin'); }} className="block w-full px-4 py-2.5 text-left text-sm font-semibold text-teal-700 hover:bg-teal-50">
                        Admin Panel
                      </button>
                    )}
                    <button onClick={handleLogout} className="block w-full border-t border-slate-100 px-4 py-2.5 text-left text-sm font-semibold text-red-600 hover:bg-red-50">
                      Logout
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-2 2xl:hidden">
            {!isLoggedIn ? (
              <button
                type="button"
                onClick={() => setShowLoginModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-bold text-slate-800 hover:bg-teal-50 hover:text-teal-700"
              >
                <User className="h-4 w-4" />
                Login
              </button>
            ) : (
              <button
                type="button"
                aria-label="Account menu"
                onClick={() => setMobileOpen((prev) => !prev)}
                className="inline-flex max-w-24 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-bold text-slate-800 hover:bg-teal-50 hover:text-teal-700"
              >
                <User className="h-4 w-4 shrink-0" />
                <span className="hidden truncate min-[420px]:inline">{userName.split(' ')[0] || 'Account'}</span>
              </button>
            )}
            <button onClick={() => setMobileOpen((prev) => !prev)} className="rounded-lg border border-slate-200 p-2 text-slate-800">
              {mobileOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <>
            {/* Tap anywhere outside the card to close it (page stays visible). */}
            <button type="button" aria-label="Close menu" onClick={() => setMobileOpen(false)} className="fixed inset-x-0 bottom-0 top-11 z-40 cursor-default bg-transparent 2xl:hidden" />
            <div className="absolute right-3 top-full z-50 max-h-[calc(100vh-3.5rem)] w-72 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-b-2xl border-x border-b border-slate-200 bg-white p-2 shadow-2xl 2xl:hidden" role="menu">
              {navLinks.map((link) => {
                const Icon = NAV_ICONS[link.label] || Home;
                const active = isNavLinkActive(link);
                return (
                  <NavLink
                    key={link.to}
                    to={link.to}
                    role="menuitem"
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold ${active ? 'bg-teal-50 text-teal-700' : 'text-slate-800 hover:bg-slate-50'}`}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-teal-600' : 'text-slate-400'}`} />
                    {link.label}
                  </NavLink>
                );
              })}
              <div className="my-2 grid grid-cols-2 gap-2 border-y border-slate-100 py-2">
                <button onClick={() => { setMobileOpen(false); goToPost(); }} className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0AA6A6] px-2 py-2 text-xs font-bold text-white hover:bg-[#088f8f]">
                  <Plus className="h-3.5 w-3.5" /> Post Property
                </button>
                <button onClick={() => { setMobileOpen(false); goToBuyerRequirement(); }} className="inline-flex items-center justify-center rounded-lg border border-[#0AA6A6] px-2 py-2 text-xs font-bold text-[#087f7f] hover:bg-teal-50">
                  Buyer Requirement
                </button>
              </div>
              {!isLoggedIn ? (
                <button onClick={() => { setMobileOpen(false); setShowLoginModal(true); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-800 hover:bg-slate-50">
                  <User className="h-4 w-4 text-slate-400" /> Login
                </button>
              ) : (
                <div>
                  <p className="px-3 pb-1 pt-0.5 text-xs font-bold uppercase tracking-wide text-slate-400">{userName.split(' ')[0] || 'Account'}</p>
                  <div className="flex gap-1 [&>*]:min-w-0 [&>*]:flex-1">
                    {[
                      ...accountLinks.map(([label, to]) => ({ label: label === 'My Profile' ? 'Profile' : label, icon: label === 'Dashboard' ? LayoutDashboard : label === 'Billing' ? Receipt : UserCircle, onClick: () => navigate(to), cls: 'text-slate-700 hover:bg-slate-50' })),
                      ...(isAdminUser(localStorage.getItem('phone'), localStorage.getItem('accountType'), localStorage.getItem('email'))
                        ? [{ label: 'Admin', icon: Shield, onClick: () => navigate('/admin'), cls: 'text-teal-700 hover:bg-teal-50' }] : []),
                      { label: 'Logout', icon: LogOut, onClick: handleLogout, cls: 'text-red-600 hover:bg-red-50' }
                    ].map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        role="menuitem"
                        onClick={() => { setMobileOpen(false); item.onClick(); }}
                        className={`flex flex-col items-center gap-1 rounded-xl px-1 py-2 text-[11px] font-semibold ${item.cls}`}
                      >
                        <item.icon className="h-5 w-5" />
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </nav>

      {showLoginModal && (
        <LoginModal onClose={closeLogin} onLoginSuccess={handleLoginSuccess} />
      )}
    </>
  );
};

export default Navbar;
