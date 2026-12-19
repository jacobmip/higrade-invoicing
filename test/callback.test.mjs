// test/callback.test.mjs — a callback asked for or promised on a phone call
// (v1.96.4, v1.96.5), from the words to what the webhook then does.
//
// The rule (Jake, 2026-12-18): "if a customer request a call back I want Lisa
// to do it. I still want notification via telegram though"
//
// Judy, 2026-12-16: "maybe 2 o'clock" was said, nothing recorded it, no call
// was made. The sentences here are how real calls went, with every name,
// number and address made up or removed.
//
// No network: fetch is stubbed and every request the handler makes is kept, so
// a test can say "one call was queued for 2 PM and no text went out".
// Run: node --test test/callback.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'http://db.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
process.env.SMS_WEBHOOK_SECRET = 'test-secret';
process.env.TWILIO_ACCOUNT_SID = 'ACtest';
process.env.TWILIO_AUTH_TOKEN = 'tok';
process.env.TWILIO_FROM_NUMBER = '+18084445450';
process.env.APP_URL = 'http://app.test';
process.env.TELEGRAM_TOKEN = 'tg-test';

const { parseWhen, callbackAsk, callbackNotice, whenLabel } = await import('../api/_lib/callback.js');
const { cancelCallbacksOnNo } = await import('../api/_lib/callback-queue.js');
const { default: handler } = await import('../api/vapi-call-ended.js');

// Hawaii is UTC-10 all year. hst('2026-12-16', '12:05') is that wall clock.
const hst = (day, time) => new Date(`${day}T${time}:00-10:00`);
const NOON = hst('2026-12-16', '12:05');            // a Wednesday
const at = (text, now = NOON, opts = {}) => {
  const w = parseWhen(text, now, opts);
  return w ? `${w.at.toLocaleString('en-US', { timeZone: 'Pacific/Honolulu', weekday: 'short', hour: 'numeric', minute: '2-digit' })}${w.approx ? ' ~' : ''}${w.outside ? ' OUT' : ''}` : null;
};

// ─── The time in the words ───────────────────────────────────────────────────

test('clock times, said the ways people say them', () => {
  assert.equal(at("Um, maybe 2. O'clock?"), 'Wed 2:00 PM');       // Judy, as speech to text wrote it
  assert.equal(at('Can you call me back at 2 PM today?'), 'Wed 2:00 PM');
  assert.equal(at('call me at 2:30'), 'Wed 2:30 PM');
  assert.equal(at('around three thirty'), 'Wed 3:30 PM');
  assert.equal(at('half past four'), 'Wed 4:30 PM');
  assert.equal(at('try me at 10 a.m. tomorrow'), 'Thu 10:00 AM');
  assert.equal(at('after 5'), 'Wed 5:15 PM');
  assert.equal(at('call me at noon tomorrow'), 'Thu 12:00 PM');
});

test('a bare hour takes the reading still ahead and inside calling hours', () => {
  assert.equal(at('at 9'), 'Thu 9:00 AM');                         // 9 AM is gone, 9 PM is too late
  assert.equal(at('at 1'), 'Wed 1:00 PM');
  assert.equal(at('at 2', hst('2026-12-16', '15:00')), 'Thu 2:00 PM');
  assert.equal(at('at 8', hst('2026-12-16', '07:30')), 'Wed 8:00 AM');
  // The summary names AM or PM: believe it.
  assert.equal(at('at 9', hst('2026-12-16', '07:00'), { summary: 'She asked us to call her back at 9 AM.' }), 'Wed 9:00 AM');
});

