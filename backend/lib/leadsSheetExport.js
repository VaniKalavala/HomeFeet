// Automated lead delivery to Google Sheets.
//
// Every ad lead (Meta / Google lead ads) is appended as a row to the project's
// own Google Sheet in the connected Google account (the project's own account,
// else the default one admin signed in with - see lib/sheetsGoogle.js). There
// is ONE spreadsheet per project ("<Project> - Leads"), with a tab per month
// ("Dec 2026", "Jan 2027", ...). HomeFeet creates the spreadsheet and each
// month's tab on demand.
//
// Best-effort: nothing here ever throws into the lead flow. Leads always land
// in Marketing Leads regardless; the sheet is a mirror. The result is recorded
// on the property (leadsExportStatus / leadsExportMessage).
const sheetsGoogle = require('./sheetsGoogle');
const { statusText, notesText } = require('./sheetWriteBack');
const Property = require('../models/Property');

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const TIMEOUT_MS = 15000;

// Columns. Lead_Status / FeedBack use the same names the write-back looks for,
// so CRM updates can land in these cells too if the sheet is ever linked back.
const HEADER = ['Date', 'Time', 'Name', 'Phone', 'Email', 'Campaign', 'Source', 'Lead_Status', 'FeedBack'];

const SOURCE_LABEL = { meta_ads: 'Facebook / Instagram', google_ads: 'Google', sheet: 'Google Sheet', manual: 'Added by hand' };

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

const api = async (auth, path, opts = {}) => {
  const token = await auth.getToken();
  const res = await fetchWithTimeout(`${SHEETS_API}/${path}`, {
    ...opts,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(JSON.stringify(data))) {
    throw new Error('Google Sheets API is not enabled for the Google sign-in project - enable it in Google Cloud Console (APIs & Services -> Library -> Google Sheets API)');
  }
  if (!res.ok) throw new Error(data.error?.message || `Google Sheets error ${res.status}`);
  return data;
};

// "Dec 2026" in India time.
const monthTitle = (date) => new Date(date).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const dateCell = (date) => new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const timeCell = (date) => new Date(date).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

const quoteTab = (title) => `'${String(title).replace(/'/g, "''")}'`;

// Create the project's spreadsheet with this month's tab + header. Returns
// { spreadsheetId, spreadsheetUrl }.
const createSpreadsheet = async (auth, projectName, month) => {
  const data = await api(auth, '', {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: `${projectName || 'HomeFeet project'} - Leads` },
      sheets: [{ properties: { title: month } }]
    })
  });
  const id = data.spreadsheetId;
  await api(auth, `${id}/values/${encodeURIComponent(`${quoteTab(month)}!A1`)}:append?valueInputOption=RAW`, {
    method: 'POST',
    body: JSON.stringify({ values: [HEADER] })
  });
  return { spreadsheetId: id, spreadsheetUrl: data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${id}` };
};

// Make sure the month's tab exists and has the header row. Returns the tab title.
const ensureMonthTab = async (auth, sheetId, month) => {
  const meta = await api(auth, `${sheetId}?fields=sheets.properties(title)`);
  const exists = (meta.sheets || []).some((s) => s.properties?.title === month);
  if (!exists) {
    await api(auth, `${sheetId}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: month } } }] })
    });
    await api(auth, `${sheetId}/values/${encodeURIComponent(`${quoteTab(month)}!A1`)}:append?valueInputOption=RAW`, {
      method: 'POST',
      body: JSON.stringify({ values: [HEADER] })
    });
  }
  return month;
};

const leadRow = (lead) => {
  const when = lead.leadAt || lead.createdAt || new Date();
  return [
    dateCell(when),
    timeCell(when),
    lead.name || '',
    lead.phone || '',
    lead.email || '',
    (lead.campaigns || []).join(', '),
    SOURCE_LABEL[lead.source] || lead.source || '',
    statusText(lead),
    notesText(lead)
  ];
};

// Serialize per project so two leads arriving together can't create the
// spreadsheet (or the month's tab) twice.
const locks = new Map();
const withLock = (key, fn) => {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.then(() => {}, () => {}));
  return next;
};

// Append one lead to its project's sheet. propertyOrId is the project's
// Mongoose doc or its id. Never throws. The property is reloaded inside the
// per-project lock so two leads arriving together can't create the spreadsheet
// twice (each caller may hold a doc from before the first one saved the id).
const exportLead = async (lead, propertyOrId) => {
  const propertyId = propertyOrId && (propertyOrId._id || propertyOrId);
  if (!lead || !propertyId) return { status: 'skipped', message: 'No project' };
  return withLock(String(propertyId), async () => {
    const property = await Property.findById(propertyId);
    if (!property) return { status: 'skipped', message: 'Project not found' };
    let result;
    try {
      const auth = await sheetsGoogle.authFor(property);
      if (!auth) return { status: 'not_configured', message: 'No Google account connected for lead delivery' };
      const month = monthTitle(lead.leadAt || lead.createdAt || new Date());
      let sheetId = property.leadsExportSheetId;
      if (!sheetId) {
        const created = await createSpreadsheet(auth, property.projectName, month);
        sheetId = created.spreadsheetId;
        property.leadsExportSheetId = sheetId;
        property.leadsExportSheetUrl = created.spreadsheetUrl;
      } else {
        await ensureMonthTab(auth, sheetId, month);
      }
      await api(auth, `${sheetId}/values/${encodeURIComponent(`${quoteTab(month)}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        method: 'POST',
        body: JSON.stringify({ values: [leadRow(lead)] })
      });
      result = { status: 'ok', message: `Delivered to "${month}"` };
    } catch (err) {
      result = { status: 'failed', message: String(err.message || err).slice(0, 300) };
    }
    property.leadsExportStatus = result.status;
    property.leadsExportMessage = result.message;
    property.leadsExportLastAt = new Date();
    await property.save().catch(() => {});
    return result;
  });
};

module.exports = { exportLead, HEADER };
