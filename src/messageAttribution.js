// src/messageAttribution.js — who sent an outbound text, Jake or Lisa.
//
// Its own file because it is pure and both the app and its test need it, and
// importing src/aiAgent.js pulls in the whole browser-only agent.
//
// THE RULE IS THE OPPOSITE OF WHAT IT LOOKS LIKE, and it was coded backwards
// until v1.95.1. Lisa read her own automatic replies as Jake's and told him
// "I saw your reply to him in the thread" about a text she had sent herself
// 22 seconds earlier.
//
// client_messages.related_call_id is overloaded. Every path a HUMAN triggers
// goes out through a route that captures the Twilio response and stores its
// message SID (SM/MM):
//     api/sms-inbound.js, admin branch   Jake typing in the app, and Lani
//     api/on-my-way.js                   Jake taps "On My Way"
//     api/_lib/change-order.js           Jake sends a change order
//     api/_lib/receipt.js                Jake sends a receipt
// Every path LISA drives on her own stores null, or a Vapi call id that is not
// a message SID:
//     api/_lib/sms-agent.js logOutbound  her SMS auto-replies      (null)
//     api/_lib/sms-reply-capture.js                                (null)
//     api/schedule-request.js            web-form follow-up        (null)
//     api/vapi-call-ended.js             after her phone call      (Vapi uuid)
//
// So an SM/MM SID means Jake, and null-or-anything-else means Lisa.
//
// THIS DEPENDS ON LISA'S PATHS NOT RECORDING A SID. If someone later "fixes"
// logOutbound to store its Twilio SID, the signal disappears and attribution
// silently inverts again. test/message-attribution.test.mjs reads those source
// files and fails loudly if that happens, so the breakage cannot be quiet.
// The durable fix is a sent_by column on client_messages; until then, this.

// A Twilio message SID: SM or MM followed by 32 hex characters.
export const TWILIO_SID = /^(SM|MM)[0-9a-f]{32}$/i;

export function sentBy(relatedCallId) {
  return TWILIO_SID.test(String(relatedCallId || '')) ? 'JAKE' : 'LISA';
}

// Label for one client_messages row.
export function whoSent(row) {
  if (!row || row.direction === 'inbound') return 'CUSTOMER';
  return sentBy(row.related_call_id);
}
