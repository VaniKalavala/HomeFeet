// AI calling analytics for one builder: charts data + plain-language
// suggestions to make the AI agent's conversation convince more customers.
// Pure function over AiCall documents, so it is easy to test.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const istDateKey = (d) => new Date(new Date(d).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const istHour = (d) => new Date(new Date(d).getTime() + IST_OFFSET_MS).getUTCHours();
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
// 'Home loan / EMI' -> 'home loan / EMI' (keeps short capitals like EMI, BHK).
const softCase = (label) => label.replace(/\b[A-Z][a-z]+/g, (w) => w.toLowerCase());

const POSITIVE = ['site_visit', 'interested', 'callback'];
const OUTCOMES = ['site_visit', 'interested', 'callback', 'wants_human', 'not_interested', 'unknown'];
const OUTCOME_NAMES = {
  site_visit: 'Site visit booked', interested: 'Interested', callback: 'Call back later',
  wants_human: 'Wants a person', not_interested: 'Not interested', unknown: 'Unclear'
};

// What customers ask about (English transcript text + the AI's summary).
const TOPICS = [
  { key: 'price', label: 'Price / cost', re: /\b(price|cost|rate|how much|per (sq|square)|sft|sq\.? ?ft|lakh|lakhs|crore|cr\b|total amount|final price)/i,
    tip: 'Say the price range early, before the customer asks, and add one reason it is good value (e.g. "₹X per sq ft, below the area average").' },
  { key: 'offer', label: 'Discount / offer', re: /\b(discount|offer|deal|negotiat|cheaper|reduce|less price|best price|festive)/i,
    tip: 'Give the AI one real offer it can mention (e.g. "Diwali offer: no floor-rise charges till 30th"), and say that the final price is confirmed at the site visit.' },
  { key: 'loan', label: 'Home loan / EMI', re: /\b(loan|emi|bank|finance|installment|instalment|down ?payment|sbi|hdfc|icici|lic)/i,
    tip: 'Add the banks that approved the project and one EMI example (e.g. "about ₹45,000 a month for 20 years") to the project facts.' },
  { key: 'location', label: 'Location / distance', re: /\b(location|where is|how far|distance|km\b|kilometer|near|landmark|metro|highway|orr|airport|school|hospital|road)/i,
    tip: 'Describe the location with 2–3 landmarks and travel times (e.g. "10 minutes from ORR exit 12, 5 minutes to DPS school").' },
  { key: 'possession', label: 'Possession / ready date', re: /\b(possession|ready to move|ready|handover|hand over|completion|when will|construction status|under construction|completed)/i,
    tip: 'Add the exact possession / handover month and construction progress to the project facts.' },
  { key: 'size', label: 'Size / BHK / floor plan', re: /\b(bhk|bedroom|sq ?yards|square yards|size|area|carpet|floor plan|facing|east facing|west facing|north facing|vastu)/i,
    tip: 'List each unit type with size and facing (e.g. "3 BHK 1,650 sft east facing, 2 BHK 1,200 sft"), and mention Vastu compliance.' },
  { key: 'amenities', label: 'Amenities', re: /\b(amenit|clubhouse|club house|gym|swimming|pool|park|play ?area|security|lift|power backup|water)/i,
    tip: 'Name the top 3 amenities only; offer to send the full list and photos on WhatsApp.' },
  { key: 'approval', label: 'Approvals / legal', re: /\b(rera|approval|approved|hmda|dtcp|ghmc|legal|documents|title|registration|permission)/i,
    tip: 'Add the RERA number and approval (HMDA / DTCP / GHMC) to the project facts so the AI can answer at once.' },
  { key: 'visit', label: 'Site visit / timing', re: /\b(visit|come and see|see the site|site|saturday|sunday|weekend|tomorrow|timing|what time|pick ?up|cab)/i,
    tip: 'Offer two fixed visit slots ("Saturday 11 AM or Sunday 4 PM?") and free pickup if you can, instead of asking "when can you come?".' }
];