test('relative times, days and parts of the day', () => {
  assert.equal(at('call me back in an hour'), 'Wed 1:05 PM');
  assert.equal(at('give me 20 minutes'), 'Wed 12:25 PM');
  assert.equal(at('in a couple of hours'), 'Wed 2:05 PM');
  assert.equal(at('tomorrow morning'), 'Thu 9:00 AM ~');
  assert.equal(at('this afternoon'), 'Wed 1:00 PM ~');
  assert.equal(at('this afternoon', hst('2026-12-16', '14:30')), 'Wed 3:15 PM ~');
  assert.equal(at('this afternoon', hst('2026-12-16', '17:10')), null);
  assert.equal(at('in the morning', hst('2026-12-16', '15:00')), 'Thu 9:00 AM ~');
  assert.equal(at('call me tomorrow'), 'Thu 10:00 AM ~');
  assert.equal(at('Monday at 10'), 'Mon 10:00 AM');
  assert.equal(at('call me back later'), 'Wed 2:05 PM ~');
});

test('a time Lisa may not use is marked outside', () => {
  assert.equal(at('call me at 8:30 pm'), 'Wed 8:30 PM OUT');
  assert.equal(at('call me later', hst('2026-12-16', '18:00')), 'Wed 8:00 PM ~ OUT');
});

test('numbers that are not a time', () => {
  assert.equal(at('I have like 5 guys here'), null);
  assert.equal(at('about 2 weeks ago'), null);
  assert.equal(at('I live at 1502 on that street'), null);
  // A phone number read aloud, as speech to text wrote one starting 808.
  assert.equal(at('Jake will call you at 8:08. 5. 5501 to help with the parts.'), null);
  assert.equal(at('call me at 808 555 0141'), null);
  assert.equal(at('no'), null);
  // A bare number is a time only as the answer to "when should we call back?"
  assert.equal(at('Two.'), null);
  assert.equal(at('Two.', NOON, { answer: true }), 'Wed 2:00 PM');
});

// ─── Reading the call ────────────────────────────────────────────────────────

const call = (lines, summary = '', endedAt = NOON) => ({
  type: 'end-of-call-report', endedReason: 'assistant-ended-call', endedAt: endedAt.toISOString(),
  analysis: { summary },
  artifact: { messages: lines.map(([who, message]) => ({ role: who === 'L' ? 'bot' : 'user', message })) },
});

const JUDY = [
  ['L', 'Aloha. This is Lisa calling from High Grade Plumbing. Am I speaking with the customer?'],
  ['C', 'Yes.'],
  ['L', "I'm calling to follow up on your voicemail about the water heater and plumbing work. Is now a good time?"],
  ['C', "No, it's not a good time. Can I give you a call back?"],
  ['L', 'No problem. When would be a better time for us to call you back?'],
  ['C', "Um, maybe 2. O'clock?"],
  ['L', 'Mahalo for your time. Have a good one.'],
  ['C', 'Thank you.'],
];
const JUDY_SUMMARY = 'The customer needs a water heater and plumbing work. She asked us to call her back at 2 PM today.';

test('Judy: bad time, "maybe 2 o\'clock" is a callback at 2 PM that day', () => {
  const ask = callbackAsk(call(JUDY, JUDY_SUMMARY));
  assert.equal(ask.by, 'customer');
  assert.equal(ask.quote, "Um, maybe 2. O'clock?");
  assert.equal(ask.when.toISOString(), hst('2026-12-16', '14:00').toISOString());
  assert.equal(ask.outside, false);
  assert.equal(ask.approx, false);
});

test('other ways a callback gets asked for', () => {
  const asks = [
    [['L', 'Is now a good time?'], ['C', "I'm at work right now, can you call me back at 4?"], ['L', 'Of course. Mahalo.']],
    [['L', 'Is now a good time?'], ['C', 'Not really. Call me tomorrow morning.']],
    [['L', 'Is now an okay time?'], ['C', "I'm driving, try me again in an hour."]],
    [['C', 'Can you call me back?'], ['L', 'Sure, what time works?'], ['C', 'Three.']],
    [['L', 'Is now a good time?'], ['C', 'No.'], ['L', "No problem, we'll call you back tomorrow at 10."]],
  ];
  for (const lines of asks) {
    const ask = callbackAsk(call(lines));
    assert.ok(ask?.when, `no time read from: ${lines.map((l) => l[1]).join(' / ')}`);
  }
  assert.equal(callbackAsk(call(asks[4])).by, 'lisa');
});

