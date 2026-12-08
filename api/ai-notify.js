// POST /api/ai-notify
//
// Tells Jake a Lisa turn landed while he was not looking at the app. The chat
// loop runs in the browser (see src/aiAgent.js), so the only thing that knows
// a turn finished is the client; when the app is in the background with a turn
// still running there is nothing on the server to notice and nothing to poll.
// So the client calls this the moment it finishes, and this sends the push.
//
// Edge runtime on purpose. The project sits exactly at the Vercel Hobby cap of
// 12 nodejs functions, and a thirteenth breaks every deploy at "Deploying
// outputs" with no error line. Edge routes are not counted.
//
// TRANSPORT IS TELEGRAM, NOT APNs. This shipped in v1.94.0 calling
// api/_lib/push-edge.js, which was wasted work: APNs has never functioned in
// this app and cannot without the paid Apple Developer Program, and Jake opens
// the app from the home-screen PWA rather than a native install, so a device
// push would not reach him anyway. Telegram costs nothing, already reaches his
// lock screen, and is not tied to one device, so it also works from the desktop
// browser. See api/_lib/telegram.js and the push warning in CLAUDE.md.
//
// AUTH: this needs a real signed-in Supabase user, verified against GoTrue on
// every call. Unlike /api/ai next door, it is not open. An unauthenticated
// push endpoint is a way to put arbitrary text on the owner's lock screen, so
// the caller proves who they are and the title is fixed server-side. Only a
// short preview of Lisa's own reply is accepted from the client, capped and
// stripped of newlines.

import { sendTelegram } from './_lib/telegram.js';

export const config = { runtime: 'edge' };

const SUPABASE_URL_FALLBACK = 'https://cwhgcxxszyvevjpbnnkc.supabase.co';
const PREVIEW_MAX = 180;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}

function supabaseUrl() {
  return process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || SUPABASE_URL_FALLBACK;
}

// Verify the caller's Supabase access token. Returns the user id, or null.
// The apikey header just has to be a valid project key; the identity comes
// from the bearer token.
async function verifyUser(authHeader) {
  const token = /^Bearer\s+(.+)$/i.exec(authHeader || '')?.[1];
  if (!token) return null;
  const apikey = process.env.SUPABASE_ANON_KEY
    || process.env.VITE_SUPABASE_ANON_KEY
    || process.env.SUPABASE_SERVICE_ROLE_KEY
    || process.env.SUPABASE_SERVICE_KEY;
  if (!apikey) return null;
  try {
    const res = await fetch(`${supabaseUrl()}/auth/v1/user`, {
      headers: { apikey, Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const user = await res.json();
    return user?.id || null;
  } catch {
    return null;
  }
}

function cleanPreview(s) {
  const flat = String(s || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > PREVIEW_MAX ? flat.slice(0, PREVIEW_MAX - 3) + '...' : flat;
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const userId = await verifyUser(req.headers.get('authorization'));
  if (!userId) return json({ error: 'Unauthorized' }, 401);

  let body;
  try { body = await req.json(); }
  catch { return json({ error: 'Bad request body' }, 400); }

  const kind = body?.kind === 'stalled' ? 'stalled' : 'done';
  const preview = cleanPreview(body?.preview);

  // Titles are fixed here, never taken from the request.
  const title = kind === 'stalled' ? 'Lisa needs you' : 'Lisa finished';
  const fallback = kind === 'stalled'
    ? 'A task stopped part-way. Open the app to pick it up.'
    : 'Your answer is ready in the app.';

  // One message, not a title and a body as two notifications.
  const result = await sendTelegram(`${title}\n${preview || fallback}`);

  // A send that did not go out is not an error worth surfacing in the chat; the
  // client fires this and forgets. It is logged inside sendTelegram either way.
  return json({ ok: true, ...result });
}
