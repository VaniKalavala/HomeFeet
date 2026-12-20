// Write a lead's CRM status and notes back into its Google Sheet.
//
// The import reads sheets through their public CSV export, which is
// read-only. Writing goes one of these ways (first one that applies):
//
// 0. A Google account admin signed in with (lib/sheetsGoogle.js): the
//    project's own account, else the default account for all projects. We
//    call the Sheets API with its token, so nothing goes in the sheet. A
//    project's own account always wins; its Apps Script comes before the
//    default account, and falls back to it if the script does not answer.
//
// 1. Google Apps Script, one per project (preferred, no keys): admin pastes
//    backend/scripts/homefeet-sheet-writeback.gs into that project's leads
//    sheet, deploys it as a web app (Execute as: Me, Access: Anyone) and saves
//    its /exec URL on the project (property.marketingSheetScriptUrl). We POST
//    each update to it with a server key, so only HomeFeet can use the URL.
//
// 2. Fallback - a Google service account that the sheet is shared with as
//    Editor:
//   GOOGLE_SERVICE_ACCOUNT_JSON = the service account key file's JSON
//   (raw JSON or base64 of it). Its client_email is what admins share the
//   sheet with.
//
// The status (e.g. "Site Visit · follow-up 30 Nov") goes in the tab's own
// "Lead_Status" column and the notes (latest first, with date and author) in
// its "FeedBack" column. The team's text in those cells is kept: HomeFeet
// owns only a trailing "[HomeFeet] ..." line, which the importer strips
// (stripOwnText) so it never comes back in as "sheet feedback".
// OWN_COLUMN_RE: the separate "HomeFeet Status/Notes" columns written by the
// first version - still skipped on import.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const sheetsGoogle = require('./sheetsGoogle');

const OWN_COLUMN_RE = /^homefeet\s*(status|notes)$/i;
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const TIMEOUT_MS = 10000;

let credentials;
const getCredentials = () => {
  if (credentials !== undefined) return credentials;
  credentials = null;
  const raw = String(process.env.GOOGLE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;
  try {
    const json = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    if (parsed.client_email && parsed.private_key) {
      credentials = { email: parsed.client_email, key: parsed.private_key.replace(/\\n/g, '\n') };
    }
  } catch (err) {
    console.error('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON:', err.message);
  }
  return credentials;
};

// Key that only this server and its copy of the script know, so nobody else
// can write through a script's public URL.
const scriptKey = () => crypto
  .createHmac('sha256', String(process.env.JWT_SECRET || 'secret'))
  .update('homefeet-sheets-writeback')
  .digest('hex')
  .slice(0, 32);

let scriptCode;
const getScriptCode = () => {
  if (scriptCode === undefined) {
    try {
      scriptCode = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'homefeet-sheet-writeback.gs'), 'utf8')
        .replace('__HOMEFEET_KEY__', scriptKey());
    } catch {
      scriptCode = '';
    }
  }
  return scriptCode;
};

const getWriteBackConfig = async () => {
  const c = getCredentials();
  const google = await sheetsGoogle.publicConfig().catch(() => ({ ready: sheetsGoogle.isReady(), default: null }));
  return { configured: Boolean(c), email: c ? c.email : '', scriptCode: getScriptCode(), google };
};

// Service account as a writer (same shape as sheetsGoogle.authFor).
const serviceAccountAuth = () => {
  const c = getCredentials();
  return c ? { email: c.email, own: false, getToken: () => getAccessToken() } : null;
};

const SCRIPT_URL_RE = /^https:\/\/script\.google\.com\/(?:a\/[^/]+\/)?macros\/s\/[\w-]+\/exec$/;
const SCRIPT_TIMEOUT_MS = 30000;
// v1 wrote separate "HomeFeet Status/Notes" columns; v2 uses the tab's own
// Lead_Status / FeedBack columns.
// v3 checks HOMEFEET_KEY and can confirm it can edit the project's sheet.
// v4 writes without the "[HomeFeet]" marker, replacing the lines it wrote last.
// v5 only reads cells and writes the cells HomeFeet sends (all formatting
// happens here, so later changes need no script update).
const SCRIPT_VERSION = 5;
const OLD_SCRIPT_MESSAGE = 'The sheet has an old HomeFeet script. In the sheet: Extensions -> Apps Script, paste the new script from HomeFeet over the old one, Save, then Deploy -> Manage deployments -> edit (pencil) -> Version: New version -> Deploy. The URL stays the same.';