test('Lisa promising a call is a callback even with no time', () => {
  const ask = callbackAsk(call([
    ['C', 'Can I speak to a real person?'],
    ['L', "Thanks for holding. Jake is not available right this minute, but we'll call you back shortly. Let me grab a few more details."],
    ['C', 'Okay. The toilet keeps running and I need someone out here.'],
    ['L', 'Mahalo for calling, aloha!'],
  ]));
  assert.equal(ask.by, 'lisa');
  assert.match(ask.promise, /we'll call you back shortly/);
  assert.equal(ask.when, null);
});

test('not a callback', () => {
  const none = [
    // Lisa asked, nobody answered (a real call: the line went quiet).
    [['L', 'Am I speaking with the customer?'], ['C', 'No.'], ['L', 'No problem. Is there a better time for our team to call you back?']],
    // The customer will call us.
    [['L', 'Is now a good time?'], ['C', "Not right now, I'll call you back when I'm home. Thanks, bye."]],
    [['L', 'When would be a better time for us to call you back?'], ['C', "Oh, I'll just call you guys tomorrow."]],
    // Asked not to be called.
    [['L', 'Is now a good time?'], ['C', "No. Please don't call me again at this number."], ['L', "Of course, I'll make sure of that."]],
    // Not asking, complaining.
    [['C', 'The last plumber never called me back and I waited all day.'], ['L', 'I am sorry to hear that. What is going on with the plumbing?'], ['C', 'The kitchen sink is clogged and backing up.']],
    // An ordinary booking.
    [['C', 'My water heater is leaking.'], ['L', 'I can get someone out tomorrow at 10. Does that work?'], ['C', 'Yes, tomorrow at 10 is fine.'], ['L', "You're all set for tomorrow at 10 AM."]],
    // Lisa telling them how to reach us is not a promise to call.
    [['C', 'Okay thanks.'], ['L', 'If anything changes you can call us at this number. Mahalo, aloha!']],
  ];
  for (const lines of none) assert.equal(callbackAsk(call(lines)), null, lines.map((l) => l[1]).join(' / '));
});

test('a voicemail is never a callback, whatever the greeting says', () => {
  const vm = call([
    ['L', 'Aloha. This is Lisa calling from High Grade Plumbing.'],
    ['C', "Hi, you've reached my phone. Please leave a message at the tone and I will call you back tomorrow at 9."],
  ]);
  assert.equal(callbackAsk(vm), null);
});

test('asked early, then the call carried on and booked: not a callback', () => {
  const lines = [
    ['L', 'Is now a good time?'], ['C', 'Can you call me back at 4?'], ['L', 'Of course.'],
    ['C', 'Actually, wait, now is fine. Go ahead.'], ['L', 'Great. What is going on with the water heater?'],
    ['C', 'It is leaking from the bottom.'], ['L', 'I can get someone out Thursday at 9. Does that work?'],
    ['C', 'Yes that works.'], ['L', 'What is the address there?'], ['C', 'It is on the same street as the school.'],
    ['L', "You're all set for Thursday at 9 AM."], ['C', 'Thank you so much.'], ['L', 'Mahalo, aloha!'],
  ];
  assert.equal(callbackAsk(call(lines)), null);
});

test('asked early, then a long call that settled nothing: still a callback', () => {
  const lines = [
    ['C', 'Hi, can somebody call me back after 5 today? I am about to go into a meeting.'], ['L', 'Of course. What is going on with the plumbing?'],
    ['C', 'The toilet upstairs keeps running.'], ['L', 'How long has it been doing that?'], ['C', 'About a week.'],
    ['L', 'Is it the only toilet that does it?'], ['C', 'Yes just that one.'], ['L', 'Got it. Anything else going on?'],
    ['C', 'The sink is slow too.'], ['L', 'Okay. And what is your name?'], ['C', 'It is on the account already.'],
    ['L', 'Mahalo for calling, aloha!'], ['C', 'Thanks, bye.'],
  ];
  const ask = callbackAsk(call(lines));
  assert.equal(ask.by, 'customer');
  assert.equal(ask.when.toISOString(), hst('2026-12-16', '17:15').toISOString());
});

test('only the summary says a call is owed: enough to tell Jake, never a time to dial on', () => {
  const ask = callbackAsk(call([['L', 'Aloha, how can I help you today?'], ['C', 'I need to talk to somebody about my bill, it is wrong.']],
    'The caller disputes a bill. They asked the team to call them back at 3 PM today.'));
  assert.equal(ask.by, 'summary');
  assert.equal(ask.when, null);
  // "asked them to call back" is the customer's call to make.
  assert.equal(callbackAsk(call([['L', 'Aloha.'], ['C', 'Hello? Who is this? I am busy.']], 'Lisa was returning an inquiry and asked them to call back.')), null);
});

test('what Jake is told', () => {
  const ask = callbackAsk(call(JUDY, JUDY_SUMMARY));
  const set = callbackNotice({ ask, name: 'Judy Example', phone: '+18085550144', scheduled: true, when: ask.when, queueId: 59, topic: 'the water heater', now: NOON });
  assert.match(set, /^Callback set\. Judy asked Lisa to call back\. She will call at 2:00 PM today\./);
  assert.match(set, /It is about the water heater\. To stop it, tell Lani: cancel call 59\. Their number: 808-555-0144\./);
  assert.ok(!/[—–]/.test(set), 'no dashes in what Jake reads');
  const rang = callbackNotice({ ask, name: null, phone: '+18085550147', inbound: true, scheduled: true, when: ask.when, picked: true, queueId: 60, now: NOON });
  assert.match(rang, /^Callback set\. The caller at 808-555-0147 rang and asked for a call back\. No exact time was said, so she will call at 2:00 PM today\./);
  const late = callbackNotice({ ask, name: 'Judy Example', phone: '+18085550144', scheduled: false, reason: 'outside_hours', when: hst('2026-12-16', '20:30'), now: NOON });
  assert.match(late, /^Callback not set\. Judy asked Lisa to call back\. They asked for 8:30 PM today, which is outside her calling hours \(8 AM to 7 PM\)/);
  assert.equal(whenLabel(hst('2026-12-17', '09:00'), NOON), 'at 9:00 AM tomorrow');
  assert.equal(whenLabel(hst('2026-12-21', '10:00'), NOON), 'on Mon, Dec 21 at 10:00 AM');
});

// ─── The webhook, end to end ─────────────────────────────────────────────────

const SETTINGS = { sms_outbound_enabled: 'true', lead_notify_to: '', outbound_call_hours: '8-19' };

/** Answers every request the handler makes and keeps a list of them. */
function stubWorld({ queueRow = {}, claimed = true, pendingCallback = false } = {}) {
  const seen = [];
  const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  const row = {
    id: 57, phone: '+18085550144', client_name: 'Judy Example', approval: 'approved', queued_by: 'app chat (owner)',
    purpose: 'Following up on your voicemail about the water heater.', invoice_id: null,
    context: 'She left a voicemail on Tuesday.\nFollow-up text topic: the water heater', ...queueRow,
  };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url), method = init.method || 'GET';
    seen.push({ method, url: u, body: init.body ? String(init.body) : '' });
    if (u.includes('api.twilio.com')) return reply({ sid: 'SM123', status: 'queued' });
    if (u.includes('api.telegram.org')) return reply({ ok: true });
    const setting = u.match(/\/rest\/v1\/settings\?key=eq\.([a-z_]+)/);
    if (setting) return reply(SETTINGS[setting[1]] != null ? [{ value: SETTINGS[setting[1]] }] : []);
    if (u.includes('/rest/v1/vapi_calls') && method === 'PATCH' && u.includes('callback_asked_at=is.null')) return reply(claimed ? [{ call_id: 'x' }] : []);
    if (u.includes('/rest/v1/vapi_calls') && u.includes('select=callback_queue_id')) return reply([{ callback_queue_id: 59 }]);
    if (u.includes('/rest/v1/call_queue') && method === 'POST') return reply([{ id: 59, ...JSON.parse(init.body) }]);
    // cancelCallbacks(): call backs still waiting for the number
    if (u.includes('/rest/v1/call_queue') && method === 'PATCH') return reply(pendingCallback ? [{ id: 58, client_name: 'Judy Example' }] : []);
    if (u.includes('/rest/v1/call_queue')) return reply([row]);
    if (u.includes('/rest/v1/rpc/')) return reply({});
    return reply([]);
  };
  return {
    seen,
    texts: () => seen.filter((r) => r.url.includes('api.twilio.com')),
    drips: () => seen.filter((r) => r.url.includes('/rest/v1/sms_drip_queue') && r.method === 'POST'),
    stopped: () => seen.filter((r) => r.url.includes('/rest/v1/sms_drip_queue') && r.method === 'PATCH'),
    calls: () => seen.filter((r) => r.url.includes('/rest/v1/call_queue') && r.method === 'POST').map((r) => JSON.parse(r.body)),
    cancels: () => seen.filter((r) => r.url.includes('/rest/v1/call_queue') && r.method === 'PATCH').map((r) => ({ url: r.url, ...JSON.parse(r.body) })),
    told: () => seen.filter((r) => r.url.includes('api.telegram.org')).map((r) => JSON.parse(r.body).text),
    claims: () => seen.filter((r) => r.url.includes('callback_asked_at=is.null')).map((r) => JSON.parse(r.body)),
  };
}

