// /api/gcal — the app's only route to Google Calendar, and the OAuth callback.
//
// The browser holds no Google token. It sends its Supabase session and this
// route acts with a stored refresh token, which is what stops the hourly
// disconnect and makes one connect cover every browser and the iOS build.
//
// POST  Authorization: Bearer <supabase access token>
//   { op: 'status' }                   → { connected, email, calendarId, missing }
//   { op: 'connect_url' }              → { url } to open Google's consent screen
//   { op: 'list', timeMin, timeMax }   → { items: [...] }
//   { op: 'create', event }            → the created event
//   { op: 'update', id, patch }        → the patched event
//   { op: 'delete', id }               → { ok: true }  (also callable with the webhook secret as Bearer, from the soft-delete trigger)
//   { op: 'tech_email', techId }       → { email }  (admin only; email is not on profiles)
//   { op: 'attendee', id, add, remove } → the patched event; add/remove are emails,
//                                         Google sends the invite / cancellation mail
//   { op: 'disconnect' }               → { ok: true }
//
// GET ?code=...&state=...              → Google's redirect after consent.
//                                        Exchanges the code for a refresh token.
//
// WHY THE CALLBACK LIVES HERE rather than in its own api/gcal-auth.js file:
// the Hobby plan allows 12 Node Serverless Functions per deployment. Edge
// functions do not count, and six of this project's routes are edge, so the
// real count was 11 — two separate files took it to 13 and every deploy failed
// at "Deploying outputs..." with NO error line in the build log. Keep this at
// one file. See the note in CLAUDE.md before adding another Node route.
//
// Only named ops exist on purpose. Forwarding an arbitrary path and method
// would make this a general-purpose proxy into Jake's Google account for any
// signed-in user, including the test plumber account.
//
// Classic (req, res) signature — a Web Response hangs the nodejs runtime, see
// the note at the top of public-invoice.js.

import {
  GOOGLE_SCOPE, calendarFetch, getCredentials, saveCredentials, requireUser,
  isConfigured, clearTokenCache, clientId, clientSecret, redirectUri,
  signState, verifyState, supaUrl,
} from './_lib/gcal.js';
import { syncVisits } from './_lib/visit-sync.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function page(res, status, title, message, ok) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
       background:#0f1b33;color:#fff;font-family:system-ui,-apple-system,sans-serif;padding:24px}
  .card{background:#fff;color:#1a1a1a;border-radius:14px;padding:28px 26px;max-width:380px;text-align:center;
        box-shadow:0 8px 30px rgba(0,0,0,.3)}
  .dot{width:46px;height:46px;border-radius:50%;margin:0 auto 14px;display:flex;align-items:center;
       justify-content:center;font-size:24px;color:#fff;background:${ok ? '#27ae60' : '#cc4444'}}
  h1{font-size:19px;margin:0 0 8px}
  p{font-size:14px;line-height:1.5;color:#555;margin:0}
</style>
<div class="card"><div class="dot">${ok ? '&#10003;' : '!'}</div><h1>${title}</h1><p>${message}</p></div>`);
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

function cal(id) {
  return `/calendars/${encodeURIComponent(id)}/events`;
}

// Every calendar the app lists, write target always included. Falls back to the
// write target alone for a row written before migration 046.
function readCalendars(cred) {
  const ids = Array.isArray(cred?.read_calendar_ids) ? cred.read_calendar_ids.filter(Boolean) : [];
  const write = cred?.calendar_id || 'primary';
  return ids.length ? Array.from(new Set([...ids, write])) : [write];
}

// Try the write calendar first, then the rest of the read set.
//
// Needed because events created by the OLD browser flow live on 'primary'
// while new ones are written to the Work calendar. Patching a legacy job on
// Work returns 404, so a reschedule would fail on exactly the jobs that
// predate this change. Try each calendar until one owns the event.
async function onEventCalendar(cred, id, opts, query = '') {
  const write = cred?.calendar_id || 'primary';
  const candidates = Array.from(new Set([write, ...readCalendars(cred)]));
  let lastNotFound = null;
  for (const calId of candidates) {
    try {
      return await calendarFetch(`${cal(calId)}/${encodeURIComponent(id)}${query}`, opts);
    } catch (e) {
      if (e.status === 404 || e.status === 410) { lastNotFound = e; continue; }
      throw e;
    }
  }
  throw lastNotFound || Object.assign(new Error('Event not found'), { status: 404 });
}

async function isAdminUser(uid) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r = await fetch(`${supaUrl()}/rest/v1/profiles?id=eq.${encodeURIComponent(uid)}&select=role&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const rows = await r.json().catch(() => []);
  return rows?.[0]?.role === 'admin';
}

function missingConfig() {
  const missing = [];
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!clientId()) missing.push('GOOGLE_CLIENT_ID');
  if (!clientSecret()) missing.push('GOOGLE_CLIENT_SECRET');
  return missing;
}