const OBJECTIONS = [
  { key: 'budget', label: 'Over budget', re: /\b(budget|expensive|costly|too (high|much)|can'?t afford|not affordable|high price|price is high)/i,
    script: '"I understand. Many of our buyers had the same doubt. With a home loan the EMI is about ₹X a month, and we also have smaller units from ₹Y. Shall I send the payment plan on WhatsApp?"' },
  { key: 'location', label: 'Location not suitable', re: /\b(far|too far|location (is )?not|distance|not (suitable|convenient)|prefer (another|other) (area|location))/i,
    script: '"It looks far on the map, but it is only N minutes from <landmark> by the ORR. Prices here are rising because of <new road / IT park>. Would you like to see it once this weekend?"' },
  { key: 'bought', label: 'Already bought', re: /\b(already (bought|purchased|booked|have)|bought (one|a)|not looking now|finali[sz]ed)/i,
    script: '"Congratulations! If any friend or relative is looking for a home, we would be happy to help them. Can I send our details on WhatsApp for them?"' },
  { key: 'browsing', label: 'Just enquiring', re: /\b(just (checking|enquir|looking|browsing)|not now|later|no plan|not (sure|decided)|thinking|next year|few months)/i,
    script: '"No problem. Let me send the brochure and price list on WhatsApp so you have it. Many people visit once just to compare — Saturday or Sunday works better for you?"' },
  { key: 'busy', label: 'Busy / bad time', re: /\b(busy|driving|meeting|call (me )?later|not a good time|in office)/i,
    script: '"Sorry to disturb you. What time is good for a 2-minute call — this evening or tomorrow morning?" (and set it as a callback)' },
  { key: 'trust', label: 'Doubts about builder / approvals', re: /\b(trust|fraud|genuine|reputation|reviews|delay|delayed|previous projects)/i,
    script: '"<Builder> has delivered N projects in <area> since <year>. The project is RERA approved (number …). You can see the completed projects when you come for the site visit."' }
];

const LENGTH_BUCKETS = [
  { label: 'Under 30 sec', max: 30 }, { label: '30–60 sec', max: 60 }, { label: '1–2 min', max: 120 },
  { label: '2–4 min', max: 240 }, { label: 'Over 4 min', max: Infinity }
];

const textOf = (c, roleFilter) => [
  ...(c.transcript || []).filter((t) => !roleFilter || t.role === roleFilter).map((t) => t.text || ''),
  c.summary || ''
].join(' \n ');

const analyze = (calls, { days = 30, now = new Date(), startHour = 9, endHour = 21 } = {}) => {
  const since = new Date(now.getTime() - days * DAY_MS);
  const inRange = calls.filter((c) => c.startedAt && new Date(c.startedAt) >= since && c.status !== 'calling');
  const connected = inRange.filter((c) => c.status === 'connected');
  const count = (list, fn) => list.filter(fn).length;
  const byOutcome = Object.fromEntries(OUTCOMES.map((o) => [o, count(connected, (c) => (c.outcome || 'unknown') === o)]));
  const positive = count(connected, (c) => POSITIVE.includes(c.outcome));
  const talkSec = connected.reduce((t, c) => t + (c.duration || 0), 0);

  // Calls per day (IST), oldest first.
  const daily = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const key = istDateKey(new Date(now.getTime() - i * DAY_MS));
    const dayCalls = inRange.filter((c) => istDateKey(c.startedAt) === key);
    daily.push({ date: key, connected: count(dayCalls, (c) => c.status === 'connected'), notConnected: count(dayCalls, (c) => c.status !== 'connected') });
  }

  // Leads: distinct leads called / reached / positive / site visit.
  const leadIds = new Set(inRange.map((c) => c.leadId));
  const reached = new Set(connected.map((c) => c.leadId));
  const positiveLeads = new Set(connected.filter((c) => POSITIVE.includes(c.outcome)).map((c) => c.leadId));
  const visitLeads = new Set(connected.filter((c) => c.outcome === 'site_visit').map((c) => c.leadId));
  const funnel = [
    { label: 'Leads called', value: leadIds.size },
    { label: 'Picked up', value: reached.size },
    { label: 'Interested or call back', value: positiveLeads.size },
    { label: 'Site visit booked', value: visitLeads.size }
  ];

  const byHour = [];
  for (let h = Math.min(startHour, 9); h <= Math.max(endHour, 21) - 1; h += 1) {
    const hc = inRange.filter((c) => istHour(c.startedAt) === h);
    byHour.push({ hour: h, calls: hc.length, connected: count(hc, (c) => c.status === 'connected'), rate: pct(count(hc, (c) => c.status === 'connected'), hc.length) });
  }

  const languages = [...new Set(inRange.map((c) => c.language || 'Telugu'))];
  const byLanguage = languages.map((language) => {
    const lc = inRange.filter((c) => (c.language || 'Telugu') === language);
    const lconn = lc.filter((c) => c.status === 'connected');
    return {
      language, calls: lc.length, connected: lconn.length,
      positive: count(lconn, (c) => POSITIVE.includes(c.outcome)), siteVisits: count(lconn, (c) => c.outcome === 'site_visit'),
      positiveRate: pct(count(lconn, (c) => POSITIVE.includes(c.outcome)), lconn.length)
    };
  }).sort((a, b) => b.calls - a.calls);

  let lo = 0;
  const byLength = LENGTH_BUCKETS.map((b) => {
    const bc = connected.filter((c) => (c.duration || 0) >= lo && (c.duration || 0) < b.max);
    lo = b.max;
    return { label: b.label, calls: bc.length, positive: count(bc, (c) => POSITIVE.includes(c.outcome)), positiveRate: pct(count(bc, (c) => POSITIVE.includes(c.outcome)), bc.length) };
  });

  const byAttempt = [1, 2, 3].map((n) => {
    const ac = inRange.filter((c) => (n < 3 ? (c.attemptNo || 1) === n : (c.attemptNo || 1) >= 3));
    return { attempt: n === 3 ? '3rd+' : n === 1 ? '1st' : '2nd', calls: ac.length, connected: count(ac, (c) => c.status === 'connected'), rate: pct(count(ac, (c) => c.status === 'connected'), ac.length) };
  });

  const notReached = {
    no_answer: count(inRange, (c) => c.status === 'no_answer'),
    busy: count(inRange, (c) => c.status === 'busy'),
    failed: count(inRange, (c) => c.status === 'failed')
  };

  const topics = TOPICS.map((t) => {
    const tc = connected.filter((c) => t.re.test(textOf(c, 'user')) || t.re.test(c.summary || ''));
    return {
      key: t.key, label: t.label, calls: tc.length, share: pct(tc.length, connected.length),
      wantsHuman: count(tc, (c) => c.outcome === 'wants_human'), positiveRate: pct(count(tc, (c) => POSITIVE.includes(c.outcome)), tc.length), tip: t.tip
    };
  }).sort((a, b) => b.calls - a.calls);

  const lost = connected.filter((c) => ['not_interested', 'wants_human', 'unknown'].includes(c.outcome || 'unknown'));
  const objections = OBJECTIONS.map((o) => ({
    key: o.key, label: o.label, calls: count(lost, (c) => o.re.test(textOf(c, 'user'))), script: o.script
  })).filter((o) => o.calls > 0).sort((a, b) => b.calls - a.calls);

  const totals = {
    calls: inRange.length, connected: connected.length, connectRate: pct(connected.length, inRange.length),
    positive, positiveRate: pct(positive, connected.length), siteVisits: byOutcome.site_visit,
    visitRate: pct(byOutcome.site_visit, connected.length), wantsHuman: byOutcome.wants_human,
    avgTalkSec: connected.length ? Math.round(talkSec / connected.length) : 0,
    minutes: inRange.reduce((t, c) => t + (c.minutes || 0), 0),
    leadsCalled: leadIds.size, leadsReached: reached.size
  };

  return {
    days, totals, daily, funnel,
    outcomes: OUTCOMES.map((o) => ({ key: o, label: OUTCOME_NAMES[o], calls: byOutcome[o] })),
    byHour, byLanguage, byLength, byAttempt, notReached, topics, objections,
    suggestions: suggest({ totals, byOutcome, byHour, byLanguage, byLength, byAttempt, topics, objections, connected })
  };
};