async function callEnded({ outbound = true, lines, summary = '', number = '+18085550144', endedAt = NOON }) {
  const message = call(lines, summary, endedAt);
  message.call = { id: `call-${Math.random().toString(36).slice(2)}`, type: outbound ? 'outboundPhoneCall' : 'inboundPhoneCall', customer: { number, name: 'Judy Example' } };
  message.customer = { number };
  message.artifact.transcript = lines.map(([who, m]) => `${who === 'L' ? 'AI' : 'User'}: ${m}`).join('\n');
  const req = {
    method: 'POST', url: '/api/vapi-call-ended',
    headers: { 'x-webhook-secret': 'test-secret', host: 'app.test', 'content-type': 'application/json' },
    body: { message },
  };
  const res = { statusCode: 0, body: null, setHeader() {}, end(b) { this.body = JSON.parse(b); } };
  await handler(req, res);
  return res;
}

test('Judy, as it should have gone: one call queued for 2 PM, one message to Jake, no texts', async () => {
  const world = stubWorld();
  const res = await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(res.statusCode, 200);
  assert.match(res.body.skipped, /callback scheduled/);
  assert.equal(res.body.callback.scheduled, true);

  const [queued] = world.calls();
  assert.equal(world.calls().length, 1);
  assert.equal(queued.queued_by, 'callback');
  assert.equal(queued.scheduled_for, hst('2026-12-16', '14:00').toISOString());
  assert.equal(queued.phone, '+18085550144');
  assert.equal(queued.purpose, 'Following up on your voicemail about the water heater.');
  assert.match(queued.context, /Follow-up text topic: the water heater/, 'the topic for later texts is kept');
  assert.match(queued.context, /Callback: we rang on Wednesday 12:05 PM and a call back was agreed for Wednesday 2:00 PM\./);

  assert.equal(world.claims().length, 1);
  assert.equal(world.claims()[0].callback_due, hst('2026-12-16', '14:00').toISOString());
  assert.equal(world.told().length, 1, 'Jake is told once');
  assert.match(world.told()[0], /^Callback set\. Judy asked Lisa to call back\. She will call at 2:00 PM today\./);
  assert.match(world.told()[0], /about the water heater.*cancel call 59/s);

  assert.equal(world.texts().length, 0, 'no "when you are ready, reply here" text before the callback');
  assert.equal(world.drips().length, 0, 'no follow-up texts queued');
  assert.equal(world.stopped().length, 1, 'texts queued from an earlier call are stopped');
  assert.equal(JSON.parse(world.stopped()[0].body).stop_reason, 'callback_scheduled');
});

