// Site visit booked -> a telecaller calls the customer to confirm the timing
// and clear any doubts: the evening before the visit (6 PM IST), or early on
// the visit day (9 AM IST) if that evening has already passed, or right away
// if the visit is today and 9 AM is gone too.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const istDayStart = (date) => {
  const key = new Date(new Date(date).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  return new Date(`${key}T00:00:00+05:30`);
};

const confirmCallTime = (visitAt, now = new Date()) => {
  const day = istDayStart(visitAt);
  const eveningBefore = new Date(day.getTime() - 6 * HOUR_MS); // 18:00 IST the day before
  if (now < eveningBefore) return eveningBefore;
  const earlyMorning = new Date(day.getTime() + 9 * HOUR_MS); // 09:00 IST on the day
  if (now < earlyMorning) return earlyMorning;
  return now;
};

const fmtWhen = (date) => new Date(date).toLocaleString('en-IN', {
  day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata'
});

// The day a Site Visit lead is coming (its own visit date, else the follow-up date
// as before visitAt existed).
const visitDayOf = (lead) => (lead.crmStage === 'site_visit' ? (lead.visitAt || lead.nextFollowUpAt || null) : null);

module.exports = { confirmCallTime, fmtWhen, visitDayOf, istDayStart };