class ScriptError extends Error {}

// Apps Script answers POST/GET with a redirect to the result; fetch follows
// it. HTML instead of JSON means the deployment is not open to "Anyone".
const callScript = async (url, body) => {
  const res = await fetchWithTimeout(url, body
    ? { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' }
    : { redirect: 'follow' }, SCRIPT_TIMEOUT_MS);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ScriptError(res.status === 404
      ? 'Apps Script URL not found - copy the Web app URL from Deploy -> Manage deployments'
      : 'Apps Script did not answer - deploy it as a Web app with "Who has access: Anyone"');
  }
  if (!data.ok) throw Object.assign(new ScriptError(`Apps Script error: ${data.error || 'unknown'}`), { code: data.code });
  return data;
};

const sheetIdOf = (url) => (String(url || '').match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/) || [])[1];

const httpError = (message, status) => Object.assign(new Error(message), { status });

// Clean up a pasted web app URL and check it is a HomeFeet script.
// Returns { url, info } or { url: '' } for an empty paste.
const checkScriptUrl = async (rawUrl, minVersion) => {
  // Accept the URL with /exec or /dev, a query string or a trailing slash.
  const raw = String(rawUrl || '').trim();
  if (!raw) return { url: '' };
  const url = `${raw.replace(/\?.*$/, '').replace(/\/+$/, '').replace(/\/(dev|exec)$/, '')}/exec`;
  if (/script\.google\.com\/.*\/projects\//.test(raw)) {
    throw httpError('That is the script editor link. In Apps Script click Deploy -> New deployment -> Web app, then copy the "Web app" URL ending in /exec.', 400);
  }
  if (!SCRIPT_URL_RE.test(url)) {
    throw httpError('That is not an Apps Script web app URL. It looks like https://script.google.com/macros/s/.../exec', 400);
  }
  let info;
  try {
    info = await callScript(url);
  } catch (e) {
    throw httpError(e.message, 422);
  }
  if (info.app !== 'homefeet-writeback') {
    throw httpError('This web app is not the HomeFeet write-back script. Paste the HomeFeet script and deploy again.', 422);
  }
  if ((info.version || 1) < minVersion) throw httpError(OLD_SCRIPT_MESSAGE, 422);
  return { url, info };
};

// Link (or unlink with an empty url) a project's write-back Apps Script.
// Checks it is ours, and that it can open and edit this project's sheet.
const setPropertySheetScript = async (property, rawUrl) => {
  const checked = await checkScriptUrl(rawUrl, SCRIPT_VERSION);
  const { url } = checked;
  let { info } = checked;
  if (!url) {
    property.marketingSheetScriptUrl = '';
    property.marketingSheetScriptLinked = false;
    property.marketingSheetWriteBackStatus = '';
    property.marketingSheetWriteBackMessage = '';
    await property.save();
    return { unlinked: true };
  }
  const projectSheet = sheetIdOf(property.marketingSheetUrl);
  if (!projectSheet) throw httpError('Link this project\'s leads sheet first.', 400);
  if (info.sheetId && info.sheetId !== projectSheet) {
    throw httpError(`This script is in a different sheet ("${info.sheetName}"). Add it to this project's leads sheet.`, 422);
  }
  try {
    info = await callScript(url, { key: scriptKey(), sheetId: projectSheet, action: 'ping' });
  } catch (e) {
    throw httpError(e.code === 'no_access'
      ? `The Google account that deployed the script (${info.account || 'yours'}) cannot open this project's sheet. Share the sheet with it as Editor, or add the script inside this sheet.`
      : e.message, 422);
  }
  property.marketingSheetScriptUrl = url;
  property.marketingSheetScriptLinked = true;
  property.marketingSheetWriteBackStatus = 'ok';
  property.marketingSheetWriteBackMessage = `Connected to "${info.sheetName}"`;
  await property.save();
  return { sheetName: info.sheetName };
};