test('the same report delivered twice queues one call and sends one message', async () => {
  const world = stubWorld({ claimed: false });
  const res = await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(res.body.callback?.duplicate, true);
  assert.equal(world.calls().length, 0);
  assert.equal(world.told().length, 0);
  assert.equal(world.texts().length, 0, 'and still no follow-up text the second time');
});

test('a call back was already waiting for that number: the newer request replaces it', async () => {
  const world = stubWorld({ pendingCallback: true });
  await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(world.cancels().length, 1);
  assert.match(world.cancels()[0].url, /phone=like\.\*8085550144&queued_by=like\.callback\*&status=eq\.queued/);
  assert.equal(world.cancels()[0].status, 'cancelled');
  assert.equal(world.calls().length, 1, 'one call, the new one');
  assert.equal(world.told().length, 1);
});

test('no time said on a call Lisa placed: she calls back in two hours', async () => {
  const lines = [['L', 'Is now a good time?'], ['C', 'Not really, can you call me back another time?'], ['L', 'Of course. Mahalo.']];
  const world = stubWorld();
  await callEnded({ lines });
  assert.equal(world.calls()[0].scheduled_for, hst('2026-12-16', '14:05').toISOString());
  assert.match(world.told()[0], /^Callback set\. Judy asked Lisa to call back\. No exact time was said, so she will call at 2:05 PM today\./);
  assert.equal(world.texts().length, 0);
});

