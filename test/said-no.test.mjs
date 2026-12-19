// test/said-no.test.mjs — a customer who said no gets no automatic follow-up.
//
// THE BUG (Winston, 2026-12-16): Lisa called him back about a voicemail. He
// said he was not looking for a plumber and the call was a mistake. The check
// was a list of fifteen exact phrases, his words were not on it, and he got
// three follow-up texts over the next two days. On Yelp, a customer who
// answered Lisa's first reply with "found someone else" was still due the
// two-minute nudge and the call, because her "no problem" made her the last
// speaker again.
//
// Jake, 2026-12-18: "if a customer says they found another plumber or cancel,
// the automatic follow up doesn't go thru."
//
// Every phrase marked REAL is how a customer actually put it on a call, a text
// or a Yelp thread, with names, numbers and addresses taken out. No network: fetch is stubbed in the last group, and nothing
// here calls a model.
// Run: node --test test/said-no.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://db.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';

const { saidNo, summarySaysNo, callSaidNo, threadSaidNo } = await import('../api/_lib/said-no.js');
const { dripDecision } = await import('../api/_lib/call-followup.js');
const { yelpFollowUpStopped } = await import('../api/_lib/yelp-followup-stop.js');

const call = (endedReason, userLines = [], summary = '', extra = []) => ({
  endedReason, analysis: { summary },
  artifact: { messages: [{ role: 'bot', message: 'Aloha, this is Lisa from HI Grade Plumbing.' },
    ...userLines.map((m) => ({ role: 'user', message: m })), ...extra] },
});

// ─── 1. Their own words ─────────────────────────────────────────────────────

test('REAL texts and Yelp messages that said no', () => {
  for (const said of [
    'Thank you for your reply however I already hired another plumber. Maybe for future projects I may use your service',
    'Hi I got it fixed. Thank you',
    'Hi Lisa, thank you so much for following up. I actually got someone that was able to do it for cheaper.',
    'Lisa, mahalo for the reply. I found somebody else to help out today. Thanks for being responsive and offering assistance.',
    'Sorry, I no longer need this service',
    'Automatic message: Sam K. is no longer pursuing this job.',
    'Automatic message: Pat C. has indicated they have booked another business for this job.',
    'My tenant got back to me and will not be able to do Dec. 21 as he will be out of town. Please cancel for now. I’ll get in touch again to see when we can reschedule.',
    "Good morning. I don't need it atm. I will call if it happens again. Thank you for your time",
    "Yeah, thank you. That's been taken care of.", // said on a call
  ]) assert.ok(saidNo(said), `should be a no: ${said}`);
});

test('other ways of saying it', () => {
  for (const said of [
    "No, I'm not looking for a plumber, I think I called by mistake",
    // v1.96.5: "never mind" and "not anymore" are the no, not a turn.
    'Never mind, we found another plumber. Thanks',
    'Not anymore, I hired someone else yesterday',
    'Sorry, wrong number',
    'we went with another company',
    'We decided to go with someone else, thanks',
    "I'd like to cancel my appointment",
    'I need to cancel',
    'Not interested, thanks',
    "we don't need a plumber anymore",
    'It was already fixed by my landlord',
    'I fixed it myself',
    'please stop texting me',
    "Don’t call me again", // curly apostrophe, as phones type it
    'No need to come out, the leak stopped',
    'I changed my mind',
    "I didn't mean to call you",
  ]) assert.ok(saidNo(said), `should be a no: ${said}`);
});

test('every phrase the old list caught is still caught', () => {
  for (const said of [
    "don't call", 'do not call', 'stop calling', 'leave me alone', 'not interested', 'remove me',
    'take me off', 'do not contact', 'I already have a plumber', 'already hired', 'found someone',
    'got someone', 'wrong number', 'stop texting', 'unsubscribe',
  ]) assert.ok(saidNo(said), `should be a no: ${said}`);
});

test('a customer who still wants us is not a no', () => {
  for (const said of [
    // REAL messages that mention the same words and are jobs.
    'Yes this is an urgent matter, but not an emergency. Just need an estimate to see what this will cost to get fixed',
    "The water keeps running in the tank and won't stop.",
    "Toilet water doesn't stop running when flushed. Just had the inside changed about 4 months ago.",
    'Hi, I need to put a hold on this. I found out the building has hot water issues and I want to wait until that is resolved before I bring anyone in',
    'Sorry I did not know that November 20 is conflicting with another appointment. Can we reschedule to November 16th instead?',
    'Just one toilet is running we fixed the other one, but that one needs the shut off valve tightened. Would Friday afternoon work, or tomorrow?',
    'The garbage disposal stopped working and the water has been going down super slowly.',
    // The traps.
    "I haven't found another plumber yet, can you come Tuesday?",
    "I couldn't find someone else who does this",
    'If I need to cancel, is there a fee?',
    'The other plumber cancelled on me, are you free today?',
    'We had it fixed last year and now it is leaking again',
    'It was already repaired once before but the leak is back',
    'I have another question about the estimate',
    'I have a different problem in the kitchen too',
    'How long until it is fixed?',
    'Never mind the faucet, can you look at the water heater instead?',
    "We're all set for Tuesday at 9, see you then",
    'No thanks, that is all I needed. See you Thursday.',
    "I don't need it today, tomorrow morning is fine",
    "I don't need an estimate, just come fix it",
    'Should I wait for you or find someone else?',
    '',
  ]) assert.equal(saidNo(said), null, `should NOT be a no: ${said}`);
});

