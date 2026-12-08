// When Lisa may book a visit. One copy for every channel: text and Yelp
// (sms-agent, yelp-agent), moves (visit-move), the open times she offers
// (yelp-booking openSlots) and the phone line's calendar check (availability.js).
//
// Jake, 2026-12-07:
//   regular      weekdays, done by 5 PM: starts 8 AM to 3:30 PM (was 3 PM)
//   after hours  weekdays, starts after 3:30 PM up to 7 PM. The $185 service
//                call (price book "Service Call / Diagnostic"), waived if they
//                approve the estimate and we do the work. He turned down the
//                book's $425 after-hours call: "425 is too high". Lisa tells
//                them the fee and gets their yes BEFORE she books one.
//   weekends     not booked by Lisa
// Every booking is at least an hour out. Moves stay inside regular hours.
//
// No Node imports: availability.js runs on the edge runtime and reads this.

export const VISIT_MIN = 90;
export const FIRST_START_MIN = 8 * 60;
export const LAST_REGULAR_START_MIN = 15 * 60 + 30;
export const REGULAR_END_MIN = LAST_REGULAR_START_MIN + VISIT_MIN;           // 5 PM
export const LAST_AFTER_HOURS_START_MIN = 19 * 60;
export const AFTER_HOURS_END_MIN = LAST_AFTER_HOURS_START_MIN + VISIT_MIN;   // 8:30 PM
export const LEAD_MIN = 60;

/** What Lisa says when a time cannot be booked at all. */
export const HOURS_LINE = 'We book visits on weekdays, starting 8 AM to 3:30 PM, or up to 7 PM as an after-hours visit.';
/** What she says when a move lands outside regular hours. */
export const MOVE_HOURS_LINE = 'We can move visits to weekdays, starting 8 AM to 3:30 PM.';

/**
 * Which kind of visit a start time would be.
 * @param {string} t 'YYYY-MM-DDTHH:MM' Hawaii wall clock
 * @returns {'regular'|'after_hours'|'weekend'|'outside'|'too_soon'|null}
 */
export function visitHours(t, now = Date.now()) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(t || ''));
  if (!m) return null;
  const day = new Date(`${m[1]}T00:00:00Z`).getUTCDay();
  if (day === 0 || day === 6) return 'weekend';
  const min = Number(m[2]) * 60 + Number(m[3]);
  let kind;
  if (min >= FIRST_START_MIN && min <= LAST_REGULAR_START_MIN) kind = 'regular';
  else if (min > LAST_REGULAR_START_MIN && min <= LAST_AFTER_HOURS_START_MIN) kind = 'after_hours';
  else return 'outside';
  if (Date.parse(`${m[1]}T${m[2]}:${m[3]}:00-10:00`) <= now + LEAD_MIN * 60000) return 'too_soon';
  return kind;
}

/** Regular hours: Lisa books or moves into these on her own. */
export const inBusinessHours = (t) => visitHours(t) === 'regular';
/** After hours: bookable once they have heard the fee and said yes. */
export const inAfterHours = (t) => visitHours(t) === 'after_hours';

/** The fee terms, in the words Jake gave. */
export function afterHoursFeeLine(fee) {
  return `After-hours visits have a $${fee} service call, which we waive if you approve the estimate and we do the work.`;
}

/**
 * Did one of our earlier messages in this thread tell them the after-hours fee?
 * Only then is a yes to an after-hours time a yes to the fee.
 * @param {string[]} texts our messages before their latest one
 */
export function afterHoursFeeTold(texts, fee) {
  const amount = new RegExp(`\\$\\s?${Number(fee)}\\b`);
  return (texts || []).some((x) => /after[- ]hours/i.test(String(x || '')) && amount.test(String(x || '')));
}
