// api/_lib/calendar-event.js — what a job looks like on Google Calendar.
//
// Shared by the app (App.jsx: the schedule modal, the reconciliation sweep) and
// the server (api/_lib/visit-sync.js, which pushes visits the moment any writer
// saves one). Until v1.96.0 these lived only in App.jsx, so a visit booked from
// Telegram, a script or the Manager reached Google only when someone next opened
// the app. Pure functions, no imports: it has to load in the browser and in a
// Vercel function alike.

export const TZ = 'Pacific/Honolulu';
export const DEFAULT_JOB_MINUTES = 90;

// "2026-12-10T11:00" (Hawaii wall clock) plus `addMinutes`, as an instant with
// Hawaii's fixed -10:00 offset. Hawaii has no daylight saving, so the offset
// never changes. This used to be new Date(`${start}:00`).toISOString(), which
// reads the time in WHATEVER zone the device is in: right on a phone in
// Honolulu, ten hours off on a Vercel function in UTC, and three off on Jake's
// phone in Reno.
export function hawaiiIso(start, addMinutes = 0) {
  const m = String(start || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) throw new Error(`Not a Hawaii wall-clock time: "${start}"`);
  // Do the arithmetic on a UTC clock that reads the Hawaii wall time, then
  // label the result -10:00. No zone ever enters the sum.
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + addMinutes * 60000);
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:00-10:00`;
}

// ─── Job kinds ─────────────────────────────────────────────────────────────
// One colour system for the app and for Google. Google only accepts ids from
// its own fixed palette on an event, so each hex here is the colour Google
// actually draws for that id. Change one side without the other and the key on
// the Calendar tab starts lying about what the blocks mean.
export const JOB_KINDS = {
  job:       { label: "Job",       colorId: "7",  hex: "#039BE5" }, // Peacock
  estimate:  { label: "Estimate",  colorId: "6",  hex: "#F4511E" }, // Tangerine
  emergency: { label: "Emergency", colorId: "11", hex: "#D50000" }, // Tomato
};

// A visit's kind, falling back to the document type. Estimates colour as
// estimates and invoices as jobs with nobody setting anything, so every visit
// already on file has a kind without a migration or a backfill. `visits` is a
// jsonb column, so the override this reads costs no schema change either.
export const visitKind = (invoice, v) =>
  (v?.kind && JOB_KINDS[v.kind]) ? v.kind
    : (invoice?.type === "estimate" ? "estimate" : "job");

// The whole job site on one line. This used to be job_address.line1 alone,
// which dropped the unit, the city and the zip — enough to send the Location
// field's directions to the right street number on the wrong block.
export const calFullAddress = (a) =>
  [a?.line1, a?.line2, a?.line3].map(s => String(s || "").trim()).filter(Boolean).join(", ");

// What the work is, for the front of the title. The visit label wins, then the
// first line item, so a title is never just a name and a document number.
const CAL_WHAT_MAX = 30;
export function calJobWhat(invoice, v) {
  const raw = ((v?.label || "").split("\n")[0].trim())
    || ((invoice?.items?.[0]?.name || "").trim())
    || "Plumbing";
  // Item names carry their spec after a dash ("Water Heater Replacement –
  // Electric 40gal"). Cut there first, then hard cap whatever is left.
  const cut = raw.split(/\s[–—-]\s/)[0].trim() || raw;
  return cut.length > CAL_WHAT_MAX ? cut.slice(0, CAL_WHAT_MAX - 1).trimEnd() + "…" : cut;
}


// ─── Calendar event body ────────────────────────────────────────────────────
// Built exactly the way the server does it, so an appointment looks the same
// whoever booked it. push_invoice_to_calendar() is the server-side twin;
// migration 051 moves it to this same shape.
//
//   Title        Water Heater · Mike Johnson · EST0807
//   Location     the full job site, so tapping it gives real directions
//   Description  contact block, the scope as line-item names, the visit label,
//                the private notes, then the document number
//
// The job site is deliberately NOT in the title. Google puts it in the Location
// field, where it is tappable, and a second copy would only eat the characters
// the work description needs.
//
// Module level on purpose. The schedule modal, the calendar reconciliation, the
// follow-up modal and the assistant all create events, and when they each built
// their own body the calendar read differently depending on which one ran.
const CAL_SCOPE_MAX = 6;
export function buildCalendarEvent(invoice, v, fallbackMinutes) {
  const startIso = hawaiiIso(v.start, 0);
  const endIso = hawaiiIso(v.start, Number(v.minutes) || fallbackMinutes || DEFAULT_JOB_MINUTES);

  const client = (invoice.client || "").trim();
  const label = (v.label || "").trim();
  const loc = calFullAddress(invoice.jobAddress);
  const phone = (invoice.clientInfo?.phone || "").trim();
  const notes = (invoice.internalNotes || "").trim();
  const kind = visitKind(invoice, v);
  // Was hardcoded to "Estimate" on the server, which labelled every invoice
  // wrong. Read the document instead.
  const docKind = invoice.type === "estimate" ? "Estimate" : "Invoice";

  // Line-item NAMES only. The per-item `desc` is the scope of work written for
  // the customer's paperwork; on a calendar block it is a wall of text. The
  // name alone is the "what needs doing here" glance.
  const names = (invoice.items || [])
    .map(it => String(it.name || it.desc || "").split("\n")[0].trim())
    .filter(Boolean);
  const scope = names.slice(0, CAL_SCOPE_MAX).map(n => `• ${n}`);
  if (names.length > CAL_SCOPE_MAX) scope.push(`…and ${names.length - CAL_SCOPE_MAX} more`);

  return {
    // Google strips newlines from a title, so every part here is single-line.
    summary: [calJobWhat(invoice, v), client || "Job", invoice.id].filter(Boolean).join(" · "),
    description: [
      [client, phone, loc].filter(Boolean).join("\n"),
      scope.length ? ["SCOPE", ...scope].join("\n") : "",
      label,
      notes,
      invoice.id ? `${docKind} ${invoice.id}` : "",
    ].filter(Boolean).join("\n\n"),
    location: loc || undefined,
    colorId: JOB_KINDS[kind].colorId,
    start: { dateTime: startIso, timeZone: TZ },
    end: { dateTime: endIso, timeZone: TZ },
    // Stamps the event as this app's own on Google's side. The visit carries
    // the same fact locally in `builtBy`, which is what the patch below reads;
    // this copy is the one that survives if the local record is ever lost.
    extendedProperties: { private: { builtBy: "app", kind } },
  };
}

// What a reschedule sends to Google.
//
// Times and colour always. The TEXT only for events this app created. A booking
// from Lisa the receptionist carries the caller's own words in its description
// and the lead's address in its location, and those are worth more than this
// app's template — replacing them was the original reason the description was
// never patched at all.
//
// The cost of that blanket rule was that editing a job's notes or line items
// never reached the calendar. `builtBy` is set on every event this app creates,
// so its own bookings now stay current and Lisa's stay untouched. A visit from
// before this change has no marker and is treated as hers, which is the safe
// way to be wrong.
export function buildCalendarPatch(body, v, { titleChanged = false } = {}) {
  const patch = { start: body.start, end: body.end, colorId: body.colorId };
  if (titleChanged) patch.summary = body.summary;
  if (v?.builtBy === "app") {
    patch.summary = body.summary;
    patch.description = body.description;
    if (body.location) patch.location = body.location;
  }
  return patch;
}

// ─── Finding a visit's event when the visit lost its eventId ──────────────────
// A writer outside the app (Lani, a script) can store a visit with no eventId
// while a Google event for that booking already exists. Left alone, the sync
// below creates a second event for the visit, and the first one is linked to
// nothing, so the calendar draws it as a grey "Other" block next to the job.
//
// This finds that existing event instead: not already claimed by another visit,
// and carrying the document number in its title or description, which every
// writer puts there (the app, push_invoice_to_calendar, Lisa's Apps Script).
// An exact start-time match wins; failing that, the one candidate on the same
// day, since a booking is sometimes dragged within the day in Google. Two or
// more candidates on that day and no exact match means no guess.
export function calEventMentions(ev, docId) {
  if (!docId) return false;
  const re = new RegExp(`\\b${String(docId).replace(/[^A-Za-z0-9]/g, "")}\\b`, "i");
  return re.test(ev?.summary || "") || re.test(ev?.description || "");
}

export function findUnlinkedEventForVisit(inv, visit, events, claimed) {
  if (!visit?.start || !inv?.id) return null;
  const date = visit.start.slice(0, 10);
  const mins = (parseInt(visit.start.slice(11, 13), 10) || 0) * 60 + (parseInt(visit.start.slice(14, 16), 10) || 0);
  const sameDay = [];
  for (const ev of (events || [])) {
    if (!ev?.id || claimed.has(ev.id)) continue;
    const s = ev.start?.dateTime ? calZonedParts(ev.start.dateTime) : null;
    if (!s || s.date !== date) continue;
    if (!calEventMentions(ev, inv.id)) continue;
    if (s.minutes === mins) return ev;
    sameDay.push(ev);
  }
  return sameDay.length === 1 ? sameDay[0] : null;
}

// Google returns instants with an offset. Read them back in Hawaii time rather
// than the device's zone, so an event never lands on the wrong day or hour for
// someone whose phone is travelling.
export function calZonedParts(iso) {
  const dt = new Date(iso);
  if (isNaN(dt)) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(dt).reduce((a, p) => (p.type !== "literal" ? { ...a, [p.type]: p.value } : a), {});
  const hour = parseInt(parts.hour, 10) % 24; // hour12:false renders midnight as 24
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: hour * 60 + parseInt(parts.minute, 10) };
}
