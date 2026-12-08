// Takeoffs tab, driven in a real browser against a fake Supabase and a fake
// /api/takeoff (the plan reader returns the Hunekai St job, INV0700).
// Run: npm run build && npx vite preview --port 4173, then
//   node test/e2e/takeoffs.mjs
// Playwright must resolve: install it locally, or set NODE_PATH to a global install.
// Pass = the read builds three priced lines, changing a fixture count reprices
// with no second read, the job autosaves, and "Create estimate" saves exactly
// one estimate holding those three lines with no hours or costs in them.
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE || 'http://localhost:4173';
const JAKE = '0a3bcefd-6faf-4bae-b43b-cd4492dd9938';
const t0 = Date.now(); const log = (...a) => console.log(String(Date.now() - t0).padStart(6), ...a);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 86400;
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: JAKE, role: 'authenticated', exp, aud: 'authenticated' })}.sig`;
const user = { id: JAKE, aud: 'authenticated', role: 'authenticated', email: 'owner@example.com' };
const session = { access_token: jwt, refresh_token: 'r', expires_in: 86400, expires_at: exp, token_type: 'bearer', user };

const fx = (type, qty = 1, note = '', scope = 'full') => ({ type, qty, note, scope });
const job = {
  name: 'Hunekai St bath and laundry', job_type: 'addition', stories: 1, sqft: 0, access: 'crawlspace', dwv_material: 'abs', water_material: 'copper_press',
  groups: [
    { name: 'Bathroom', floor: 1, fixtures: [fx('toilet'), fx('bathtub', 1, 'wall-mounted tub filler'), fx('shower', 1, 'handheld'), fx('lavatory')], drain_run_ft: 20, vent_run_ft: 15, water_run_ft: 10, tie_in_drain: 'existing 3” ABS main waste line', tie_in_vent: 'existing 2” vent in attic', tie_in_water: 'existing 3/4” copper lines', source: 'scope notes' },
    { name: 'Laundry', floor: 1, fixtures: [fx('washer')], drain_run_ft: 10, vent_run_ft: 8, water_run_ft: 6, tie_in_drain: 'existing kitchen sink drain', tie_in_vent: 'existing 2” vent in attic', tie_in_water: 'existing 3/4” copper lines', source: 'scope notes' },
  ],
  mains: { building_drain_ft: 0, sewer_ft: 0, water_service_ft: 0, trunk_ft: 0, prv: false, source: '' },
  gas_runs: [], sheets_read: [], clarifications: ['Who supplies the fixtures and trim?'], assumptions: ['Run lengths are from the scope notes.'],
};

const db = { profiles: [{ id: JAKE, display_name: 'Owner', role: 'admin', tier: 'admin' }], clients: [{ id: 'c1', name: 'Test Contractor', phone: '8085551234', addresses: [] }], invoices: [], invoice_items: [], takeoffs: [] };
let nextNum = 1300; let reads = 0;
const saves = []; const takeoffSaves = []; const patches = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
await ctx.addInitScript((s) => localStorage.setItem('sb-cwhgcxxszyvevjpbnnkc-auth-token', JSON.stringify(s)), session);
const page = await ctx.newPage();
const pageErrors = [];
const dialogs = [];
page.on('dialog', async (d) => { dialogs.push(d.message()); log('DIALOG', d.message().slice(0, 120)); await d.accept(); });
page.on('pageerror', (e) => { pageErrors.push(e.message); log('PAGEERROR', e.message); });

await page.route('**/*', async (route) => {
  const req = route.request(); const url = new URL(req.url()); const m = req.method();
  if (!url.hostname.includes('supabase.co') && !url.pathname.startsWith('/api/')) return route.continue();
  const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (url.pathname === '/api/takeoff') {
    const body = req.postDataJSON();
    if (!/^Bearer /.test(req.headers().authorization || '')) return json({ ok: false, error: 'unauthorized' }, 401);
    if (body.op === 'costs') return json({ ok: true, costs: { LHARDD10: 3.86, FNW5V1276D: 3.26 }, settings: { rate: 285 }, costs_ok: true });
    if (body.op === 'read') { reads += 1; log('READ notes=', JSON.stringify(body.notes).slice(0, 60)); return route.fulfill({ status: 200, contentType: 'application/json', body: `   ${JSON.stringify({ ok: true, job })}` }); }
    return json({ ok: false, error: 'unknown_op' }, 400);
  }
  if (url.pathname.startsWith('/api/')) return json({});
  if (url.pathname.startsWith('/auth/v1/user')) return json(user);
  if (url.pathname.startsWith('/auth/v1/')) return json(session);
  if (url.pathname.startsWith('/realtime')) return route.abort();
  const single = (req.headers().accept || '').includes('vnd.pgrst.object');
  if (url.pathname === '/rest/v1/rpc/save_invoice_with_items') {
    const body = req.postDataJSON();
    saves.push(body); log('RPC save', body.inv.id, 'items=', (body.items || []).length);
    const upd = new Date().toISOString();
    db.invoices.push({ ...body.inv, owner_id: JAKE, assigned_tech_id: JAKE, updated_at: upd, created_at: upd, deleted_at: null, visits: null });
    return json({ id: body.inv.id, updated_at: upd });
  }
  if (url.pathname === '/rest/v1/rpc/allocate_doc_number') return json(nextNum++);
  if (url.pathname.startsWith('/rest/v1/rpc/')) return json(null);
  const table = url.pathname.replace('/rest/v1/', '');
  if (table === 'takeoffs' && m === 'POST') {
    const row = [].concat(req.postDataJSON())[0];
    takeoffSaves.push(row);
    const i = db.takeoffs.findIndex((r) => r.id === row.id);
    if (i >= 0) db.takeoffs[i] = { ...db.takeoffs[i], ...row }; else db.takeoffs.push(row);
    return single ? json({ id: row.id }, 201) : json([{ id: row.id }], 201);
  }
  if (m === 'GET') {
    let rows = db[table] || [];
    const idEq = url.searchParams.get('id');
    if (idEq && idEq.startsWith('eq.')) rows = rows.filter((r) => r.id === idEq.slice(3));
    if (single) return rows[0] ? json(rows[0]) : json({ code: 'PGRST116', message: 'none' }, 406);
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` }, body: JSON.stringify(rows) });
  }
  if (table === 'invoices' && m === 'PATCH') patches.push(req.postDataJSON());
  return route.fulfill({ status: 204, body: '' });
});

