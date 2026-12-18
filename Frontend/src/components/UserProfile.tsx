import React, { useEffect, useState } from 'react';
import ListingsSidebar from './ListingsSidebar';
import { useNavigate } from 'react-router-dom';
import { BadgeCheck, Building2, Mail, MapPin, Phone, ShieldCheck, Sparkles, User } from 'lucide-react';
import { API_BASE } from '../lib/api';

const UserProfile: React.FC = () => {
  const navigate = useNavigate();
  const [name, setName] = useState('User');
  const [email, setEmail] = useState('Not available');
  const [phone, setPhone] = useState('Not available');
  const [accountType, setAccountType] = useState('owner');
  const [builderStatus, setBuilderStatus] = useState('not_required');
  const [builderPlan, setBuilderPlan] = useState('none');
  const [freeRemaining, setFreeRemaining] = useState(2);
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [experienceYears, setExperienceYears] = useState('');
  const [languages, setLanguages] = useState<string[]>([]);
  const [specializations, setSpecializations] = useState<string[]>([]);
  const [savingLocation, setSavingLocation] = useState(false);
  const [locationMessage, setLocationMessage] = useState('');
  // Add a mobile number (accounts made with email have none): number → OTP → saved.
  const [addingPhone, setAddingPhone] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [phoneOtp, setPhoneOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneMessage, setPhoneMessage] = useState('');
  const [leadWelcome, setLeadWelcome] = useState(() => localStorage.getItem('leadWelcome') || '');
  const [editingName, setEditingName] = useState(false);
  const [firstNameInput, setFirstNameInput] = useState('');
  const [lastNameInput, setLastNameInput] = useState('');
  const [nameBusy, setNameBusy] = useState(false);
  const [nameMessage, setNameMessage] = useState('');

  const startNameEdit = () => {
    const parts = name === 'User' ? [] : name.trim().split(/\s+/);
    setFirstNameInput(parts[0] || '');
    setLastNameInput(parts.slice(1).join(' '));
    setNameMessage('');
    setEditingName(true);
  };

  const saveName = async () => {
    setNameBusy(true);
    setNameMessage('');
    try {
      const response = await fetch(`${API_BASE}/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
        body: JSON.stringify({ firstName: firstNameInput, lastName: lastNameInput })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not change the name');
      const full = `${data.firstName || ''} ${data.lastName || ''}`.trim();
      localStorage.setItem('name', full);
      window.dispatchEvent(new StorageEvent('storage', { key: 'name' })); // updates the name in the top bar
      setName(full);
      setEditingName(false);
      setNameMessage('Name changed.');
    } catch (err) {
      setNameMessage(err instanceof Error ? err.message : 'Could not change the name');
    } finally {
      setNameBusy(false);
    }
  };
  // A builder's employee: their team role, not "Owner".
  const [team, setTeam] = useState<{ roleLabel: string; builderName: string } | null>(() => {
    try {
      const w = JSON.parse(localStorage.getItem(`workspace:${localStorage.getItem('phone') || ''}`) || 'null');
      return w?.isTeamMember ? { roleLabel: w.roleLabel, builderName: w.builderName } : null;
    } catch { return null; }
  });
  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    fetch(`${API_BASE}/my-workspace`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const w = data?.workspace;
        if (!w) return;
        setTeam(w.isTeamMember ? { roleLabel: w.roleLabel, builderName: w.builderName } : null);
        try { localStorage.setItem(`workspace:${localStorage.getItem('phone') || ''}`, JSON.stringify(w)); } catch { /* ignore */ }
      })
      .catch(() => {});
  }, []);

  const languageOptions = ['English', 'Hindi', 'Telugu', 'Tamil', 'Kannada', 'Marathi', 'Bengali', 'Urdu', 'Gujarati', 'Malayalam'];
  const specializationOptions = ['Apartment', 'Villa', 'Plot', 'Commercial Space', 'Independent House'];

  const toggleListValue = (list: string[], value: string) =>
    list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

  const parseStoredList = (key: string): string[] => {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      navigate('/');
      return;
    }

    setName(localStorage.getItem('name') || 'User');
    setEmail(localStorage.getItem('email') || 'Not available');
    const storedPhone = localStorage.getItem('phone');
    setPhone(storedPhone ? `+91 ${storedPhone}` : 'Not available');
    setAccountType(localStorage.getItem('accountType') || 'owner');
    setBuilderStatus(localStorage.getItem('builderVerificationStatus') || 'not_required');
    setBuilderPlan(localStorage.getItem('builderSubscriptionPlan') || 'none');
    const credits = Number(localStorage.getItem('freeContactCredits') || 2);
    const used = Number(localStorage.getItem('contactUnlocksUsed') || 0);
    setFreeRemaining(Math.max(credits - used, 0));
    setCity(localStorage.getItem('city') || '');
    setState(localStorage.getItem('state') || '');
    setCompanyName(localStorage.getItem('agentCompanyName') || '');
    setExperienceYears(localStorage.getItem('agentExperienceYears') || '');
    setLanguages(parseStoredList('agentLanguages'));
    setSpecializations(parseStoredList('agentSpecializations'));
  }, [navigate]);

  const saveAgentDetails = async () => {
    const token = localStorage.getItem('token');
    if (!token) return;
    setSavingLocation(true);
    setLocationMessage('');
    try {
      const response = await fetch(`${API_BASE}/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          city,
          state,
          agentCompanyName: companyName,
          agentExperienceYears: experienceYears,
          agentLanguages: languages,
          agentSpecializations: specializations
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to save agent details');
      localStorage.setItem('city', data.city || '');
      localStorage.setItem('state', data.state || '');
      localStorage.setItem('agentCompanyName', data.agentCompanyName || '');
      localStorage.setItem('agentExperienceYears', data.agentExperienceYears != null ? String(data.agentExperienceYears) : '');
      localStorage.setItem('agentLanguages', JSON.stringify(data.agentLanguages || []));
      localStorage.setItem('agentSpecializations', JSON.stringify(data.agentSpecializations || []));
      setLocationMessage('Agent details saved.');
    } catch (err) {
      setLocationMessage(err instanceof Error ? err.message : 'Unable to save agent details');
    } finally {
      setSavingLocation(false);
    }
  };

  const phoneCall = async (path: string, body: Record<string, string>) => {
    const response = await fetch(`${API_BASE}/profile/phone/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || 'Something went wrong. Please try again.');
    return data;
  };

  const sendPhoneOtp = async () => {
    const digits = newPhone.replace(/\D/g, '').slice(-10);
    if (digits.length !== 10) {
      setPhoneMessage('Enter a 10-digit mobile number.');
      return;
    }
    setPhoneBusy(true);
    setPhoneMessage('');
    try {
      await phoneCall('send-otp', { phone: digits });
      setNewPhone(digits);
      setOtpSent(true);
      setPhoneOtp('');
      setPhoneMessage(`OTP sent to +91 ${digits}.`);
    } catch (err) {
      setPhoneMessage(err instanceof Error ? err.message : 'Failed to send OTP.');
    } finally {
      setPhoneBusy(false);
    }
  };

  const verifyPhoneOtp = async () => {
    if (!/^\d{6}$/.test(phoneOtp.trim())) {
      setPhoneMessage('Enter the 6-digit OTP.');
      return;
    }
    setPhoneBusy(true);
    setPhoneMessage('');
    try {
      const data = await phoneCall('verify', { phone: newPhone, otp: phoneOtp.trim() });
      if (data.token) localStorage.setItem('token', data.token);
      localStorage.setItem('phone', data.user?.phone || newPhone);
      setPhone(`+91 ${data.user?.phone || newPhone}`);
      setAddingPhone(false);
      setOtpSent(false);
      setPhoneMessage('');
    } catch (err) {
      setPhoneMessage(err instanceof Error ? err.message : 'Could not verify the OTP.');
    } finally {
      setPhoneBusy(false);
    }
  };

  const hasPhone = phone !== 'Not available';

  const info = [
    { icon: User, label: 'Name', value: name },
    { icon: Mail, label: 'Email', value: email },
    { icon: Phone, label: 'Phone', value: phone },
    { icon: Building2, label: 'Account Type', value: team ? `${team.roleLabel} · ${team.builderName} team` : accountType },
  ];

  return (
    <div className="bg-slate-50">
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-7xl flex-col">
      <ListingsSidebar activePage="profile" />
      <main className="min-w-0 flex-1 px-4 py-8 sm:px-6 lg:px-8">
        <section className="relative overflow-hidden rounded-lg border border-teal-100 bg-[#eefdfd] p-6 shadow-sm sm:p-8">
          <div className="absolute right-8 top-8 hidden h-24 w-24 rounded-full border border-teal-200/70 lg:block" />
          <div className="relative max-w-3xl">
            <div className="inline-flex items-center gap-2 text-xs font-black uppercase tracking-wide text-teal-700">
              <span className="h-px w-9 bg-teal-500" />
              Your Account
            </div>
            <h1 className="mt-4 text-3xl font-black leading-tight tracking-tight text-slate-950 md:text-5xl">
              Welcome, <span className="text-[#0AA6A6]">{name.split(' ')[0]}</span>
            </h1>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-600 sm:text-base">
              Manage your profile, listings, owner requests, and builder conversations from one professional desk.
            </p>
          </div>
        </section>

        {leadWelcome && (
          <section className="mt-6 flex flex-wrap items-start justify-between gap-3 rounded-lg border border-teal-200 bg-teal-50 p-4 text-sm text-teal-900">
            <p className="max-w-3xl font-medium">{leadWelcome}</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => navigate('/properties')} className="rounded-lg bg-[#0AA6A6] px-3 py-2 text-sm font-bold text-white hover:bg-[#088f8f]">Explore projects</button>
              <button type="button" onClick={() => { localStorage.removeItem('leadWelcome'); setLeadWelcome(''); }} className="rounded-lg border border-teal-300 px-3 py-2 text-sm font-bold text-teal-800 hover:bg-white">OK</button>
            </div>
          </section>
        )}

        <section className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {info.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.label} className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm transition hover:border-teal-200 hover:shadow-md">
                <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                  <Icon className="h-5 w-5" />
                </div>
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{item.label}</p>
                <p className="mt-2 break-all text-base font-black capitalize leading-6 text-slate-950 sm:break-words">{item.value}</p>
                {item.label === 'Name' && (
                  !editingName ? (
                    <>
                      <button type="button" onClick={startNameEdit} className="mt-3 inline-flex items-center rounded-lg border border-teal-200 px-3 py-1.5 text-sm font-bold text-teal-700 hover:bg-teal-50">
                        Change name
                      </button>
                      {nameMessage && <p className="mt-2 text-xs font-semibold text-teal-700">{nameMessage}</p>}
                    </>
                  ) : (
                    <div className="mt-3 space-y-2">
                      <input value={firstNameInput} onChange={(e) => setFirstNameInput(e.target.value.slice(0, 40))} placeholder="First name" aria-label="First name" autoComplete="given-name"
                        className="w-full rounded-lg border border-slate-300 p-2 text-sm focus:ring-2 focus:ring-teal-500" />
                      <input value={lastNameInput} onChange={(e) => setLastNameInput(e.target.value.slice(0, 40))} placeholder="Last name" aria-label="Last name" autoComplete="family-name"
                        className="w-full rounded-lg border border-slate-300 p-2 text-sm focus:ring-2 focus:ring-teal-500" />
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={saveName} disabled={nameBusy || firstNameInput.trim().length < 2}
                          className="rounded-lg bg-[#0AA6A6] px-3 py-2 text-sm font-bold text-white hover:bg-[#088f8f] disabled:opacity-60">
                          {nameBusy ? 'Saving…' : 'Save name'}
                        </button>
                        <button type="button" onClick={() => { setEditingName(false); setNameMessage(''); }} disabled={nameBusy}
                          className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
                          Cancel
                        </button>
                      </div>
                      {nameMessage && <p className="text-xs font-semibold text-red-600">{nameMessage}</p>}
                    </div>
                  )
                )}
                {item.label === 'Phone' && !hasPhone && (
                  !addingPhone ? (
                    <button
                      type="button"
                      onClick={() => { setAddingPhone(true); setPhoneMessage(''); }}
                      className="mt-3 inline-flex items-center rounded-lg bg-[#0AA6A6] px-3 py-2 text-sm font-bold text-white hover:bg-[#088f8f]"
                    >
                      Add mobile number
                    </button>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {!otpSent ? (
                        <div className="flex gap-2">
                          <span className="flex items-center rounded-lg border border-slate-300 bg-slate-50 px-2 text-sm text-slate-600">+91</span>
                          <input
                            value={newPhone}
                            onChange={(e) => setNewPhone(e.target.value.replace(/[^\d]/g, '').slice(0, 10))}
                            inputMode="numeric"
                            autoComplete="tel-national"
                            placeholder="10-digit number"
                            aria-label="Mobile number"
                            className="min-w-0 flex-1 rounded-lg border border-slate-300 p-2 text-sm focus:ring-2 focus:ring-teal-500"
                          />
                        </div>
                      ) : (
                        <input
                          value={phoneOtp}
                          onChange={(e) => setPhoneOtp(e.target.value.replace(/[^\d]/g, '').slice(0, 6))}
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          placeholder="6-digit OTP"
                          aria-label="OTP"
                          className="w-full rounded-lg border border-slate-300 p-2 text-sm tracking-widest focus:ring-2 focus:ring-teal-500"
                        />
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={otpSent ? verifyPhoneOtp : sendPhoneOtp}
                          disabled={phoneBusy}
                          className="rounded-lg bg-[#0AA6A6] px-3 py-2 text-sm font-bold text-white hover:bg-[#088f8f] disabled:opacity-60"
                        >
                          {phoneBusy ? 'Please wait...' : otpSent ? 'Verify & save' : 'Send OTP'}
                        </button>
                        {otpSent && (
                          <button type="button" onClick={() => { setOtpSent(false); setPhoneOtp(''); setPhoneMessage(''); }} disabled={phoneBusy} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
                            Change number
                          </button>
                        )}
                        <button type="button" onClick={() => { setAddingPhone(false); setOtpSent(false); setPhoneMessage(''); }} disabled={phoneBusy} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-500 hover:text-slate-700">
                          Cancel
                        </button>
                      </div>
                      {phoneMessage && <p className="text-sm font-semibold normal-case text-slate-600" role="status">{phoneMessage}</p>}
                    </div>
                  )
                )}
              </div>
            );
          })}
        </section>

        <section className="mt-6 grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <BadgeCheck className="h-6 w-6" />
            </div>
            <h2 className="text-xl font-black text-slate-950">Trust Status</h2>
            <p className="mt-3 text-sm leading-7 text-slate-600">
              {team
                ? `Team member: you work for ${team.builderName} as ${team.roleLabel}. Your leads and tasks are in Dashboard → Marketing Leads and Direct Leads.`
                : accountType === 'builder'
                ? `Builder verification status: ${builderStatus}. Plan: ${builderPlan === 'none' ? `Free access (${freeRemaining} owner contacts left)` : builderPlan.replace('_', ' ')}.`
                : accountType === 'mediator'
                  ? `Agent (Mediator) plan: ${builderPlan === 'none' ? 'Free summary access. Paid membership unlocks other complete listings.' : builderPlan.replace('_', ' ')}.`
                  : accountType === 'buyer'
                    ? 'Buyer account: your first owner-contact reveal is free. See the Subscription Plans tab in your Dashboard for request and credit-pack options.'
                    : `Owner plan: ${builderPlan === 'none' ? 'Free summary access and your own listing details. Paid membership unlocks other complete listings.' : builderPlan.replace('_', ' ')}.`}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <h2 className="text-xl font-black text-slate-950">Privacy Protection</h2>
            <p className="mt-3 text-sm leading-7 text-slate-600">HomeFeet uses controlled contact reveal, admin-reviewed listings, and conversation history to keep high-value property discussions professional.</p>
          </div>
        </section>

        {accountType === 'mediator' && (
          <section className="mt-6 rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <MapPin className="h-6 w-6" />
            </div>
            <h2 className="text-xl font-black text-slate-950">Agent Details</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Shown on your public agent profile so builders, owners, and buyers can find you in "Find an Agent".
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="City"
                className="w-full rounded-lg border border-slate-300 p-3 text-sm focus:ring-2 focus:ring-teal-500"
              />
              <input
                value={state}
                onChange={(e) => setState(e.target.value)}
                placeholder="State"
                className="w-full rounded-lg border border-slate-300 p-3 text-sm focus:ring-2 focus:ring-teal-500"
              />
              <input
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="Company Name"
                className="w-full rounded-lg border border-slate-300 p-3 text-sm focus:ring-2 focus:ring-teal-500"
              />
              <input
                value={experienceYears}
                onChange={(e) => setExperienceYears(e.target.value)}
                placeholder="Years of Experience"
                type="number"
                min="0"
                step="1"
                className="w-full rounded-lg border border-slate-300 p-3 text-sm focus:ring-2 focus:ring-teal-500"
              />
            </div>

            <div className="mt-4">
              <p className="mb-2 text-sm font-semibold text-slate-700">Languages Spoken</p>
              <div className="flex flex-wrap gap-2">
                {languageOptions.map((option) => (
                  <label key={option} className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={languages.includes(option)}
                      onChange={() => setLanguages((prev) => toggleListValue(prev, option))}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                    />
                    {option}
                  </label>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <p className="mb-2 text-sm font-semibold text-slate-700">Property Types You Deal In</p>
              <div className="flex flex-wrap gap-2">
                {specializationOptions.map((option) => (
                  <label key={option} className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={specializations.includes(option)}
                      onChange={() => setSpecializations((prev) => toggleListValue(prev, option))}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                    />
                    {option}
                  </label>
                ))}
              </div>
            </div>

            <div className="mt-4 flex items-center gap-3">
              <button
                type="button"
                onClick={saveAgentDetails}
                disabled={savingLocation}
                className="inline-flex items-center justify-center rounded-lg bg-[#0AA6A6] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#088f8f] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {savingLocation ? 'Saving...' : 'Save Agent Details'}
              </button>
              {locationMessage && <p className="text-sm font-semibold text-slate-600">{locationMessage}</p>}
            </div>
          </section>
        )}

        <section className="mt-6 rounded-lg border border-teal-100 bg-white p-5 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-black text-slate-950">Account Ready</h2>
                <p className="mt-1 text-sm leading-6 text-slate-600">Keep contact details updated so property requests and approvals move smoothly.</p>
              </div>
            </div>
            {accountType !== 'buyer' && (
              <button type="button" onClick={() => navigate('/user-posted-properties')} className="inline-flex items-center justify-center rounded-lg bg-[#0AA6A6] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#088f8f]">
                View My Listings
              </button>
            )}
          </div>
        </section>
        {accountType === 'buyer' && (
          <section className="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-5 shadow-sm">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-black text-slate-950">Buyer Requirement</h2>
                <p className="mt-1 text-sm leading-6 text-slate-600">Tell owners, agents and builders what you want to buy: type, BHK, area, location and budget. They can then reach you with matching properties.</p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <button type="button" onClick={() => navigate('/buyer-requirement')} className="inline-flex items-center justify-center rounded-lg bg-[#0AA6A6] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#088f8f]">Submit Buyer Requirement</button>
                <button type="button" onClick={() => navigate('/user-posted-properties')} className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50">My requirements</button>
              </div>
            </div>
          </section>
        )}
      </main>
      </div>
    </div>
  );
};

export default UserProfile;
