// APNs push from an edge route.
//
// Why this exists alongside api/_lib/notify.js, which already sends pushes:
// notify.js signs its APNs token with `node:crypto` and uses `Buffer`, so it
// only loads in the nodejs runtime. This project is pinned at the Vercel Hobby
// ceiling of 12 nodejs serverless functions, so a new push caller cannot be a
// node route — adding a thirteenth makes every deploy fail at "Deploying
// outputs" with no error line in the build log. Edge routes do not count
// against that cap, hence this module.
//
// Same APNs behaviour as notify.js: same env vars, same host selection, same
// payload shape, same dead-token pruning. The only difference is the signer.
// If you change one, change the other.
//
// The signing is actually simpler here. Apple wants the ES256 signature as a
// raw r||s pair, and Node's createSign emits ASN.1 DER, which notify.js has to
// unpack by hand in derToJose(). WebCrypto's ECDSA sign already returns r||s,
// so the conversion step disappears.

const APNS_BUNDLE_FALLBACK = 'com.higradeplumbing.invoicing';
const SUPABASE_URL_FALLBACK = 'https://cwhgcxxszyvevjpbnnkc.supabase.co';

let cachedJwt = null;
let cachedJwtExp = 0;
let cachedKey = null;

function b64url(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (const b of arr) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlText(str) {
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// A .p8 from Apple is PEM-wrapped PKCS8. Strip the armour and decode to raw
// DER so WebCrypto can import it. The literal "\n" case matters: an env var
// pasted through a dashboard often arrives with escaped newlines rather than
// real ones, which would otherwise leave stray characters in the base64.
function pemToDer(pem) {
  const body = String(pem)
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function signingKey(p8) {
  if (cachedKey) return cachedKey;
  cachedKey = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(p8),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  return cachedKey;
}

// Returns a bearer token for APNs, or null when the env is not configured (in
// which case pushes are skipped rather than failed, matching notify.js).
export async function buildApnsJwt() {
  const now = Math.floor(Date.now() / 1000);
  // Apple allows a token to live an hour; re-use ours for about fifty minutes.
  if (cachedJwt && now < cachedJwtExp - 600) return cachedJwt;

  const keyId = process.env.APNS_KEY_ID;
  const teamId = process.env.APNS_TEAM_ID;
  const p8 = process.env.APNS_KEY_P8;
  if (!keyId || !teamId || !p8) return null;

  const header = b64urlText(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const payload = b64urlText(JSON.stringify({ iss: teamId, iat: now }));
  const input = `${header}.${payload}`;

  const key = await signingKey(p8);
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: { name: 'SHA-256' } },
    key,
    new TextEncoder().encode(input),
  );

  cachedJwt = `${input}.${b64url(sig)}`;
  cachedJwtExp = now + 3600;
  return cachedJwt;
}

function supabaseUrl() {
  return process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || SUPABASE_URL_FALLBACK;
}

function serviceHeaders() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

async function sendOne({ token, title, body, data }) {
  const jwt = await buildApnsJwt();
  if (!jwt) return { ok: false, skip: true, reason: 'APNS env not configured' };

  const env = (process.env.APNS_ENV || 'production').toLowerCase();
  const host = env === 'sandbox'
    ? 'https://api.sandbox.push.apple.com'
    : 'https://api.push.apple.com';
  const bundleId = process.env.APNS_BUNDLE_ID || APNS_BUNDLE_FALLBACK;

  try {
    const res = await fetch(`${host}/3/device/${token}`, {
      method: 'POST',
      headers: {
        authorization: `bearer ${jwt}`,
        'apns-topic': bundleId,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        aps: { alert: { title, body }, sound: 'default', 'content-available': 1, 'mutable-content': 1 },
        ...data,
      }),
    });
    if (res.status === 200) return { ok: true };
    return { ok: false, status: res.status, error: await res.text() };
  } catch (e) {
    return { ok: false, error: e?.message || String(e) };
  }
}

async function listIosTokens() {
  try {
    const res = await fetch(
      `${supabaseUrl()}/rest/v1/device_tokens?select=token,platform&platform=eq.ios`,
      { headers: serviceHeaders() },
    );
    if (!res.ok) {
      console.error('[push-edge] listIosTokens failed:', res.status, await res.text());
      return [];
    }
    return await res.json();
  } catch (e) {
    console.error('[push-edge] listIosTokens error:', e);
    return [];
  }
}

async function pruneToken(token) {
  try {
    await fetch(
      `${supabaseUrl()}/rest/v1/device_tokens?token=eq.${encodeURIComponent(token)}`,
      { method: 'DELETE', headers: serviceHeaders() },
    );
  } catch (e) {
    console.error('[push-edge] pruneToken error:', e);
  }
}

export async function pushToAllDevices({ title, body, data }) {
  const tokens = await listIosTokens();
  if (!tokens.length) return { sent: 0, skipped: 0, total: 0 };

  const results = await Promise.all(tokens.map(t => sendOne({ token: t.token, title, body, data })));
  let sent = 0, skipped = 0;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.ok) { sent++; continue; }
    if (r.skip) { skipped++; continue; }
    // 410 Gone or BadDeviceToken: the install is gone, stop retrying it.
    if (r.status === 410 || /BadDeviceToken|Unregistered/.test(r.error || '')) {
      await pruneToken(tokens[i].token);
    } else {
      console.warn('[push-edge] push failed:', r.status, r.error);
    }
  }
  return { sent, skipped, total: tokens.length };
}