let cachedToken = { value: '', expiresAt: 0 };
const getAccessToken = async () => {
  if (cachedToken.value && Date.now() < cachedToken.expiresAt - 60000) return cachedToken.value;
  const c = getCredentials();
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: c.email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 },
    c.key,
    { algorithm: 'RS256' }
  );
  const res = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`Google login failed: ${data.error_description || data.error || res.status}`);
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 };
  return cachedToken.value;
};

const fetchWithTimeout = async (url, opts = {}, timeoutMs = TIMEOUT_MS) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } catch (err) {
    throw new Error(err.name === 'AbortError' ? 'Google Sheets timed out' : err.message);
  } finally {
    clearTimeout(timer);
  }
};

class NotSharedError extends Error {}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// auth = { email, getToken } - a signed-in Google account or the service account.
const sheetsCall = async (path, opts = {}, auth = serviceAccountAuth()) => {
  for (let attempt = 0; ; attempt += 1) {
    const token = await auth.getToken();
    const res = await fetchWithTimeout(`${SHEETS_API}/${path}`, {
      ...opts,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) }
    });
    const data = await res.json().catch(() => ({}));
    // Per-minute quota (60 requests per account): wait and try again.
    if (res.status === 429 && attempt < 3) {
      await wait(SHEETS_RETRY_MS * (attempt + 1));
      continue;
    }
    if (res.status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(JSON.stringify(data))) {
      throw new Error('Google Sheets API is not enabled for the Google sign-in project - enable it in Google Cloud Console (APIs & Services -> Library -> Google Sheets API)');
    }
    if (res.status === 403 || res.status === 404) {
      throw new NotSharedError(`Share the sheet with ${auth.email} as Editor`);
    }
    if (!res.ok) throw new Error(data.error?.message || `Google Sheets error ${res.status}`);
    return data;
  }
};
const SHEETS_RETRY_MS = Number(process.env.SHEETS_RETRY_MS) || 5000;

