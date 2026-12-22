// Faster launch (v1.98.0), driven in a real browser against a fake Supabase and
// its own static server (so it can stall the HTML and re-issue sw.js).
// Run: npm run build, then
//   node test/e2e/fast-launch.mjs
// Playwright must resolve: install it locally, or set NODE_PATH to a global install.
// Pass =
//   1. the navy splash paints while the bundle and the font stylesheet both hang
//   2. each list column draws 40 cards, more arrive on scroll, every card is
//      reachable, and totals and search still cover the whole list
//   3. with the HTML stalled the app still opens from cache in about 2 seconds
//   4. a new service worker keeps the cached bundle, and an /assets/ URL that
//      comes back as HTML is not cached
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../dist');
const PORT = Number(process.env.PORT || 4188);
const BASE = `http://localhost:${PORT}`;
const JAKE = '0a3bcefd-6faf-4bae-b43b-cd4492dd9938';
const t0 = Date.now(); const log = (...a) => console.log(String(Date.now() - t0).padStart(6), ...a);
let failed = 0; const check = (ok, what) => { log(ok ? 'PASS' : 'FAIL', what); if (!ok) failed++; };

// ── static server: dist, with vercel.json's catch-all to index.html ──────────
const knobs = { htmlDelay: 0, swSuffix: '' };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, BASE).pathname;
  let file = path.join(DIST, p);
  const isFile = p !== '/' && fs.existsSync(file) && fs.statSync(file).isFile();
  if (!isFile) file = path.join(DIST, 'index.html');
  let body = fs.readFileSync(file);
  if (p === '/sw.js') body = Buffer.concat([body, Buffer.from(knobs.swSuffix)]);
  const send = () => { res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(body); };
  if (!isFile && knobs.htmlDelay) setTimeout(send, knobs.htmlDelay); else send();
});
await new Promise(r => server.listen(PORT, r));

// ── fake Supabase ────────────────────────────────────────────────────────────
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 86400;
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: JAKE, role: 'authenticated', exp, aud: 'authenticated' })}.sig`;
const session = { access_token: jwt, refresh_token: 'r', expires_in: 86400, expires_at: exp, token_type: 'bearer', user: { id: JAKE, aud: 'authenticated', role: 'authenticated', email: 'jake@example.com' } };
const now = new Date(Date.now() - 3600e3).toISOString();
const N = 300; const UNPAID = 60;
const db = { invoices: [], invoice_items: [], profiles: [{ id: JAKE, display_name: 'Jake', role: 'admin', tier: 'admin' }] };
for (let i = 0; i < N; i++) {
  const id = `INV${2000 + i}`;                       // INV2000 is the oldest, INV2299 the newest
  const day = new Date(Date.UTC(2026, 0, 2) + i * 86400e3).toISOString().slice(0, 10);
  db.invoices.push({ id, type: 'invoice', client_name: `Client ${i}`, date: day, status: i < UNPAID ? 'outstanding' : 'paid', converted_to_id: null, owner_id: JAKE, assigned_tech_id: JAKE, tax: 0, discount: 0, view_token: `tok${i}`, visits: null, updated_at: now, created_at: now, deleted_at: null });
  db.invoice_items.push({ id: `it${i}`, invoice_id: id, name: 'Service call', description: '', qty: 1, price: 100, unit: 'ea', taxable: false, sort_order: 0 });
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
await ctx.addInitScript(s => localStorage.setItem('sb-cwhgcxxszyvevjpbnnkc-auth-token', JSON.stringify(s)), session);
const hold = { bundle: null, fonts: true };
await ctx.route('**/*', async route => {
  const req = route.request(); const url = new URL(req.url());
  if (url.hostname.includes('fonts.googleapis.com') || url.hostname.includes('fonts.gstatic.com')) { if (hold.fonts) return; return route.abort(); }   // hangs while hold.fonts
  if (hold.bundle && /\/assets\/index-.*\.js$/.test(url.pathname)) { await hold.bundle; return route.continue(); }
  if (!url.hostname.includes('supabase.co') && !url.pathname.startsWith('/api/')) return route.continue();
  const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) });
  if (url.pathname.startsWith('/api/')) return json({});
  if (url.pathname.startsWith('/auth/v1/user')) return json(session.user);
  if (url.pathname.startsWith('/auth/v1/')) return json(session);
  if (url.pathname.startsWith('/realtime')) return route.abort();
  if (req.method() !== 'GET') return route.fulfill({ status: 204, body: '' });
  const table = url.pathname.replace('/rest/v1/', '');
  const rows = db[table] || [];
  if ((req.headers()['accept'] || '').includes('vnd.pgrst.object')) return rows[0] ? json(rows[0]) : json({ code: 'PGRST116', message: 'none' }, 406);
  return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` }, body: JSON.stringify(rows) });
});
const page = await ctx.newPage();
page.on('pageerror', e => { log('PAGEERROR', e.message); failed++; });

