// Outbound call outcome, follow-up texts and calling hours (v1.91.0).
// Run: node --test test/call-followup.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  callOutcome, followUpTexts, firstName, topicFromContext,
  parseHours, inCallingHours, nextCallingOpen, hawaiiLocalToDate,
} from '../api/_lib/call-followup.js';

const call = (endedReason, userLines = [], summary = '') => ({
  endedReason, analysis: { summary },
  artifact: { messages: [{ role: 'bot', message: 'Aloha, this is Lisa from HI Grade Plumbing.' },
    ...userLines.map(m => ({ role: 'user', message: m }))] },
});

test('Jay, 2026-12-07: a voicemail greeting Lisa hung up on is a voicemail, not "cut off"', () => {
  const m = call('assistant-ended-call', ["Hi, you've reached Jay. I can't take your call right now, please leave a message after the tone."]);
  assert.equal(callOutcome(m), 'voicemail');
  const [first, second, third] = followUpTexts({ name: 'Jay Kamaka', topic: 'your water heater estimate', outcome: 'voicemail' });
  assert.match(first, /^Aloha Jay, this is Lisa from HI Grade Plumbing\. I just tried giving you a call about your water heater estimate\./);
  assert.doesNotMatch(first, /voicemail/i); // she hangs up without leaving one
  assert.doesNotMatch(first + second + third, /cut off|dropped/i);
  assert.match(second, /about your water heater estimate/);
  for (const t of [first, second, third]) assert.match(t, /Reply STOP to opt out\.$/);
});

test('carrier and full-mailbox recordings are voicemail too', () => {
  assert.equal(callOutcome(call('customer-ended-call', ['The person you are calling is not available.'])), 'voicemail');
  assert.equal(callOutcome(call('silence-timed-out', ['The mailbox is full and cannot accept any messages.'])), 'voicemail');
  assert.equal(callOutcome(call('assistant-ended-call', [], 'Lisa reached voicemail and left a message.')), 'voicemail');
  assert.equal(callOutcome(call('voicemail', [])), 'voicemail');
});

test('never picked up', () => {
  assert.equal(callOutcome(call('customer-did-not-answer')), 'no_answer');
  assert.equal(callOutcome(call('customer-busy')), 'no_answer');
  assert.equal(callOutcome(call('assistant-ended-call', [])), 'no_answer');
  const [first] = followUpTexts({ name: 'Jay', topic: null, outcome: 'no_answer' });
  assert.match(first, /I just tried giving you a call\. Whenever/);
});

test('a real conversation is "talked", and only a line failure says the call dropped', () => {
  const talked = call('customer-ended-call', ['Yeah I got the estimate, let me talk to my wife and get back to you.']);
  assert.equal(callOutcome(talked), 'talked');
  const [t] = followUpTexts({ name: 'Jay', topic: 'your water heater estimate', outcome: 'talked' });
  assert.match(t, /Mahalo for talking with me just now about your water heater estimate/);
  assert.doesNotMatch(t, /cut off|dropped/i);
  const dropped = call('pipeline-error-openai-llm-failed', ['Yes I can do Tuesday but wait']);
  assert.equal(callOutcome(dropped), 'dropped');
  assert.match(followUpTexts({ name: 'Jay', topic: null, outcome: 'dropped' })[0], /Sorry, our call dropped\./);
});

test('a customer saying "not available" in a real sentence is a conversation, not a voicemail', () => {
  assert.equal(callOutcome(call('customer-ended-call', ["I'm not available Tuesday, can you do Wednesday?"])), 'talked');
  assert.equal(callOutcome(call('customer-ended-call', ['Sorry, the owner is not available right now, please call back.'])), 'voicemail');
});

test('names and topics', () => {
  assert.equal(firstName('Jay Kamaka'), 'Jay');
  assert.equal(firstName('there'), null);
  assert.equal(firstName('Missed call - no name given'), null);
  assert.match(followUpTexts({ name: null, topic: null, outcome: 'voicemail' })[0], /^Aloha, this is Lisa/);
  assert.equal(topicFromContext('Estimate EST1205 sent Monday\nFollow-up text topic: your shower conversion.'), 'your shower conversion');
  assert.equal(topicFromContext('nothing here'), null);
});

test('calling hours: 11 PM waits for 8 AM, 6 AM waits for 8 AM today, 10 AM is inside', () => {
  const hours = parseHours('8-19');
  const elevenPm = new Date('2026-12-07T09:00:00Z'); // 11 PM HST Dec 6
  assert.equal(inCallingHours(elevenPm, hours), false);
  assert.equal(nextCallingOpen(elevenPm, hours).toISOString(), '2026-12-07T18:00:00.000Z'); // 8 AM HST Dec 7
  const sixAm = new Date('2026-12-07T16:00:00Z');
  assert.equal(nextCallingOpen(sixAm, hours).toISOString(), '2026-12-07T18:00:00.000Z');
  assert.equal(inCallingHours(new Date('2026-12-07T20:00:00Z'), hours), true); // 10 AM HST
  assert.deepEqual(parseHours('junk'), [8, 19]);
});

test('"tomorrow morning" as Hawaii wall clock', () => {
  assert.equal(hawaiiLocalToDate('2026-12-08T09:00').toISOString(), '2026-12-08T19:00:00.000Z');
  assert.equal(hawaiiLocalToDate('tomorrow'), null);
});
