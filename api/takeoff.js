// /api/takeoff — the takeoff agent's one route. Admin session only.
//
// Edge runtime on purpose: the project sits at the Hobby plan's 12 Node
// function cap (see CLAUDE.md), and a plan read takes far longer than the 10
// seconds a Node function gets there. Plain fetch, no node builtins.
//
// POST { op: 'costs' }
//   -> { ok, costs: { [item_no]: last Ferguson cost }, settings: { rate, markup, ... } }
//   Jake's costs stay server-side until an admin asks: `ferguson_order_history`
//   has RLS on with no policies, so only the service role reads it.
// POST { op: 'read', notes, files: [{ path, name }], images: [{ path }], current? }
//   -> { ok, job } | { ok: false, error }
//   `path` is an object in the private `takeoff-plans` bucket. The route signs
//   a short link and the model fetches the file itself, so a 40 MB plan set
//   never passes through this function's request body. A space is written
//   every 4 seconds until the model answers (leading whitespace is legal
//   JSON), the same heartbeat as /api/ai.

export const config = { runtime: 'edge' };

import { readPlans } from './_lib/takeoff-agent.js';
import { catalogItemNumbers } from './_lib/takeoff-data.js';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://cwhgcxxszyvevjpbnnkc.supabase.co';
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const BUCKET = 'takeoff-plans';
const PATH_RE = /^[A-Za-z0-9][A-Za-z0-9/_.-]{3,200}$/;
const MAX_FILES = 6;
const MAX_IMAGES = 12;

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const service = () => ({ apikey: SERVICE, Authorization: `Bearer ${SERVICE}` });

async function isAdmin(token) {
  if (!token || !SERVICE) return false;
  try {
    const ur = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY || SERVICE, Authorization: `Bearer ${token}` } });
    if (!ur.ok) return false;
    const user = await ur.json().catch(() => null);
    if (!user?.id) return false;
    // profiles.role, not tier: role is what is_admin() and every policy use.
    const pr = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role&limit=1`, { headers: service() });
    if (!pr.ok) return false;
    const rows = await pr.json().catch(() => []);
    return rows?.[0]?.role === 'admin';
  } catch { return false; }
}

async function costsAndSettings() {
  const items = catalogItemNumbers();
  const list = items.map((i) => `"${i}"`).join(',');
  const [cr, sr] = await Promise.all([
    fetch(`${SUPABASE_URL}/rest/v1/ferguson_order_history?select=item_number,unit_price,order_date&item_number=in.(${encodeURIComponent(list)})&order=order_date.desc&limit=5000`, { headers: service() }),
    fetch(`${SUPABASE_URL}/rest/v1/settings?key=like.pricebook_*&select=key,value`, { headers: service() }),
  ]);
  const costs = {};
  // Newest first and first one wins, so if PostgREST caps the rows it is the
  // old purchases that fall off, never the current price.
  for (const r of cr.ok ? await cr.json().catch(() => []) : []) if (Number(r.unit_price) > 0 && !(r.item_number in costs)) costs[r.item_number] = Number(r.unit_price);
  const settings = {};
  for (const r of sr.ok ? await sr.json().catch(() => []) : []) {
    const v = Number(r.value);
    if (Number.isFinite(v) && v > 0) settings[r.key.replace('pricebook_', '')] = v;
  }
  return { costs, settings, costs_ok: cr.ok };
}

async function signed(path) {
  if (!PATH_RE.test(path) || path.includes('..')) return null;
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST', headers: { ...service(), 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 900 }),
  });
  if (!r.ok) return null;
  const d = await r.json().catch(() => null);
  const rel = d?.signedURL || d?.signedUrl;
  return rel ? `${SUPABASE_URL}/storage/v1${rel}` : null;
}

export default async function handler(req) {
  if (req.method !== 'POST') return json(405, { ok: false, error: 'method_not_allowed' });
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await isAdmin(token))) return json(401, { ok: false, error: 'unauthorized' });
  let body;
  try { body = await req.json(); } catch { return json(400, { ok: false, error: 'bad_request' }); }

  if (body?.op === 'costs') return json(200, { ok: true, ...(await costsAndSettings()) });

  if (body?.op !== 'read') return json(400, { ok: false, error: 'unknown_op' });
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return json(500, { ok: false, error: 'API key not configured' });
  const filesIn = Array.isArray(body.files) ? body.files.slice(0, MAX_FILES) : [];
  const imagesIn = Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : [];
  const notes = String(body.notes || '').slice(0, 20000);
  if (!filesIn.length && !imagesIn.length && !notes.trim()) return json(400, { ok: false, error: 'Add plans, photos or scope notes first.' });

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const beat = setInterval(() => { try { controller.enqueue(enc.encode(' ')); } catch {} }, 4000);
      let out;
      try {
        const files = []; const images = [];
        for (const f of filesIn) { const url = await signed(String(f?.path || '')); if (url) files.push({ url, name: String(f?.name || 'Plans').slice(0, 120) }); }
        for (const im of imagesIn) { const url = await signed(String(im?.path || '')); if (url) images.push({ url }); }
        if (files.length + images.length < filesIn.length + imagesIn.length) out = { ok: false, error: 'One of the files could not be opened. Upload it again.' };
        else {
          const current = body.current && typeof body.current === 'object' ? body.current : null;
          const r = await readPlans(apiKey, { notes, files, images, current });
          out = r.ok ? { ok: true, job: r.job } : { ok: false, error: r.error };
        }
      } catch (err) {
        out = { ok: false, error: err?.message || String(err) };
      }
      clearInterval(beat);
      controller.enqueue(enc.encode(JSON.stringify(out)));
      controller.close();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