// ── 1. splash paints with the bundle and the fonts both hanging ──────────────
let release; hold.bundle = new Promise(r => { release = r; });
await page.goto(BASE + '/', { waitUntil: 'commit' });
await page.waitForTimeout(1500);
const early = await page.evaluate(() => ({ text: document.getElementById('root').innerText, painted: performance.getEntriesByType('paint').length > 0 }));
check(early.text.includes('HI GRADE PLUMBING') && early.painted, `splash painted before the bundle ran (text "${early.text.trim()}", painted ${early.painted})`);
release(); hold.bundle = null;

// ── 2. list draws a screenful and grows on scroll ────────────────────────────
// First column of the carousel is the "all" tab.
const allCount = () => page.evaluate(() => {
  const track = [...document.querySelectorAll('div')].find(d => d.style.scrollSnapType);
  return track ? (track.children[0].textContent.match(/INV2\d{3}/g) || []).length : -1;
});
await page.waitForFunction(() => document.body.innerText.includes('INV2299'), null, { timeout: 15000 });
check(await allCount() === 40, `first screenful is 40 cards (got ${await allCount()})`);
const header = await page.evaluate(() => document.body.innerText);
check(header.includes('$6,000.00'), 'Outstanding KPI covers all 60 unpaid, not just the drawn ones');
check(header.includes('$30,000.00'), 'year header sums all 300');
await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
await page.waitForTimeout(600);
check(await allCount() === 80, `scrolling to the bottom adds 40 (got ${await allCount()})`);
for (let i = 0; i < 12 && await allCount() < N; i++) { await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(400); }
check(await allCount() === N, `every card is reachable by scrolling (got ${await allCount()} of ${N})`);
await page.evaluate(() => window.scrollTo(0, 0));
await page.getByPlaceholder('Search invoices, clients, line items').fill('INV2000');
await page.waitForTimeout(500);
check(await allCount() === 1, `search finds the oldest invoice, which was never drawn at launch (got ${await allCount()})`);

// ── 3. stalled HTML: the app still opens, from cache ─────────────────────────
// The worker registers on window load, which a hanging stylesheet holds back,
// so the fonts fail fast from here on.
hold.fonts = false;
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {});
await page.reload({ waitUntil: 'commit' }); await page.waitForFunction(() => document.body.innerText.includes('INV2299'), null, { timeout: 15000 });
const bundleCached = () => page.evaluate(async () => (await (await caches.open('higrade-v2')).keys()).filter(r => /\/assets\/index-.*\.js$/.test(r.url)).length);
check(await bundleCached() === 1, 'bundle is in the cache after a launch under the service worker');
knobs.htmlDelay = 15000;
const t = Date.now();
await page.reload({ waitUntil: 'commit', timeout: 20000 });
await page.waitForFunction(() => document.body.innerText.includes('INV2299'), null, { timeout: 20000 });
const took = Date.now() - t;
check(took < 5000, `with the HTML stalled 15 s the list was up in ${took} ms`);
knobs.htmlDelay = 0;

// ── 4. a new service worker keeps the bundle; HTML is never cached as a bundle
knobs.swSuffix = '\n// next release\n';
await page.reload({ waitUntil: 'commit' }); await page.waitForFunction(() => document.body.innerText.includes('INV2299'), null, { timeout: 15000 });
await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
await page.waitForTimeout(2500);
check(await bundleCached() === 1, 'bundle survived a service worker update');
const poisoned = await page.evaluate(async () => {
  const r = await fetch('/assets/index-gone123.js');
  const hit = await (await caches.open('higrade-v2')).match('/assets/index-gone123.js');
  return { type: r.headers.get('content-type'), cached: !!hit };
});
check(poisoned.type.includes('text/html') && !poisoned.cached, `a missing bundle answered as HTML is not cached (cached ${poisoned.cached})`);

await browser.close(); server.close();
log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
