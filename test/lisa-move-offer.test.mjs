// test/lisa-move-offer.test.mjs — Lisa offers only open days when a visit moves.
//
// THE BUG (Jay Okada, 2026-12-08): Jake had the calendar blocked Dec 12 to 18.
// Jay, booked for Monday Dec 21, wrote "21st doesn't work" and got "You're set
// for Monday at 9 AM". He wrote "Monday 12/21 doesn't work. Try a Tuesday or
// Thursday" and Lisa offered Tue Dec 15 and Thu Dec 17, both inside the block,
// then answered each pick with "That time is already taken. What other time
// works for you?" Three causes, one test group each:
//   1. "doesn't work" was not read as asking to move (lisa-guards.js).
//   2. A booked customer never got the open-times list, so she named days
//      herself; and a reply that did offer real open times was replaced.
//   3. The list only looked a few days out, so a blocked week left it empty;
//      and a refused move offered no open times at all (yelp-booking.js).
//
// No network: fetch is stubbed and nothing here calls a model.

import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SMS_WEBHOOK_SECRET = 'test-secret';
process.env.APP_URL = 'http://app.test';

const { DAY_NO_GOOD, asksToMove } = await import('../api/_lib/lisa-guards.js');
const { openSlots, otherOpenTimes, requestedDates, moveDates, hawaiiNow } = await import('../api/_lib/yelp-booking.js');
const { namesOnlyListedTimes } = await import('../api/_lib/sms-agent.js');

/** YYYY-MM-DD of the nth weekday from today in Hawaii (n=0 is today or the next weekday). */
function weekday(n) {
  const d = new Date(`${hawaiiNow().iso}T00:00:00Z`);
  let left = n;
  while (left > 0 || [0, 6].includes(d.getUTCDay())) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (![0, 6].includes(d.getUTCDay())) left--;
  }
  return d.toISOString().slice(0, 10);
}

/** Stub /api/availability: every day open 8 to 5 unless `closed(date)`. Returns the dates asked for. */
function stubCalendar(closed, { fail = false } = {}) {
  const asked = [];
  globalThis.fetch = async (url) => {
    const date = new URL(url).searchParams.get('date');
    asked.push(date);
    if (fail) return { ok: false, json: async () => ({ ok: false }) };
    const slots = closed(date) ? [] : [{ start: `${date}T08:00`, end: `${date}T17:00` }];
    return { ok: true, json: async () => ({ ok: true, suggested_free_slots: slots }) };
  };
  return asked;
}

// 1. Reading a turned-down day as a move.

test('a day that "doesn\'t work" is asking to move', () => {
  for (const t of [
    "21st doesn't work",
    'Did not get invoice\nMonday 12/21 doesn’t work. Try a Tuesday or Thursday',
    'Thursday won’t work for us',
    'That day is not going to work',
    "I can't do Monday",
    'Cannot do the 21st',
  ]) assert.ok(asksToMove(t), t);
});

test('a broken fixture is not a move', () => {
  for (const t of [
    "The disposal doesn't work",
    'My toilet won’t work at all',
    'Thanks! Tuesday at 10 works.',
    'See you Monday',
  ]) assert.ok(!DAY_NO_GOOD.test(t), t);
});

// 2. A reply may name only times Lisa was handed.

test('a reply offering listed open times passes', () => {
  const times = ['2026-12-22T11:00', '2026-12-24T13:00', '2026-12-21T09:00'];
  assert.ok(namesOnlyListedTimes('We have Tuesday Dec 22 at 11 AM or Thursday Dec 24 at 1 PM open. Which works?', times));
  assert.ok(namesOnlyListedTimes('I can move it from Monday at 9 AM to Tuesday at 11 AM or Thursday at 1 PM.', times));
});

test('the reply Jay got does not pass: two of its days were never on the list', () => {
  const times = ['2026-12-22T11:00', '2026-12-24T11:00', '2026-12-21T09:00'];
  const jay = 'For the move, which date works best: Tue Dec 15, Thu Dec 17, Tue Dec 22 or Thu Dec 24, and what afternoon time?';
  assert.ok(!namesOnlyListedTimes(jay, times));
});