test('"later", said near closing: 9 the next morning, not 8 PM', async () => {
  const lines = [['L', 'Is now a good time?'], ['C', 'No, call me back later.'], ['L', 'Of course. Mahalo.']];
  const world = stubWorld();
  await callEnded({ lines, endedAt: hst('2026-12-16', '18:00') });
  assert.equal(world.calls()[0].scheduled_for, hst('2026-12-17', '09:00').toISOString());
  assert.match(world.told()[0], /she will call at 9:00 AM tomorrow/);
});

test('they named a clock time outside calling hours: not scheduled, Jake is told why', async () => {
  const lines = [['L', 'Is now a good time?'], ['C', 'No. Can you call me back at 8:30 PM tonight?'], ['L', 'Mahalo for your time.']];
  const world = stubWorld();
  await callEnded({ lines });
  assert.equal(world.calls().length, 0);
  assert.match(world.told()[0], /^Callback not set\. Judy asked Lisa to call back\. They asked for 8:30 PM today, which is outside her calling hours \(8 AM to 7 PM\)/);
});

test('they push it back again on the call back: Lisa calls again', async () => {
  const world = stubWorld({ queueRow: { queued_by: 'callback', approval: null } });
  await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(world.calls().length, 1);
  assert.equal(world.calls()[0].queued_by, 'callback 2');
  assert.match(world.told()[0], /^Callback set\./);
});

test('a fourth call back in a row is not scheduled', async () => {
  const world = stubWorld({ queueRow: { queued_by: 'callback 3', approval: null } });
  await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(world.calls().length, 0);
  assert.match(world.told()[0], /^Callback not set\. .*That is 3 call backs in a row, so Lisa has stopped there\./);
  assert.equal(world.texts().length, 1, 'the usual follow-up text still goes');
});

