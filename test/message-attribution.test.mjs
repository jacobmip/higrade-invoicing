// test/message-attribution.test.mjs — who sent an outbound text.
//
// THE BUG: the rule was exactly inverted. src/aiAgent.js labelled an outbound
// row LISA when related_call_id was set and JAKE when it was null, but it is
// the human-triggered paths that record a Twilio SID and Lisa's own automation
// that records null. So every text Jake sent by hand was read as Lisa's, and
// every automatic reply Lisa sent was read as Jake's. On 2026-12-08 she told
// him "I saw your reply to him in the thread" about a message she had sent
// herself 22 seconds after the customer wrote in.
//
// The last two tests are the ones that keep it fixed. They read the actual
// send paths and assert the signal still exists, because the whole rule rests
// on Lisa's paths NOT recording a SID. A well-meaning change to logOutbound
// would silently invert attribution again; here it fails out loud instead.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sentBy, whoSent, TWILIO_SID } from '../src/messageAttribution.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(HERE, '..', p), 'utf8');

// Shaped like the real thing, invented here on purpose. A Twilio message SID
// identifies an actual text to an actual customer, so the live ones stay in the
// database and out of the repo.
const JAKE_SID = 'SM' + '0123456789abcdef'.repeat(2);
const INBOUND_SID = 'SM' + 'fedcba9876543210'.repeat(2);
const VAPI_ID = '00000000-0000-4000-8000-000000000000';

test('a Twilio SID means Jake sent it by hand', () => {
  assert.equal(sentBy(JAKE_SID), 'JAKE');
  assert.equal(sentBy('MM' + 'a'.repeat(32)), 'JAKE');
});

test('null means Lisa sent it automatically', () => {
  assert.equal(sentBy(null), 'LISA');
  assert.equal(sentBy(undefined), 'LISA');
  assert.equal(sentBy(''), 'LISA');
});

test('a Vapi call id is Lisa, not Jake', () => {
  // vapi-call-ended.js stores the call uuid here. It is not a message SID, so
  // it must not be mistaken for a hand-typed text.
  assert.equal(sentBy(VAPI_ID), 'LISA');
});

test('something SID-shaped but wrong length is not treated as a SID', () => {
  assert.equal(sentBy('SM123'), 'LISA');
  assert.equal(sentBy('SM' + 'z'.repeat(32)), 'LISA', 'z is not hex');
});

test('an inbound row is always the customer, whatever the id', () => {
  assert.equal(whoSent({ direction: 'inbound', related_call_id: INBOUND_SID }), 'CUSTOMER');
  assert.equal(whoSent({ direction: 'inbound', related_call_id: null }), 'CUSTOMER');
});

// The exact rows from the thread in Jake's screenshot.
test('a real thread shape reads correctly end to end', () => {
  // The shape of the thread from the 2026-12-08 report, with the customer's
  // own details left in the database where they belong.
  const thread = [
    { direction: 'outbound', related_call_id: JAKE_SID,
      body: 'Aloha, this is Lisa with HI Grade Plumbing...' },
    { direction: 'inbound', related_call_id: INBOUND_SID,
      body: '<the address they texted back>' },
    { direction: 'outbound', related_call_id: null,
      body: "Mahalo, that's everything we need..." },
  ];
  assert.deepEqual(thread.map(whoSent), ['JAKE', 'CUSTOMER', 'LISA']);

  // Before the fix this came back ['LISA', 'CUSTOMER', 'JAKE'], which is what
  // made Lisa call her own reply Jake's.
  const oldRule = (m) => m.direction === 'inbound' ? 'CUSTOMER' : (m.related_call_id ? 'LISA' : 'JAKE');
  assert.deepEqual(thread.map(oldRule), ['LISA', 'CUSTOMER', 'JAKE'],
    'the old rule really was inverted on this data');
});

test('the regex only matches a real message SID', () => {
  assert.ok(TWILIO_SID.test(JAKE_SID));
  assert.ok(!TWILIO_SID.test(VAPI_ID));
  assert.ok(!TWILIO_SID.test(''));
});

// ─── The guards. These read the source, not a mock. ────────────────────────

test("Lisa's own SMS replies still record no SID, which is the whole signal", () => {
  const src = read('api/_lib/sms-agent.js');
  const fn = src.slice(src.indexOf('export async function logOutbound'));
  const body = fn.slice(0, fn.indexOf('\n}'));
  assert.match(body, /p_call_id:\s*null/,
    'logOutbound must keep passing null. If it now records the Twilio SID, the ' +
    'only thing distinguishing Lisa from Jake is gone and every outbound row ' +
    'will read as JAKE. Add a sent_by column before changing this.');
});

test('the human-triggered paths still record the SID', () => {
  // If these ever stop storing it, everything reads as LISA instead.
  const inbound = read('api/sms-inbound.js');
  assert.match(inbound, /p_call_id:\s*sent\?\.sid/,
    'the admin send branch must keep storing the Twilio SID; it is how a text ' +
    'Jake typed is told apart from one Lisa sent');

  for (const f of ['api/_lib/change-order.js', 'api/_lib/receipt.js', 'api/on-my-way.js']) {
    assert.match(read(f), /p_call_id:\s*\w+\?\.sid|p_call_id:\s*twJson\?\.sid/,
      `${f} must keep storing the Twilio SID`);
  }
});

test('the tool description tells Lisa the corrected rule', () => {
  const tools = read('api/_lib/agent-tools.js');
  const line = tools.split('\n').find(l => l.includes('related_call_id on an outbound row'));
  assert.ok(line, 'agent-tools.js must describe related_call_id for the query tool');
  assert.match(line, /means JAKE sent it by hand/,
    'the prompt must not go back to telling Lisa that a SID means she sent it');
});
