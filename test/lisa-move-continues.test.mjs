// test/lisa-move-continues.test.mjs — the rest of Jay Okada's thread (2026-12-08).
//
// v1.95.2 fixed the made-up days. Two more things went wrong in the same thread:
//   1. "Afternoon be ok", answering Lisa's "What other time works for you?",
//      got "You're set for Thursday at 11 AM": the visit he had just asked to
//      postpone. Nothing in his text said "move", so it was not read as one.
//   2. His final "Tuesday 12/22 11:00 is ok" got no reply at all and nothing
//      was booked. The loop cap counted all 12 outbound texts in the thread,
//      Jake's three and a check-in among them; only 8 were Lisa's.
// The real texts are used word for word. No network, no model.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  continuesMove, MOVE_QUESTION, asksToMove, partOfDay, lisaRepliesSincePerson, PERSON_SENT_SID,
} = await import('../api/_lib/lisa-guards.js');
const { TWILIO_SID } = await import('../src/messageAttribution.js');

const SID = 'SM' + 'a'.repeat(32);

test('our questions asking them to pick a new time continue the move', () => {
  for (const ours of [
    'That time is already taken. What other time works for you?',
    'Aloha Jay, the water heater visit is set for Thursday Dec 10 at 11 AM. We emailed estimate EST1221 on Dec 6. What day and time would you like to move the visit to?',
    'That time is already taken. We do have Tuesday Dec 22 at 8 AM or Tuesday Dec 22 at 1 PM open. Which works for you?',
    "No problem, I can move it. We have Tuesday Dec 22 at 8 AM or Thursday Dec 24 at 1 PM open. Which works for you? If another day is better, tell me the day and time and I'll check it.",
    'Mahalo for your patience, Jay. Soonest we can get you in is December 21st at 9 AM. Does that work?',
    'Hi Jay, sorry for the confusion on dates. Since Monday the 21st does not work, can we do Tuesday Dec 22, arriving between 9 and 11 AM?',
    "Sorry it still hasn't come through, Jay. For the move, which date works best: Tue Dec 22 or Thu Dec 24, and what afternoon time?",
  ]) assert.ok(continuesMove(ours), ours);
});

test('a text saying they are booked, or about something else, does not', () => {
  for (const ours of [
    "You're set for Thursday at 11 AM. If you need to change it, just let me know. Mahalo!",
    "You're all set for Tuesday Dec 22 at 11 AM. If you'd like to reschedule, just let me know.",
    'Done, you are moved to Tuesday Dec 22 at 11 AM. See you then!',
    'Aloha Jay, Jake Petersen is on the way and will arrive shortly. Mahalo!',
    "Sorry about that, Jay. It was emailed to you this morning, so please check spam.",
    '',
  ]) assert.ok(!continuesMove(ours), ours);
});

test('"Afternoon be ok" is a move only because of the question before it', () => {
  assert.ok(!asksToMove('Afternoon be ok'), 'the text alone has no move word');
  assert.ok(continuesMove('That time is already taken. What other time works for you?'));
});

test('postpone is a move word', () => {
  assert.ok(asksToMove("Didn't receive the invoice so won't be able to start  Postpone Wednesday appointment"));
  assert.ok(!asksToMove('The disposal is not working'));
});

test('partOfDay reads morning and afternoon', () => {
  assert.equal(partOfDay('Afternoon be ok'), 'afternoon');
  assert.equal(partOfDay('after lunch is better'), 'afternoon');
  assert.equal(partOfDay('Morning works'), 'morning');
  assert.equal(partOfDay('Tuesday 12/22 11:00 is ok'), null);
  assert.equal(partOfDay('I am home all day'), null, '"am" alone is not a part of the day');
});

// Jay's thread from the 12-hour conversation start, in order. person = Jake's
// texts and the check-in (stored with a Twilio SID); null = Lisa.
const jay = [
  ['outbound', SID], // 00:00 check-in
  ['inbound'], ['outbound', null], ['inbound'], ['outbound', null], ['inbound'], ['outbound', null],
  ['outbound', SID], ['outbound', SID], // 09:58, 09:59 Jake
  ['inbound'], ['outbound', null], ['inbound'], ['outbound', null], ['inbound'], ['outbound', null],
  ['inbound'], ['outbound', null], ['inbound'], ['outbound', null],
  ['outbound', SID], // 15:42 Jake: "can we do Tuesday Dec 22"
  ['inbound'], // 15:51 "Tuesday 12/22 11:00 is ok"
].map(([direction, related_call_id]) => ({ direction, related_call_id }));

test("Jay's thread is not over the cap: Jake texted last", () => {
  assert.equal(jay.filter((r) => r.direction === 'outbound').length, 12, 'the old count that silenced Lisa');
  assert.equal(lisaRepliesSincePerson(jay), 0);
  assert.equal(lisaRepliesSincePerson(jay.slice(0, 19)), 5, "Lisa's 10:52 to 11:04 run, after Jake's 09:59 text");
  assert.equal(jay.filter((r) => r.direction === 'outbound' && !r.related_call_id).length, 8, "Lisa's 8 of the 12");
});

test('an autoresponder loop with no person in it is still counted in full', () => {
  const loop = Array.from({ length: 24 }, (_, i) => ({ direction: i % 2 ? 'outbound' : 'inbound', related_call_id: null }));
  assert.equal(lisaRepliesSincePerson(loop), 12);
  // A Vapi call id is Lisa, not a person.
  loop.push({ direction: 'outbound', related_call_id: '3f6c1d2e-0b7a-4c55-9a51-8d2b7c0e9f10' });
  assert.equal(lisaRepliesSincePerson(loop), 13);
});

test('the person-sent SID rule is the same one src/messageAttribution.js uses', () => {
  assert.equal(PERSON_SENT_SID.source, TWILIO_SID.source);
  assert.equal(PERSON_SENT_SID.flags, TWILIO_SID.flags);
  assert.ok(MOVE_QUESTION instanceof RegExp);
});