test('Lisa promises again on a call back and they had not asked: no loop', async () => {
  const lines = [
    ['L', 'Aloha, this is Lisa calling you back from High Grade Plumbing.'], ['C', 'Is there a person I can talk to yet?'],
    ['L', "They're tied up right now, but we'll call you back shortly."], ['C', 'Okay.'],
  ];
  const world = stubWorld({ queueRow: { queued_by: 'callback', approval: null } });
  await callEnded({ lines });
  assert.equal(world.calls().length, 0);
  assert.match(world.told()[0], /^Callback not set\. Lisa told Judy we would call back\. That was already a call back/);
});

test('the contractor check-in line is a robot: never a call back', async () => {
  const world = stubWorld({ queueRow: { queued_by: 'checkin', approval: null } });
  await callEnded({ lines: JUDY, summary: JUDY_SUMMARY });
  assert.equal(world.claims().length, 0);
  assert.equal(world.calls().length, 0);
  assert.equal(world.told().length, 0);
});

const MISSED_TRANSFER = [
  ['L', 'Aloha, mahalo for calling High Grade Plumbing. How can I help you today?'],
  ['C', 'Hi, can I speak to a real person please?'],
  ['L', "Thanks for holding. Jake is not available right this minute, but we'll call you back shortly. Let me grab a few more details."],
  ['C', 'Okay. My kitchen sink is backing up and I need someone to come look at it.'],
  ['L', 'Mahalo for calling, aloha!'],
];

test('they rang us and Lisa said "we will call you back shortly": she calls back in 30 minutes', async () => {
  const world = stubWorld();
  const summary = 'The caller has a kitchen sink backing up and asked for a person. They were told the service call is $185. A callback was promised.';
  await callEnded({ outbound: false, lines: MISSED_TRANSFER, summary, number: '+18085550147' });
  const [queued] = world.calls();
  assert.equal(world.calls().length, 1);
  assert.equal(queued.queued_by, 'callback');
  assert.equal(queued.phone, '+18085550147');
  assert.equal(queued.scheduled_for, hst('2026-12-16', '12:35').toISOString());
  assert.equal(queued.purpose, 'Calling them back as we said we would when they rang us on Wednesday 12:05 PM.');
  assert.match(queued.context, /We told them: "Jake is not available right this minute, but we'll call you back shortly\."/);
  assert.match(queued.context, /What that call was about: The caller has a kitchen sink backing up/);
  assert.ok(!/\$|185/.test(queued.context), 'no money in what Lisa is handed');
  assert.equal(world.told().length, 1);
  assert.match(world.told()[0], /^Callback set\. Lisa told \w+ we would call back\. No exact time was said, so she will call at 12:35 PM today\./);
  assert.match(world.told()[0], /808-555-0147/);
  assert.equal(world.texts().length, 1, 'a new caller still gets the "send your address and photos" text');
  assert.equal(world.drips().length, 0, 'but no "just checking in" texts while a call back is coming');
});

test('they rang us and asked for a call back after 5: Lisa calls at 5:15', async () => {
  const lines = [
    ['L', 'Aloha, mahalo for calling High Grade Plumbing. How can I help you today?'],
    ['C', 'I am at work and cannot talk. Can someone call me back after 5?'],
    ['L', 'Of course. Mahalo for calling, aloha!'],
  ];
  const world = stubWorld();
  await callEnded({ outbound: false, lines, number: '+18085550147' });
  assert.equal(world.calls()[0].scheduled_for, hst('2026-12-16', '17:15').toISOString());
  assert.equal(world.calls()[0].purpose, 'Calling them back as they asked when they rang us on Wednesday 12:05 PM.');
  assert.match(world.told()[0], /rang and asked for a call back\. She will call at 5:15 PM today\./);
});

