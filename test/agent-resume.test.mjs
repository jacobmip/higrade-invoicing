// Suspend/resume recovery for Lisa's in-app chat (v1.94.0).
// Run: node --test test/agent-resume.test.mjs
//
// Covers three things:
//   1. src/agentResume.js  — the localStorage checkpoint: isolation, expiry,
//      corruption, and shedding screenshots instead of blowing the quota.
//   2. src/aiAgent.js      — THE INVARIANT: a resumed turn must never re-run a
//      tool that already ran. Lisa's write tools record payments and mint
//      document numbers, so replaying one charges a customer twice. The loop is
//      driven for real here with a scripted model and a counting ctx.
//   3. api/_lib/push-edge.js — that the Web Crypto ES256 signer produces a JWT
//      Apple would accept (raw r||s, not DER), verified against node:crypto.
//
// aiAgent.js imports browser-only modules, so it is bundled with esbuild and
// those imports aliased to stubs written to a temp dir.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');

// ─── localStorage shim, shared by every test below ───────────────────────────
const store = new Map();
let throwOnSet = false;
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (throwOnSet) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
    store.set(k, v);
  },
  removeItem: (k) => store.delete(k),
};

const { saveCheckpoint, loadCheckpoint, clearCheckpoint, newTurnId, describeCheckpoint } =
  await import(path.join(SRC, 'agentResume.js'));

const KEY = 'higrade_agent_inflight:agent:u1';
const base = (over = {}) => ({
  turnId: 't1', text: 'what is the balance on INV1001',
  working: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  step: 0, phase: 'model', toolBlocks: [], toolIdx: 0, results: [], cards: [], trace: [], ...over,
});
const raw = (over) => JSON.stringify({ ...base(), v: 1, userId: 'u1', savedAt: Date.now(), ...over });

// ─── 1. the checkpoint store ─────────────────────────────────────────────────

test('a checkpoint round-trips and clears', () => {
  store.clear();
  assert.notEqual(newTurnId(), newTurnId());
  assert.equal(saveCheckpoint('u1', 'agent', base()), true);
  assert.equal(loadCheckpoint('u1', 'agent').turnId, 't1');
  clearCheckpoint('u1', 'agent');
  assert.equal(loadCheckpoint('u1', 'agent'), null);
});

test('checkpoints are isolated by user and by surface', () => {
  store.clear();
  saveCheckpoint('u1', 'agent', base());
  assert.equal(loadCheckpoint('u2', 'agent'), null, 'another user must not read it');
  assert.equal(loadCheckpoint('u1', 'doc'), null, 'another surface must not read it');
  // A blob whose own userId disagrees with the key is rejected, not trusted.
  store.set(KEY, raw({ userId: 'SOMEONE_ELSE' }));
  assert.equal(loadCheckpoint('u1', 'agent'), null);
});

test('a stale checkpoint is discarded', () => {
  store.clear();
  store.set(KEY, raw({ savedAt: Date.now() - 31 * 60 * 1000 }));
  assert.equal(loadCheckpoint('u1', 'agent'), null, '31 minutes old');
  store.set(KEY, raw({ savedAt: Date.now() - 5 * 60 * 1000 }));
  assert.equal(loadCheckpoint('u1', 'agent').turnId, 't1', '5 minutes old is fine');
});

test('corrupt, future-format and empty checkpoints are refused, never thrown', () => {
  store.clear();
  store.set(KEY, 'not json{{');
  assert.equal(loadCheckpoint('u1', 'agent'), null);
  store.set(KEY, raw({ v: 99 }));
  assert.equal(loadCheckpoint('u1', 'agent'), null);
  store.set(KEY, raw({ working: [] }));
  assert.equal(loadCheckpoint('u1', 'agent'), null);
});