// ─── 2. A call: their words or Vapi's summary ───────────────────────────────

test('REAL call summaries that say the customer does not want us', () => {
  for (const summary of [
    'Winston confirmed he is not looking for a plumber and the call was a mistake. No action is needed as he does not require service.',
    'The customer called about drain repair but declined the visit after learning about the $185 service call fee. He will not need the scheduled 11 AM appointment today. No further action is required.',
    'The customer called back to say the slow leak behind his upstairs kitchen sink has already been taken care of. No action is needed from you, the job is cancelled.',
    'The caller said his plumbing issue is resolved and you can remove their request from your system. No action is needed from you, and no follow-up is required.',
  ]) assert.ok(summarySaysNo(summary), `should be a no: ${summary}`);
});

test('REAL call summaries that are not a no, though they end "no action is required"', () => {
  for (const summary of [
    'Lisa from HighGrade Plumbing called the customer but reached voicemail and hung up without leaving a message about what she needed. No action is required from you at this time.',
    'Lisa from HighGrade Plumbing called about your Yelp request for no cold water at one faucet, possibly due to angle stops. No urgency or address was given, and no action is required from you.',
    'The caller hung up immediately after Lisa answered, so we do not know what they needed. No action is required.',
    'The customer rescheduled her appointment. Her Monday 8 AM slot is now moved to Tuesday at 3 PM. The reschedule is complete, no action needed.',
    'The customer needs water heater and plumbing work. She asked us to call her back at 2 PM today.',
    'Caller wanted to move their appointment to later today, but hung up after being offered 3:00 PM or another day. They did not confirm if they wanted to reschedule or cancel.',
  ]) assert.equal(summarySaysNo(summary), null, `should NOT be a no: ${summary}`);
});

test('Winston, 2026-12-16: he said no on the call, so no follow-up texts', () => {
  const winston = call('customer-ended-call',
    ['Hello?', 'Oh, no, sorry, I am not really looking for a plumber right now.', 'Yeah I think that was a mistake. Thanks, bye.'],
    'Winston confirmed he is not looking for a plumber and the call was a mistake. No action is needed as he does not require service.');
  const d = dripDecision(winston);
  assert.equal(d.drip, false);
  assert.equal(d.reason, 'customer_declined');
  assert.ok(d.said);
  // The summary alone is enough when his exact words are not on any list.
  const onlySummary = call('customer-ended-call', ['Hello?', 'Uh, no, I think you have the wrong guy, sorry about that.'],
    'Winston confirmed he is not looking for a plumber and the call was a mistake.');
  assert.equal(dripDecision(onlySummary).reason, 'customer_declined');
  assert.ok(callSaidNo(onlySummary));
});

test('the follow-up texts still go to people who did not say no', () => {
  // She asked for a callback. Engaged, nothing booked.
  const callback = call('assistant-ended-call',
    ['Hi, yes this is she.', 'I am at work right now, can you call me back at 2 PM today?', 'Okay thank you.'],
    'The customer needs water heater and plumbing work. She asked us to call her back at 2 PM today.');
  assert.deepEqual(dripDecision(callback), { drip: true, reason: 'engaged_no_booking' });
  // Voicemail: they never heard us.
  assert.deepEqual(dripDecision(call('voicemail', [], 'Lisa reached voicemail. No action is required from you at this time.')),
    { drip: true, reason: 'voicemail_or_no_answer' });
  // A hang-up with nothing said.
  assert.deepEqual(dripDecision(call('customer-ended-call', ['Hello?'])), { drip: false, reason: 'no_engagement' });
  // Lisa filed the estimate on the call.
  const filed = call('assistant-ended-call', ['Yes please book me for Tuesday morning that works great'], '',
    [{ role: 'bot', toolCalls: [{ function: { name: 'createEstimate' } }] }]);
  assert.deepEqual(dripDecision(filed), { drip: false, reason: 'estimate_filed' });
});

