// api/arrive.js
//
// "Remind me next time I'm in Kailua." Jake's iPhone tells us when he arrives
// somewhere; we do not track him. A Shortcuts automation on his phone ("When I
// arrive at Kailua", run immediately) opens
//
//   /api/arrive?place=kailua&key=<settings.arrive_secret>
//
// and this route sends him, as ONE Telegram message, every reminder waiting for
// that place, then removes them. No reminder waiting means no message at all,
// so driving through a place he has nothing to do in stays silent.
//
// The reminders live in settings.place_reminders, a JSON array of
// { place, text, added }. Lani writes them from the Mac with
// AI-OS/scripts/place_remind.py; nothing in the app's UI reads or writes them.
//
// EDGE ON PURPOSE: the project sits at the 12 nodejs function cap (CLAUDE.md).
//
// A reminder is removed only after Telegram confirms delivery. If the send
// fails it stays, and the next arrival tries again.

import { sendTelegram } from './_lib/telegram.js';

export const config = { runtime: 'edge' };

const SUPABASE_URL_FALLBACK = 'https://cwhgcxxszyvevjpbnnkc.supabase.co';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function supabaseUrl() {
  return (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || SUPABASE_URL_FALLBACK)
    .replace(/\/+$/, '');
}

function serviceKey() {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '';
}

// "Kailua", " kailua ", "Home Depot" -> "kailua", "home-depot". The same rule
// as place_remind.py, so what Lani stores is what the phone asks for.
export function placeSlug(s) {
  return String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function placeName(slug) {
  return String(slug || '').split('-').filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

// Length is not a secret worth hiding here; the compare itself does not stop early.
function sameSecret(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function parseReminders(value) {
  try {
    const list = JSON.parse(value || '[]');
    return Array.isArray(list) ? list.filter((r) => r && r.place && r.text) : [];
  } catch {
    return [];
  }
}

export function arrivalMessage(slug, due) {
  const head = `Reminder from Lani: you're in ${placeName(slug)}.`;
  if (due.length === 1) return `${head}\n${due[0].text}`;
  return `${head}\n${due.map((r) => `- ${r.text}`).join('\n')}`;
}

async function readSettings(url, key) {
  const res = await fetch(
    `${url}/rest/v1/settings?select=key,value&key=in.(arrive_secret,place_reminders)`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } },
  );
  if (!res.ok) throw new Error(`settings read ${res.status}`);
  const out = {};
  for (const r of await res.json()) out[r.key] = r.value;
  return out;
}

async function saveReminders(url, key, list) {
  const res = await fetch(`${url}/rest/v1/settings?key=eq.place_reminders`, {
    method: 'PATCH',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({ value: JSON.stringify(list) }),
  });
  if (!res.ok) throw new Error(`settings write ${res.status}`);
}

export default async function handler(req) {
  // Shortcuts' "Get Contents of URL" sends GET unless told otherwise.
  if (req.method !== 'GET' && req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const { searchParams } = new URL(req.url);
  const slug = placeSlug(searchParams.get('place'));
  const given = searchParams.get('key') || '';

  const url = supabaseUrl();
  const key = serviceKey();
  if (!key) return json({ error: 'Not configured' }, 500);

  let settings;
  try { settings = await readSettings(url, key); }
  catch (e) {
    console.error('[arrive]', e?.message || 'settings read failed');
    return json({ error: 'Unavailable' }, 502);
  }

  if (!sameSecret(given, settings.arrive_secret || '')) return json({ error: 'Unauthorized' }, 401);
  if (!slug) return json({ error: 'Missing place' }, 400);

  const all = parseReminders(settings.place_reminders);
  const due = all.filter((r) => placeSlug(r.place) === slug);
  if (!due.length) return json({ ok: true, place: slug, sent: 0 });

  const result = await sendTelegram(arrivalMessage(slug, due));
  if (!result.sent) return json({ ok: false, place: slug, sent: 0, reason: result.reason }, 502);

  try { await saveReminders(url, key, all.filter((r) => placeSlug(r.place) !== slug)); }
  catch (e) {
    // He got the message; worst case he gets it once more on the next arrival.
    console.error('[arrive]', e?.message || 'settings write failed');
  }
  return json({ ok: true, place: slug, sent: due.length });
}