const fails = [];
const check = (ok, what) => { log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails.push(what); };
const total = async () => Number((await page.locator('span', { hasText: /^\$[\d,]+$/ }).first().innerText()).replace(/[$,]/g, ''));

await page.goto(`${BASE}/`);
await page.waitForTimeout(2500);
await page.getByText('More', { exact: true }).last().click();
await page.waitForTimeout(500);
await page.getByText('Takeoffs', { exact: true }).last().click();
await page.waitForTimeout(800);
check(await page.getByText('No takeoffs yet.').isVisible(), 'the tab opens on an empty list');
await page.getByRole('button', { name: 'New takeoff' }).click();
await page.locator('textarea').first().fill('Bath and laundry addition under a raised house, tie into the existing 3 in. ABS.');
await page.getByRole('button', { name: 'Build the takeoff' }).click();
await page.waitForTimeout(1500);

check(reads === 1, 'one read of the plans');
for (const name of ['Bathroom and Laundry Drain Rough-In', 'Bathroom and Laundry Water Line Rough-In', 'Finish Trim Installation']) check(await page.getByText(name, { exact: true }).isVisible(), `line shown: ${name}`);
check(await page.getByText('Who supplies the fixtures and trim?').isVisible(), 'the reader\'s question is shown');
const before = await total();
check(before > 8000 && before < 16000, `a believable total (${before})`);
check(takeoffSaves.some((r) => r.job?.groups?.length === 2), 'the job saved after the read');

// Two toilets instead of one: the price moves with no second read.
const qty = page.locator('input[inputmode="decimal"]').nth(1); // 0 is the floor, 1 the first fixture's count
await qty.fill('2');
await page.waitForTimeout(2200);
const after = await total();
check(after > before, `two toilets cost more than one (${before} -> ${after})`);
check(reads === 1, 'repricing did not call the reader again');
check(takeoffSaves.at(-1)?.job?.groups?.[0]?.fixtures?.[0]?.qty === 2, 'the edit autosaved');

await page.getByRole('button', { name: 'Create estimate' }).click();
await page.waitForTimeout(400);
await page.getByRole('button', { name: 'Test Contractor' }).click();
await page.waitForTimeout(2500);
// Opening the new estimate lets the form save it again under the same id.
// What must never happen is a second document.
const ids = [...new Set(saves.map((x) => x.inv.id))];
check(ids.length === 1, `exactly one estimate created (${ids.join(', ')}; ${saves.length} saves)`);
check(saves.every((x) => (x.items || []).length === 3), 'every save of it carries the three lines');
const saved = saves[0] || { inv: {}, items: [] };
check(/^EST\d+$/.test(saved.inv.id || ''), `it is an estimate (${saved.inv.id})`);
check((saved.items || []).length === 3, 'with three lines');
const text = (saved.items || []).map((i) => `${i.name} ${i.description || i.desc || ''}`).join('\n');
check(/Job Summary/.test(text) && !/\bhours?\b|markup|at cost|\$/i.test(text), 'and no hours, costs or dollar figures in what the customer reads');
check(Math.abs((saved.items || []).reduce((s, i) => s + Number(i.price) * Number(i.qty || 1), 0) - after) < 1, 'whose prices add up to the takeoff total');
check(patches.some((p) => p.created_via === 'app_takeoff'), 'stamped as created from a takeoff');
check(takeoffSaves.at(-1)?.invoice_id === saved.inv.id, 'and the takeoff remembers its estimate');
check(pageErrors.length === 0, 'no page errors');
check(dialogs.length === 0, `no alerts (${dialogs.join(' | ').slice(0, 80)})`);
check(await page.getByText('Bathroom and Laundry Drain Rough-In').first().isVisible(), 'the new estimate is open with its lines');

await browser.close();
console.log(fails.length ? `\nFAILED: ${fails.length}\n- ${fails.join('\n- ')}` : '\nPASS');
process.exit(fails.length ? 1 : 0);
