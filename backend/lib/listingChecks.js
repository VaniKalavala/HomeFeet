// Checks a posted / edited listing before it is saved, so half-filled or junk
// listings (project "gmail", area 0, ...) never reach admin approval.
// The post-property form runs the same checks (Frontend/src/lib/listingChecks.ts).

const JUNK_WORDS = /^(g ?mail|g ?mail ?com|email|e-?mail|mail|yahoo|hotmail|outlook|test|tests|testing|test ?property|dummy|sample|fake|demo|asdf\w*|qwer\w*|zxcv\w*|abc+d?|xyz+|a+|aa+|na|n ?\/ ?a|nil|none|null|undefined|no|nothing|hi|hello|ok|okay|nothing|name|project|project ?name|locality|area|city|unknown|not ?known|xxx+)$/i;

// true = not a real name: an email address, a phone number, fewer than 3
// letters, or a filler word like "gmail" / "test".
const looksJunk = (value) => {
  const s = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return false;
  if (/@|\.com\b/i.test(s)) return true;
  if (/^\+?\d[\d\s-]{5,}$/.test(s)) return true;
  if ((s.match(/\p{L}/gu) || []).length < 3) return true;
  return JUNK_WORDS.test(s);
};

const BUYER_POST_MESSAGE = 'Posting a property is only for Owners, Agents and Builders. As a buyer, please fill the Buyer Requirement form so we can share matching properties with you.';

const NAME_FIELDS = [
  ['projectName', 'project name'],
  ['companyName', 'company name'],
  ['societyName', 'society / community name'],
  ['landmark', 'landmark']
];

// partial: only check the fields that are present (edits that change a few fields).
// Returns the message to show, or '' when the listing is fine.
const listingProblem = (body = {}, { partial = false, isAdmin = false, accountType = '' } = {}) => {
  const has = (k) => body[k] !== undefined;

  // Buyer requirements ("Buy" listings) come from the Buyer Requirement form:
  // area is a range ("500 - 5000") and state may be empty.
  const isBuyRequirement = String(body.listingIntent ?? '').trim().toLowerCase() === 'buy';
  if (!isAdmin && accountType === 'buyer' && (!partial || has('listingIntent')) && !isBuyRequirement) return BUYER_POST_MESSAGE;

  if (!partial || has('totalArea')) {
    const area = isBuyRequirement ? parseFloat(String(body.totalArea ?? '').replace(/,/g, '')) : Number(String(body.totalArea ?? '').replace(/,/g, ''));
    if (!Number.isFinite(area) || area <= 0) return 'Please enter the plot / land size (more than 0).';
  }

  for (const [key, label] of (isBuyRequirement ? [['city', 'city']] : [['state', 'state'], ['city', 'city']])) {
    if ((!partial || has(key)) && !String(body[key] ?? '').trim()) return `Please select the ${label}.`;
  }

  if (!partial || has('locality')) {
    const locality = String(body.locality ?? '').trim();
    if (!locality) return 'Please enter a locality.';
    if (looksJunk(locality)) return 'Please enter the real locality / area name (for example Kondapur or Tukkuguda), not an email, phone number or test word.';
  }

  for (const [key, label] of NAME_FIELDS) {
    if (has(key) && looksJunk(body[key])) return `Please enter the real ${label}, or leave it empty. "${String(body[key]).trim().slice(0, 40)}" doesn't look like a ${label}.`;
  }
  return '';
};

module.exports = { listingProblem, looksJunk, BUYER_POST_MESSAGE };
