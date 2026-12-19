// Ends the automatic Yelp follow-up for a customer who said no (v1.96.3).
//
// The follow-up (AI-OS scripts/yelp_followup.py) nudges any thread where Lisa
// spoke last, two minutes later, then calls. A customer who answered her first
// reply with "found someone else, thanks" got her "no problem", which made
// Lisa the last speaker again, so the nudge and the call were still due.
//
// The yelp_bump op (api/sms-inbound.js) asks here before it drafts a nudge.
// When the customer's own words say no (_lib/said-no.js), the thread is
// stamped followup_stopped_at (migration 135). The follow-up script lists only
// unstamped threads, so there is no nudge and no call, now or later. Lisa still
// answers anything they write: this ends the chasing, not the conversation.
//
// Kept out of yelp-agent.js on purpose: that file is what Lisa says, and this
// only decides whether an automatic message is sent at all.

import { threadSaidNo } from './said-no.js';
import { supabaseUrl } from './sms.js';

function headers(extra = {}) {
  const k = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!k) throw new Error('Supabase key not configured');
  return { 'Content-Type': 'application/json', apikey: k, Authorization: `Bearer ${k}`, ...extra };
}

/**
 * { skip, lead_id } when this thread gets no automatic follow-up, else null.
 * Stamps the thread the first time a no is seen. Throws if the thread cannot
 * be read or stamped; the caller then sends nothing, so it fails quiet.
 */
export async function yelpFollowUpStopped(leadId) {
  const id = String(leadId || '').trim();
  if (!id) return null;
  const table = `${supabaseUrl()}/rest/v1/yelp_threads?lead_id=eq.${encodeURIComponent(id)}`;
  const r = await fetch(`${table}&select=lead_id,messages,followup_stopped_at,followup_stop_reason&limit=1`, { headers: headers() });
  if (!r.ok) throw new Error(`yelp_threads read ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const [thread] = await r.json().catch(() => []);
  if (!thread) return null;
  if (thread.followup_stopped_at) return { skip: thread.followup_stop_reason || 'stopped', lead_id: id };

  const said = threadSaidNo(thread.messages);
  if (!said) return null;
  const w = await fetch(`${table}&followup_stopped_at=is.null`, {
    method: 'PATCH',
    headers: headers({ Prefer: 'return=minimal' }),
    body: JSON.stringify({ followup_stopped_at: new Date().toISOString(), followup_stop_reason: 'customer_declined' }),
  });
  if (!w.ok) throw new Error(`yelp_threads follow-up stop ${w.status}: ${(await w.text()).slice(0, 200)}`);
  return { skip: 'customer_declined', said, lead_id: id };
}