const columnLetter = (index) => {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

const quoteTab = (title) => `'${String(title).replace(/'/g, "''")}'`;

const formatDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' });

// Lead_Status as a plain sentence, with the follow-up date when there is one,
// e.g. "Contacted customer, need follow-up on 28 Nov".
const STATUS_SENTENCES = {
  new: ['New lead, not contacted yet', 'New lead, call on {date}'],
  contacted: ['Contacted customer', 'Contacted customer, need follow-up on {date}'],
  site_visit: ['Customer going to site visit', 'Customer going to site visit on {date}'],
  negotiation: ['In negotiation with customer', 'In negotiation, follow-up on {date}'],
  won: ['Deal closed with customer', 'Deal closed, follow-up on {date}'],
  lost: ['Customer not interested', 'Customer not interested, follow-up on {date}']
};
const statusText = (lead) => {
  const [plain, dated] = STATUS_SENTENCES[lead.crmStage] || STATUS_SENTENCES.new;
  const when = (lead.crmStage === 'site_visit' && lead.visitAt) || lead.nextFollowUpAt;
  return when ? dated.replace('{date}', formatDate(when)) : plain;
};

// The AI's call summaries say "The agent introduced the project…". The sheet
// should not mention an agent: drop it where it starts a sentence ("Introduced
// the project…") and say "us" / "we" elsewhere ("told us", "we will call").
const withoutAgentWord = (text) => String(text)
  .replace(/(^|[.!?]\s+)(?:the\s+)?(?:ai\s+|voice\s+|sales\s+)?agent(?:'s)?\s+(\w)/gi, (_m, start, c) => `${start}${c.toUpperCase()}`)
  .replace(/\b(?:the\s+)?(?:ai\s+|voice\s+|sales\s+)?agent\s+(will|would|can|could|should|shall|has|had|have|is|was|did|does)\b/gi, (_m, verb) => `we ${verb === 'has' || verb === 'does' ? (verb === 'has' ? 'have' : 'do') : verb === 'is' ? 'are' : verb === 'was' ? 'were' : verb}`)
  // "...and the agent shared the details" -> "...and we shared the details"
  .replace(/\b(?:the\s+(?:ai\s+|voice\s+|sales\s+)?|(?:ai|voice)\s+)agent\s+(\w+ed|told|said|gave|sent|made|took|spoke|got|kept|set|put|went|found|brought|sought|thought|felt|understood|also)\b/gi, (_m, verb) => `we ${verb}`)
  .replace(/\b(?:the\s+(?:ai\s+|voice\s+|sales\s+)?|(?:ai|voice)\s+)agent's\b/gi, 'our')
  .replace(/\b(?:the\s+(?:ai\s+|voice\s+|sales\s+)?|(?:ai|voice)\s+)agent\b/gi, 'us')
  // Anything left is about a person ("customer is a real estate agent").
  .replace(/\bagent(s?)\b/gi, (_m, s) => `broker${s}`)
  .replace(/\s{2,}/g, ' ')
  .trim();

// FeedBack: the notes, latest first, without dates or names.
const notesText = (lead) => [...(lead.notes || [])]
  .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
  .map((n) => String(n.text || '').replace(/\s*\n\s*/g, ' ').trim())
  // AI call notes: only the call description, without the "🤖 AI call (English, 1m 20s):" label.
  .map((t) => t.replace(/^🤖\s*AI call\s*\([^)]*\):\s*(no summary\b\s*(·\s*)?)?/u, ''))
  .map(withoutAgentWord)
  .filter(Boolean)
  .join(' | ')
  .slice(0, 2000);

// Does this sheet row belong to the lead? Any cell holding the same phone
// (last 10 digits) - works for normal rows and raw-Meta-order rows alike.
const rowMatchesPhone = (row, last10) => row.some((cell) => {
  const v = String(cell || '').trim();
  if (!/^(p:)?\s*\+?[\d\s-]{10,}$/i.test(v)) return false;
  return v.replace(/\D/g, '').slice(-10) === last10;
});

// What HomeFeet wrote into a cell sits on its own line(s) below the team's
// text, with no marker. Each lead remembers what it wrote last
// (lead.sheetWritten), so the next write replaces exactly those lines and the
// importer can leave them out. Lines starting "[HomeFeet]" are from the
// earlier marked format and are removed too.
const OWN_MARK_RE = /^\[HomeFeet\]/;
const removeOwnLines = (value, own) => {
  const mine = own instanceof Set ? own : new Set((own || []).map((t) => String(t || '').trim()).filter(Boolean));
  return String(value || '').split('\n').filter((line) => {
    const t = line.trim();
    return !OWN_MARK_RE.test(t) && !mine.has(t);
  }).join('\n').trimEnd();
};
const stripOwnText = (v, own) => (typeof v === 'string' && v ? removeOwnLines(v, own) : v);
const mergeOwnText = (current, text, prev) => {
  const team = removeOwnLines(current, prev);
  return team && text ? `${team}\n${text}` : team || text || '';
};
const writtenTexts = (lead) => {
  const status = statusText(lead);
  const notes = notesText(lead);
  return { status, notes, both: [status, notes].filter(Boolean).join(' — ') };
};

// Which existing columns get the status and the notes. Same rules as the
// Apps Script: the team's "Lead_Status" (not Meta's lowercase "lead_status")
// and "FeedBack" / "Leads Feedback" (else remarks/comments/notes).
const pickColumns = (header) => {
  const statusCol = header.findIndex((h) => h !== 'lead_status' && /^lead[\s_-]*status$/i.test(h));
  let feedbackCol = header.findIndex((h) => /feed\s*back/i.test(h));
  if (feedbackCol < 0) feedbackCol = header.findIndex((h) => /^(remarks?|comments?|notes?)$/i.test(h));
  return { statusCol, feedbackCol };
};

// Which cells of one tab to change for this lead. values = the tab's cell
// text (row 0 is the header). null when the lead's phone is not in the tab.
// Cell/column numbers are 0-based.
const planTabWrite = (values, lead, last10) => {
  if (!values.length) return null;
  const header = values[0].map((h) => String(h || '').trim());
  const rows = [];
  values.forEach((row, i) => {
    if (i > 0 && rowMatchesPhone(row, last10)) rows.push(i);
  });
  if (!rows.length) return null;

  const { status, notes, both } = writtenTexts(lead);
  const prev = lead.sheetWritten || [];
  let { statusCol, feedbackCol } = pickColumns(header);
  const cells = [];
  let statusValue = status;
  let feedbackValue = notes;
  if (statusCol < 0) feedbackValue = both;
  if (feedbackCol < 0 && statusCol >= 0) statusValue = both;
  if (feedbackCol < 0 && statusCol < 0) {
    // No usable column in this tab: add one at the end.
    feedbackCol = Math.max(...values.map((r) => r.length));
    feedbackValue = both;
    cells.push({ r: 0, c: feedbackCol, value: 'Lead_Status' });
  }
  const current = (r, c) => (values[r] && values[r][c]) || '';
  rows.forEach((r) => {
    if (statusCol >= 0) cells.push({ r, c: statusCol, value: mergeOwnText(current(r, statusCol), statusValue, prev) });
    if (feedbackCol >= 0) cells.push({ r, c: feedbackCol, value: mergeOwnText(current(r, feedbackCol), feedbackValue, prev) });
  });
  return { rows: rows.length, cells, columns: Math.max(statusCol, feedbackCol) + 1 };
};

// Sheets API (signed-in Google account or service account): update one tab.
// Returns the number of rows written.
const writeTab = async (sheetId, tab, lead, last10, auth) => {
  const range = encodeURIComponent(`${quoteTab(tab.title)}!A1:ZZ5000`);
  const { values = [] } = await sheetsCall(`${sheetId}/values/${range}?majorDimension=ROWS`, {}, auth);
  const plan = planTabWrite(values, lead, last10);
  if (!plan) return 0;
  if (plan.columns > tab.columnCount) {
    await sheetsCall(`${sheetId}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests: [{ appendDimension: { sheetId: tab.sheetId, dimension: 'COLUMNS', length: plan.columns - tab.columnCount } }] })
    }, auth);
  }
  await sheetsCall(`${sheetId}/values:batchUpdate`, {
    method: 'POST',
    body: JSON.stringify({
      valueInputOption: 'RAW',
      data: plan.cells.map(({ r, c, value }) => ({ range: `${quoteTab(tab.title)}!${columnLetter(c)}${r + 1}`, values: [[value]] }))
    })
  }, auth);
  return plan.rows;
};

// Sheets API: every tab of the lead's campaigns (else all tabs).
const writeViaApi = async (auth, sheetId, lead, last10) => {
  const meta = await sheetsCall(`${sheetId}?fields=sheets.properties(sheetId,title,gridProperties.columnCount)`, {}, auth);
  const allTabs = (meta.sheets || []).map((s) => ({
    sheetId: s.properties.sheetId,
    title: s.properties.title,
    columnCount: s.properties.gridProperties?.columnCount || 26
  }));
  const wanted = new Set(lead.campaigns || []);
  const tabs = wanted.size ? allTabs.filter((t) => wanted.has(t.title)) : allTabs;
  let written = 0;
  for (const tab of (tabs.length ? tabs : allTabs)) written += await writeTab(sheetId, tab, lead, last10, auth);
  return written;
};

// After a Google sign-in: can that account edit this project's sheet?
// Returns { ok, status, message } (never throws).
const checkGoogleAccess = async (property) => {
  const sheetId = sheetIdOf(property?.marketingSheetUrl);
  try {
    const auth = await sheetsGoogle.authFor(property);
    if (!auth) return { ok: false, status: 'not_configured', message: 'No Google account connected' };
    if (!sheetId) return { ok: true, status: '', message: `Google account ${auth.email} connected` };
    const meta = await sheetsCall(`${sheetId}?fields=properties.title`, {}, auth);
    return { ok: true, status: 'ok', message: `Connected as ${auth.email} to "${meta.properties?.title || 'the sheet'}"` };
  } catch (err) {
    return { ok: false, status: err instanceof NotSharedError ? 'not_shared' : 'failed', message: String(err.message || err).slice(0, 300) };
  }
};

// Apps Script (v5): read the tabs, work out the cells here, send them back
// to be written. Returns the number of rows written.
const writeViaScript = async (scriptUrl, sheetId, lead, last10) => {
  const base = { key: scriptKey(), sheetId };
  let read;
  try {
    read = await callScript(scriptUrl, { ...base, action: 'read', tabs: lead.campaigns || [] });
  } catch (err) {
    // v3/v4 scripts answer a read with "No phone number" (and write nothing).
    if (/No phone number/.test(err.message)) throw new ScriptError(OLD_SCRIPT_MESSAGE);
    throw err;
  }
  if ((read.version || 1) < SCRIPT_VERSION) throw new ScriptError(OLD_SCRIPT_MESSAGE);
  let written = 0;
  for (const tab of read.tabs || []) {
    const plan = planTabWrite(tab.values || [], lead, last10);
    if (!plan) continue;
    await callScript(scriptUrl, {
      ...base,
      action: 'write',
      tab: tab.title,
      columns: plan.columns,
      cells: plan.cells.map(({ r, c, value }) => ({ row: r + 1, col: c + 1, value }))
    });
    written += plan.rows;
  }
  return written;
};

// Write the lead's status + notes to every row of it in the property's sheet.
// Never throws - returns { status, message } and records it on the lead.
const writeBackLead = async (lead, property) => {
  // added by hand in Direct Leads: it has no row in the sheet
  if (lead?.source === 'manual') return { status: 'skipped', message: 'Added by hand - not in the leads sheet' };
  let result;
  try {
    const sheetId = sheetIdOf(property?.marketingSheetUrl);
    const last10 = String(lead.phone || '').replace(/\D/g, '').slice(-10);
    // Order: the project's own Google account; its Apps Script; the default
    // Google account; the service account.
    const google = await sheetsGoogle.authFor(property);
    const scriptUrl = google?.own ? '' : property?.marketingSheetScriptUrl;
    const apiAuth = google || serviceAccountAuth();
    const done = (written) => (written
      ? { status: 'ok', message: `Updated ${written} row${written === 1 ? '' : 's'}` }
      : { status: 'failed', message: 'Could not find this phone number in the sheet' });
    if (!scriptUrl && !apiAuth) result = { status: 'not_configured', message: 'Connect Google Sheet write-back for this project (Admin Panel)' };
    else if (!sheetId) result = { status: 'failed', message: 'Project has no leads sheet linked' };
    else if (last10.length < 10) result = { status: 'skipped', message: 'Lead has no phone number to find its row' };
    else if (scriptUrl) {
      let written;
      try {
        written = await writeViaScript(scriptUrl, sheetId, lead, last10);
      } catch (err) {
        // Script broken (not deployed for Anyone, old version...): use the
        // default Google account instead, if one is connected.
        if (google && err instanceof ScriptError && err.code !== 'no_access') written = await writeViaApi(google, sheetId, lead, last10);
        else if (err.code === 'no_access') {
          throw new NotSharedError('The Google account that deployed the script cannot edit this sheet - share it as Editor');
        } else throw err;
      }
      result = done(written);
    } else {
      result = done(await writeViaApi(apiAuth, sheetId, lead, last10));
    }
  } catch (err) {
    result = err instanceof NotSharedError || err instanceof ScriptError
      ? { status: err instanceof ScriptError ? 'failed' : 'not_shared', message: err.message }
      : { status: 'failed', message: String(err.message || err).slice(0, 300) };
  }

  if (result.status === 'ok') {
    const { status, notes, both } = writtenTexts(lead);
    lead.sheetWritten = [status, notes, both].filter(Boolean);
  }
  lead.sheetSyncStatus = result.status;
  lead.sheetSyncMessage = result.message;
  lead.sheetSyncedAt = new Date();
  await lead.save().catch(() => {});
  if (property && property.marketingSheetWriteBackStatus !== result.status) {
    property.marketingSheetWriteBackStatus = result.status;
    property.marketingSheetWriteBackMessage = result.message;
    await property.save().catch(() => {});
  }
  return result;
};

module.exports = { OWN_COLUMN_RE, stripOwnText, mergeOwnText, pickColumns, getWriteBackConfig, setPropertySheetScript, writeBackLead, checkGoogleAccess, statusText, notesText, columnLetter };