test('an oversized turn sheds screenshots instead of being lost', () => {
  const img = (kb) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(kb * 1000) } });
  const imagesIn = (cp) => cp.working.flatMap(m => m.content).filter(b => b.type === 'image').length;

  // 2.1MB: over the 1.5MB budget, so the replayed history photo goes and the
  // current question keeps its own.
  store.clear();
  assert.equal(saveCheckpoint('u1', 'agent', base({
    working: [
      { role: 'user', content: [img(700), { type: 'text', text: 'older' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
      { role: 'user', content: [img(700), img(700), { type: 'text', text: 'current' }] },
    ],
  })), true);
  let cp = loadCheckpoint('u1', 'agent');
  assert.equal(imagesIn(cp), 2, 'only the history photo is shed');
  assert.equal(cp.photosShed, 'history');
  assert.match(JSON.stringify(cp.working), /not available after the app was reopened/);
  assert.ok(JSON.stringify(cp).length <= 1_500_000);

  // 3.5MB: shedding history is not enough, so every photo goes.
  store.clear();
  assert.equal(saveCheckpoint('u1', 'agent', base({
    working: [
      { role: 'user', content: [img(700), { type: 'text', text: 'older' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
      { role: 'user', content: [img(700), img(700), img(700), img(700), { type: 'text', text: 'current' }] },
    ],
  })), true);
  cp = loadCheckpoint('u1', 'agent');
  assert.equal(imagesIn(cp), 0);
  assert.equal(cp.photosShed, 'all');
  assert.equal(cp.turnId, 't1', 'still resumable');
  // A content array emptied of its only block would be invalid to the API.
  assert.ok(cp.working.every(m => Array.isArray(m.content) && m.content.length > 0));
});

test('an un-sheddable oversized turn reports failure and leaves nothing behind', () => {
  store.clear();
  const fat = base({ results: [{ type: 'tool_result', tool_use_id: 'x', content: 'B'.repeat(2_000_000) }] });
  assert.equal(saveCheckpoint('u1', 'agent', fat), false);
  assert.equal(loadCheckpoint('u1', 'agent'), null);
});

test('a storage quota error does not break the turn', () => {
  store.clear();
  throwOnSet = true;
  assert.equal(saveCheckpoint('u1', 'agent', base()), false, 'reports failure rather than throwing');
  throwOnSet = false;
  assert.equal(loadCheckpoint('u1', 'agent'), null);
});

test('describeCheckpoint names the unfinished question', () => {
  assert.equal(describeCheckpoint(null), '');
  assert.match(describeCheckpoint(base()), /balance on INV1001/);
  assert.match(describeCheckpoint(base({ phase: 'tools' })), /part-way through the work/);
  assert.match(describeCheckpoint(base({ text: '' })), /An unfinished task/);
});

// ─── 2. the loop, and the no-replay invariant ────────────────────────────────

// Built on first use, not at module scope. A top-level `await` here would hand
// control back to the test runner, which then runs the tests declared above and
// fires the root after-hook, deleting the temp dir out from under esbuild.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-resume-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} });

const STUBS = {
  'supabase.js': `export const supabase = { auth: { getSession: async () => ({ data: { session: null } }) } };
export const SUPABASE_URL = 'http://stub'; export const SUPABASE_ANON_KEY = 'stub';`,
  'apiBase.js': `export const API_BASE = 'http://stub'; export function api(p) { return 'http://stub' + p; }`,
  'paymentMethods.js': `export const canonicalMethod = (m) => m || 'Cash';`,
  'db.js': `export const logAiChat = () => {};`,
  'lisaActions.js': `export const sendLisaText = async () => ({ ok: true });
export const queueLisaCall = async () => ({ ok: true });
export const approveLisaCall = async () => ({ ok: true });
export const checkinCall = async () => ({ ok: true });
export const cancelLisaCall = async () => ({ ok: true, text: 'cancelled' });
export const pendingLisaCalls = async () => ([]);
export const scheduleLisaText = async () => ({ ok: true, text: 'scheduled' });`,
  'ChangeOrders.jsx': `export const runChangeOrderAction = async () => ({ ok: true });
export const jobInvoiceId = () => null;`,
};
let agentPromise = null;
function loadAgent() {
  agentPromise ??= (async () => {
    for (const [name, body] of Object.entries(STUBS)) fs.writeFileSync(path.join(tmp, name), body);
    const bundle = path.join(tmp, 'aiAgent.bundle.mjs');
    await esbuild.build({
      entryPoints: [path.join(SRC, 'aiAgent.js')],
      bundle: true, format: 'esm', platform: 'neutral', outfile: bundle,
      mainFields: ['module', 'main'],
      plugins: [{
        name: 'stub-browser-deps',
        setup(b) {
          b.onResolve({ filter: /.*/ }, (a) => {
            const stub = a.path.replace(/^\.\//, '');
            return STUBS[stub] ? { path: path.join(tmp, stub) } : undefined;
          });
        },
      }],
    });
    return import(bundle);
  })();
  return agentPromise;
}

// A model that asks for three payments, then answers.
const TOOL_TURN = {
  stop_reason: 'tool_use',
  content: [
    { type: 'text', text: 'Recording all three.' },
    { type: 'tool_use', id: 'tu_1', name: 'record_payment', input: { document_id: 'INV1001', amount: 100, method: 'Cash' } },
    { type: 'tool_use', id: 'tu_2', name: 'record_payment', input: { document_id: 'INV1002', amount: 200, method: 'Cash' } },
    { type: 'tool_use', id: 'tu_3', name: 'record_payment', input: { document_id: 'INV1003', amount: 300, method: 'Cash' } },
  ],
};
const FINAL_TURN = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'All three payments are recorded.' }] };

function harness() {
  const charged = [];
  const saves = [];
  const invoices = ['INV1001', 'INV1002', 'INV1003'].map(id => ({ id, type: 'invoice', status: 'outstanding', items: [], payments: [] }));
  store.clear();
  // Capture every checkpoint as it is written.
  const realSet = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = (k, v) => { realSet(k, v); saves.push(JSON.parse(v)); };
  const ctx = {
    getData: () => ({ invoices, clients: [] }),
    calcTotals: () => ({ paid: 0, balance: 0, total: 0 }),
    onAction: async (a) => {
      if (a.action === 'add_payment') charged.push(`${a.invoiceId}:${a.payment.amount}`);
      return invoices.find(i => i.id === a.invoiceId);
    },
    openDocId: () => null,
    cleanText: (t) => t,
    scheduleJob: async () => ({ ok: true }),
  };
  return { charged, saves, ctx, restore: () => { globalThis.localStorage.setItem = realSet; } };
}

test('a turn checkpoints after every single tool, not just every step', async () => {
  const { runAgentMessage } = await loadAgent();
  const h = harness();
  let n = 0;
  globalThis.fetch = async () => ({ json: async () => (++n === 1 ? TOOL_TURN : FINAL_TURN) });

  const res = await runAgentMessage({
    priorMsgs: [], text: 'record the three payments', photos: [],
    userLabel: 'Jake (admin)', ctx: h.ctx, userId: 'u1', surface: 'agent',
  });
  h.restore();

  assert.match(res.reply, /recorded/i);
  assert.deepEqual(h.charged, ['INV1001:100', 'INV1002:200', 'INV1003:300'], 'each payment exactly once');
  assert.deepEqual(
    h.saves.filter(s => s.phase === 'tools').map(s => s.toolIdx),
    [0, 1, 2, 3],
    'the counter is persisted before the next tool starts',
  );
  assert.equal(loadCheckpoint('u1', 'agent'), null, 'cleared once the turn finished');
});

test('a resumed turn never re-runs a write that already ran', async () => {
  const { runAgentMessage } = await loadAgent();
  // Build the checkpoint that a suspend after tool 2 of 3 would leave behind.
  const first = harness();
  let n = 0;
  globalThis.fetch = async () => ({ json: async () => (++n === 1 ? TOOL_TURN : FINAL_TURN) });
  await runAgentMessage({
    priorMsgs: [], text: 'record the three payments', photos: [],
    userLabel: 'Jake (admin)', ctx: first.ctx, userId: 'u1', surface: 'agent',
  });
  first.restore();
  const midTools = first.saves.find(s => s.phase === 'tools' && s.toolIdx === 2);
  assert.ok(midTools, 'a mid-tools checkpoint exists');
  assert.equal(midTools.results.length, 2, 'it holds the two finished tool results');

  // Now resume from it with a fresh counter.
  const second = harness();
  globalThis.fetch = async () => ({ json: async () => FINAL_TURN });
  const res = await runAgentMessage({
    priorMsgs: [], text: '', photos: [], userLabel: 'Jake (admin)',
    ctx: second.ctx, userId: 'u1', surface: 'agent',
    resume: { ...midTools, savedAt: Date.now() },
  });
  second.restore();

  assert.match(res.reply, /recorded/i, 'the resumed turn completes');
  assert.deepEqual(second.charged, ['INV1003:300'], 'only the unfinished third tool ran');
  assert.ok(!second.charged.some(c => c.startsWith('INV1001')), 'INV1001 was not charged twice');
  assert.ok(!second.charged.some(c => c.startsWith('INV1002')), 'INV1002 was not charged twice');
});

test('a dropped connection keeps its checkpoint; a hard error does not', async () => {
  const { runAgentMessage } = await loadAgent();
  // A real failure must not leave a turn that would be retried on every reopen.
  let h = harness();
  globalThis.fetch = async () => { throw new Error('boom'); };
  await assert.rejects(() => runAgentMessage({
    priorMsgs: [], text: 'hi', photos: [], userLabel: 'Jake', ctx: h.ctx, userId: 'u1',
  }));
  h.restore();
  assert.equal(loadCheckpoint('u1', 'agent'), null);

  // An aborted fetch is the suspended-WebView case: resumable, and kept.
  h = harness();
  globalThis.fetch = async () => { const e = new Error('abort'); e.name = 'AbortError'; throw e; };
  let err = null;
  try {
    await runAgentMessage({
      priorMsgs: [], text: 'price a water heater', photos: [], userLabel: 'Jake', ctx: h.ctx, userId: 'u1',
    });
  } catch (e) { err = e; }
  h.restore();
  assert.equal(err?.resumable, true, 'flagged resumable for App.jsx to auto-continue');
  const kept = loadCheckpoint('u1', 'agent');
  assert.ok(kept, 'the checkpoint survives');
  assert.equal(kept.text, 'price a water heater');
});

test('without a userId the loop runs exactly as it did before, storing nothing', async () => {
  const { runAgentMessage } = await loadAgent();
  const h = harness();
  let n = 0;
  globalThis.fetch = async () => ({ json: async () => (++n === 1 ? TOOL_TURN : FINAL_TURN) });
  const res = await runAgentMessage({
    priorMsgs: [], text: 'record the three payments', photos: [],
    userLabel: 'Jake (admin)', ctx: h.ctx,
  });
  h.restore();
  assert.match(res.reply, /recorded/i);
  assert.equal(h.saves.length, 0, 'no checkpointing without a user to key it on');
});

// ─── 3. the edge APNs signer ─────────────────────────────────────────────────

test('push-edge signs an ES256 JWT Apple would accept', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  process.env.APNS_KEY_ID = 'TESTKEY123';
  process.env.APNS_TEAM_ID = 'TEAM456789';
  process.env.APNS_KEY_P8 = privateKey.export({ type: 'pkcs8', format: 'pem' });

  const { buildApnsJwt } = await import(path.join(HERE, '..', 'api', '_lib', 'push-edge.js'));
  const jwt = await buildApnsJwt();
  assert.ok(jwt, 'a token was produced');

  const [h, p, s] = jwt.split('.');
  const unb64 = (x) => Buffer.from(x.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const header = JSON.parse(unb64(h).toString());
  const payload = JSON.parse(unb64(p).toString());
  const sig = unb64(s);

  assert.equal(header.alg, 'ES256');
  assert.equal(header.kid, 'TESTKEY123');
  assert.equal(header.typ, 'JWT');
  assert.equal(payload.iss, 'TEAM456789');
  assert.ok(Math.abs(Date.now() / 1000 - payload.iat) < 10);

  // Apple wants raw r||s. DER would start 0x30 and not be exactly 64 bytes;
  // that mistake is why notify.js has to call derToJose().
  assert.equal(sig.length, 64, 'raw r||s, not DER');
  assert.notEqual(sig[0], 0x30);
  assert.match(s, /^[A-Za-z0-9_-]+$/, 'base64url');

  const joseToDer = (j) => {
    const int = (b) => {
      let i = 0; while (i < b.length - 1 && b[i] === 0) i++;
      let v = b.slice(i);
      if (v[0] & 0x80) v = Buffer.concat([Buffer.from([0]), v]);
      return Buffer.concat([Buffer.from([0x02, v.length]), v]);
    };
    const body = Buffer.concat([int(j.slice(0, 32)), int(j.slice(32))]);
    return Buffer.concat([Buffer.from([0x30, body.length]), body]);
  };
  assert.ok(crypto.verify('SHA256', Buffer.from(`${h}.${p}`), publicKey, joseToDer(sig)), 'signature verifies');
  assert.ok(!crypto.verify('SHA256', Buffer.from(`${h}.${p}X`), publicKey, joseToDer(sig)), 'tampered input fails');
  assert.equal(await buildApnsJwt(), jwt, 'the token is cached, not re-signed per push');
});