// Plain-language suggestions, most important first.
// level: 'fix' (hurting results), 'improve', 'good' (keep doing).
const suggest = ({ totals, byOutcome, byHour, byLanguage, byLength, byAttempt, topics, objections, connected }) => {
  const out = [];
  const add = (level, title, detail, script = '') => out.push({ level, title, detail, script });
  const MIN = 5;

  if (totals.calls < MIN) {
    add('improve', 'Not enough calls yet for real numbers',
      `Only ${totals.calls} call${totals.calls === 1 ? '' : 's'} in this period. The suggestions below are the standard script checklist; data-based tips appear after about ${MIN} connected calls.`);
  }

  // 1. Pick-up rate.
  if (totals.calls >= MIN && totals.connectRate < 50) {
    const best = byHour.filter((h) => h.calls >= 3).sort((a, b) => b.rate - a.rate).slice(0, 2);
    add('fix', `Only ${totals.connectRate}% of calls are picked up`,
      `${best.length ? `Customers pick up most at ${best.map((h) => `${hour12(h.hour)} (${h.rate}%)`).join(' and ')}. Move the calling hours closer to those times. ` : ''}`
      + 'Send a WhatsApp before the AI calls ("Our team will call you from +91… in 5 minutes about <project>") so the number is not ignored as spam.');
  }

  // 2. Hang-ups in the first 30 seconds = the opening is not working.
  const short = byLength[0];
  if (connected.length >= MIN && pct(short.calls, connected.length) >= 25) {
    add('fix', `${pct(short.calls, connected.length)}% of answered calls end within 30 seconds`,
      'The customer decides in the first 10 seconds. Start with their name, your company and the enquiry they made, then ask permission. Do not start with a long project introduction.',
      '"Namaskaram <Name> garu, I am Priya calling from <Builder>. You enquired about <Project> on Facebook. Is this a good time to talk for 2 minutes?"');
  }

  // 3. Too many want a person = the agent cannot answer something.
  if (connected.length >= MIN && pct(byOutcome.wants_human, connected.length) >= 20) {
    const hard = topics.filter((t) => t.wantsHuman > 0).sort((a, b) => b.wantsHuman - a.wantsHuman).slice(0, 3);
    add('fix', `${pct(byOutcome.wants_human, connected.length)}% of customers asked for a person`,
      `${hard.length ? `These calls were mostly about ${hard.map((t) => softCase(t.label)).join(', ')}. Add clear answers on these to the project facts in the Sarvam agent. ` : 'The AI is probably missing an answer the customer needs. '}`
      + 'When a customer asks for a person, the AI should promise a time ("Our manager will call you within 15 minutes") — and the telecaller must call within that time.');
  }

  // 4. Not interested: the main objections with a reply script.
  if (connected.length >= MIN && pct(byOutcome.not_interested, connected.length) >= 30) {
    add('improve', `${pct(byOutcome.not_interested, connected.length)}% said "not interested"`,
      objections.length ? `Most common reason: ${softCase(objections[0].label)}. Teach the AI to answer it once, politely, before ending the call.` : 'Teach the AI to ask one gentle question before ending ("May I know what does not suit you — budget, location or timing?").',
      objections[0]?.script || '');
  }

  // 5. Interest but no site visit = the close is weak.
  const warm = (byOutcome.interested || 0) + (byOutcome.callback || 0);
  if (connected.length >= MIN && warm >= 3 && warm >= 2 * (byOutcome.site_visit || 0)) {
    add('improve', 'Customers are interested, but few site visits are booked',
      `${warm} interested / call-back customers, only ${byOutcome.site_visit || 0} site visits. The AI should always ask for the visit with two fixed choices instead of an open question.`,
      '"The best way to decide is to see the flat once. Shall I book Saturday 11 AM or Sunday 4 PM for you? We can also arrange pickup."');
  }

  // 6. Language.
  const langs = byLanguage.filter((l) => l.connected >= 3);
  if (langs.length >= 2) {
    const sorted = [...langs].sort((x, y) => y.positiveRate - x.positiveRate);
    const hi = sorted[0];
    const lo = sorted[sorted.length - 1];
    if (hi.positiveRate - lo.positiveRate >= 15) {
      add('improve', `${lo.language} calls convert less (${lo.positiveRate}% vs ${hi.positiveRate}% in ${hi.language})`,
        `Check the ${lo.language} script and voice in Sarvam: use simple everyday words, not formal ones, and let the AI switch language if the customer replies in another language.`);
    }
  }

  // 7. Retries.
  const [a1, a2] = byAttempt;
  if (a2.calls >= 3 && a2.rate >= 20) {
    add('good', `Second tries work: ${a2.rate}% picked up on the 2nd call`, 'Keep up to 3 tries per lead, at a different time of day each time.');
  } else if (a1.calls >= MIN && a2.calls >= 3 && a2.rate < 10) {
    add('improve', 'Second calls are rarely answered', 'Try the 2nd call at a different time (evening instead of morning), and send a WhatsApp in between.');
  }

  // 8. Topics customers raise most -> what to add to the project facts.
  topics.filter((t) => t.share >= 20).slice(0, 3).forEach((t) => {
    add('improve', `${t.share}% of calls talked about ${softCase(t.label)}`, t.tip);
  });

  // 9. Doing well.
  if (connected.length >= MIN && totals.visitRate >= 20) {
    add('good', `${totals.visitRate}% of answered calls end in a site visit`, 'This is a strong result. Keep the script as it is, and make sure every booked visit gets the confirmation call the evening before.');
  }
  if (connected.length >= MIN && totals.avgTalkSec >= 90 && pct(short.calls, connected.length) < 25) {
    add('good', `Customers stay on the call (average ${Math.floor(totals.avgTalkSec / 60)}m ${totals.avgTalkSec % 60}s)`, 'The opening works; focus on the close (asking for the visit).');
  }

  const rank = { fix: 0, improve: 1, good: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
};

const hour12 = (h) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;

// Always-on checklist for the Sarvam agent prompt.
const SCRIPT_CHECKLIST = [
  { title: 'Open in 10 seconds', detail: 'Name + company + "you enquired about <project>" + "is this a good time?". No long introduction.' },
  { title: 'Ask, then listen', detail: 'Ask one question at a time: BHK, budget, when they plan to buy. Keep each AI turn under 2 sentences.' },
  { title: 'Use the customer\'s language', detail: 'If the customer replies in another language (Telugu / Hindi / English), switch to it at once.' },
  { title: 'Give facts the customer asks for', detail: 'Price range, sizes, possession date, RERA number, banks for loans, 2–3 landmarks with travel time. Keep these in the project facts.' },
  { title: 'One honest benefit', detail: 'Mention one strong reason (price below area average, near an IT park, ready to move) — not a long list.' },
  { title: 'Handle one objection, politely', detail: 'Budget → EMI / smaller unit. Far → travel time + growth. "Just looking" → send brochure + weekend visit.' },
  { title: 'Always ask for the visit with two choices', detail: '"Saturday 11 AM or Sunday 4 PM?" Offer pickup if possible. Confirm the date back to the customer.' },
  { title: 'Promise a person when asked', detail: '"Our manager will call you within 15 minutes" — and make sure the telecaller does.' },
  { title: 'End warmly', detail: 'Thank them, say what happens next ("You will get the location on WhatsApp"), and do not push after a clear no.' }
];

module.exports = { analyze, SCRIPT_CHECKLIST, TOPICS, OBJECTIONS };