// ─── OAuth callback (GET) ──────────────────────────────────────────────────

async function handleCallback(req, res, url) {
  const error = url.searchParams.get('error');
  if (error) {
    return page(res, 400, 'Not connected',
      error === 'access_denied'
        ? 'Consent was cancelled. Close this and tap Connect again when ready.'
        : `Google returned: ${error}`,
      false);
  }

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code) return page(res, 400, 'Not connected', 'Google did not return an authorization code.', false);
  if (!verifyState(state)) {
    return page(res, 403, 'Not connected',
      'That connect link was not valid or has expired. Open the app and tap Connect again.', false);
  }

  try {
    const body = new URLSearchParams({
      code,
      client_id: clientId(),
      client_secret: clientSecret(),
      redirect_uri: redirectUri(req),
      grant_type: 'authorization_code',
    });
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const tok = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok) {
      console.error('[gcal] code exchange failed:', tokenRes.status, tok);
      return page(res, 502, 'Not connected', tok.error_description || tok.error || 'Token exchange failed.', false);
    }

    if (!tok.refresh_token) {
      // With prompt=consent this should not happen. If it does, the grant is
      // useless: storing it would look connected and then disconnect in an
      // hour, which is exactly the bug being fixed. Refuse it instead.
      console.error('[gcal] no refresh_token in response', Object.keys(tok));
      return page(res, 502, 'Not connected',
        'Google did not return a refresh token. Remove this app at myaccount.google.com/permissions, then tap Connect again.',
        false);
    }

    // Whose account did we just connect? Handy when the wrong Google account
    // is signed in, which is otherwise invisible until events land nowhere.
    let email = null;
    try {
      const who = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tok.access_token}` },
      });
      if (who.ok) email = (await who.json())?.email || null;
    } catch { /* not fatal */ }

    const expires = Date.now() + (tok.expires_in || 3600) * 1000;
    await saveCredentials({
      refresh_token: tok.refresh_token,
      access_token: tok.access_token || null,
      access_token_expires_at: new Date(expires).toISOString(),
      scope: tok.scope || GOOGLE_SCOPE,
      google_email: email,
      connected_at: new Date().toISOString(),
    });
    clearTokenCache();

    return page(res, 200, 'Calendar connected',
      `${email ? email + ' is' : 'Your Google account is'} linked. This stays connected — you can close this window and go back to the app.`,
      true);
  } catch (e) {
    console.error('[gcal] callback error:', e);
    return page(res, 500, 'Not connected', e.message || String(e), false);
  }
}

async function isWebhookSecret(provided) {
  let expected = process.env.SMS_WEBHOOK_SECRET;
  if (!expected) {
    const r = await fetch(`${process.env.SUPABASE_URL}/rest/v1/settings?key=eq.sms_webhook_secret&select=value&limit=1`, {
      headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` },
    });
    expected = r.ok ? (await r.json())?.[0]?.value : null;
  }
  if (!expected || expected.length !== provided.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  return diff === 0;
}