test('a weekday with no time or date on it is not an offer', () => {
  const times = ['2026-12-10T11:00', '2026-12-10T12:00', '2026-12-16T09:00'];
  assert.ok(namesOnlyListedTimes('I can move it to Thursday Dec 10 at 11 AM or 12 PM. If a later Tuesday or Thursday suits you better, just tell me the day and time.', times));
  assert.ok(!namesOnlyListedTimes('I can move it to Tuesday at 11 AM.', times));
  assert.ok(!namesOnlyListedTimes('How about Friday morning?', times));
});

test('a clock time, weekday or numeric date off the list fails', () => {
  const times = ['2026-12-22T11:00'];
  assert.ok(!namesOnlyListedTimes('Tuesday at 2 PM is open.', times));
  assert.ok(!namesOnlyListedTimes('Wednesday at 11 AM is open.', times));
  assert.ok(!namesOnlyListedTimes('12/23 at 11 AM is open.', times));
  assert.ok(namesOnlyListedTimes('12/22 at 11:00 AM is open.', times));
});

// 3. The open-times list during a blocked stretch.

test('a normal week reads only the usual few days', async () => {
  const asked = stubCalendar(() => false);
  const slots = await openSlots();
  assert.equal(asked.length, 4);
  assert.ok(slots.length > 0);
});

test('a blocked week: the list looks past it instead of coming back empty', async () => {
  const reopen = weekday(6);
  const asked = stubCalendar((date) => date < reopen);
  const slots = await openSlots();
  assert.ok(asked.length > 4, 'looked further out');
  assert.ok(slots.length >= 2, 'found open times after the block');
  for (const s of slots) assert.ok(s.start.slice(0, 10) >= reopen, `${s.start} is inside the block`);
});

test('a calendar that cannot be read still offers nothing, and does not look further', async () => {
  const asked = stubCalendar(() => false, { fail: true });
  const slots = await openSlots();
  assert.equal(slots.length, 0);
  assert.equal(asked.length, 4);
});

test('a refused time inside the block is answered with open times after it', async () => {
  const reopen = weekday(6);
  stubCalendar((date) => date < reopen);
  const blocked = weekday(3);
  const reply = await otherOpenTimes(`${blocked}T11:00`, 'That time is already taken.');
  assert.match(reply, /^That time is already taken\. We do have .+ open\. Which works for you\?$/);
  assert.ok(!/What other (day|time) works/.test(reply));
});

test('a move looks at the next two of a named weekday, and says when one is full', async () => {
  assert.equal(requestedDates('Try a Tuesday or Thursday').length, 2);
  const two = requestedDates('Try a Tuesday or Thursday', { weeks: 2 });
  assert.equal(two.length, 4);
  // Second week blocked: those days come back as fully booked, not as offers.
  const sorted = [...two].sort();
  const blocked = sorted.slice(2);
  stubCalendar((date) => blocked.includes(date));
  const slots = await openSlots({ prefer: two });
  assert.equal(slots.fullDays.length, 2);
  for (const s of slots) assert.ok(!blocked.includes(s.start.slice(0, 10)), `${s.start} is a blocked day`);
});

test('the day being turned down is not one of the days to look at', () => {
  const dates = moveDates("Monday 12/21 doesn't work. Try a Tuesday or Thursday", ['2026-12-21']);
  assert.equal(dates.length, 4);
  for (const d of dates) assert.ok([2, 4].includes(new Date(`${d}T00:00:00Z`).getUTCDay()), `${d} is not a Tuesday or Thursday`);
});

test('a day the calendar showed as full may be named as full, never offered with a time', () => {
  const times = ['2026-12-10T11:00', '2026-12-10T12:00', '2026-12-16T09:00'];
  const full = ['2026-12-15', '2026-12-17'];
  const reply = 'Tuesday Dec 15 and Thursday Dec 17 are full, but I can move you to Thursday Dec 10 at 11 AM or 12 PM. Which works?';
  assert.ok(namesOnlyListedTimes(reply, times, full));
  assert.ok(!namesOnlyListedTimes(reply, times), 'without the full-day list those days are not hers to name');
  assert.ok(!namesOnlyListedTimes('Friday Dec 18 is full too.', times, full));
});