// ─── 3. A Yelp thread ───────────────────────────────────────────────────────

const yelp = (...lines) => lines.map(([role, text]) => ({ role, text, at: '2026-12-18T20:00:00Z' }));

test('a thread: their last two messages decide it', () => {
  assert.ok(threadSaidNo(yelp(
    ['consumer', 'My kitchen sink is leaking'], ['business', 'We can come Tuesday.'],
    ['consumer', 'I found somebody else to help out today.'], ['business', 'Mahalo for letting us know.'])));
  // "thanks again" after the no does not reopen it.
  assert.ok(threadSaidNo(yelp(
    ['consumer', 'I found somebody else to help out today.'], ['business', 'Mahalo for letting us know.'],
    ['consumer', 'Thanks again!'], ['business', 'You are welcome.'])));
  // Lisa's own "if you no longer need us" is not the customer talking.
  assert.equal(threadSaidNo(yelp(
    ['consumer', 'My kitchen sink is leaking'], ['business', 'If you no longer need us, no problem. We can come Tuesday.'])), null);
  assert.equal(threadSaidNo([]), null);
});

/** Stub the database. Returns the writes it was asked for. */
function stubYelp(thread, { failWrite = false } = {}) {
  const seen = { patches: [], reads: 0 };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.includes('/rest/v1/yelp_threads')) throw new Error(`unexpected fetch: ${init.method || 'GET'} ${u}`);
    if (init.method === 'PATCH') {
      seen.patches.push({ url: u, body: JSON.parse(init.body) });
      return failWrite ? { ok: false, status: 500, text: async () => 'boom' } : { ok: true, text: async () => '' };
    }
    seen.reads++;
    return { ok: true, json: async () => (thread ? [thread] : []) };
  };
  return seen;
}

test('Yelp nudge: a customer who said no is not nudged, and the thread is closed to follow-up', async () => {
  const seen = stubYelp({
    lead_id: 'lead-a', followup_stopped_at: null,
    messages: yelp(['consumer', 'Kitchen sink is leaking under the cabinet'], ['business', 'We can come out today.'],
      ['consumer', 'Lisa, mahalo for the reply. I found somebody else to help out today.'],
      ['business', 'Mahalo for letting us know.']),
  });
  const out = await yelpFollowUpStopped('lead-a');
  assert.equal(out.skip, 'customer_declined');
  assert.equal(out.reply, undefined, 'there is nothing to post');
  assert.equal(seen.patches.length, 1);
  assert.equal(seen.patches[0].body.followup_stop_reason, 'customer_declined');
  assert.ok(seen.patches[0].body.followup_stopped_at);
  assert.match(seen.patches[0].url, /lead_id=eq\.lead-a/);
});

test("Yelp nudge: Yelp's own \"booked another business\" notice closes it too", async () => {
  stubYelp({ lead_id: 'lead-b', followup_stopped_at: null,
    messages: yelp(['consumer', 'Need a toilet replaced'], ['business', 'We can come Tuesday.'],
      ['consumer', 'Automatic message: Pat C. has indicated they have booked another business for this job.']) });
  assert.equal((await yelpFollowUpStopped('lead-b')).skip, 'customer_declined');
});

test('Yelp nudge: a thread already closed stays closed without another write', async () => {
  const seen = stubYelp({
    lead_id: 'lead-c', followup_stopped_at: '2026-12-18T20:05:00Z', followup_stop_reason: 'customer_declined',
    messages: yelp(['consumer', 'Faucet drips'], ['business', 'We can come Tuesday.']),
  });
  assert.equal((await yelpFollowUpStopped('lead-c')).skip, 'customer_declined');
  assert.equal(seen.patches.length, 0);
});

test('Yelp nudge: if the thread cannot be closed it throws, so nothing is sent', async () => {
  stubYelp({ lead_id: 'lead-x', followup_stopped_at: null,
    messages: yelp(['consumer', 'Sorry, I no longer need this service'], ['business', 'No problem.']) }, { failWrite: true });
  await assert.rejects(() => yelpFollowUpStopped('lead-x'), /follow-up stop 500/);
});

test('Yelp nudge: a customer who went quiet is still due a nudge', async () => {
  const seen = stubYelp({
    lead_id: 'lead-quiet', followup_stopped_at: null,
    messages: yelp(['consumer', 'Kitchen sink is leaking under the cabinet'], ['business', 'We can come out Tuesday at 9 AM. Does that work?']),
  });
  assert.equal(await yelpFollowUpStopped('lead-quiet'), null);
  assert.equal(seen.patches.length, 0);
  // No such thread: nothing to stop, the nudge op answers 404 itself.
  stubYelp(null);
  assert.equal(await yelpFollowUpStopped('lead-none'), null);
});