// ─── Handler ───────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const url = new URL(req.url, `${proto}://${host}`);

  // Google's redirect lands here. It is a plain browser navigation with no
  // Authorization header, which is why it is authenticated by the signed
  // state parameter instead.
  if (req.method === 'GET') {
    if (url.searchParams.has('code') || url.searchParams.has('error')) {
      return handleCallback(req, res, url);
    }
    return json(res, 405, { error: 'method_not_allowed' });
  }

  if (req.method !== 'POST') return json(res, 405, { error: 'method_not_allowed' });

  const body = await readBody(req);
  const op = body?.op;

  // The database calls this with the webhook secret instead of a user session,
  // for exactly two things: deleting an event when a document is soft-deleted
  // (migration 099) and syncing a job's visits when any writer saves them
  // (migration 134). Every other op still needs a signed-in user.
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const serverCall = (op === 'delete' || op === 'sync_visits') && bearer && await isWebhookSecret(bearer);
  // `let` outside the block: this was `const user` inside it from 2026-10-28,
  // which left connect_url and attendee throwing "user is not defined".
  let user = null;
  if (!serverCall) {
    user = await requireUser(req);
    if (!user) return json(res, 401, { error: 'unauthorized' });
  }

  try {
    // status, connect_url and disconnect must work with no grant stored, so
    // they run before anything that would try to mint an access token.
    if (op === 'status') {
      // Self-diagnosing on purpose. These are set in the Vercel dashboard,
      // where a typo is invisible from the code, and a missing one would
      // otherwise surface as a generic 500 that looks like "Google is down".
      const missing = missingConfig();
      if (missing.length) return json(res, 200, { configured: false, connected: false, missing });
      if (op === 'tech_email') {
      // Email lives only in auth.users (profiles is world-readable, so it is
      // deliberately not there). Admin only, or this lists anyone's address.
      if (!(await isAdminUser(user.id))) return json(res, 403, { error: 'admin_only' });
      if (!body.techId) return json(res, 400, { error: 'techId is required' });
      const r = await fetch(`${supaUrl()}/auth/v1/admin/users/${encodeURIComponent(body.techId)}`, {
        headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` },
      });
      const u = await r.json().catch(() => ({}));
      return json(res, 200, { email: r.ok ? (u.email || null) : null });
    }

    const cred = await getCredentials();
      return json(res, 200, {
        configured: isConfigured(),
        connected: Boolean(cred?.refresh_token),
        email: cred?.google_email || null,
        calendarId: cred?.calendar_id || 'primary',
        readCalendarIds: readCalendars(cred),
        connectedAt: cred?.connected_at || null,
        missing: [],
      });
    }

    if (op === 'connect_url') {
      const missing = missingConfig();
      if (missing.length) {
        return json(res, 500, { error: 'not_configured', detail: `Missing in Vercel: ${missing.join(', ')}` });
      }
      const params = new URLSearchParams({
        client_id: clientId(),
        redirect_uri: redirectUri(req),
        response_type: 'code',
        scope: GOOGLE_SCOPE,
        // access_type=offline is what makes Google issue a refresh token at
        // all. Without it this is the old one-hour flow with extra steps.
        access_type: 'offline',
        // Google only returns a refresh token on the FIRST consent for a given
        // client/account pair. Reconnecting after a revoke would otherwise
        // hand back an access token with no refresh token and silently
        // reintroduce the hourly disconnect, so force consent every time.
        prompt: 'consent',
        include_granted_scopes: 'true',
        state: signState(user.id),
      });
      return json(res, 200, { url: `https://accounts.google.com/o/oauth2/v2/auth?${params}` });
    }

    if (op === 'disconnect') {
      await saveCredentials({
        refresh_token: null, access_token: null, access_token_expires_at: null,
        google_email: null, connected_at: null,
      });
      clearTokenCache();
      return json(res, 200, { ok: true });
    }

    const cred = await getCredentials();
    if (!cred?.refresh_token) return json(res, 409, { error: 'not_connected' });
    const calendarId = cred.calendar_id || 'primary';

    if (op === 'list') {
      const { timeMin, timeMax } = body;
      if (!timeMin || !timeMax) return json(res, 400, { error: 'timeMin and timeMax are required' });
      const p = new URLSearchParams({
        timeMin: new Date(timeMin).toISOString(),
        timeMax: new Date(timeMax).toISOString(),
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '250',
      });
      // allSettled, not all: one unreadable calendar (renamed, unshared, a
      // stale id in read_calendar_ids) must not blank the whole Calendar tab.
      // Failures come back as warnings so a misconfigured id is debuggable
      // instead of silently showing fewer events.
      const ids = readCalendars(cred);
      const results = await Promise.allSettled(
        ids.map(calId => calendarFetch(`${cal(calId)}?${p}`))
      );
      const items = [];
      const warnings = [];
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') {
          // Tag the source so a caller can tell a work job from a personal
          // event without re-querying.
          for (const ev of r.value?.items || []) items.push({ ...ev, _calendarId: ids[i] });
        } else {
          warnings.push({ calendarId: ids[i], error: r.reason?.message || String(r.reason) });
          console.warn('[gcal] list failed for', ids[i], r.reason?.message);
        }
      });
      // orderBy=startTime sorts within a calendar, not across the merge.
      items.sort((a, b) =>
        String(a.start?.dateTime || a.start?.date || '').localeCompare(
        String(b.start?.dateTime || b.start?.date || '')));
      return json(res, 200, { items, warnings });
    }

    if (op === 'create') {
      if (!body.event) return json(res, 400, { error: 'event is required' });
      const created = await calendarFetch(cal(calendarId), {
        method: 'POST', body: JSON.stringify(body.event),
      });
      return json(res, 200, created);
    }

    if (op === 'update') {
      if (!body.id || !body.patch) return json(res, 400, { error: 'id and patch are required' });
      // PATCH, not PUT. Events created by the receptionist's Apps Script carry
      // the lead notes and the job address; a full replace would drop them and
      // leave the customer's details nowhere.
      const updated = await onEventCalendar(cred, body.id, {
        method: 'PATCH', body: JSON.stringify(body.patch),
      });
      return json(res, 200, updated);
    }

    if (op === 'attendee') {
      if (!body.id) return json(res, 400, { error: 'id is required' });
      if (!(await isAdminUser(user.id))) return json(res, 403, { error: 'admin_only' });
      const lc = e => String(e || '').trim().toLowerCase();
      const add = lc(body.add), remove = lc(body.remove);
      // PATCH replaces the whole attendees array, so read it first and send
      // back everyone already on the event, not just the apprentice.
      const ev = await onEventCalendar(cred, body.id, { method: 'GET' });
      let list = Array.isArray(ev?.attendees) ? ev.attendees : [];
      if (remove) list = list.filter(a => lc(a.email) !== remove);
      if (add && !list.some(a => lc(a.email) === add)) list.push({ email: add });
      // sendUpdates=all is what makes Google email the invite (and the
      // cancellation to a removed attendee).
      const updated = await onEventCalendar(cred, body.id, {
        method: 'PATCH', body: JSON.stringify({ attendees: list }),
      }, '?sendUpdates=all');
      return json(res, 200, updated);
    }

    // Puts a job's visits on Google the moment they are saved, whoever saved
    // them. See api/_lib/visit-sync.js.
    if (op === 'sync_visits') {
      if (!body.id) return json(res, 400, { error: 'id is required' });
      const result = await syncVisits(String(body.id), {
        google: {
          list: async (timeMin, timeMax) => {
            const p = new URLSearchParams({ timeMin, timeMax, singleEvents: 'true', maxResults: '250' });
            const lists = await Promise.allSettled(readCalendars(cred).map((c) => calendarFetch(`${cal(c)}?${p}`)));
            return lists.flatMap((r) => (r.status === 'fulfilled' ? r.value?.items || [] : []));
          },
          create: (event) => calendarFetch(cal(calendarId), { method: 'POST', body: JSON.stringify(event) }),
          patch: (id, patch) => onEventCalendar(cred, id, { method: 'PATCH', body: JSON.stringify(patch) }),
          remove: (id) => onEventCalendar(cred, id, { method: 'DELETE' }),
        },
        log: (m) => console.warn(`[sync_visits] ${body.id} ${m}`),
      });
      console.log(`[sync_visits] ${body.id} ${JSON.stringify(result).slice(0, 300)}`);
      return json(res, 200, result);
    }

    if (op === 'delete') {
      if (!body.id) return json(res, 400, { error: 'id is required' });
      try {
        await onEventCalendar(cred, body.id, { method: 'DELETE' });
      } catch (e) {
        // Already gone (deleted in Google's UI) is the outcome the caller
        // wanted. Anything else is a real failure.
        if (e.status !== 404 && e.status !== 410) throw e;
      }
      return json(res, 200, { ok: true });
    }

    return json(res, 400, { error: 'unknown_op', op: op || null });
  } catch (e) {
    if (e.code === 'not_connected') return json(res, 409, { error: 'not_connected' });
    // The grant died — revoked in the Google account, secret rotated, or the
    // consent screen was left in Testing and Google expired the refresh token
    // after 7 days. The app shows a Reconnect prompt for this specific code.
    if (e.code === 'reconnect_required') return json(res, 409, { error: 'reconnect_required' });
    console.error('[gcal] error:', e);
    return json(res, e.status && e.status < 500 ? e.status : 500, { error: e.message || String(e) });
  }
}
