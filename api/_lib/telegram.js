// api/_lib/telegram.js
//
// The one place in the Vercel app that knows how to reach Jake on Telegram.
// Mirrors AI-OS/scripts/notify.sh, which is the same single-door idea on the
// Mac side.
//
// WHY THIS EXISTS: APNs push has never worked in this app and cannot without
// enrolling in the paid Apple Developer Program (see the push warning in
// CLAUDE.md). Telegram is the free transport that already reaches his phone's
// lock screen, and unlike APNs it is not tied to one device or one app install,
// so it works from the PWA, the desktop browser and any server route.
//
// NO NODE BUILTINS ON PURPOSE. Edge routes have to be able to import this, and
// `api/_lib/notify.js` became node-only by reaching for `node:crypto`. Plain
// `fetch` works in both runtimes; keep it that way.
//
// THREE THINGS THAT ARE EASY TO GET WRONG, all of them learned the hard way:
//
//   1. Telegram answers a bad token or a wrong chat id with HTTP 400 and a body
//      of {"ok":false,...}. `res.ok` is FALSE there, but a 200 can also carry
//      {"ok":false}, so the status alone is not the answer. We parse the body
//      and require ok === true. notify.sh carries the same warning, because
//      curl's exit code reported those failures as success.
//   2. The send URL contains the bot token. Never log the URL, never include it
//      in an error message, never let it reach a Vercel log line.
//   3. Telegram rejects a message over 4096 characters outright, so a long body
//      does not arrive truncated, it does not arrive at all. We truncate first.

const API = 'https://api.telegram.org';
const MAX_TEXT = 4096;
const TRUNC_NOTE = '\n[truncated]';

// Last-resort chat id. Already hardcoded the same way in stripe-webhook.js,
// convert-estimate.js and lead-estimate.js, so it is not a new secret; it is
// Jake's own chat with JakesAIOSbot.
const FALLBACK_CHAT = '6234704324';

function supabaseUrl() {
  return (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  ).replace(/\/+$/, '');
}

function serviceKey() {
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    ''
  );
}

// Resolved once per warm instance. The Vercel env vars win when present; the
// settings table is the fallback so the rail works without a dashboard change,
// and so it can be verified from a laptop (the dashboard cannot).
let cached = null;

async function settingsLookup() {
  const url = supabaseUrl();
  const key = serviceKey();
  if (!url || !key) return {};
  try {
    const res = await fetch(
      `${url}/rest/v1/settings?select=key,value&key=in.(telegram_bot_token,telegram_chat_id)`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } },
    );
    if (!res.ok) return {};
    const rows = await res.json();
    const out = {};
    for (const r of Array.isArray(rows) ? rows : []) out[r.key] = r.value;
    return out;
  } catch {
    return {};
  }
}

async function credentials() {
  if (cached) return cached;
  let token = process.env.TELEGRAM_TOKEN || '';
  let chat = process.env.TELEGRAM_CHAT_ID || '';
  if (!token || !chat) {
    const s = await settingsLookup();
    token = token || s.telegram_bot_token || '';
    chat = chat || s.telegram_chat_id || FALLBACK_CHAT;
  }
  cached = { token, chat };
  return cached;
}

function clamp(text) {
  const t = String(text ?? '');
  if (t.length <= MAX_TEXT) return t;
  return t.slice(0, MAX_TEXT - TRUNC_NOTE.length) + TRUNC_NOTE;
}

// Send one message. Never throws: a notification failing must not take down the
// payment handler or chat turn that triggered it. Returns {sent, reason?}.
//
// silent: true delivers with no sound or buzz, for something that can wait until
// he next picks up the phone. Same idea as NOTIFY_SILENT in notify.sh.
export async function sendTelegram(text, { silent = false } = {}) {
  const body = clamp(text);
  if (!body.trim()) return { sent: false, reason: 'empty message' };

  const { token, chat } = await credentials();
  if (!token) {
    console.warn('[telegram] no bot token in env or settings; message skipped');
    return { sent: false, reason: 'no token' };
  }
  if (!chat) {
    console.warn('[telegram] no chat id; message skipped');
    return { sent: false, reason: 'no chat id' };
  }

  try {
    const res = await fetch(`${API}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chat,
        text: body,
        disable_web_page_preview: true,
        ...(silent ? { disable_notification: true } : {}),
      }),
    });

    // Parse the body. A 400 and a 200 can both carry {"ok":false}, and the
    // status on its own has told us the wrong thing before.
    let payload = null;
    try {
      payload = await res.json();
    } catch {
      /* fall through to the shape check below */
    }

    if (payload && payload.ok === true) return { sent: true };

    // Deliberately logs the status and Telegram's own description only. The
    // request URL holds the bot token and must never be logged.
    const why = (payload && (payload.description || payload.error_code)) || `HTTP ${res.status}`;
    console.error('[telegram] message did NOT send:', why);
    return { sent: false, reason: String(why) };
  } catch (e) {
    console.error('[telegram] send threw:', e?.message || 'unknown error');
    return { sent: false, reason: e?.message || 'fetch failed' };
  }
}

// Test-only: drop the warm credential cache so a test can change the env.
export function _resetTelegramCache() {
  cached = null;
}