test('a sales call asking for the owner to call back: Lisa does not ring them', async () => {
  const lines = [
    ['L', 'Aloha, mahalo for calling High Grade Plumbing. How can I help you today?'],
    ['C', 'Hi, is the owner there? I need to talk to him about your Google listing. Can you have him call me back at 3?'],
    ['L', "The team handles everything here, and we're all set on our listing. Mahalo for calling, aloha!"],
  ];
  const world = stubWorld();
  await callEnded({ outbound: false, lines, number: '+18085550149', summary: 'A sales call about the business Google listing. No plumbing need.' });
  assert.equal(world.calls().length, 0);
  assert.match(world.told()[0], /^Callback not set\. .*It looked like a sales call/);
});

test('only the call summary says a call is owed: Jake is told, Lisa dials nothing', async () => {
  const world = stubWorld();
  await callEnded({
    outbound: false, number: '+18085550147',
    lines: [['L', 'Aloha, how can I help you today?'], ['C', 'I need to talk to somebody about my bill, it is wrong.']],
    summary: 'The caller disputes a bill. They asked the team to call them back at 3 PM today.',
  });
  assert.equal(world.calls().length, 0);
  assert.match(world.told()[0], /^Callback not set\. A call summary says .* is owed a call back\. Lisa could not find it in what was said/);
});

test('a customer who said no is not called back, even if a time came up', async () => {
  const lines = [
    ['L', 'Is now a good time?'],
    ['C', 'No, and I already hired another plumber. Call me back at 2 if you want but I do not need it.'],
    ['L', 'No problem at all. Mahalo.'],
  ];
  const world = stubWorld();
  const res = await callEnded({ lines });
  assert.match(res.body.skipped, /customer_declined/);
  assert.equal(world.calls().length, 0);
  assert.equal(world.told().length, 0);
  assert.equal(world.texts().length, 0);
});

test('a no on a later call cancels the call back that was waiting, and Jake is told', async () => {
  const lines = [['L', 'Aloha, how can I help you today?'], ['C', 'Hi, you can cancel that call back. I already hired another plumber.'], ['L', 'No problem at all. Mahalo.']];
  const world = stubWorld({ pendingCallback: true });
  await callEnded({ outbound: false, lines });
  assert.equal(world.cancels().length, 1);
  assert.equal(world.cancels()[0].status, 'cancelled');
  assert.equal(world.calls().length, 0);
  assert.equal(world.told().length, 1);
  assert.match(world.told()[0], /^Callback cancelled\. Lisa was set to call Judy back and they have since said no/);
});

test('a no by text cancels it too; an ordinary text does not', async () => {
  const told = [];
  const notify = async (t) => { told.push(t); };
  let world = stubWorld({ pendingCallback: true });
  await cancelCallbacksOnNo({ phone: '+18085550144', text: 'Never mind, we found another plumber. Thanks', notify });
  assert.equal(world.cancels().length, 1);
  assert.equal(told.length, 1);

  world = stubWorld({ pendingCallback: true });
  await cancelCallbacksOnNo({ phone: '+18085550144', text: 'STOP', notify });
  assert.equal(world.cancels().length, 1, 'STOP counts');

  world = stubWorld({ pendingCallback: true });
  await cancelCallbacksOnNo({ phone: '+18085550144', text: 'Ok great, talk to you at 2', notify });
  assert.equal(world.seen.length, 0, 'nothing is touched for an ordinary text');
  assert.equal(told.length, 2);
});

test('an ordinary call with no callback is untouched', async () => {
  const lines = [['L', 'Is now a good time?'], ['C', 'Sure. I still need someone to look at the water heater but I have to check my schedule first.'], ['L', 'Of course. Mahalo.']];
  const world = stubWorld();
  const res = await callEnded({ lines });
  assert.equal(res.body.drip_reason, 'engaged_no_booking');
  assert.equal(world.claims().length, 0);
  assert.equal(world.told().length, 0);
  assert.equal(world.texts().length, 1);
});
