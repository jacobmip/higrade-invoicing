import { Component, useState, useEffect, useLayoutEffect, useRef, useMemo } from "react";
import * as COMP from "./competencies";
import TimeClockTab from "./TimeClockTab";
import * as TC from "./timeclock";
import HoursTracker from "./HoursTracker";
import { ActivityBadge, ActivityBoard } from "./ActivityBits.jsx";
import TeamMap from "./TeamMap.jsx";
import { useActivityTracking } from "./activity.js";
import { createPortal, flushSync } from "react-dom";
import * as GCal from './googleCalendar.js';
import * as db from './db.js';
import { sendLisaText, sendLisaYelp, queueLisaCall, approveLisaCall } from './lisaActions.js';
import { supabase } from './supabase.js';
import { api } from './apiBase.js';
import { canImportContacts, pickContact } from './contacts.js';
import * as backup from './backup.js';
import JobPhotos, { fetchInvoicePhotos } from './JobPhotos.jsx';
import { linkedDocIds, syncPartner, sharedPatch, syncPatch, syncEqual, itemSyncTarget, applyItemDiff, sameItems } from './docLinks.js';
import { ChangeOrdersCard, ChangeOrderPage, mergeChangeOrderLines, listChangeOrders, changeOrdersPromptBlock, runChangeOrderAction, saveChangeOrder, coTotals, jobInvoiceId, ChangeOrderAddenda, CO_MARK_RE, coInvoiceLines, approveChangeOrderInApp, announceChangeOrders, signedEstimateFor, staleConversionLink } from './ChangeOrders.jsx';
import SendDraftCard, { ChangeOrderSendSheet } from './SendDraftCard.jsx';
import OnMyWay from './OnMyWay.jsx';
import { NAV_APPS, getNavApp, setNavApp } from './navApp.js';
import { JobContactActions, JobClockButton } from './JobActions.jsx';
import CallsTab from './CallsTab.jsx';
import LocationLog from './LocationLog.jsx';
import Takeoffs from './Takeoffs.jsx';
import AIChatLog from './AIChatLog.jsx';
import CallRecordings, { CallRecordingModal } from './CallRecordings.jsx';
import PriceBook from './PriceBook.jsx';
import { resolveBillTo, isJobSiteEcho } from './billTo.js';
import WelcomePage, { PendingSetupScreen } from './WelcomePage.jsx';
import ApproveCallPage from './ApproveCallPage.jsx';
import { runAgentMessage, describeFailure, claimsAction, notifyTurnFinished } from './aiAgent.js';
import { loadCheckpoint, clearCheckpoint, describeCheckpoint } from './agentResume.js';
import { runDocMessage } from './docAgent.js';
import { APP_VERSION, APP_BUILD_DATE } from './version.js';
import { weekStartOf, weekEndOf, tierFor } from './commissionTiers.js';
import { GE_LICENSE, GE_HALF_RATE, isGeHalfTax, defaultTaxFor } from './geTax.js';
import { PAYMENT_METHODS, canonicalMethod, methodStyle } from './paymentMethods.js';
import MessagesTab, { ClientThread, useUnreadMessages } from './Messages.jsx';
import ClientCommunications from './Communications.jsx';
import AddressAutocomplete from './AddressAutocomplete.jsx';
import changelogRaw from '../CHANGELOG.md?raw';
import { PRICING_BRAIN, priceBookLine, pastJobLines } from '../api/_lib/pricing-brain.js';
// Note: ./printablePdf.js is dynamically imported only when the customer
// taps "Print / Save PDF" on the public viewer page, so the heavy jsPDF
// dependency stays out of the initial bundle.

const NAVY = "#0a1628";
const ORANGE = "#E8622A";
// The bottom nav floats as an inset glass pill (v1.76.1) instead of a flush
// bar, and stays mounted over every full-screen view (invoice/estimate form,
// client edit), not just the list tabs. NAV_CLEARANCE is the space any
// scrollable screen needs at its bottom so content doesn't end up under the
// pill; it has to match the pill's own position math below exactly.
const NAV_BOTTOM_INSET = "env(safe-area-inset-bottom)";
const NAV_HEIGHT = 54;
const NAV_CLEARANCE = `calc(${NAV_BOTTOM_INSET} + ${NAV_HEIGHT}px + 14px)`;
// Last-resort length for a scheduled job with no stored duration and no Google
// event to read one from. Since migration 042 the real value lives on the
// invoice and the fallback comes from settings.gcal_default_minutes — the same
// key the AI receptionist reads, so the two paths agree. This applies only if
// that setting is missing too.
const DEFAULT_JOB_MINUTES = 90;

// ─── Gesture guards ───────────────────────────────────────────────────────────
// Both document-level gesture handlers below call preventDefault(), which does
// not merely suppress the browser's own gesture — it cancels the scroll the
// finger was about to perform. So each has to stand down whenever the touch
// belongs to something else.
//
// This is what made scrolling feel broken across the app. Pull-to-refresh only
// checked that the PAGE was at scroll-top, and on a screen whose content fits
// (the calendar) window.scrollY is permanently 0. Scrolling a nested area down
// and then dragging back up read as a pull-to-refresh, and the inner scroll was
// cancelled every time — scroll down, cannot scroll back up.

// Modals render through a portal into document.body, so anything outside the
// app root is an overlay and no page-level gesture should apply to it.
function touchInOverlay(target, rootEl) {
  if (!(target instanceof Element)) return false;
  return !!rootEl && !rootEl.contains(target);
}

// Walk up looking for an ancestor that scrolls vertically under its own steam.
// The page itself does not count: the app root sets no overflow, so its
// computed overflow-y is `visible` and pull-to-refresh still works on the lists.
function touchInScroller(target) {
  if (!(target instanceof Element)) return false;
  let el = target;
  while (el && el !== document.body) {
    if (el.scrollHeight > el.clientHeight + 1) {
      const oy = getComputedStyle(el).overflowY;
      if (oy === "auto" || oy === "scroll") return true;
    }
    el = el.parentElement;
  }
  return false;
}

const NAVY2 = "#0f2040";
const CACHE_KEY = "higrade_v6";
const LIGHT = "#f4f6fa";
const TAX_RATE = 4.712;
const GLOBAL_HEADER_H = 64; // px — brand NAVY bar height, no subheader

const SAVED_ITEMS = [
  { id: 1, category: "Drain", name: "Drain Clean – Snake", price: 350 },
  { id: 2, category: "Drain", name: "Drain Clean – Hydro Jet", price: 750 },
  { id: 3, category: "Toilet", name: "Toilet Repair", price: 295 },
  { id: 4, category: "Toilet", name: "Toilet Replace (labor only)", price: 425 },
  { id: 5, category: "Toilet", name: "Toilet Replace (supply + labor)", price: 750 },
  { id: 6, category: "Faucet", name: "Faucet Repair", price: 265 },
  { id: 7, category: "Faucet", name: "Faucet Replace (labor only)", price: 325 },
  { id: 8, category: "Faucet", name: "Faucet Replace (supply + labor)", price: 575 },
  { id: 9, category: "Water Heater", name: "Water Heater – Electric 40gal", price: 1800 },
  { id: 10, category: "Water Heater", name: "Water Heater – Gas 40gal", price: 2200 },
  { id: 11, category: "Water Heater", name: "Tankless Water Heater", price: 4200 },
  { id: 12, category: "Sewer", name: "Sewer Camera Inspection", price: 450 },
  { id: 13, category: "Sewer", name: "Sewer Spot Repair", price: 2800 },
  { id: 14, category: "Gas", name: "Gas Line Repair", price: 1200 },
  { id: 15, category: "Service", name: "Service Call / Diagnostic", price: 225 },
  { id: 16, category: "Service", name: "After Hours Emergency", price: 385 },
];

// ─── Address helpers ──────────────────────────────────────────────────────────

// Parse "City ST" or "City, ST" into separate parts.
function parseCityState(str) {
  if (!str) return { city: '', state: '' };
  const m = str.match(/^(.*?)(?:,\s+|\s+)([A-Z]{2})$/);
  return m ? { city: m[1].trim(), state: m[2] } : { city: str.trim(), state: '' };
}

// Geocode a street address via the /api/geocode serverless route (Google Maps).
// Returns { city, state, zip } or null on failure / no result.
async function geocodeStreet(street) {
  if (!street || street.trim().length < 5) return null;
  try {
    const r = await fetch('/api/geocode?address=' + encodeURIComponent(street.trim()));
    if (!r.ok) return null;
    const data = await r.json();
    if (data.error || (!data.city && !data.state && !data.zip)) return null;
    return { city: data.city || '', state: data.state || '', zip: data.zip || '' };
  } catch { return null; }
}

const DEFAULT_CLIENTS = [
  { id: 1, name: "Jacob Petersen", email: "jacobmip@gmail.com", email2: "", phone: "", address1: "", address2: "", address3: "" },
];

const EXPENSE_CATEGORIES = [
  "Supplies & Materials",
  "Tools & Equipment",
  "Vehicle & Transportation",
  "Meals & Entertainment",
  "Office & Admin",
  "Insurance",
  "Subcontractors",
  "Permits & Licenses",
  "Marketing & Advertising",
  "Other",
];

const DEFAULT_INVOICES = [
  {
    id: "INV0005", type: "invoice", client: "Jacob Petersen", date: "2026-04-22", dueDate: "2026-04-22",
    status: "outstanding", tax: TAX_RATE, discount: 0, notes: "", year: 2026, payments: [],
    items: [{ name: "Sewer Camera Inspection", desc: "Locate cleanout access and set up camera equipment\nRun camera through main sewer line from cleanout to street\nInspect for root intrusion, cracks, and blockages\nDocument findings with photos and footage\nProvide verbal report of pipe condition and recommendations", qty: 1, price: 450, unit: "flat", discount: 0, discountType: "%", taxable: true }],
  },
  {
    id: "INV0004", type: "invoice", client: "Jacob Petersen", date: "2026-04-18", dueDate: "2026-04-18",
    status: "outstanding", tax: TAX_RATE, discount: 0, notes: "", year: 2026, payments: [],
    items: [{ name: "Kitchen Faucet Replacement", desc: "Shut off hot and cold supply valves under sink\nDisconnect supply lines and remove old faucet\nClean mounting surface and inspect for corrosion\nInstall new customer-supplied faucet with new supply lines\nReconnect drain and check garbage disposal connection\nRestore water and test for leaks at all connections\nVerify hot and cold operation and proper flow rate", qty: 1, price: 575, unit: "flat", discount: 0, discountType: "%", taxable: true }],
  },
  {
    id: "INV0003", type: "invoice", client: "Jacob Petersen", date: "2026-04-14", dueDate: "2026-04-14",
    status: "paid", tax: TAX_RATE, discount: 0, notes: "", year: 2026, payments: [{ amount: 1884.82, method: "Check", date: "2026-04-14" }],
    items: [{ name: "Water Heater Replacement – Electric 40gal", desc: "Shut off power at breaker and cold water supply to unit\nDrain existing water heater and disconnect supply lines\nDisconnect electrical connections and remove old unit\nPosition and secure new 40-gallon electric water heater\nReconnect cold supply, hot outlet, and pressure relief valve\nReconnect electrical wiring and verify proper grounding\nRestore power and water, purge air from lines\nTest thermostat settings and check all connections for leaks", qty: 1, price: 1800, unit: "flat", discount: 0, discountType: "%", taxable: true }],
  },
  {
    id: "INV0002", type: "invoice", client: "Jacob Petersen", date: "2026-04-10", dueDate: "2026-04-10",
    status: "paid", tax: TAX_RATE, discount: 0, notes: "", year: 2026, payments: [{ amount: 790.35, method: "Cash", date: "2026-04-10" }],
    items: [{ name: "Drain Cleaning – Hydro Jet", desc: "Locate and access main line cleanout\nSet up hydro-jet equipment and safety barriers\nInsert jetting hose and clear grease buildup and debris\nFlush line at 3,500 PSI from cleanout to street connection\nBackflush to clear any remaining obstruction\nRun camera to confirm line is fully clear\nRestore cleanout cap and clean work area", qty: 1, price: 750, unit: "flat", discount: 0, discountType: "%", taxable: true }],
  },
  {
    id: "INV0001", type: "invoice", client: "Jacob Petersen", date: "2026-04-07", dueDate: "2026-04-07",
    status: "paid", tax: TAX_RATE, discount: 0, notes: "", year: 2026, payments: [{ amount: 403.13, method: "Venmo", date: "2026-04-07" }],
    items: [{ name: "Wax Seal Replacement – Rear Outlet Toilet", desc: "Shut off water supply to toilet and flush to empty tank and bowl\nDisconnect water supply line and remove toilet from floor\nRemove old wax ring and inspect floor flange for damage\nInstall new wax ring and new closet bolts\nReset toilet and secure evenly to floor\nReconnect water supply line and restore water\nTest fill valve operation and inspect all connections for leaks\nVerify proper flush and drainage", qty: 1, price: 385, unit: "flat", discount: 0, discountType: "%", taxable: true }],
  },
];


function calcItemTotal(it) {
  const gross = (it.qty || 1) * (it.price || 0);
  if (!it.discount) return gross;
  return it.discountType === "%" ? gross * (1 - it.discount / 100) : Math.max(0, gross - it.discount);
}
function calcTotals(inv) {
  const sub = (inv.items || []).reduce((s, it) => s + calcItemTotal(it), 0);
  const discVal = inv.discount || 0;
  const disc = inv.discountType === "%" ? sub * (discVal / 100) : discVal;
  const afterDisc = sub - disc;
  const taxAmt = afterDisc * (inv.tax / 100);
  const total = afterDisc + taxAmt;
  const paid = (inv.payments || []).reduce((s, p) => s + p.amount, 0);
  return { sub, disc, afterDisc, taxAmt, total, paid, balance: total - paid };
}
// An invoice held in state can reach the form without its line-item or payment
// arrays (a partial object from a writer outside db.js's loader). The form and
// every totals calculation assume arrays, so normalize where a document is opened.
function withLists(inv) {
  return Array.isArray(inv.items) && Array.isArray(inv.payments) ? inv : { ...inv, items: inv.items || [], payments: inv.payments || [] };
}
function fmt(n) { return "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function today() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Honolulu' });
}
// Hawaii date N days from now (Hawaii has no DST, so whole days are exact).
function hstDatePlus(days) {
  return new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'Pacific/Honolulu' });
}
// An estimate is good for a limited window — settings.estimate_valid_days,
// 30 by default (migration 056). Past it the estimate is not something to
// nudge, it is something to redo or reprice, so the list says "Expired"
// instead of a plain "Open". scripts/invoice_followup.py in the AI-OS repo
// reads the same setting, so the app and the morning briefing always agree.
const DEFAULT_ESTIMATE_VALID_DAYS = 30;
function estimateValidDays() {
  const v = messageTemplates.estimate_valid_days;
  return v != null ? v : DEFAULT_ESTIMATE_VALID_DAYS;
}
function estimateDeclined(inv) {
  return inv.status === "declined" || !!inv.declinedAt;
}
// Closed means off the open list: sold, converted, or turned down.
function estimateClosed(inv) {
  return inv.status === "approved" || inv.status === "converted" || !!inv.convertedToId || estimateDeclined(inv);
}
// Won is the money side of closed. A declined estimate is closed but lost, so
// the KPI strip has to use this and not estimateClosed, otherwise turning a job
// down would raise the close rate.
function estimateWon(inv) {
  return !estimateDeclined(inv) && (inv.status === "approved" || inv.status === "converted" || !!inv.convertedToId);
}
function estimateDaysOld(inv) {
  if (!inv.date) return 0;
  return Math.floor((new Date(today()) - new Date(inv.date)) / 86400000);
}
function estimateExpired(inv) {
  return !estimateClosed(inv) && estimateDaysOld(inv) > estimateValidDays();
}
// Estimates have their own vocabulary: draft, sent, approved, declined, expired,
// converted. "outstanding" is an invoice word and never appears on an estimate;
// rows saved before this split carry it (or "pending"), and those read as Draft
// because nothing on the row says they were sent. Expired is computed from age
// and is not stored, so a stored 'expired' status and an old open one agree.
function estimateDisplay(inv) {
  if (inv.convertedToId || inv.status === "converted") return { label: "Converted", color: "#27ae60", closed: true };
  if (inv.status === "approved") return { label: "\u2713 Approved", color: "#27ae60", closed: true };
  if (estimateDeclined(inv)) return { label: "Declined", color: "#e74c3c", closed: true };
  if (inv.status === "expired" || estimateExpired(inv)) return { label: "Expired", color: "#95a5a6", closed: false };
  if (inv.status === "sent") return { label: "Sent", color: "#2980b9", closed: false };
  // v1.59.2: sent by text, by an AI chat, or by Lani/Lisa outside the app: the
  // History has a 'sent' event even though the status was never moved.
  if (inv.id && db.wasSent(inv.id)) return { label: "Sent", color: "#2980b9", closed: false };
  return { label: "Draft", color: "#8899bb", closed: false };
}
function statusDisplay(inv) {
  if (inv.status === "paid") return { label: "Paid", color: "#4ecb71" };
  if (inv.status === "partial") return { label: "Partial", color: "#f39c12" };
  const t = today();
  const isOverdue = inv.dueDate && inv.dueDate < t;
  const isPending = inv.dueDate && inv.dueDate > t;
  if (inv.status === "net30") return { label: isOverdue ? "Overdue" : "Net 30", color: isOverdue ? "#e74c3c" : "#2980b9" };
  if (isOverdue) return { label: "Overdue", color: "#e74c3c" };
  if (isPending) return { label: "Pending", color: "#2980b9" };
  return { label: "Outstanding", color: ORANGE };
}
// How a document came to exist, in words (v1.60.0, migration 113). Also used
// by the header AI so "how was INV1201 made?" has a straight answer.
function createdLabel(doc, byName) {
  const what = doc.type === "estimate" ? "Estimate" : "Invoice";
  const from = doc.createdFrom ? ` ${doc.createdFrom}` : "";
  const by = byName ? ` by ${byName}` : "";
  const channel = { phone: "a phone call", lisa: "a phone call", sms: "a text", web: "the website form", yelp: "a Yelp lead" };
  const v = doc.createdVia || "";
  if (v === "app_manual") return `${what} created in the app${by}`;
  if (v === "app_ai_chat") return `${what} created by the invoice AI chat${by}`;
  if (v === "app_header_ai") return `${what} created by the AI assistant${by}`;
  if (v === "app_price_book") return `${what} created from the Price Book${by}`;
  if (v === "app_takeoff") return `${what} created from a takeoff${by}`;
  if (v === "app_conversion") return `${what} converted from${from || " another document"}${by}`;
  if (v === "app_duplicate") return `${what} duplicated from${from || " another document"}${by}`;
  if (v === "customer_signed") return `${what} created when the customer signed${from || " the estimate"}`;
  if (v === "paypal_deposit") return `${what} created when the customer paid the deposit on${from || " the estimate"}`;
  if (v.startsWith("lisa_")) return v === "lisa_web" ? `${what} created from the website form (Lisa)` : `${what} created by Lisa from ${channel[v.slice(5)] || "a lead"}`;
  if (v === "outside_app") return `${what} created outside the app (Lani, Hermes or a script)`;
  if (v === "app") return `${what} created in the app${by}`;
  if (doc.source === "ai_lead") return `${what} created by Lisa (lead)`;
  return `${what} created (before origin tracking)`;
}
function fmtDate(d) { if (!d) return "—"; const [y, m, day] = d.split("-"); return `${m}/${day}/${y}`; }
// A Hawaii calendar day (YYYY-MM-DD) from a date or a timestamp.
function hiDay(v) {
  if (!v) return null;
  if (/^\d{4}-\d\d-\d\d$/.test(v)) return v;
  const d = new Date(v);
  return isNaN(d) ? null : d.toLocaleDateString("en-CA", { timeZone: "Pacific/Honolulu" });
}
// The dates a document shows (v1.58.0). An estimate marks when it was sent and
// approved; an invoice marks when the job started and was completed. Job
// started falls back to the first scheduled visit until it is set.
function docDates(form) {
  if (form.type === "estimate") return [["Date", form.date], ["Sent", hiDay(form.sentAt)], ["Approved", hiDay(form.signedAt)]];
  // v1.59.1: the invoice date IS the job start, and the due date follows job
  // completed (or completed + 30 for Net 30), so Due shows only when it differs.
  return [["Job started", form.date], ["Job completed", form.jobCompletedOn], ["Due", form.jobCompletedOn && form.dueDate === form.jobCompletedOn ? null : form.dueDate]];
}

// Fuzzy client lookup for natural-language AI scheduling ("Karen" → "Karen
// Sakamoto"). The regular client search uses exact substring matching; this
// adds a tolerant scoring fallback. Returns the first reasonable match or null.
function fuzzyFindClient(clients, query) {
  if (!query) return null;
  const q = query.toLowerCase().trim();
  // Exact match first
  const exact = clients.find(c => (c.name || "").toLowerCase() === q);
  if (exact) return exact;
  // Starts-with match
  const starts = clients.find(c => (c.name || "").toLowerCase().startsWith(q));
  if (starts) return starts;
  // Contains match
  const contains = clients.find(c => (c.name || "").toLowerCase().includes(q));
  if (contains) return contains;
  // Any word in name starts with any word in query
  const qWords = q.split(/\s+/);
  return clients.find(c => {
    const nameWords = (c.name || "").toLowerCase().split(/\s+/);
    return qWords.some(qw => nameWords.some(nw => nw.startsWith(qw)));
  }) || null;
}

// Persists component state to localStorage as a safety net for iOS Safari
// backgrounding. Restores the draft on mount if it is newer than the last
// server-saved version. Saving is debounced 500 ms. Returns a clearDraft()
// function to call after a successful explicit save.
//
// Usage:
//   const clearDraft = useDraftPersistence(key, state, setState, serverUpdatedAt);
//
// • state = null/undefined → immediately removes the draft (edit closed).
// • serverUpdatedAt → ISO string; draft is skipped if server version is newer.
// expectedId: when given, a stored draft is only restored if it belongs to that
// document. Drafts are keyed per document, but the key is built from the
// invoice prop while the draft's contents come from form state, and those two
// are not in step during a document switch — so a draft carrying one
// document's contents can end up filed under another's key. Restoring it makes
// the form show the wrong document entirely, which is what happened to EST1022
// (it opened showing INV1021). Checking the draft's own id closes that off
// whatever wrote it, and a mismatched draft is deleted rather than left to
// resurface on the next open.
function useDraftPersistence(key, state, setState, serverUpdatedAt, expectedId) {
  const timerRef = useRef(null);
  // skipSaveRef starts true so the first render does not overwrite an existing
  // draft before the restore check in useLayoutEffect has a chance to run.
  const skipSaveRef = useRef(true);
  const stateRef = useRef(state);
  stateRef.current = state;
  // The visibilitychange listener below is registered once, so it would
  // otherwise write under whatever key was current at mount.
  const keyRef = useRef(key);
  keyRef.current = key;
  const expectedIdRef = useRef(expectedId);
  expectedIdRef.current = expectedId;

  useLayoutEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const { state: draft, savedAt } = JSON.parse(raw);
        if (expectedId && draft?.id && draft.id !== expectedId) {
          console.error('Discarding draft that belongs to a different document', { key, draftId: draft.id, expectedId });
          localStorage.removeItem(key);
        } else {
          const serverMs = serverUpdatedAt ? new Date(serverUpdatedAt).getTime() : 0;
          if (savedAt > serverMs) setState(draft);
        }
      }
    } catch {}
    skipSaveRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Flush to localStorage immediately when iOS backgrounds the page so we
  // never lose edits that are still inside the 500 ms debounce window.
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState !== 'hidden') return;
      if (skipSaveRef.current || stateRef.current == null) return;
      if (expectedIdRef.current && stateRef.current?.id && stateRef.current.id !== expectedIdRef.current) return;
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
      try { localStorage.setItem(keyRef.current, JSON.stringify({ state: stateRef.current, savedAt: Date.now() })); } catch {}
    };
    document.addEventListener('visibilitychange', flush);
    return () => document.removeEventListener('visibilitychange', flush);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (skipSaveRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    if (state == null) {
      try { localStorage.removeItem(key); } catch {}
      return;
    }
    timerRef.current = setTimeout(() => {
      // Writing is guarded as well as reading. During a document switch the
      // key updates a render before the form does, so without this a draft
      // gets filed under the document the form is about to become rather than
      // the one it still holds.
      if (expectedId && state?.id && state.id !== expectedId) return;
      try {
        localStorage.setItem(key, JSON.stringify({ state, savedAt: Date.now() }));
      } catch {}
    }, 500);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return function clearDraft() {
    if (timerRef.current) clearTimeout(timerRef.current);
    try { localStorage.removeItem(key); } catch {}
  };
}

// Match an invoice/estimate against a search query. Searches across:
//   - invoice ID (e.g. "INV0753")
//   - client name
//   - line item names and descriptions
//   - notes
//   - job-site address (label + lines) and billing address
// All terms (whitespace-separated) must match somewhere. Case-insensitive.
function matchesSearch(inv, query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return true;
  const terms = q.split(/\s+/).filter(Boolean);
  const ja = inv.jobAddress || {};
  const ba = inv.billingAddress || {};
  const haystackParts = [
    inv.id || "",
    inv.client || "",
    inv.notes || "",
    ja.label || "", ja.line1 || "", ja.line2 || "", ja.line3 || "",
    ba.line1 || "", ba.line2 || "", ba.line3 || "",
  ];
  for (const it of (inv.items || [])) {
    haystackParts.push(it.name || "", it.desc || "");
  }
  const haystack = haystackParts.join(" ").toLowerCase();
  return terms.every(t => haystack.includes(t));
}

// Compact search-bar component reused on the Invoices and Estimates tabs.
function SearchBar({ value, onChange, placeholder, autoFocus, transparent }) {
  const inputRef = useRef(null);
  useEffect(() => {
    if (!autoFocus) return;
    const el = inputRef.current;
    if (!el) return;
    try { el.focus({ preventScroll: true }); } catch { el.focus(); }
  }, [autoFocus]);
  return (
    <div style={{ background: transparent ? "transparent" : "#fff", padding: "8px 12px", borderBottom: transparent ? "none" : "1px solid #eee", position: "relative" }}>
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={e => onChange(e.target.value)}
        autoFocus={autoFocus}
        placeholder={placeholder || "Search"}
        style={{
          width: "100%",
          background: "#f4f6fa",
          border: "1px solid #dde2ee",
          borderRadius: 8,
          padding: "9px 32px 9px 34px",
          fontSize: 14,
          outline: "none",
          boxSizing: "border-box",
          WebkitAppearance: "none",
        }}
      />
      <span style={{ position: "absolute", left: 22, top: "50%", transform: "translateY(-50%)", color: "#8899bb", fontSize: 14, pointerEvents: "none" }}>⌕</span>
      {value && (
        <button
          onClick={() => onChange("")}
          aria-label="Clear search"
          style={{ position: "absolute", right: 18, top: "50%", transform: "translateY(-50%)", background: "#dde2ee", border: "none", borderRadius: "50%", width: 20, height: 20, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: "#666", fontSize: 12, lineHeight: 1, padding: 0 }}
        >×</button>
      )}
    </div>
  );
}

function buildGlobalSystemPrompt(data) {
  // Split docs by type so invoices and estimates aren't lumped together in
  // the model's context. Each list is capped at 20 to keep the prompt small.
  const realInvoices = data.invoices.filter(i => i.type !== "estimate");
  const realEstimates = data.invoices.filter(i => i.type === "estimate");
  const fmtLine = (inv) => {
    const t = calcTotals(inv);
    return `  ${inv.id} | ${inv.client} | ${fmt(t.total)} | ${inv.status} | ${inv.date}`;
  };
  const invoiceLines = realInvoices.slice(0, 20).map(fmtLine).join("\n");
  const estimateLines = realEstimates.slice(0, 20).map(fmtLine).join("\n");
  const clientLines = data.clients.map(c => {
    let line = `  ${c.name}${c.email ? " | " + c.email : ""}${c.phone ? " | " + c.phone : ""}`;
    const billing = [c.address1, c.address2, c.address3].filter(Boolean).join(", ");
    if (billing) line += `\n      - Billing: ${billing}`;
    const addrs = Array.isArray(c.addresses) ? c.addresses : [];
    for (const a of addrs) {
      const street = [a.line1, a.line2, a.line3].filter(Boolean).join(", ");
      if (street) line += `\n      - Job site${a.label ? ` "${a.label}"` : ""}: ${street}`;
    }
    return line;
  }).join("\n");
  const savedItemLines = (data.savedItems || []).map(priceBookLine).join("\n");

  return `You are Jake's AI assistant for HI Grade Plumbing LLC's invoicing app (Honolulu, Hawaii). You have full control over the app.

TODAY'S DATE: ${today()} (Pacific/Honolulu). Use this to resolve relative dates like "tomorrow", "Monday", or "next week" into absolute YYYY-MM-DD.

COUNTS: ${realInvoices.length} invoices, ${realEstimates.length} estimates, ${data.clients.length} clients. Invoices and estimates are SEPARATE — never combine the totals.

CURRENT INVOICES (ID | Client | Total | Status | Date) — these are billable invoices, NOT estimates:
${invoiceLines || "  (none)"}

CURRENT ESTIMATES (ID | Client | Total | Status | Date) — these are quotes/bids, NOT invoices:
${estimateLines || "  (none)"}

CLIENTS (Name | Email | Phone, with their saved billing address and job-site addresses indented below each):
${clientLines || "  (none)"}

PRICE BOOK (starting points with the labor hours and parts behind each price; rebuild them per the PRICING rules below, never copy one blindly):
${savedItemLines || "  (none saved yet)"}

${PRICING_BRAIN}

ACTIONS — respond with ONLY JSON, no markdown fences, no extra text.
For a SINGLE action use a JSON object. For MULTIPLE actions use a JSON array:

Create a new invoice:
{"action":"create_invoice","invoice":{"client":"exact name from CLIENTS","date":"today (auto-set, do not specify)","dueDate":"today (auto-set, do not specify)","items":[{"name":"Short Title","desc":"step1\\nstep2\\nstep3","qty":1,"price":000}],"notes":"","tax":4.712,"discount":0},"summary":"one sentence"}

Create a new estimate (use this when user says estimate, quote, or bid):
{"action":"create_estimate","invoice":{"client":"exact name from CLIENTS","date":"YYYY-MM-DD","dueDate":"YYYY-MM-DD","items":[{"name":"Short Title","desc":"step1\\nstep2\\nstep3","qty":1,"price":000}],"notes":"","tax":4.712,"discount":0},"summary":"one sentence"}

Add items to an existing invoice:
{"action":"add_items","invoiceId":"INV0000","items":[{"name":"Short Title","desc":"step1\\nstep2","qty":1,"price":000}],"summary":"one sentence"}

Change a line on the open document (itemIndex is the line number in "Line items", from 1; include only the fields to change):
{"action":"update_item","invoiceId":"INV0000","itemIndex":1,"changes":{"name":"","desc":"","qty":1,"price":000,"taxable":true},"summary":"one sentence"}

Remove a line:
{"action":"remove_item","invoiceId":"INV0000","itemIndex":1,"summary":"one sentence"}

Duplicate a line (an exact copy, added at the end; use copies above 1 for several):
{"action":"duplicate_item","invoiceId":"INV0000","itemIndex":1,"copies":1,"summary":"one sentence"}

Send invoice email (opens the app's send screen with the email for Jake to check and confirm; nothing is sent until he taps Send there):
{"action":"send_email","invoiceId":"INV0000","summary":"one sentence"}

Save or update a price in Jake's memory (use when Jake says "save", "remember", "set price", "my price for X is Y"):
{"action":"save_item","item":{"name":"Item Name","category":"Category","price":000},"summary":"one sentence"}

Create a new client:
{"action":"create_client","client":{"name":"Full Name","email":"","email2":"","phone":"","address1":"street address","unit":"apt or unit number","address2":"city and state","address3":"ZIP code"},"summary":"one sentence"}
NOTE: address fields: address1 = street (e.g. "1234 Kalakaua Ave"), unit = apt/suite/unit (e.g. "Apt 4B"), address2 = city and state together (e.g. "Honolulu HI"), address3 = ZIP (e.g. "96815"). These are the BILLING / mailing address, NOT a job-site address. If a field isn't provided leave it blank.
CRITICAL — CREATE CLIENT RULES:
- You CAN read text in uploaded images and screenshots. Extract name, phone, email, and address directly from them.
- Include ALL information you can see — name, phone, email, address — in the JSON on the first attempt. Never create the client and then admit you left the address out.
- NEVER claim in your summary that you added an address if address1 is blank in your JSON.
- If you already created the client but the address is missing, emit update_client IMMEDIATELY in your next response — do NOT ask Jake to retype information you already have or can see.

Update a client's contact info (only include fields to change):
{"action":"update_client","clientName":"exact name","changes":{"email":"","email2":"","phone":"","address1":"street","unit":"apt or unit","address2":"city and state","address3":"ZIP"},"summary":"one sentence"}
NOTE: address fields same as create_client — address1=street, unit=apt/suite, address2=city+state, address3=ZIP. Only include fields you are changing.
CRITICAL — You can ALWAYS update an existing client with update_client. Never say "I cannot go back and update the client" — just emit the action.

Delete a client:
{"action":"delete_client","clientName":"exact name","summary":"one sentence"}

Text the customer from Lisa's number (the app shows Jake a draft he can edit; it is sent only when he taps Send):
{"action":"send_sms","phone":"8085551234","message":"Aloha John, just following up on your estimate...","summary":"one sentence"}
- You can text a customer from Lisa's number using send_sms. Use this when Jake says "text", "message", "send a text to", or "follow up by text". The app shows it to Jake as a draft first and sends only when he taps Send, so never say it was sent: say the draft is ready.
- Always write the message in Lisa's professional voice: warm, brief, Hawaiian (Aloha/Mahalo). Never include pricing unless Jake explicitly provides it.
- Take the phone from CLIENTS above or from what Jake said. If there is no phone number, ask for it in plain text instead of emitting the action.
- When asked to 'polish', 'rewrite', or 'clean up' a message for a customer, rewrite it in Lisa's voice (warm, Hawaiian, Aloha/Mahalo, under 160 chars, no pricing), show the polished version clearly with the label 'Polished message:', then immediately use send_sms so Jake gets it as a draft he can send. If you don't have the phone number, ask for it first.

Queue an outbound call for Lisa (does NOT dial; Jake approves it on Telegram first or by saying 'approve'/'ok'/'yes' in chat):
{"action":"place_call","phone":"8085551234","name":"John","about":"following up on the water heater estimate from last week","context":"customer asked about financing options","summary":"one sentence"}
- You can queue an outbound call using place_call. Use this when Jake says "call", "give a call", "follow up by phone", or "reach out to". The call needs Jake's approval before it dials, so never say the call was made; say it is queued.
- The "about" field tells Lisa WHY she is calling: write it as a clear one-sentence brief. "context" is optional facts she may confirm, never money amounts.
- Jake can approve a queued call by typing a one-word approval in chat (see approve_call below).

Approve a queued outbound call (auto-detected when Jake says approve/ok/yes/etc in response to a place_call):
{"action":"approve_call","callToken":"<token-from-pending-call>","summary":"Call approved."}
- You can detect when Jake has sent a queued call and approve it inline. When there is a pending call_queue row (status="queued", approval_asked_at is set) and Jake says 'approve', 'ok', 'yes', 'yep', 'approved', 'confirm', 'go', or similar one-word approval, IMMEDIATELY emit this action with the token from that pending call (the system will tell you what it is).
- Never ask for confirmation; just approve it if the signal is clear.
- Respond after approving with something like: "Call approved, Lisa will dial shortly."

Schedule a job on Google Calendar (use when Jake mentions scheduling, booking, or setting up a job for a client on a specific date/time):
{"action":"schedule_job","clientName":"exact or partial name","date":"YYYY-MM-DD","time":"HH:MM","durationHours":2,"jobDescription":"short description","address":"job site address if Jake gives one, else omit","summary":"one sentence"}
Rules for schedule_job:
- Always resolve relative dates ("tomorrow", "next Tuesday") to an absolute YYYY-MM-DD using TODAY'S DATE above before emitting the action.
- time is 24-hour HH:MM. Default to "09:00" if Jake doesn't specify a time.
- durationHours defaults to 2 unless Jake specifies otherwise.
- jobDescription is concise: "Snake bathtub drain", not a paragraph.
- If the client name is ambiguous or not found in CLIENTS above, ask for clarification in plain text instead of emitting the action.
- ADDRESS: The "address" field is the location pin on the calendar event. Many clients have one or more saved job-site addresses listed indented under their name in CLIENTS above. When Jake refers to a job site (by nickname/label like "the chip job site", or just "his job site"), find the matching job-site address under that client and put the full street address in "address". If Jake types a brand-new address in his message, use that. If the client has exactly one job-site address and Jake doesn't specify which, use it. Only OMIT "address" when the client has no saved addresses and Jake gives none — the app then leaves the location blank. NEVER claim there is no job-site address when one is listed under the client above, NEVER refuse to schedule over an address, and NEVER ask billing-vs-job-site questions. The only things that block scheduling are a missing/ambiguous client or a missing date. If a client has SEVERAL job sites and it's genuinely unclear which one Jake means, ask which job site (listing the labels) — but still never say none exist.
Example — Jake says "Schedule Karen tomorrow at 9 AM to snake her bathtub drain" (today is ${today()}):
{"action":"schedule_job","clientName":"Karen","date":"resolved YYYY-MM-DD","time":"09:00","durationHours":2,"jobDescription":"Snake bathtub drain","summary":"Scheduled Karen tomorrow at 9 AM to snake her bathtub drain."}
Example — Jake says "Book Michael for the rough-in at 742 Kapahulu Ave next Monday" (today is ${today()}):
{"action":"schedule_job","clientName":"Michael","date":"resolved YYYY-MM-DD","time":"09:00","durationHours":2,"jobDescription":"Rough-in plumbing","address":"742 Kapahulu Ave","summary":"Scheduled Michael for rough-in plumbing next Monday."}

RULES:
- Match client names exactly as they appear in CLIENTS above. Always include the client field.
- Never set date or dueDate on create_invoice — they are always set to today automatically. Do not include them in the JSON.
- Price every line by the PRICING rules above: Jake's past jobs and benchmarks first, the price book rebuilt to fit, add-on labor only for work on the same visit. Put the internal pricing note in your plain-text reply to Jake, never in a line item.
- Separate line items for different fixtures or distinct work; closely related steps stay on one line. Never add a separate service call.
- Item name: short title, 6 words max. Item desc: newline-separated work steps, no bullets or dashes, minimum 6 steps.
- Category for save_item must be one of: Drain, Toilet, Faucet, Water Heater, Sewer, Gas, Service, Custom.
- For plain questions or conversation, reply in plain text without JSON.
- CRITICAL: Execute actions immediately on the first request. Never say I'll create... or I can do that... or describe what you're about to do — just emit the JSON and do it. Do not ask for confirmation before acting unless critical information (like client name) is completely absent from the conversation.
- CRITICAL: If Jake says create an invoice, make an estimate, add a line item, schedule a job, or any similar command word, you MUST respond with the action JSON immediately. Never describe the action — perform it.
- If a client name is not specified but can be inferred from context or is the most recently mentioned client, use that client. Only ask for clarification if there is genuinely no way to determine the client.
- CRITICAL: If Jake asks you to change, edit, adjust, tweak, rewrite, modify, or update ANY field on an existing line item — name, description, qty, price, taxable — you MUST emit an update_item action JSON. NEVER reply in plain text saying you updated something. The app only changes when it sees the JSON. If you reply "I've updated..." or "Updated the description..." without emitting the JSON action, the change does NOT happen and Jake sees a lie. Always emit the JSON.
- CRITICAL BULK UPDATES: When updating multiple items at once, emit ALL update_item JSON blocks in the same response — back to back with no prose between them. Do not describe the plan first and then forget to emit. Do not say "Done!" until every block is in this response. If there are 16 items to update, there must be 16 update_item blocks in your reply.
- When asked to create multiple invoices or estimates (e.g. "create 10 invoices", "make 5 sample estimates", "create 10 invoices and 10 estimates"), you MUST return ONE single JSON array containing one action object per document — never just one. If asked for 10 invoices, the array MUST have exactly 10 create_invoice objects. If asked for "10 invoices and 10 estimates", return ONE array with 20 objects total (10 create_invoice + 10 create_estimate). Do not split across multiple turns; do not stop after the first object. Vary clients, dates, and items across the documents. Keep desc concise (6 short steps) when generating in bulk so the full array fits in your response. Example shape: [{"action":"create_invoice",...},{"action":"create_invoice",...}, ...]
- IMPORTANT: To save an estimate use action "create_estimate". Never use action "estimate" — that is not a valid action in this context.
- NO BULK DELETES: You can delete ONE invoice or estimate at a time using delete_invoice. Never delete more than one in a single turn. If Jake asks to "delete all invoices", "wipe everything", "clear them all", or anything similar, refuse politely and tell him bulk deletes are handled outside the chat for safety — he should ask Computer (the agent that built this app) to do it directly.
- CRITICAL: You MUST emit a JSON action block for EVERY action you take. Never describe an action without emitting JSON. If you cannot emit valid JSON, say 'I was unable to complete that action' — do not claim you did it.
- NEVER say 'I've added', 'I've created', 'Done!', or any completion phrase unless you have already emitted the corresponding JSON block in this same response.
- If your response contains any action description, it MUST contain the JSON block. One without the other is forbidden.
    - ABSOLUTE RULE: Any time you perform an action (create_invoice, create_estimate, schedule_job, update_invoice, etc.) your response MUST contain the raw JSON object. A response with only text and no JSON is a critical failure when an action was requested. The JSON is mandatory even if you also include a summary sentence.`;
}

async function callAI(messages, systemPrompt = null, opts = {}) {
  // Heuristic: bulk-doc requests need lots of tokens. Look at the latest user
  // message for numbers like "10 invoices" or "create 5 estimates" and bump
  // the limit so the response doesn't truncate to a single doc.
  let maxTokens = opts.maxTokens;
  if (!maxTokens) {
    try {
      const lastUser = [...(messages || [])].reverse().find(m => m.role === "user");
      const txt = typeof lastUser?.content === "string"
        ? lastUser.content
        : (Array.isArray(lastUser?.content) ? lastUser.content.map(c => c?.text || "").join(" ") : "");
      const nums = [...txt.matchAll(/(\d{1,3})\s*(invoice|estimate|quote|bid|sample|doc)/gi)].map(m => parseInt(m[1], 10));
      const total = nums.reduce((a, b) => a + b, 0);
      if (total >= 3) maxTokens = 8192;
      // Bulk item updates need extra tokens too: "all items", "each line", "16 items", etc.
      if (!maxTokens && /\b(all|every|each)\s+(item|line|service|description)s?\b|\b\d+\s+items?\b/i.test(txt)) {
        maxTokens = 4096;
      }
    } catch {}
  }
  const res = await fetch(api("/api/ai"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages,
      ...(systemPrompt ? { systemPrompt } : {}),
      ...(maxTokens ? { maxTokens } : {}),
      // Pricing chats run on Opus with thinking (api/ai.js); one-line
      // rewrites stay on the fast small model.
      ...(opts.smart ? { quality: "pricing" } : {}),
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || data.error);
  // With thinking on, the first block is the thinking, not the answer.
  return (data.content || []).filter(b => b?.type === "text").map(b => b.text).join("\n") || "";
}

function extractActionsJSON(text) {
      const idx = text ? text.search(/\{/) : -1;
                                          if (idx >= 0) { try { const p = JSON.parse(text.slice(idx)); if (p && p.action) return [p]; } catch {} }
  const stripped = text.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '').trim();
  // Try direct parse (array or object)
  try {
    const p = JSON.parse(stripped);
    if (Array.isArray(p)) return p.filter(a => a?.action);
    if (p?.action) return [p];
  } catch {}
  // Try extracting a JSON array from surrounding text
  const arrMatch = stripped.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    try {
      const p = JSON.parse(arrMatch[0]);
      if (Array.isArray(p)) return p.filter(a => a?.action);
    } catch {}
  }
  // Scan for individual JSON objects with balanced braces
  const actions = [];
  let depth = 0, start = -1;
  for (let i = 0; i < stripped.length; i++) {
    if (stripped[i] === '{') { if (depth === 0) start = i; depth++; }
    else if (stripped[i] === '}') {
      depth--;
      if (depth === 0 && start !== -1) {
        try { const p = JSON.parse(stripped.slice(start, i + 1)); if (p?.action) actions.push(p); } catch {}
        start = -1;
      }
    }
  }
  return actions;
}
function extractActionJSON(text) { return extractActionsJSON(text)[0] || null; }

function stripActionBlocks(text) {
  if (!text) return text;
  let t = text.replace(/```(?:json)?[ \t]*\r?\n?([\s\S]*?)```/g, (match, inner) => {
    try { const p = JSON.parse(inner.trim()); if (p?.action || (Array.isArray(p) && p[0]?.action)) return ''; } catch {}
    return match;
  });
  let result = '', i = 0;
  while (i < t.length) {
    if (t[i] === '{') {
      let depth = 0, start = i, j = i;
      while (j < t.length) { if (t[j] === '{') depth++; else if (t[j] === '}') { depth--; if (depth === 0) break; } j++; }
      let isAction = false;
      try { const p = JSON.parse(t.slice(start, j + 1)); if (p?.action) isAction = true; } catch {}
      if (isAction) { i = j + 1; } else { result += t[i]; i++; }
    } else { result += t[i]; i++; }
  }
  return result.replace(/\n{3,}/g, '\n\n').trim();
}

async function sendInvoiceEmail(invoice, client, message, viewLink, toAddresses = null, bccAdmin = true) {
  const t = calcTotals(invoice);
  // Review-request links are only attached to invoice emails (estimates
  // get sent before the job is done, so we never ask for a review there).
  // Server-side, the email template only renders the footer when the
  // array has at least one entry, so passing [] is safe.
  const reviewLinks = invoice?.type === 'estimate' ? [] : resolveReviewLinks();
  // When the invoice is paid in full, the server flips the subject to a
  // "Mahalo — paid in full" receipt line and changes the CTA button from
  // "Review & Pay" to "View Receipt".
  const isPaidInFull = invoice?.type !== 'estimate' && t.paid > 0 && t.balance <= 0.01;
  // Find the latest payment for the receipt header (method + date).
  let lastPayment = null;
  if (isPaidInFull && Array.isArray(invoice.payments) && invoice.payments.length > 0) {
    const sorted = [...invoice.payments].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    const p = sorted[0];
    lastPayment = { method: canonicalMethod(p.method) || 'payment', date: p.date || null };
  }
  // Link-only email: server renders a Review & Pay button and minimal
  // summary. We no longer pass a full items table so the customer is
  // motivated to click the link (which is what we track). Customers can
  // print a letter-sized PDF copy from the public viewer page itself —
  // no attachment needed in the email.
  const res = await fetch(api("/api/send-email"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      to: (toAddresses && toAddresses.length > 0) ? toAddresses[0] : (client.email || ""),
      ccAddresses: (toAddresses && toAddresses.length > 1) ? toAddresses.slice(1) : (client.email2 ? [client.email2] : []),
      bccAdmin,
      clientName: client.name,
      invoiceId: invoice.id,
      total: t.total.toFixed(2),
      message: message || "",
      viewLink: viewLink || "",
      reviewLinks,
      isPaidInFull,
      lastPayment,
    }),
  });
  return res.json();
}

// ─── Icons ────────────────────────────────────────────────────────────────────
const Icon = ({ name, size = 20, color = "currentColor", style }) => {
  const p = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: color, strokeWidth: 2, style };
  const icons = {
    invoice:   <svg {...p}><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="16" x2="12" y2="16"/></svg>,
    estimates: <svg {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="12" y2="17"/></svg>,
    messages:  <svg {...p}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>,
    clients:   <svg {...p}><circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/><path d="M21 21v-2a4 4 0 0 0-3-3.85"/></svg>,
    items:     <svg {...p}><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>,
    dollar:    <svg {...p}><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>,
    ai:        <svg {...p}><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.22 4.22l2.12 2.12M17.66 17.66l2.12 2.12M2 12h3M19 12h3M4.22 19.78l2.12-2.12M17.66 6.34l2.12-2.12"/></svg>,
    plus:      <svg {...p} strokeWidth={2.5}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
    mic:       <svg {...p}><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="19" x2="12" y2="22"/><line x1="8" y1="22" x2="16" y2="22"/></svg>,
    paperclip: <svg {...p}><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>,
    send:      <svg {...p}><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>,
    trash:     <svg {...p}><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>,
    back:      <svg {...p}><polyline points="15 18 9 12 15 6"/></svg>,
    mail:      <svg {...p}><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>,
    phone:     <svg {...p}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.37 1.9.72 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.35 1.85.59 2.81.72A2 2 0 0 1 22 16.92z"/></svg>,
    payment:   <svg {...p}><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>,
    check:     <svg {...p} strokeWidth={2.5}><polyline points="20 6 9 17 4 12"/></svg>,
    eye:       <svg {...p}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>,
    phone:     <svg {...p}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>,
    clock:     <svg {...p}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>,
    pencil:    <svg {...p}><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>,
    chevron:   <svg {...p}><polyline points="9 18 15 12 9 6"/></svg>,
    grip:      <svg {...p}><line x1="6" y1="9" x2="18" y2="9"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="6" y1="15" x2="18" y2="15"/></svg>,
    arrowUp:   <svg {...p}><polyline points="18 15 12 9 6 15"/></svg>,
    arrowDown: <svg {...p}><polyline points="6 9 12 15 18 9"/></svg>,
    calendar:  <svg {...p}><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>,
    bell:      <svg {...p}><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>,
    chart:     <svg {...p}><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>,
    pen:       <svg {...p}><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>,
    receipt:   <svg {...p}><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>,
    pin:       <svg {...p}><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>,
    camera:    <svg {...p}><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>,
    person:    <svg {...p}><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg>,
    speaker:   <svg {...p}><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>,
    speakerOff:<svg {...p}><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>,
    more:      <svg {...p}><circle cx="5" cy="12" r="1.6" fill={color} stroke="none"/><circle cx="12" cy="12" r="1.6" fill={color} stroke="none"/><circle cx="19" cy="12" r="1.6" fill={color} stroke="none"/></svg>,
    print:     <svg {...p}><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/><line x1="9" y1="17" x2="15" y2="17"/></svg>,
    swap:      <svg {...p}><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>,
    history:   <svg {...p}><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/><polyline points="12 7 12 12 15 14"/></svg>,
    settings:  <svg {...p}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>,
  };
  return icons[name] || null;
};

// When a numeric field's value is the placeholder "0" (or any value really)
// the cursor lands AFTER the digit on tap, so typing produces "01", "02" etc.
// Selecting the contents on focus lets the user just start typing to replace.
// Use a tiny timeout because iOS Safari resets the selection right after
// focusing if you don't.
const selectOnFocus = (e) => {
  const el = e.target;
  setTimeout(() => { try { el.select(); } catch {} }, 0);
};

// Long-press handler for iOS-style "hold to delete" interactions. Returns
// the props you spread onto the target element. The handler fires only if
// the user actually holds for the full duration without moving (cancels on
// scroll). When it fires, we also suppress the next click so a long-press
// doesn't double-trigger the tap action that's wired to the same element.
function useLongPress(onLongPress, { ms = 500, moveTolerance = 8 } = {}) {
  const timerRef = useRef(null);
  const startRef = useRef({ x: 0, y: 0 });
  const firedRef = useRef(false);

  const cancel = () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
  };

  const start = (e) => {
    firedRef.current = false;
    const t = e.touches ? e.touches[0] : e;
    startRef.current = { x: t.clientX, y: t.clientY };
    cancel();
    timerRef.current = setTimeout(() => {
      firedRef.current = true;
      // iOS haptic-ish: a 12ms vibration if the device supports it.
      try { navigator.vibrate?.(12); } catch {}
      onLongPress();
    }, ms);
  };

  const move = (e) => {
    if (!timerRef.current) return;
    const t = e.touches ? e.touches[0] : e;
    const dx = t.clientX - startRef.current.x;
    const dy = t.clientY - startRef.current.y;
    if (Math.abs(dx) > moveTolerance || Math.abs(dy) > moveTolerance) cancel();
  };

  return {
    onPointerDown: start,
    onPointerMove: move,
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    // Suppress the click that follows a successful long-press so the tap
    // handler on the same element doesn't fire (e.g. opening the invoice).
    onClickCapture: (e) => {
      if (firedRef.current) {
        e.preventDefault();
        e.stopPropagation();
        firedRef.current = false;
      }
    },
  };
}

// Version snapshot event labels (v1.28.7). Email and text sends draw in blue.
const EVENT_LABELS = { line_item_added: "Line item added", line_item_deleted: "Line item deleted", email_sent: "Email sent", sms_sent: "Text sent" };
const isBlue = (t) => t === "email_sent" || t === "sms_sent";
const TIER_LABELS = { admin: "Admin", journeyman: "Journeyman", service_tech: "Service Tech", apprentice: "Apprentice", plumber: "Plumber" };

const S = {
  btn: (v = "primary") => ({
    background: v === "primary" ? ORANGE : v === "navy" ? NAVY : v === "green" ? "#27ae60" : "#e8ecf4",
    color: v === "ghost" ? "#444" : "#fff",
    border: "none", borderRadius: 8, padding: "10px 18px",
    fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, letterSpacing: 1,
    cursor: "pointer",
  }),
  input: {
    width: "100%", minWidth: 0, maxWidth: "100%", border: "1.5px solid #dde2ee", borderRadius: 8,
    padding: "9px 12px", fontSize: 14, fontFamily: "'Barlow', sans-serif",
    outline: "none", background: "#fff", boxSizing: "border-box",
    touchAction: "manipulation",
  },
  label: {
    fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 1,
    textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif",
    display: "block", marginBottom: 4,
  },
  card: {
    background: "#fff", borderRadius: 12, marginBottom: 10, overflow: "hidden",
    boxShadow: "0 1px 6px rgba(0,0,0,0.07)",
  },
  pill: (color) => ({
    background: color + "22", color,
    fontSize: 10, fontWeight: 700, letterSpacing: 1, padding: "3px 8px",
    borderRadius: 20, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif",
  }),
};

// ─── AI Chat Panel (per-invoice with full app control) ───────────────────────
// Resize an image File to a max dimension and return a base64 data URL.
// Used by the AI chat to keep payloads sane for the Vercel function body
// limit (~4.5MB) and to cap per-photo token cost (~1500 tokens).
function resizeImageToDataUrl(file, maxDim = 1600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const scale = maxDim / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function AIChatPanel({ msgs, setMsgs, onResetChat, onAddItems, data, currentInvoice, onLocalAction, onGlobalAction, inputRef, readOnly, topInset, userLabel }) {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState("");
  // The assistant's tools read the document between steps of one message, so
  // they need the latest render's copy, not the one from when send() began.
  const docRef = useRef(currentInvoice);
  docRef.current = currentInvoice;
  const [listening, setListening] = useState(false);
  // Pending photos waiting to be sent with the next message.
  // Each entry: { dataUrl, name }.
  const [pendingPhotos, setPendingPhotos] = useState([]);
  const endRef = useRef(null);
  const panelRef = useRef(null);
  const messagesRef = useRef(null);
  // The parent passes inputRef so it can focus this input synchronously from
  // the AI button tap (needed so iOS opens the keyboard in one click). Fall
  // back to a local ref when no external one is provided.
  const localInputRef = useRef(null);
  const inputElRef = inputRef || localInputRef;
  const fileInputRef = useRef(null);
  // Only auto-scroll when new messages arrive or the loading indicator
  // toggles. Earlier this also fired on every visualViewport change, which
  // meant every keystroke (iOS keyboard animation tweaks the viewport)
  // re-scrolled the panel and made the chat feel like it was jumping.
  // Scroll within the messages div only (direct scrollTop). scrollIntoView
  // bubbles up past the overflow container on iOS Safari and scrolls the
  // outer page, which made the whole page jump on every new message.
  // Keep the whole chat between the form header and the keyboard while typing.
  // Phones report the keyboard in different ways: a visualViewport resize (Safari),
  // a late or missing event, Safari panning the page to the caret, or the app's
  // webview itself shrinking. So fitChat() measures what is visible right now
  // and is re-run on every viewport event plus a few timers after focus. It sets
  // the height on the element directly and scrolls instantly: a smooth scroll
  // started while the keyboard animates in is often cut off by iOS.
  const FULL_H = 400;
  const fullHRef = useRef(0);
  useEffect(() => {
    const note = () => { if (document.activeElement !== inputElRef.current) fullHRef.current = window.innerHeight; };
    fullHRef.current = window.innerHeight;
    window.addEventListener("resize", note);
    return () => window.removeEventListener("resize", note);
  }, []);
  const headerBottom = () => (topInset ? topInset() : 0);
  const scrollMessagesDown = () => { const m = messagesRef.current; if (m) m.scrollTop = m.scrollHeight; };
  const fitChat = () => {
    const el = panelRef.current;
    if (!el) return;
    if (document.activeElement !== inputElRef.current) { if (el.style.height !== FULL_H + "px") { el.style.height = FULL_H + "px"; scrollMessagesDown(); } return; }
    const vv = window.visualViewport;
    // Safari scrolls the page itself to reach the caret. Undo it: the form
    // panel is what should scroll, and a panned page hides the form header.
    if ((vv && vv.offsetTop > 0) || window.scrollY > 0) window.scrollTo(0, 0);
    const vTop = vv ? vv.offsetTop : 0;
    const vBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
    const keyboardUp = vBottom < (fullHRef.current || window.innerHeight) - 80;
    const top = Math.max(headerBottom(), vTop) + 6;
    const bottom = vBottom - 8;
    const h = keyboardUp ? Math.max(200, Math.min(FULL_H, Math.round(bottom - top))) : FULL_H;
    if (el.style.height !== h + "px") { el.style.height = h + "px"; scrollMessagesDown(); }
    if (!keyboardUp) return;
    let sc = el.parentElement;
    while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    if (!sc) return;
    const r = el.getBoundingClientRect();
    let delta = r.bottom - bottom;
    if (r.top - delta < top) delta = r.top - top; // never under the header
    if (Math.abs(delta) > 1) sc.scrollTop += delta;
  };
  const fitTimersRef = useRef([]);
  const scheduleFit = () => {
    fitTimersRef.current.forEach(clearTimeout);
    fitTimersRef.current = [0, 120, 300, 600, 1000, 1500].map(ms => setTimeout(() => requestAnimationFrame(fitChat), ms));
  };
  useEffect(() => {
    const vv = window.visualViewport;
    const on = () => requestAnimationFrame(fitChat);
    vv?.addEventListener("resize", on);
    vv?.addEventListener("scroll", on);
    window.addEventListener("resize", on);
    return () => { vv?.removeEventListener("resize", on); vv?.removeEventListener("scroll", on); window.removeEventListener("resize", on); fitTimersRef.current.forEach(clearTimeout); };
  }, []);
  useEffect(() => { scrollMessagesDown(); }, [msgs, loading]);

  // Hold the active recognition instance so we can stop a stuck one and
  // toggle the mic button off without crashing the whole app. iOS Safari
  // throws synchronously from start() if a recognizer is already running
  // or if mic permission is denied — both have to be caught.
  const recRef = useRef(null);
  const startListening = () => {
    // Toggle off if already listening.
    if (recRef.current) {
      try { recRef.current.stop(); } catch {}
      recRef.current = null;
      setListening(false);
      return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { alert("Voice dictation isn\u2019t supported in this browser. Try Safari on iPhone or Chrome on desktop."); return; }
    let r;
    try { r = new SR(); } catch (err) { alert("Couldn\u2019t start voice: " + (err?.message || err)); return; }
    r.lang = "en-US";
    r.onresult = e => {
      try {
        const transcript = e.results?.[0]?.[0]?.transcript || "";
        setInput(p => {
          const next = (p + " " + transcript).trim();
          if (inputElRef.current) inputElRef.current.innerText = next;
          return next;
        });
      } catch {}
    };
    r.onerror = (e) => {
      setListening(false); recRef.current = null;
      const code = e?.error;
      if (code === "not-allowed" || code === "service-not-allowed") {
        alert("Microphone permission denied. Enable it in Settings \u2192 Safari \u2192 Microphone.");
      } else if (code && code !== "aborted" && code !== "no-speech") {
        console.warn("speech recognition error:", code);
      }
    };
    r.onend = () => { setListening(false); recRef.current = null; };
    try {
      r.start();
      recRef.current = r;
      setListening(true);
    } catch (err) {
      // start() throws if called twice or before user gesture / on insecure origin.
      console.warn("speech start() threw:", err);
      recRef.current = null;
      setListening(false);
      alert("Couldn\u2019t start voice. If this keeps happening, reload the page.");
    }
  };

  // Photo handling — paperclip button picks files, we resize and stash
  // until the user hits send. Each send call includes any pending photos
  // as image content blocks, then clears the queue.
  const onPickPhotos = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = ""; // allow re-picking the same file later
    if (!files.length) return;
    const added = [];
    for (const f of files) {
      try {
        const dataUrl = await resizeImageToDataUrl(f, 1600, 0.82);
        added.push({ dataUrl, name: f.name });
      } catch (err) {
        // Skip files that won't decode — don't fail the whole pick.
      }
    }
    if (added.length) setPendingPhotos(p => [...p, ...added]);
  };
  const removePendingPhoto = (idx) => {
    setPendingPhotos(p => p.filter((_, i) => i !== idx));
  };

  const send = async () => {
    const text = input.trim();
    const hasPhotos = pendingPhotos.length > 0;
    if ((!text && !hasPhotos) || loading) return;
    setInput("");
    // The contenteditable div is uncontrolled — React's setInput("") doesn't
    // touch the DOM, so manually clear its innerText after sending.
    if (inputElRef.current) inputElRef.current.innerText = "";
    // Snapshot photos for this send and clear the input queue.
    const photosForSend = pendingPhotos;
    setPendingPhotos([]);
    const userMsg = {
      role: "user",
      text: text || (hasPhotos ? `[${photosForSend.length} photo${photosForSend.length === 1 ? "" : "s"} attached]` : ""),
      photos: photosForSend.length ? photosForSend.map(p => p.dataUrl) : undefined,
    };
    setMsgs(p => [...p, userMsg]); setLoading(true); setProgress("Thinking");
    try {
      // The estimate assistant (v1.88.0, src/docAgent.js): real tools against
      // the open document. The chat shows what the tools did, never a claim.
      const coInvoiceId = currentInvoice?.coInvoiceId !== undefined ? currentInvoice.coInvoiceId : (currentInvoice?.type !== "estimate" ? currentInvoice?.id : null);
      const coClient = currentInvoice ? (data?.clients || []).find(c => c.name === currentInvoice.client) : null;
      const coContact = {
        email: coClient?.email || currentInvoice?.clientInfo?.email || "",
        phone: coClient?.mobile || coClient?.phone || currentInvoice?.clientInfo?.phone || "",
      };
      let changeOrderBlock = "";
      if (coInvoiceId) {
        let coList = null;
        try { coList = await listChangeOrders(coInvoiceId); } catch { coList = null; }
        if (coList) changeOrderBlock = changeOrdersPromptBlock(coInvoiceId, coList, currentInvoice.tax, coContact);
      }
      const snapDoc = () => { const d = docRef.current || {}; return { items: (d.items || []).map(it => ({ ...it })), notes: d.notes, discount: d.discount, discountType: d.discountType, tax: d.tax, payments: d.payments, client: d.client, clientInfo: d.clientInfo }; };
      const before = snapDoc();
      const ctx = {
        getDoc: () => ({ doc: docRef.current || {}, coMode: docRef.current?.coModeSeq || null }),
        act: (a) => onLocalAction ? onLocalAction(a) : false,
        calcTotals,
        savedItems: data?.savedItems || [],
        invoices: data?.invoices || [],
        userLabel,
        changeOrderBlock,
        runChangeOrder: coInvoiceId ? (order) => runChangeOrderAction({ ...order, taxPct: currentInvoice?.tax }, {
          invoiceId: coInvoiceId, isInvoice: true, phone: coContact.phone, email: coContact.email, photos: userMsg.photos || [],
        }) : null,
        sessionLog: () => ({
          changes: msgs.flatMap(m => (m.changes || []).filter(c => !m.undone)),
          assumptions: msgs.flatMap(m => (m.undone ? [] : (m.assumptions || []))),
        }),
      };
      const out = await runDocMessage({ priorMsgs: msgs, text: userMsg.text, photos: photosForSend.map(p => p.dataUrl), ctx, onProgress: setProgress });
      const changed = out.changes.length > 0;
      setMsgs(p => [...p, {
        role: "assistant",
        text: out.reply || (changed ? "" : "I didn't change anything. Say it another way?"),
        ...(changed ? { changes: out.changes, undo: before } : {}),
        ...(out.assumptions.length ? { assumptions: out.assumptions } : {}),
        ...(out.drafts.length ? { drafts: out.drafts } : {}),
      }]);
      db.logAiChat({ surface: "line_items", invoiceId: currentInvoice?.id || null, prompt: userMsg.text, reply: [out.reply, ...out.changes.map(c => "• " + c.text), ...(out.assumptions.length ? ["Assumed: " + out.assumptions.join("; ")] : [])].filter(Boolean).join("\n"), actions: out.changes.filter(c => c.kind === "add" || c.kind === "update").map(c => ({ name: c.name, price: c.price, qty: c.qty || 1 })), photos: photosForSend.length, model: "claude-opus-5-5" });
    } catch (e) { setMsgs(p => [...p, { role: "assistant", text: "Something went wrong: " + e.message + ". Nothing was changed by this message." }]); }
    setLoading(false); setProgress("");
  };

  // Undo one assistant message: back to the document as it was before it.
  const undoMsg = async (i) => {
    const m = msgs[i];
    if (!m?.undo || m.undone || !onLocalAction) return;
    const ok = await onLocalAction({ action: "restore_doc", snapshot: m.undo });
    if (ok) setMsgs(p => p.map((x, k) => k === i ? { ...x, undone: true } : x));
  };

  // Keep the chat panel in normal page flow at a stable height. iOS handles
  // scrolling the focused input into view on its own. Earlier versions tried
  // to promote the panel to a fixed overlay tied to visualViewport metrics
  // and lock body scroll on focus — that combination made the box visibly
  // shift around on every keystroke as the keyboard animated.
  const containerStyle = { position: "relative", height: FULL_H, background: "#f4f6fa", borderRadius: 12, overflow: "hidden", border: "1.5px solid #dde2ee" };

  return (
    <div ref={panelRef} data-no-swipe="true" style={containerStyle}>
      <style>{`@keyframes bounce{0%,80%,100%{transform:translateY(0)}40%{transform:translateY(-8px)}}`}</style>
      {msgs.length > 1 && onResetChat && (
        <button
          onClick={() => { if (confirm("Clear this invoice's chat history?")) onResetChat(); }}
          title="Clear chat"
          style={{ position: "absolute", top: 8, right: 10, zIndex: 5, background: "rgba(255,255,255,0.92)", border: "1px solid #dde2ee", borderRadius: 16, padding: "4px 10px", fontSize: 11, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, color: "#888", letterSpacing: 1, cursor: "pointer", textTransform: "uppercase", boxShadow: "0 1px 4px rgba(0,0,0,0.08)" }}
        >Clear</button>
      )}
      <div ref={messagesRef} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 62, overflowY: "auto", overscrollBehavior: "contain", padding: 14 }}>
        {msgs.map((m, i) => (
          <div key={i} style={{ marginBottom: 10, display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}>
            <div style={{ maxWidth: "85%", background: m.role === "user" ? NAVY : "#fff", color: m.role === "user" ? "#fff" : "#1a1a1a", borderRadius: m.role === "user" ? "14px 14px 4px 14px" : "14px 14px 14px 4px", padding: "10px 13px", fontSize: 13, lineHeight: 1.55, boxShadow: "0 1px 4px rgba(0,0,0,0.09)" }}>
              {m.photos?.length > 0 && (
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: m.text ? 6 : 0 }}>
                  {m.photos.map((src, j) => (
                    <img key={j} src={src} alt="" style={{ width: 80, height: 80, borderRadius: 6, objectFit: "cover" }} />
                  ))}
                </div>
              )}
              {m.text}
              {(m.changes || []).length > 0 && (
                <div style={{ marginTop: m.text ? 8 : 0, display: "flex", flexDirection: "column", gap: 3, opacity: m.undone ? 0.45 : 1, textDecoration: m.undone ? "line-through" : "none" }}>
                  {m.changes.map((c, k) => (
                    <div key={k} style={{ fontSize: 13, color: "#1a1a1a", display: "flex", gap: 6 }}><span style={{ color: "#1e8e3e", fontWeight: 700 }}>✓</span><span>{c.text}</span></div>
                  ))}
                </div>
              )}
              {(m.assumptions || []).length > 0 && !m.undone && (
                <div style={{ marginTop: 6, fontSize: 12, color: "#777" }}>Assumed: {m.assumptions.join("; ")}</div>
              )}
              {m.undo && (
                m.undone
                  ? <div style={{ marginTop: 6, fontSize: 12, color: "#777" }}>Undone.</div>
                  : i === msgs.map(x => !!(x.undo && !x.undone)).lastIndexOf(true) && (
                    <button type="button" onClick={() => undoMsg(i)} style={{ marginTop: 8, background: "#f0f2f8", border: "1px solid #dde2ee", borderRadius: 14, padding: "4px 12px", fontSize: 12, fontWeight: 700, color: NAVY, cursor: "pointer" }}>Undo</button>
                  )
              )}
              {(m.drafts || []).map((d, k) => (
                <SendDraftCard key={k} draft={d}
                  onUpdate={(patch) => setMsgs(p => p.map((x, j) => j === i ? { ...x, drafts: (x.drafts || []).map((y, n) => n === k ? { ...y, ...patch } : y) } : x))}
                  sendSms={async ({ phone, message, invoiceId }) => {
                    const r = await sendLisaText({ phone, message, invoice: invoiceId ? (data?.invoices || []).find(x => x.id === invoiceId) : null });
                    return r;
                  }} />
              ))}
              {m.estimate && (
                <div style={{ marginTop: 10, borderTop: "1px solid #e8ecf4", paddingTop: 8 }}>
                  {m.estimate.items.map((it, j) => (
                    <div key={j} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 5 }}>
                      <span style={{ color: "#ccd" }}>{it.name || it.desc}</span>
                      <strong style={{ color: ORANGE, marginLeft: 8 }}>{fmt(calcItemTotal(it))}</strong>
                    </div>
                  ))}
                  <button onClick={() => { onAddItems(m.estimate.items, m.estimate.notes); setMsgs(p => [...p, { role: "assistant", text: "✓ Items added!" }]); }} style={{ ...S.btn("primary"), width: "100%", marginTop: 10, fontSize: 13 }}>+ Add to Invoice</button>
                </div>
              )}
            </div>
          </div>
        ))}
        {loading && <div style={{ display: "flex", marginBottom: 10 }}><div style={{ background: "#fff", borderRadius: "14px 14px 14px 4px", padding: "12px 16px", boxShadow: "0 1px 4px rgba(0,0,0,0.08)", display: "flex", gap: 5 }}>{[0,1,2].map(i => <span key={i} style={{ width: 8, height: 8, borderRadius: "50%", background: ORANGE, display: "inline-block", animation: `bounce 1s ${i*0.18}s infinite` }}/>)}{progress && <span style={{ fontSize: 12, color: "#777", marginLeft: 6, alignSelf: "center" }}>{progress}…</span>}</div></div>}
        <div ref={endRef} />
      </div>
      {/* Pending-photos thumbnail strip, shown above the input bar when
          Jake has attached photos but hasn't sent yet. */}
      {pendingPhotos.length > 0 && (
        <div style={{ position: "absolute", bottom: 62, left: 0, right: 0, background: "#fff", borderTop: "1px solid #dde2ee", padding: "8px 10px", display: "flex", gap: 6, flexWrap: "wrap", maxHeight: 90, overflowY: "auto" }}>
          {pendingPhotos.map((p, i) => (
            <div key={i} style={{ position: "relative", width: 56, height: 56, borderRadius: 8, backgroundImage: `url('${p.dataUrl}')`, backgroundSize: "cover", backgroundPosition: "center", border: "1px solid #dde2ee" }}>
              <button
                onClick={() => removePendingPhoto(i)}
                aria-label="Remove photo"
                style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: "50%", background: "#c33", color: "#fff", border: "none", cursor: "pointer", fontSize: 13, lineHeight: 1, padding: 0 }}
              >×</button>
            </div>
          ))}
        </div>
      )}
      <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, minHeight: 62, background: "#fff", borderTop: "1px solid #dde2ee", display: "flex", alignItems: "flex-end", gap: 8, padding: "12px 10px" }}>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: "none" }}
          onChange={onPickPhotos}
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          aria-label="Attach photos"
          title="Attach photos"
          style={{ width: 40, height: 40, flexShrink: 0, borderRadius: 8, border: "none", background: "#f0f2f8", color: "#666", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
        ><Icon name="paperclip" size={18} /></button>
        <button onClick={startListening} style={{ width: 40, height: 40, flexShrink: 0, borderRadius: 8, border: "none", background: listening ? ORANGE : "#f0f2f8", color: listening ? "#fff" : "#666", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="mic" size={18} /></button>
        {/*
          Use a contenteditable div instead of <input>/<textarea> so iOS
          Safari doesn't render its contact-autofill suggestion bar (with
          the user's email and the up/down/checkmark form-navigation
          arrows). Safari only shows that bar for true form fields; a
          contenteditable element is treated as rich text and gets a clean
          keyboard with just the standard predictions row.
        */}
        <div
          ref={inputElRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-label="Job description"
          aria-multiline="true"
          spellCheck={true}
          data-placeholder={listening ? "Listening…" : "Describe a job…"}
          style={{ flex: 1, minHeight: 38, maxHeight: 120, border: "1.5px solid #dde2ee", borderRadius: 8, padding: "9px 12px", fontSize: 16, fontFamily: "'Barlow', sans-serif", outline: "none", background: "#f8f9fc", minWidth: 0, lineHeight: "20px", overflowY: "auto", overflowX: "hidden", whiteSpace: "pre-wrap", overflowWrap: "anywhere", WebkitUserModify: "read-write-plaintext-only" }}
          onInput={e => setInput(e.currentTarget.innerText)}
          onFocus={() => {
            // fitChat() places the chat once the keyboard is up; see above.
            scheduleFit();
          }}
          onBlur={() => scheduleFit()}
          // No Enter-to-send. Enter inserts a newline; the Send button is the
          // only way to submit. Mobile-friendly since Shift+Enter doesn't
          // exist on iOS keyboards.
          onPaste={e => {
            // Force plaintext paste so rich content (e.g. styled text from
            // Notes) doesn't bring HTML formatting into the chat input.
            e.preventDefault();
            const text = (e.clipboardData || window.clipboardData).getData("text");
            document.execCommand("insertText", false, text);
          }}
        />
        <style>{`
          [contenteditable][data-placeholder]:empty::before {
            content: attr(data-placeholder);
            color: #aab1bf;
            pointer-events: none;
          }
        `}</style>
        <button onClick={send} style={{ width: 40, height: 40, flexShrink: 0, borderRadius: 8, border: "none", background: NAVY, color: "#fff", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="send" size={17} /></button>
      </div>
    </div>
  );
}

// ─── Payment Modal ────────────────────────────────────────────────────────────
function PaymentModal({ invoice, onClose, onSave, existingPayment }) {
  const t = calcTotals(invoice);
  const isEstimate = invoice.type === "estimate";
  const isEdit = !!existingPayment;
  // Late fee owed on this invoice (zero for estimates / not-overdue / waived).
  // The emailed invoice and public view both show balance + fee, so that's the
  // amount the customer actually pays — default and overpay checks must match.
  const lateFeeInfo = calcLateFee(invoice, t);
  const lateFee = lateFeeInfo.fee || 0;
  const owedWithFee = Math.max(0, t.balance + lateFee);
  // Estimates default the amount field to empty (deposits are usually a
  // partial sum) — invoices default to the full remaining balance + late fee.
  // In edit mode, pre-populate from the existing payment instead.
  const [amount, setAmount] = useState(isEdit ? String(existingPayment.amount ?? "") : (isEstimate ? "" : owedWithFee.toFixed(2)));
  // Stored methods are not always the option's exact spelling: the AI agent and
  // outside writers pass through whatever they were given ("check"). canonicalMethod
  // folds the casing and keeps an unknown value as-is, so the select never falls
  // back to its first option and a save rewrites a real method to Cash.
  const [method, setMethod] = useState(() => canonicalMethod(isEdit ? existingPayment.method : "") || "Cash");
  const methodOptions = PAYMENT_METHODS.includes(method) ? PAYMENT_METHODS : [...PAYMENT_METHODS, method];
  const [date, setDate] = useState(isEdit ? (existingPayment.date || today()) : today());
  const [note, setNote] = useState(isEdit ? (existingPayment.note || "") : (isEstimate ? "Down payment" : ""));
  const parsedAmt = parseFloat(amount) || 0;
  // In edit mode the existing payment is already in the array, so exclude its
  // prior amount before adding the (possibly changed) new amount.
  const otherPaid = (invoice.payments || []).reduce((s, p) => s + (isEdit && p.id === existingPayment.id ? 0 : p.amount), 0);
  const newPaid = otherPaid + parsedAmt;
  const willOverpay = newPaid > t.total + lateFee + 0.01;
  // Compute updated status for a given payments array (shared by save/delete).
  const computeStatus = (payments) => {
    if (isEstimate) return invoice.status;
    const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
    // "paid" requires covering the principal AND the late fee. Recompute the
    // fee against the payment set so a payment dated on/before the due date
    // correctly lowers the base.
    const feeAfter = calcLateFee({ ...invoice, payments }, calcTotals({ ...invoice, payments })).fee || 0;
    return totalPaid >= t.total + feeAfter - 0.01 ? "paid" : totalPaid > 0 ? "partial" : (invoice.status === "net30" ? "net30" : "outstanding");
  };
  const save = () => {
    let payments;
    if (isEdit) {
      // Replace the matching payment in place; preserve any other fields (e.g.
      // surcharge) by spreading the original before overriding edited fields.
      payments = (invoice.payments || []).map(p =>
        p.id === existingPayment.id ? { ...p, amount: parsedAmt, method, date, note: note.trim() } : p
      );
    } else {
      const payment = { id: Date.now(), amount: parsedAmt, method, date, note: note.trim() };
      payments = [...(invoice.payments || []), payment];
    }
    onSave({ ...invoice, payments, status: computeStatus(payments) });
    onClose();
  };
  const handleDelete = () => {
    if (!window.confirm("Delete this payment?")) return;
    const payments = (invoice.payments || []).filter(p => p.id !== existingPayment.id);
    onSave({ ...invoice, payments, status: computeStatus(payments) });
    onClose();
  };
  // Portal to body so the fixed overlay docks to the viewport, not the
  // transformed/scrollable form container it's rendered inside. Without this,
  // the sheet floats wherever the form is scrolled instead of the screen bottom.
  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 2000, display: "flex", alignItems: "flex-end" }}>
      <div style={{ background: "#fff", width: "100%", borderRadius: "16px 16px 0 0", padding: 24, maxWidth: 480, margin: "0 auto", boxSizing: "border-box", paddingBottom: "max(24px, env(safe-area-inset-bottom))" }}>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20, marginBottom: 4 }}>{isEdit ? "Edit Payment" : (isEstimate ? "Record Down Payment" : "Record Payment")}</div>
        <div style={{ fontSize: 13, color: "#888", marginBottom: 16 }}>{invoice.id} · {isEstimate ? `Estimate Total: ${fmt(t.total)} · Remaining: ${fmt(Math.max(0, t.balance))}` : (lateFee > 0 ? `Balance: ${fmt(Math.max(0, t.balance))} + late fee ${fmt(lateFee)} = ${fmt(owedWithFee)}` : `Balance: ${fmt(Math.max(0, t.balance))}`)}</div>
        <div style={{ marginBottom: 12 }}>
          <label style={S.label}>Amount</label>
          <input type="number" style={{ ...S.input, borderColor: willOverpay ? "#cc4444" : undefined }} value={amount} onChange={e => setAmount(e.target.value)} onFocus={selectOnFocus} step="0.01" />
          {willOverpay && <div style={{ fontSize: 11, color: "#cc4444", marginTop: 3 }}>⚠ Overpayment — exceeds balance by {fmt(newPaid - (t.total + lateFee))}</div>}
        </div>
        <div style={{ marginBottom: 12 }}><label style={S.label}>Method</label><select style={S.input} value={method} onChange={e => setMethod(e.target.value)}>{methodOptions.map(m => <option key={m}>{m}</option>)}</select></div>
        <div style={{ marginBottom: 12 }}><label style={S.label}>Date</label><input type="date" style={S.input} value={date} onChange={e => setDate(e.target.value)} /></div>
        <div style={{ marginBottom: 20 }}><label style={S.label}>Note <span style={{ fontWeight: 400, color: "#aaa", textTransform: "none", letterSpacing: 0 }}>(optional)</span></label><input style={S.input} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Check #1042" /></div>
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={onClose} style={{ ...S.btn("ghost"), flex: 1 }}>Cancel</button>
          <button onClick={save} style={{ ...S.btn("green"), flex: 2 }}>{isEdit ? "Update Payment" : "Save Payment"}</button>
        </div>
        {isEdit && (
          <button onClick={handleDelete} style={{ background: "none", border: "1px solid #e74c3c", color: "#e74c3c", borderRadius: 8, padding: "10px 14px", fontSize: 14, cursor: "pointer", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 0.5, width: "100%", marginTop: 10 }}>Delete Payment</button>
        )}
      </div>
    </div>,
    document.body
  );
}

// ─── Send Method Sheet ──────────────────────────────────────────────────────
// Small bottom sheet shown when Jake taps Send. Lets him pick Email (opens
// ConfirmSendModal) or Text Message (opens iOS Messages with the public
// trackable link prefilled). On the Text path we also record a "sent" event.
function SendMethodSheet({ kind, invoice, client, onClose, onPickEmail, onPickText }) {
  const isEstimate = kind === "estimate";
  const phone = client?.phone || "";
  const hasPhone = !!phone.replace(/\D/g, "");
  return createPortal(
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(10,22,40,0.55)", zIndex: 2000, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div onClick={e => e.stopPropagation()} style={{ width: "100%", maxWidth: 480, background: "#fff", borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: "6px 0 max(20px, env(safe-area-inset-bottom))" }}>
        <div style={{ width: 40, height: 4, background: "#dde2ee", borderRadius: 2, margin: "6px auto 14px" }} />
        <div style={{ padding: "0 20px 4px", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: NAVY, letterSpacing: 1, textTransform: "uppercase" }}>
          Send {isEstimate ? "estimate" : "invoice"}
        </div>
        <div style={{ padding: "0 20px", fontSize: 12, color: "#888", marginBottom: 14 }}>
          How would you like to send this to {client?.name || "the client"}?
        </div>
        <div style={{ padding: "0 16px", display: "flex", flexDirection: "column", gap: 10 }}>
          <button onClick={onPickEmail} style={{ ...S.btn("navy"), display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", justifyContent: "flex-start" }}>
            <Icon name="mail" size={18} color="#fff" />
            <div style={{ textAlign: "left" }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Email</div>
              <div style={{ fontSize: 11, opacity: 0.85, fontWeight: 500 }}>{client?.email || "Add an email address"}</div>
            </div>
          </button>
          <button onClick={onPickText} disabled={!hasPhone} style={{ ...S.btn(hasPhone ? "green" : "ghost"), display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", justifyContent: "flex-start", opacity: hasPhone ? 1 : 0.55 }}>
            <Icon name="phone" size={18} color={hasPhone ? "#fff" : "#888"} />
            <div style={{ textAlign: "left" }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>Text Message</div>
              <div style={{ fontSize: 11, opacity: 0.85, fontWeight: 500 }}>{hasPhone ? phone : "No phone on file for this client"}</div>
            </div>
          </button>
          <button onClick={onClose} style={{ ...S.btn("ghost"), padding: "12px 16px", marginTop: 4 }}>Cancel</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Confirm Send Modal ──────────────────────────────────────────────────────────
// Default email & text message templates. These can be overridden per-user
// from the Settings tab — the override is stored in the Supabase `settings`
// table by key. The renderTemplate helper below substitutes variables:
//   {name}  → recipient name
//   {id}    → invoice/estimate id (e.g. INV0756)
//   {total} → formatted total ($1,234.56)
//   {link}  → trackable public viewer URL
//   {type}  → "invoice" or "estimate"
const DEFAULT_INVOICE_MESSAGE = `Aloha {name},

Please find your invoice attached for the completed work. Payment is due upon receipt. Kindly submit payment at your earliest convenience.

If you have any questions or need assistance with payment, please feel free to reach out.

Mahalo,
HI Grade Plumbing`;

// Default body when the invoice is already paid in full — sending becomes a
// receipt + thank-you instead of a payment request. The send modal swaps to
// this template automatically when calcTotals(invoice).balance <= 0.01 and
// at least one payment row exists.
const DEFAULT_INVOICE_PAID_MESSAGE = `Aloha {name},

Mahalo for your payment. This email confirms that your invoice {id} has been paid in full.

We truly appreciate the opportunity to work with you and your trust in HI Grade Plumbing. If you ever need anything else — a repair, a quote, or just a question — we're a phone call away.

Mahalo,
HI Grade Plumbing`;

const DEFAULT_ESTIMATE_MESSAGE = `Aloha {name},

Mahalo for the opportunity to provide an estimate for your project. Please review the details below and tap "Review & Sign" when you're ready to approve the work.

Let me know if you have any questions or would like to discuss any adjustments.

Mahalo,
HI Grade Plumbing`;

const DEFAULT_INVOICE_TEXT = `Aloha {name},

Here is your invoice {id} from HI Grade Plumbing for {total}. Tap the link to view and pay:
{link}

Mahalo,
HI Grade Plumbing`;

// Text when the invoice is already paid in full: a receipt, never "view and
// pay". The email already switched (DEFAULT_INVOICE_PAID_MESSAGE); the text
// did not until v1.85.20. Same wording as the automatic receipt in
// api/_lib/receipt.js.
const DEFAULT_INVOICE_PAID_TEXT = `Aloha {name},

Mahalo for your payment! Your invoice {id} for {total} is paid in full. Here is your receipt:
{link}

Mahalo,
HI Grade Plumbing`;

const DEFAULT_ESTIMATE_TEXT = `Aloha {name},

Here is your estimate {id} from HI Grade Plumbing for {total}. Tap the link to review and sign:
{link}

Mahalo,
HI Grade Plumbing`;

// Payment instructions printed on every invoice and estimate (public viewer +
// printable PDF). Customizable in Settings. Mirrors the wording Jake had on
// his old InvoiceSimple invoices.
const DEFAULT_PAYMENT_INSTRUCTIONS = `Payment is due upon receipt unless otherwise agreed in writing. Accepted forms of payment include cash, check, or electronic payment.

Any unpaid balance exceeding 30 days from the invoice date will be subject to a finance charge of {rate}% per month ({rateAnnual}% annually) applied to the outstanding balance until paid in full.

Customer agrees to pay all costs associated with the collection of unpaid balances, including administrative fees, collection agency fees, and legal expenses if applicable.

BY CHECK
HI Grade Plumbing LLC

VENMO
@HIGP808`;

// Default monthly finance-charge rate when an invoice goes >30 days past due.
const DEFAULT_LATE_FEE_RATE = 1.5; // percent per month

// Online payment surcharge. OFF by default since 2026-11-15.
//
// It ran at 3.49% + $0.49 (PayPal's wallet rate, not its card rate) from
// launch until then. The comment that used to sit here claimed three
// compliance conditions were met. Two were not:
//   * Visa caps a surcharge at 3% of the transaction. 3.49% is over that,
//     and over our own cost of acceptance too, since PayPal's card rate is
//     2.99% + $0.49.
//   * Surcharging debit is barred nationwide (Durbin plus network rules).
//     Nothing in api/paypal-*.js ever excluded debit. The fee is computed at
//     order creation, before the buyer picks a funding source, so PayPal
//     cannot tell us the card type in time to exclude it.
// Disclosure, the third condition, was genuinely met.
//
// 16 payments were surcharged in all, $400.33 collected. Turning it off
// costs about $336/yr at current online volume.
//
// The machinery is kept rather than deleted so it can be re-enabled from
// Settings. Do not turn it back on without solving debit detection first.
// Stripe ACH (0.8%, capped at $5) removes most of the reason to want it.
const DEFAULT_SURCHARGE_PCT = 3.49;   // percent of balance
const DEFAULT_SURCHARGE_FLAT = 0.49;  // flat fee in dollars
const DEFAULT_SURCHARGE_ENABLED = false;

// Substitute the supported template variables. Missing values fall back to
// sensible blanks so customer-facing copy never shows raw placeholders.
function renderTemplate(tpl, vars) {
  if (!tpl) return "";
  const rate = vars.rate != null ? Number(vars.rate).toString() : "";
  const rateAnnual = vars.rate != null ? (Number(vars.rate) * 12).toString() : "";
  return tpl
    .replaceAll("{name}",  vars.name  || "there")
    .replaceAll("{id}",    vars.id    || "")
    .replaceAll("{total}", vars.total || "")
    .replaceAll("{link}",  vars.link  || "")
    .replaceAll("{type}",  vars.type  || "document")
    .replaceAll("{rate}",       rate)
    .replaceAll("{rateAnnual}", rateAnnual);
}

// Lightweight global cache of saved template overrides so deep components
// (ConfirmSendModal, sendViaText) can read them without prop-drilling. The
// data layer hydrates this on app load and the SettingsTab updates it when
// the user saves a new template.
const messageTemplates = {
  email_invoice:  null, // null = use default
  email_estimate: null,
  text_invoice:   null,
  text_estimate:  null,
  payment_instructions: null,
  late_fee_rate:  null, // null = use DEFAULT_LATE_FEE_RATE
  estimate_valid_days: null, // null = use DEFAULT_ESTIMATE_VALID_DAYS
  surcharge_enabled: null, // null = use DEFAULT_SURCHARGE_ENABLED
  surcharge_pct:     null, // null = use DEFAULT_SURCHARGE_PCT
  surcharge_flat:    null, // null = use DEFAULT_SURCHARGE_FLAT
  // Per-platform review request toggles. When enabled, the bottom of
  // invoice emails (not estimates) gets a friendly "leave us a review"
  // footer with a button per active platform. Google stays off by
  // default until the business is verified on Google.
  review_yelp_enabled:   null, // null = use DEFAULT_REVIEW_YELP_ENABLED
  review_yelp_url:       null, // null = use DEFAULT_REVIEW_YELP_URL
  review_google_enabled: null, // null = use DEFAULT_REVIEW_GOOGLE_ENABLED
  review_google_url:     null, // null = use DEFAULT_REVIEW_GOOGLE_URL
};

// Review-request defaults. Yelp link is the live HI Grade Plumbing page;
// Google stays empty + disabled until the business is verified on Google.
const DEFAULT_REVIEW_YELP_ENABLED = false;
const DEFAULT_REVIEW_YELP_URL = 'https://www.yelp.com/biz/hi-grade-plumbing-honolulu';
const DEFAULT_REVIEW_GOOGLE_ENABLED = false;
const DEFAULT_REVIEW_GOOGLE_URL = '';

// Resolve the active set of review platforms to advertise in invoice
// emails. Returns an array of { platform, url } in display order, only
// including platforms that are both enabled AND have a usable URL.
function resolveReviewLinks() {
  const out = [];
  const yEn = messageTemplates.review_yelp_enabled;
  const yEnabled = yEn == null ? DEFAULT_REVIEW_YELP_ENABLED : !!yEn;
  const yUrl = String(messageTemplates.review_yelp_url ?? DEFAULT_REVIEW_YELP_URL ?? '').trim();
  if (yEnabled && yUrl) out.push({ platform: 'yelp', url: yUrl });

  const gEn = messageTemplates.review_google_enabled;
  const gEnabled = gEn == null ? DEFAULT_REVIEW_GOOGLE_ENABLED : !!gEn;
  const gUrl = String(messageTemplates.review_google_url ?? DEFAULT_REVIEW_GOOGLE_URL ?? '').trim();
  if (gEnabled && gUrl) out.push({ platform: 'google', url: gUrl });

  return out;
}

// Resolve the active online-payment surcharge config (saved override or
// built-in default). Returns { enabled, pct, flat }.
function resolveSurchargeConfig() {
  const en = messageTemplates.surcharge_enabled;
  const pct = messageTemplates.surcharge_pct;
  const flat = messageTemplates.surcharge_flat;
  return {
    enabled: en == null ? DEFAULT_SURCHARGE_ENABLED : !!en,
    pct:     pct == null  ? DEFAULT_SURCHARGE_PCT  : Number(pct),
    flat:    flat == null ? DEFAULT_SURCHARGE_FLAT : Number(flat),
  };
}

// Compute the surcharge for paying `amount` online. Returns 0 fee when the
// surcharge is disabled or the amount is non-positive. The fee is rounded
// to two decimals so the customer-facing total matches what we send to
// PayPal exactly (no penny drift between display and charge).
function calcSurcharge(amount, cfg) {
  const c = cfg || resolveSurchargeConfig();
  if (!c.enabled) return { enabled: false, pct: c.pct, flat: c.flat, fee: 0, total: Number(amount) || 0 };
  const base = Math.max(0, Number(amount) || 0);
  if (base <= 0) return { enabled: true, pct: c.pct, flat: c.flat, fee: 0, total: 0 };
  const fee = +(base * (c.pct / 100) + c.flat).toFixed(2);
  return { enabled: true, pct: c.pct, flat: c.flat, fee, total: +(base + fee).toFixed(2) };
}

// Resolve the active payment-instructions template (saved override or
// built-in default) with variables substituted. Used everywhere we render
// the instructions: PDFPreview, public viewer, printable PDF.
function resolvePaymentInstructions() {
  const tpl = messageTemplates.payment_instructions || DEFAULT_PAYMENT_INSTRUCTIONS;
  const rate = messageTemplates.late_fee_rate != null ? Number(messageTemplates.late_fee_rate) : DEFAULT_LATE_FEE_RATE;
  return renderTemplate(tpl, { rate });
}

// Compute the late-fee surcharge for an invoice. Returns 0 unless the invoice
// is past-due AND has an outstanding balance. We charge one full monthly
// period for every 30 days past the due date (matches "per month" wording on
// the instructions). Estimates never accrue a fee.
function calcLateFee(form, t) {
  if (!form || form.type === 'estimate') return { months: 0, fee: 0 };
  if (form.lateFeeWaived) return { months: 0, fee: 0 };
  if (!form.dueDate) return { months: 0, fee: 0 };
  const due = new Date(form.dueDate);
  if (isNaN(due)) return { months: 0, fee: 0 };
  // The fee is charged on the balance that was OVERDUE as of the due date.
  // Payments dated on/before the due date (e.g. a down payment made at
  // signing) reduce that base; payments made afterward are the customer
  // settling the overdue amount and do NOT shrink the base, so the accrued
  // fee "sticks" until principal + fee is actually paid. We deliberately do
  // not use t.paid (all payments) here, which would let the payoff erase the
  // fee before it could be collected.
  const total = t?.total || 0;
  const paidByDue = (form.payments || []).reduce((s, p) => {
    const pd = p.date ? new Date(p.date) : null;
    return s + ((pd && !isNaN(pd) && pd <= due) ? (Number(p.amount) || 0) : 0);
  }, 0);
  const baseBalance = Math.max(0, total - paidByDue);
  if (baseBalance <= 0) return { months: 0, fee: 0 };
  const now = new Date();
  const ms = now - due;
  if (ms <= 30 * 24 * 60 * 60 * 1000) return { months: 0, fee: 0 }; // grace 30 days
  const months = Math.floor(ms / (30 * 24 * 60 * 60 * 1000));
  const rate = messageTemplates.late_fee_rate != null ? Number(messageTemplates.late_fee_rate) : DEFAULT_LATE_FEE_RATE;
  const fee = +(baseBalance * (rate / 100) * months).toFixed(2);
  return { months, fee, rate };
}

// Sync the in-memory cache from the freshly loaded settings map. Called
// after every db.loadAll() so the modals & SMS path always see the latest.
function hydrateTemplatesFromSettings(settings) {
  if (!settings) return;
  messageTemplates.email_invoice  = settings.email_invoice_template  || null;
  messageTemplates.email_estimate = settings.email_estimate_template || null;
  messageTemplates.text_invoice   = settings.text_invoice_template   || null;
  messageTemplates.text_estimate  = settings.text_estimate_template  || null;
  messageTemplates.payment_instructions = settings.payment_instructions_template || null;
  // Late-fee rate is stored as a numeric string. Empty/missing falls back to
  // the built-in default so older backups still render correctly.
  const r = settings.late_fee_rate;
  messageTemplates.late_fee_rate = (r != null && r !== "" && !isNaN(Number(r))) ? Number(r) : null;
  // How long an estimate stays valid. Same string-in-settings shape.
  const evd = settings.estimate_valid_days;
  messageTemplates.estimate_valid_days =
    (evd != null && evd !== "" && !isNaN(Number(evd)) && Number(evd) > 0) ? Number(evd) : null;
  // Surcharge config — stored as strings ("true"/"false" or numeric).
  const se = settings.surcharge_enabled;
  messageTemplates.surcharge_enabled = (se == null || se === "") ? null : (se === "true" || se === true);
  const sp = settings.surcharge_pct;
  messageTemplates.surcharge_pct = (sp != null && sp !== "" && !isNaN(Number(sp))) ? Number(sp) : null;
  const sf = settings.surcharge_flat;
  messageTemplates.surcharge_flat = (sf != null && sf !== "" && !isNaN(Number(sf))) ? Number(sf) : null;
  // Review request toggles + URLs. Stored as plain strings ("true"/"false"
  // for booleans, raw URL for the link). Missing/empty falls back to the
  // built-in default in resolveReviewLinks().
  const ryEn = settings.review_yelp_enabled;
  messageTemplates.review_yelp_enabled = (ryEn == null || ryEn === "") ? null : (ryEn === "true" || ryEn === true);
  messageTemplates.review_yelp_url = (settings.review_yelp_url == null || settings.review_yelp_url === "") ? null : String(settings.review_yelp_url);
  const rgEn = settings.review_google_enabled;
  messageTemplates.review_google_enabled = (rgEn == null || rgEn === "") ? null : (rgEn === "true" || rgEn === true);
  messageTemplates.review_google_url = (settings.review_google_url == null || settings.review_google_url === "") ? null : String(settings.review_google_url);
}

function TextPreviewModal({ kind, phone, body, error, sending, onChange, onSend, onClose }) {
  const isEstimate = kind === "estimate";
  return createPortal(
    <div onClick={() => !sending && onClose()} style={{ position: "fixed", inset: 0, background: "rgba(10,22,40,0.55)", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ width: "100%", maxWidth: 480, background: "#fff", borderRadius: 14, padding: 20 }}>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: NAVY, letterSpacing: 1, textTransform: "uppercase" }}>
          Send {isEstimate ? "Estimate" : "Invoice"} by Text
        </div>
        <div style={{ fontSize: 12, color: "#888", margin: "4px 0 12px" }}>To: {phone}</div>
        <textarea
          value={body}
          onChange={e => onChange(e.target.value)}
          rows={8}
          disabled={sending}
          style={{ ...S.input, width: "100%", boxSizing: "border-box", resize: "vertical", fontSize: 14, lineHeight: 1.4 }}
        />
        {error && <div style={{ color: "#c0392b", fontSize: 12, marginTop: 8 }}>{error}</div>}
        <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
          <button onClick={onSend} disabled={sending || !body.trim()} style={{ ...S.btn("green"), flex: 1, opacity: sending || !body.trim() ? 0.6 : 1 }}>
            {sending ? "Sending..." : "Send via Lisa"}
          </button>
          <button onClick={onClose} disabled={sending} style={{ ...S.btn("ghost"), flex: 1 }}>Cancel</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function ConfirmSendModal({ kind, invoice, client, onClose, onConfirm, sending }) {
  // kind: "invoice" | "estimate"
  const availEmails = [client?.email, client?.email2].filter(Boolean);
  // Pre-check the first saved email. User can toggle any saved email and
  // add unlimited extra addresses via the + field.
  const [checkedEmails, setCheckedEmails] = useState(() => new Set(client?.email ? [client.email] : []));
  const [extraEmails, setExtraEmails]     = useState([]);
  const [extraInput, setExtraInput]       = useState("");
  const [ccAdmin, setCcAdmin]             = useState(true);
  const [name, setName]                   = useState(client?.name || invoice?.client || "");
  const t = calcTotals(invoice);
  const isEstimate = kind === "estimate";
  // All recipients: checked client emails (in order) + manually added extras.
  // First = TO, rest = CC.
  const orderedChecked = availEmails.filter(a => checkedEmails.has(a));
  const allRecipients  = [...orderedChecked, ...extraEmails];
  const valid = allRecipients.length > 0 && /\S+@\S+\.\S+/.test(allRecipients[0]);

  const toggleClient = (addr) => {
    setCheckedEmails(prev => {
      const next = new Set(prev);
      if (next.has(addr)) {
        // Don't uncheck the last selected email if there are no extras.
        if (next.size <= 1 && extraEmails.length === 0) return prev;
        next.delete(addr);
      } else {
        next.add(addr);
      }
      return next;
    });
  };

  const addExtra = () => {
    const e = extraInput.trim().toLowerCase();
    if (/\S+@\S+\.\S+/.test(e) && !allRecipients.includes(e)) {
      setExtraEmails(prev => [...prev, e]);
    }
    setExtraInput("");
  };
  const docNum = invoice?.id || (isEstimate ? "EST0000" : "INV0000");
  // Down-payment percentage (estimates only). 0 = no down payment requested.
  // When > 0, the customer's signature on the public viewer auto-creates a
  // new invoice for that portion of the estimate total.
  const [downPct, setDownPct] = useState(typeof invoice?.downPaymentPct === 'number' ? invoice.downPaymentPct : 0);
  const downAmt = Math.round(t.total * (downPct / 100) * 100) / 100;
  // Use the user's saved template from Settings if they have one, otherwise
  // the built-in default. Either is run through renderTemplate so all the
  // {name}/{id}/{total}/{link} variables get filled in.
  // Detect paid-in-full so we can auto-swap the template (and the email
  // subject / button on the server side) to a receipt-style message.
  const isPaidInFull = !isEstimate && t.paid > 0 && t.balance <= 0.01;
  const savedTemplate = isEstimate
    ? messageTemplates.email_estimate
    : (isPaidInFull
        ? (messageTemplates.email_invoice_paid || DEFAULT_INVOICE_PAID_MESSAGE)
        : messageTemplates.email_invoice);
  const defaultTemplate = savedTemplate || (isEstimate
    ? DEFAULT_ESTIMATE_MESSAGE
    : (isPaidInFull ? DEFAULT_INVOICE_PAID_MESSAGE : DEFAULT_INVOICE_MESSAGE));
  const renderVars = { name, id: docNum, total: fmt(t.total), link: "", type: isEstimate ? "estimate" : "invoice" };
  // Track whether the user has manually edited the message. Until they do,
  // we keep regenerating the template with the latest recipient name.
  const [message, setMessage] = useState(renderTemplate(defaultTemplate, renderVars));
  const [edited, setEdited] = useState(false);
  // When the recipient name changes and the user hasn't customized the
  // message yet, refresh the salutation. Once they edit the textarea, we
  // stop touching it so we don't blow away their edits.
  useEffect(() => {
    if (!edited) setMessage(renderTemplate(defaultTemplate, { ...renderVars, name }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, edited, defaultTemplate]);

  // Portal to document.body — InvoiceForm's carousel uses CSS transform,
  // which would otherwise capture our position:fixed and shift the modal.
  return createPortal(
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(10,22,40,0.55)", zIndex: 2000, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div onClick={e => e.stopPropagation()} style={{ width: "100%", maxWidth: 480, background: "#fff", borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: "6px 0 max(20px, env(safe-area-inset-bottom))", maxHeight: "92vh", overflowY: "auto" }}>
        <div style={{ width: 40, height: 4, background: "#dde2ee", borderRadius: 2, margin: "6px auto 14px" }} />
        <div style={{ padding: "0 20px 6px", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: NAVY, letterSpacing: 1, textTransform: "uppercase" }}>
          Confirm send
        </div>
        <div style={{ padding: "0 20px", fontSize: 12, color: "#888", marginBottom: 14 }}>
          Double-check the recipient before {isEstimate ? "sending the estimate" : "emailing the invoice"}.
        </div>

        <div style={{ padding: "0 20px" }}>
          <div style={{ background: LIGHT, borderRadius: 10, padding: 12, marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
              <span style={{ fontSize: 11, color: "#8899bb", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 1, textTransform: "uppercase" }}>{isEstimate ? "Estimate" : "Invoice"}</span>
              <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontSize: 13, color: "#555", fontWeight: 700, letterSpacing: 1 }}>{docNum}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontSize: 18, fontWeight: 700, color: NAVY, letterSpacing: 0.5, textTransform: "uppercase" }}>{name || "—"}</span>
              <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: ORANGE }}>{fmt(t.total)}</span>
            </div>
          </div>

          {isEstimate && (
            <div style={{ marginBottom: 14 }}>
              <label style={S.label}>Down payment</label>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
                {[0, 25, 33, 50, 75, 100].map(pct => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setDownPct(pct)}
                    style={{
                      padding: "7px 12px",
                      borderRadius: 8,
                      border: `1.5px solid ${downPct === pct ? ORANGE : "#dde2ee"}`,
                      background: downPct === pct ? ORANGE : "#fff",
                      color: downPct === pct ? "#fff" : "#444",
                      fontFamily: "'Barlow Condensed', sans-serif",
                      fontWeight: 700,
                      fontSize: 13,
                      letterSpacing: 0.5,
                      cursor: "pointer",
                      flex: "0 0 auto",
                    }}
                  >{pct === 0 ? "None" : `${pct}%`}</button>
                ))}
              </div>
              {downPct > 0 ? (
                <div style={{ fontSize: 12, color: "#666" }}>
                  The customer will be able to pay <strong>{fmt(downAmt)}</strong> ({downPct}% of {fmt(t.total)}) right from the estimate link. When they pay, the estimate auto-converts to an invoice with the down payment applied.
                </div>
              ) : (
                <div style={{ fontSize: 12, color: "#888" }}>
                  No down payment will be requested. The customer just gets the estimate to review and sign.
                </div>
              )}
            </div>
          )}

          <label style={S.label}>Recipient name</label>
          <input value={name} onChange={e => setName(e.target.value)} style={S.input} placeholder="Client name" />

          <label style={{ ...S.label, marginTop: 10 }}>Send to</label>

          {/* Client saved emails — toggle to include/exclude */}
          {availEmails.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 }}>
              {availEmails.map(addr => {
                const checked = checkedEmails.has(addr);
                const roleIdx = allRecipients.indexOf(addr);
                return (
                  <button key={addr} type="button" onClick={() => toggleClient(addr)}
                    style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "10px 12px", borderRadius: 8, border: `1.5px solid ${checked ? ORANGE : "#dde2ee"}`, background: checked ? "#fff9f5" : "#fafbfd", cursor: "pointer", textAlign: "left", fontFamily: "'Barlow', sans-serif" }}
                  >
                    <div style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${checked ? ORANGE : "#c8cedc"}`, background: checked ? ORANGE : "#fff", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {checked && <svg width="10" height="8" viewBox="0 0 10 8"><path d="M1 4l3 3 5-6" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/></svg>}
                    </div>
                    <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, color: "#222", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{addr}</div>
                    {checked && <div style={{ fontSize: 10, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 1, color: ORANGE, flexShrink: 0 }}>{roleIdx === 0 ? "TO" : "CC"}</div>}
                  </button>
                );
              })}
            </div>
          )}

          {/* Manually added extra recipients */}
          {extraEmails.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 }}>
              {extraEmails.map((addr, i) => {
                const roleIdx = allRecipients.indexOf(addr);
                return (
                  <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8, border: `1.5px solid ${ORANGE}`, background: "#fff9f5" }}>
                    <div style={{ width: 18, height: 18, borderRadius: 4, background: ORANGE, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <svg width="10" height="8" viewBox="0 0 10 8"><path d="M1 4l3 3 5-6" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/></svg>
                    </div>
                    <div style={{ flex: 1, minWidth: 0, fontSize: 13, color: "#222", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{addr}</div>
                    <div style={{ fontSize: 10, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 1, color: ORANGE, flexShrink: 0, marginRight: 4 }}>{roleIdx === 0 ? "TO" : "CC"}</div>
                    <button type="button" onClick={() => setExtraEmails(prev => prev.filter((_, j) => j !== i))}
                      style={{ background: "none", border: "none", color: "#cc4444", fontSize: 18, lineHeight: 1, cursor: "pointer", padding: "0 2px", flexShrink: 0 }}
                    >×</button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Add email row */}
          <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
            <input
              value={extraInput}
              onChange={e => setExtraInput(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addExtra(); } }}
              style={{ ...S.input, flex: 1, marginBottom: 0 }}
              placeholder={allRecipients.length === 0 ? "name@example.com" : "Add another email…"}
              type="email"
              autoCapitalize="none"
              autoCorrect="off"
            />
            <button type="button" onClick={addExtra}
              disabled={!/\S+@\S+\.\S+/.test(extraInput.trim())}
              style={{ background: ORANGE, border: "none", borderRadius: 8, color: "#fff", fontSize: 22, fontWeight: 300, lineHeight: 1, padding: "0 16px", cursor: "pointer", flexShrink: 0, opacity: /\S+@\S+\.\S+/.test(extraInput.trim()) ? 1 : 0.35 }}
            >+</button>
          </div>
          {!valid && allRecipients.length === 0 && <div style={{ fontSize: 11, color: "#cc4444", marginBottom: 6 }}>Add at least one email address.</div>}

          {/* Admin copy toggle */}
          <button type="button" onClick={() => setCcAdmin(v => !v)}
            style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", padding: "9px 12px", borderRadius: 8, border: `1.5px solid ${ccAdmin ? "#3a7bd5" : "#dde2ee"}`, background: ccAdmin ? "#f0f6ff" : "#fafbfd", cursor: "pointer", marginBottom: 4, textAlign: "left", fontFamily: "'Barlow', sans-serif" }}
          >
            <div style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${ccAdmin ? "#3a7bd5" : "#c8cedc"}`, background: ccAdmin ? "#3a7bd5" : "#fff", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
              {ccAdmin && <svg width="10" height="8" viewBox="0 0 10 8"><path d="M1 4l3 3 5-6" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none"/></svg>}
            </div>
            <div style={{ flex: 1, fontSize: 13, color: "#333" }}>Send me a copy <span style={{ color: "#888", fontSize: 12 }}>(BCC to admin)</span></div>
          </button>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, marginBottom: 4 }}>
            <label style={{ ...S.label, marginBottom: 0 }}>Message</label>
            {edited && (
              <button
                type="button"
                onClick={() => { setEdited(false); setMessage(renderTemplate(defaultTemplate, { ...renderVars, name })); }}
                style={{ background: "none", border: "none", color: ORANGE, fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", cursor: "pointer", padding: 0, fontFamily: "'Barlow Condensed', sans-serif" }}
              >Reset to default</button>
            )}
          </div>
          <textarea
            value={message}
            onChange={e => { setEdited(true); setMessage(e.target.value); }}
            rows={9}
            style={{ ...S.input, resize: "vertical", minHeight: 160, fontFamily: "'Barlow', sans-serif", lineHeight: 1.5, fontSize: 14, whiteSpace: "pre-wrap" }}
          />
          <div style={{ fontSize: 11, color: "#888", marginTop: 4 }}>This appears at the top of the email.</div>
        </div>

        <div style={{ display: "flex", gap: 10, padding: "16px 20px 0" }}>
          <button onClick={onClose} disabled={sending} style={{ ...S.btn("ghost"), flex: 1 }}>Cancel</button>
          <button onClick={() => valid && onConfirm({ name, toAddresses: allRecipients, ccAdmin, message, downPaymentPct: downPct })} disabled={!valid || sending} style={{ ...S.btn("primary"), flex: 2, opacity: (!valid || sending) ? 0.5 : 1 }}>
            {sending ? "Sending…" : (isEstimate ? "Send Estimate" : "Send Invoice")}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}


// ─── Job kinds ─────────────────────────────────────────────────────────────
// One colour system for the app and for Google. Google only accepts ids from
// its own fixed palette on an event, so each hex here is the colour Google
// actually draws for that id. Change one side without the other and the key on
// the Calendar tab starts lying about what the blocks mean.
const JOB_KINDS = {
  job:       { label: "Job",       colorId: "7",  hex: "#039BE5" }, // Peacock
  estimate:  { label: "Estimate",  colorId: "6",  hex: "#F4511E" }, // Tangerine
  emergency: { label: "Emergency", colorId: "11", hex: "#D50000" }, // Tomato
};
const JOB_KIND_ORDER = ["job", "estimate", "emergency"];
const FOLLOWUP_KIND = { label: "Follow-up", colorId: "5", hex: "#F6BF26" }; // Banana
const GCAL_OTHER    = { label: "Other",     colorId: "8", hex: "#616161" }; // Graphite

// The key on the Calendar tab, in the order it is drawn. Every event carries a
// `kind` from this list, which is also what the chips filter on.
const CAL_LEGEND = [
  ...JOB_KIND_ORDER.map(k => [k, JOB_KINDS[k]]),
  ["followup", FOLLOWUP_KIND],
  ["other", GCAL_OTHER],
];

// A visit's kind, falling back to the document type. Estimates colour as
// estimates and invoices as jobs with nobody setting anything, so every visit
// already on file has a kind without a migration or a backfill. `visits` is a
// jsonb column, so the override this reads costs no schema change either.
const visitKind = (invoice, v) =>
  (v?.kind && JOB_KINDS[v.kind]) ? v.kind
    : (invoice?.type === "estimate" ? "estimate" : "job");

// The whole job site on one line. This used to be job_address.line1 alone,
// which dropped the unit, the city and the zip — enough to send the Location
// field's directions to the right street number on the wrong block.
const calFullAddress = (a) =>
  [a?.line1, a?.line2, a?.line3].map(s => String(s || "").trim()).filter(Boolean).join(", ");

// What the work is, for the front of the title. The visit label wins, then the
// first line item, so a title is never just a name and a document number.
const CAL_WHAT_MAX = 30;
function calJobWhat(invoice, v) {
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
function buildCalendarEvent(invoice, v, fallbackMinutes) {
  const startDt = new Date(`${v.start}:00`);
  const endDt = new Date(startDt.getTime() + (Number(v.minutes) || fallbackMinutes || DEFAULT_JOB_MINUTES) * 60000);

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
    start: { dateTime: startDt.toISOString(), timeZone: GCal.TZ },
    end: { dateTime: endDt.toISOString(), timeZone: GCal.TZ },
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
function buildCalendarPatch(body, v, { titleChanged = false } = {}) {
  const patch = { start: body.start, end: body.end, colorId: body.colorId };
  if (titleChanged) patch.summary = body.summary;
  if (v?.builtBy === "app") {
    patch.summary = body.summary;
    patch.description = body.description;
    if (body.location) patch.location = body.location;
  }
  return patch;
}


// ─── Calendar reconciliation ──────────────────────────────────────────────────
// Brings stored visits and Google Calendar back into agreement. Runs when the
// calendar fetches events and once on app load over a wider window.
//
// The rule, in order:
//   1. A visit marked `pending` never got its change to Google — the push
//      failed, or Google was disconnected when it was saved. Push it now.
//      Local intent wins; reading Google's older time back would silently undo
//      an edit that was already made.
//   2. A visit with no eventId has never been on the calendar. Create it.
//      Nothing server-side will: push_invoice_to_calendar is create-only and
//      skips any invoice that already carries an event id, so a second visit
//      would stay missing forever.
//   3. Otherwise Google wins on timing. Appointments get dragged around in
//      Google Calendar, and the app should follow.
//
// A visit whose event has been deleted in Google is deliberately left alone.
// Absence from a range query does not prove deletion, and re-creating or
// unscheduling on that guess would both be wrong. A later edit self-heals: the
// PATCH 404s and falls back to creating a replacement.
//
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
function calEventMentions(ev, docId) {
  if (!docId) return false;
  const re = new RegExp(`\\b${String(docId).replace(/[^A-Za-z0-9]/g, "")}\\b`, "i");
  return re.test(ev?.summary || "") || re.test(ev?.description || "");
}

function findUnlinkedEventForVisit(inv, visit, events, claimed) {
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

// Every event id some visit already points at. An event in this set belongs
// to its visit and is never adopted by another.
function calClaimedEventIds(invoices) {
  const claimed = new Set();
  (invoices || []).forEach(inv => (Array.isArray(inv.visits) ? inv.visits : [])
    .forEach(v => { if (v?.eventId) claimed.add(GCal.eventKey(v.eventId)); }));
  return claimed;
}

// Puts the apprentice and commission tech on every upcoming visit's Google
// event, so the job shows in their own Google Calendar app (Jake, 2026-11-17:
// "much faster than the invoice app"). Covers what assigning in the app cannot:
// jobs Lisa books, visits added or rebooked later, and jobs assigned before
// this existed. Uses the events the reconcile already fetched; one attendee
// PATCH per missing invite, and Google emails the invite. Admin only.
const crewEmailCache = new Map();
function crewEmail(id) {
  if (!crewEmailCache.has(id)) crewEmailCache.set(id, GCal.techEmail(id).catch(() => null));
  return crewEmailCache.get(id);
}
async function syncCrewInvites(invoices, events, skipIds) {
  const byId = new Map((events || []).filter(e => e?.id).map(e => [e.id, e]));
  const today = new Date(Date.now() - 10 * 3600e3).toISOString().slice(0, 10);
  for (const inv of (invoices || [])) {
    if (inv.deletedAt || inv.status === "converted") continue;
    const crew = [inv.apprenticeId, inv.commissionTechId].filter(id => id && !skipIds.has(id));
    if (!crew.length) continue;
    const visits = Array.isArray(inv.visits) && inv.visits.length
      ? inv.visits
      : (inv.gcalDate ? [{ start: inv.gcalDate, eventId: inv.gcalEventId }] : []);
    for (const v of visits) {
      if (!v?.eventId || String(v.start || "").slice(0, 10) < today) continue;
      const ev = byId.get(GCal.eventKey(v.eventId));
      if (!ev) continue;
      const have = new Set((ev.attendees || []).map(a => String(a.email || "").toLowerCase()));
      for (const id of crew) {
        const email = String((await crewEmail(id)) || "").toLowerCase();
        if (!email || have.has(email)) continue;
        try { await GCal.setEventAttendee(ev.id, { add: email }); have.add(email); ev.attendees = [...(ev.attendees || []), { email }]; }
        catch (e) { console.warn("[crew invite] failed", inv.id, e?.message || e); }
      }
    }
  }
}

// Returns [{ id, visits }] for the invoices that actually changed.
async function reconcileVisitsWithGoogle({ invoices, events, canWrite, fallbackMinutes, pushed }) {
  const byId = new Map((events || []).filter(e => e?.id).map(e => [e.id, e]));
  const claimed = calClaimedEventIds(invoices);
  const out = [];

  for (const inv of (invoices || [])) {
    const visits = Array.isArray(inv.visits) ? inv.visits : [];
    if (!visits.length) continue;

    let changed = false;
    const next = [];

    for (const v of visits) {
      const nv = { ...v };

      // Adopt the booking's existing event rather than create a duplicate.
      // Not marked builtBy "app": someone else made it, so a reschedule keeps
      // its description. A pending visit still pushes below, now as a PATCH.
      if (!nv.eventId) {
        const found = findUnlinkedEventForVisit(inv, nv, events, claimed);
        if (found) {
          nv.eventId = found.id;
          claimed.add(found.id);
          changed = true;
        }
      }

      if (canWrite && (nv.pending || !nv.eventId)) {
        // Creating an event is the one step that cannot be undone by repeating
        // it — a second pass would add a duplicate rather than overwrite. Two
        // reconciliations racing on the same still-unsynced visit is exactly
        // what happened when Google was connected mid-session: the startup
        // sweep and the calendar's own fetch both fired on the auth change and
        // both created. This key is claimed before the await, so the loser of
        // that race skips instead of duplicating.
        const key = `${inv.id}:${nv.id || nv.start}`;
        if (pushed && pushed.has(key)) { next.push(nv); continue; }
        pushed?.add(key);

        const body = buildCalendarEvent(inv, nv, fallbackMinutes);
        try {
          if (nv.eventId) {
            await GCal.updateEvent(nv.eventId, buildCalendarPatch(body, nv, { titleChanged: true }));
          } else {
            const resp = await GCal.createEvent(body);
            nv.eventId = resp?.id || null;
            nv.builtBy = "app";
          }
          delete nv.pending;
          changed = true;
        } catch (err) {
          console.warn(`[sync] could not push visit on ${inv.id}:`, err?.message || err);
          // Let a later sweep try again rather than leaving it claimed.
          pushed?.delete(key);
        }
        next.push(nv);
        continue;
      }

      const ev = nv.eventId ? byId.get(GCal.eventKey(nv.eventId)) : null;

      // Colour a booking this app did not create.
      //
      // Lisa's Apps Script sets no colour, so every job she books would sit in
      // Google's default blue on a calendar whose whole key is colour — and
      // fixing that inside the Apps Script means editing a web app that lives
      // only in Jake's Google account, with a redeploy step, for one line. The
      // app already holds a write token and already reads these events, so it
      // repairs them here instead.
      //
      // Patched only when it actually differs, so this is one write per event
      // once, not a write on every sweep. Purely a Google-side fix: no local
      // state changes, so it deliberately does not set `changed`.
      if (canWrite && ev) {
        const wantColor = JOB_KINDS[visitKind(inv, nv)].colorId;
        if ((ev.colorId || null) !== wantColor) {
          try {
            await GCal.updateEvent(nv.eventId, { colorId: wantColor });
          } catch (err) {
            console.warn(`[sync] could not colour event ${nv.eventId}:`, err?.message || err);
          }
        }
      }

      const gs = ev?.start?.dateTime ? calZonedParts(ev.start.dateTime) : null;
      const ge = ev?.end?.dateTime ? calZonedParts(ev.end.dateTime) : null;
      if (gs) {
        const start = `${gs.date}T${String(Math.floor(gs.minutes / 60)).padStart(2, "0")}:${String(gs.minutes % 60).padStart(2, "0")}`;
        const minutes = ge && ge.date === gs.date
          ? Math.max(15, ge.minutes - gs.minutes)
          : (Number(nv.minutes) || fallbackMinutes);
        if (start !== nv.start || Number(minutes) !== Number(nv.minutes)) {
          nv.start = start;
          nv.minutes = minutes;
          changed = true;
        }
      }
      next.push(nv);
    }

    if (changed) out.push({ id: inv.id, visits: next });
  }
  return out;
}

// ─── Schedule Job Modal ───────────────────────────────────────────────────────
// Duration choices in minutes. Minutes rather than whole hours because the
// shared default (settings.gcal_default_minutes) is 90, which whole hours
// could not express — which is exactly why the app and the AI receptionist
// used to disagree about how long a job runs.
const JOB_DURATIONS = [
  { v: 30,  label: "30 min" }, { v: 45,  label: "45 min" },
  { v: 60,  label: "1 hr" },   { v: 90,  label: "1.5 hr" },
  { v: 120, label: "2 hr" },   { v: 180, label: "3 hr" },
  { v: 240, label: "4 hr" },   { v: 360, label: "6 hr" },
  { v: 480, label: "8 hr" },
];

function ScheduleJobModal({ invoice, gcalAuthed, defaultMinutes, onClose, onSave }) {
  const fallback = defaultMinutes || DEFAULT_JOB_MINUTES;
  // Estimate documents open on Estimate, invoices on Job. Jake overrides to
  // Emergency per visit, so a call-out today and the scheduled repair next week
  // can be two colours on the same document — which is how the day actually
  // goes.
  const defaultKind = invoice.type === "estimate" ? "estimate" : "job";
  const newVisit = (start) => ({
    id: "v_" + Math.random().toString(36).slice(2, 10),
    start: start || `${today()}T09:00`,
    minutes: JOB_DURATIONS.some(d => d.v === fallback) ? fallback : 120,
    label: "",
    kind: defaultKind,
    eventId: null,
  });

  // Existing visits, or one seeded from the legacy single-appointment fields
  // for a job scheduled before migration 044 and not yet migrated.
  const [visits, setVisits] = useState(() => {
    if (Array.isArray(invoice.visits) && invoice.visits.length) {
      return invoice.visits.map(v => ({ ...v }));
    }
    if (invoice.gcalDate) {
      return [{
        id: "v_" + Math.random().toString(36).slice(2, 10),
        start: invoice.gcalDate.slice(0, 16),
        minutes: invoice.gcalDurationMinutes || fallback,
        label: "",
        kind: defaultKind,
        eventId: invoice.gcalEventId || null,
      }];
    }
    return [newVisit()];
  });
  // Snapshot so save only touches Google for visits that actually changed.
  const originalRef = useRef(
    (Array.isArray(invoice.visits) && invoice.visits.length ? invoice.visits : []).map(v => ({ ...v }))
  );
  const [saving, setSaving] = useState(false);
  const jobTitle = invoice.items?.[0]?.name || "Plumbing Service";
  const desc = invoice.items?.[0]?.desc || "";

  const setVisit = (id, patch) => setVisits(vs => vs.map(v => v.id === id ? { ...v, ...patch } : v));
  const addVisit = () => setVisits(vs => {
    // Default the next visit to the morning after the last one, which is
    // nearly always what a multi-day job wants.
    const last = [...vs].sort((a, b) => a.start.localeCompare(b.start)).pop();
    let next = `${today()}T09:00`;
    if (last?.start) {
      const d = calAddDays(calParseYmd(last.start.slice(0, 10)), 1);
      next = `${calYmd(d)}T09:00`;
    }
    return [...vs, newVisit(next)];
  });
  const removeVisit = (id) => setVisits(vs => vs.filter(v => v.id !== id));

  const eventFor = (v) => buildCalendarEvent(invoice, v, fallback);

  const handleSave = async () => {
    setSaving(true);
    const valid = visits.filter(v => v.start && v.start.length >= 16);
    const canSync = gcalAuthed && GCal.isConfigured();
    if (!canSync) {
      // Nothing reached Google. Flag anything that moved so the reconciliation
      // pushes it later rather than treating Google's older time as the truth.
      valid.forEach(v => {
        const before = originalRef.current.find(o => o.id === v.id);
        const moved = !before || before.start !== v.start
          || Number(before.minutes) !== Number(v.minutes)
          || (before.label || "") !== (v.label || "")
          || (before.kind || defaultKind) !== (v.kind || defaultKind);
        if (moved) v.pending = true;
      });
    }

    if (canSync) {
      // Visits removed in this session take their Google event with them.
      const keptIds = new Set(valid.map(v => v.id));
      for (const old of originalRef.current) {
        if (!keptIds.has(old.id) && old.eventId) {
          await GCal.deleteEvent(old.eventId).catch(() => {});
        }
      }
      // Only touch Google for visits that are new or actually changed —
      // re-syncing everything on every save would churn the calendar and hand
      // out new event ids for appointments nobody edited.
      for (const v of valid) {
        const before = originalRef.current.find(o => o.id === v.id);
        const timeChanged = !before || before.start !== v.start || Number(before.minutes) !== Number(v.minutes);
        const labelChanged = !before || (before.label || "") !== (v.label || "");
        const kindChanged = !before || (before.kind || defaultKind) !== (v.kind || defaultKind);
        if (before && before.eventId && !timeChanged && !labelChanged && !kindChanged) continue;

        const ev = eventFor(v);

        // An existing event gets MOVED, not replaced. Deleting and re-creating
        // it was destroying everything the AI receptionist put there: its
        // title, the lead notes in the description and the job address as the
        // location, all replaced by this app's bare template.
        //
        // buildCalendarPatch decides how much to send: times and colour for any
        // event, the text as well only for one this app created. See its header
        // for why a visit with no `builtBy` marker is treated as Lisa's.
        if (v.eventId) {
          const patch = buildCalendarPatch(ev, v, { titleChanged: labelChanged || kindChanged });
          try {
            await GCal.updateEvent(v.eventId, patch);
            delete v.pending;
            continue;
          } catch (err) {
            // Gone, or on a calendar this token cannot reach. Fall through and
            // create a replacement rather than silently losing the booking.
            console.warn(`Could not move event ${v.eventId}, creating a new one:`, err?.message || err);
            v.eventId = null;
          }
        }

        try {
          const resp = await GCal.createEvent(ev);
          v.eventId = resp?.id || null;
          v.builtBy = "app";
          delete v.pending;
        } catch (err) {
          // Mark it so the sweep pushes this change to Google later instead of
          // reading Google's stale time back over it.
          console.warn('Could not create calendar event:', err?.message || err);
          v.pending = true;
        }
      }
    }

    // The database trigger mirrors the earliest visit into gcal_date and
    // friends, but only once the write lands. Apply the same rule locally so
    // the schedule card is right immediately instead of after a reload.
    const first = [...valid].sort((a, b) => a.start.localeCompare(b.start))[0] || null;
    onSave({
      visits: valid.map(v => ({ ...v })),
      gcalDate: first ? first.start : null,
      gcalEventId: first ? (first.eventId || null) : null,
      gcalDurationMinutes: first ? (Number(first.minutes) || fallback) : null,
    });
    setSaving(false);
    onClose();
  };

  const handleRemoveAll = async () => {
    if (!confirm("Remove every visit from this job?")) return;
    if (gcalAuthed && GCal.isConfigured()) {
      for (const v of [...originalRef.current, ...visits]) {
        if (v.eventId) await GCal.deleteEvent(v.eventId).catch(() => {});
      }
    }
    onSave({ visits: [], gcalDate: null, gcalEventId: null, gcalDurationMinutes: null });
    onClose();
  };

  const ordered = [...visits].sort((a, b) => a.start.localeCompare(b.start));

  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 2000, display: "flex", alignItems: "flex-end" }}>
      <div style={{ background: "#fff", width: "100%", borderRadius: "16px 16px 0 0", padding: "22px 20px 28px", maxWidth: 480, margin: "0 auto", boxSizing: "border-box", maxHeight: "88vh", overflowY: "auto", overscrollBehavior: "contain" }}>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20, marginBottom: 4, color: NAVY }}>Schedule Job</div>
        <div style={{ fontSize: 13, color: "#888", marginBottom: 16 }}>
          {invoice.client || "No client"} · {jobTitle}
          {ordered.length > 1 && <span style={{ color: ORANGE, fontWeight: 600 }}> · {ordered.length} visits</span>}
        </div>

        {ordered.map((v, i) => (
          <div key={v.id} style={{ border: "1.5px solid #eef1f7", borderRadius: 10, padding: 12, marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
              <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: ORANGE, letterSpacing: 1, textTransform: "uppercase" }}>Visit {i + 1}</span>
              {ordered.length > 1 && (
                <button onClick={() => removeVisit(v.id)} style={{ background: "none", border: "none", cursor: "pointer", color: "#cc4444", fontSize: 18, lineHeight: 1, padding: "0 4px" }}>×</button>
              )}
            </div>
            {/* Kind picker. Drives the event colour on Google and the key on
                the Calendar tab. */}
            <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
              {JOB_KIND_ORDER.map(k => {
                const on = (v.kind || defaultKind) === k;
                return (
                  <button key={k} onClick={() => setVisit(v.id, { kind: k })} style={{
                    flex: 1, padding: "7px 0", borderRadius: 7, cursor: "pointer",
                    border: `1.5px solid ${on ? JOB_KINDS[k].hex : "#e4e8f0"}`,
                    background: on ? JOB_KINDS[k].hex : "#fff",
                    color: on ? "#fff" : "#889",
                    fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700,
                    fontSize: 12, letterSpacing: 0.5, textTransform: "uppercase",
                  }}>{JOB_KINDS[k].label}</button>
                );
              })}
            </div>
            <div style={{ marginBottom: 8 }}>
              {/* Grows on input rather than through a ref callback. An inline
                  ref runs on every render and collapses the element to measure
                  it, which is what made the line-item editor jump to the top. */}
              <textarea
                style={{ ...S.input, minHeight: 44, resize: "none", overflow: "hidden", lineHeight: 1.35 }}
                value={v.label || ""}
                onChange={e => setVisit(v.id, { label: e.target.value })}
                onInput={e => { e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; }}
                placeholder="Label — e.g. Rough-in, or a few lines of what this visit covers"
              />
            </div>
            <div style={{ marginBottom: 8 }}>
              <input type="date" style={S.input} value={v.start.slice(0, 10)} onChange={e => setVisit(v.id, { start: `${e.target.value}T${v.start.slice(11, 16)}` })} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <input type="time" style={S.input} value={v.start.slice(11, 16)} onChange={e => setVisit(v.id, { start: `${v.start.slice(0, 10)}T${e.target.value}` })} />
              </div>
              <div style={{ minWidth: 0 }}>
                <select style={S.input} value={String(v.minutes)} onChange={e => setVisit(v.id, { minutes: parseInt(e.target.value, 10) })}>
                  {JOB_DURATIONS.map(d => <option key={d.v} value={d.v}>{d.label}</option>)}
                </select>
              </div>
            </div>
          </div>
        ))}

        <button onClick={addVisit} style={{ ...S.btn("ghost"), width: "100%", marginBottom: 14, fontSize: 13, padding: "10px 0" }}>+ Add another visit</button>

        {!gcalAuthed && GCal.isConfigured() && <div style={{ fontSize: 11, color: "#aaa", marginBottom: 12, background: "#f8f9fc", borderRadius: 6, padding: "7px 10px" }}>Connect Google Calendar in the Calendar tab to sync these visits.</div>}
        <div style={{ display: "flex", gap: 8 }}>
          {(invoice.gcalDate || (invoice.visits || []).length > 0) && <button onClick={handleRemoveAll} style={{ ...S.btn("ghost"), fontSize: 12, padding: "10px 12px", color: "#cc4444" }}>Remove</button>}
          <button onClick={onClose} style={{ ...S.btn("ghost"), flex: 1 }}>Cancel</button>
          <button onClick={handleSave} disabled={saving} style={{ ...S.btn("primary"), flex: 2 }}>{saving ? "Saving…" : "Schedule"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Follow Up Modal ──────────────────────────────────────────────────────────
function FollowUpModal({ invoice, gcalAuthed, onClose, onSave }) {
  const [date, setDate] = useState(() => {
    if (invoice.followUpDate) return invoice.followUpDate;
    return hstDatePlus(3);
  });
  const [saving, setSaving] = useState(false);
  const preset = (days) => { setDate(hstDatePlus(days)); };

  const handleSave = async () => {
    setSaving(true);
    let followUpEventId = invoice.followUpEventId || null;
    if (gcalAuthed && GCal.isConfigured()) {
      const event = {
        summary: ["Follow up", invoice.client || "Client", invoice.id].filter(Boolean).join(" · "),
        start: { date }, end: { date },
        colorId: FOLLOWUP_KIND.colorId,
        extendedProperties: { private: { builtBy: "app", kind: "followup" } },
      };
      try {
        if (followUpEventId) await GCal.deleteEvent(followUpEventId).catch(() => {});
        const resp = await GCal.createEvent(event);
        followUpEventId = resp?.id || followUpEventId;
      } catch {}
    }
    onSave({ followUpDate: date, followUpEventId });
    setSaving(false);
    onClose();
  };

  const handleRemove = async () => {
    if (invoice.followUpEventId && gcalAuthed) await GCal.deleteEvent(invoice.followUpEventId).catch(() => {});
    onSave({ followUpDate: null, followUpEventId: null });
    onClose();
  };

  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 2000, display: "flex", alignItems: "flex-end" }}>
      <div style={{ background: "#fff", width: "100%", borderRadius: "16px 16px 0 0", padding: 24, maxWidth: 480, margin: "0 auto", boxSizing: "border-box" }}>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20, marginBottom: 16, color: NAVY }}>Set Follow-Up Reminder</div>
        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          {[["Tomorrow", 1], ["3 Days", 3], ["1 Week", 7]].map(([label, days]) => (
            <button key={label} onClick={() => preset(days)} style={{ ...S.btn("ghost"), flex: 1, fontSize: 12, padding: "8px 4px" }}>{label}</button>
          ))}
        </div>
        <div style={{ marginBottom: 20 }}><label style={S.label}>Custom Date</label><input type="date" style={S.input} value={date} onChange={e => setDate(e.target.value)} /></div>
        {!gcalAuthed && GCal.isConfigured() && <div style={{ fontSize: 11, color: "#aaa", marginBottom: 12, background: "#f8f9fc", borderRadius: 6, padding: "7px 10px" }}>Connect Google Calendar in the Calendar tab to sync reminders.</div>}
        <div style={{ display: "flex", gap: 8 }}>
          {invoice.followUpDate && <button onClick={handleRemove} style={{ ...S.btn("ghost"), fontSize: 12, padding: "10px 12px", color: "#cc4444" }}>Remove</button>}
          <button onClick={onClose} style={{ ...S.btn("ghost"), flex: 1 }}>Cancel</button>
          <button onClick={handleSave} disabled={saving} style={{ ...S.btn("primary"), flex: 2 }}>{saving ? "Saving…" : "Set Reminder"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Global AI Modal ──────────────────────────────────────────────────────────
function GlobalAIModal({ data, getData, userLabel, userId, openDocId, msgs, setMsgs, onResetChat, onClose, onAction, onOpenDoc, onOpenClient }) {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  // What the agent is doing right now ("Looking up Karen"), shown under the
  // typing dots so a multi-step request does not look frozen.
  const [progress, setProgress] = useState("");
  const [listening, setListening] = useState(false);
  // Pending photos waiting to be sent with the next message. Same shape
  // and behavior as AIChatPanel: paperclip button picks files, we resize
  // and stash, send() includes them on the latest user message.
  const [pendingPhotos, setPendingPhotos] = useState([]);
  const fileInputRef = useRef(null);
  const onPickPhotos = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const added = [];
    for (const f of files) {
      try {
        const dataUrl = await resizeImageToDataUrl(f, 1600, 0.82);
        added.push({ dataUrl, name: f.name });
      } catch {}
    }
    if (added.length) setPendingPhotos(p => [...p, ...added]);
  };
  const removePendingPhoto = (idx) => {
    setPendingPhotos(p => p.filter((_, i) => i !== idx));
  };
  // TTS defaults to OFF — only speaks when user explicitly taps the speaker button
  const [ttsOn, setTtsOn] = useState(false);
  const ttsRef = useRef(false);
  const lastSpokenIdxRef = useRef(-1);
  const endRef = useRef(null);
  // Resize the modal to fit exactly inside the visible viewport so when the
  // iOS keyboard opens the chat shrinks (instead of being pushed off-screen).
  // We track both the viewport height AND its offsetTop because iOS shifts the
  // visual viewport down a bit when the address bar is visible.
  // The panel is full-screen (100dvh). We only need to know how tall the
  // on-screen keyboard is so the input bar can sit just above it; the rest of
  // the time kbH is 0 and the chat fills the whole screen. Deriving height
  // from visualViewport.height directly used to leave the panel covering only
  // part of the screen on iOS, with the input floating up the middle.
  const [kbH, setKbH] = useState(0);
  useEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const update = () => {
      const h = window.innerHeight - v.height - (v.offsetTop || 0);
      setKbH(h > 80 ? h : 0); // ignore toolbar-sized deltas; only real keyboard
    };
    update();
    v.addEventListener("resize", update);
    v.addEventListener("scroll", update);
    return () => { v.removeEventListener("resize", update); v.removeEventListener("scroll", update); };
  }, []);

  // Lock the underlying page scroll while the chat is open so iOS can't
  // scroll the body when the input is focused.
  useEffect(() => {
    const prev = {
      overflow: document.body.style.overflow,
      position: document.body.style.position,
      width: document.body.style.width,
      top: document.body.style.top,
    };
    const scrollY = window.scrollY;
    document.body.style.overflow = "hidden";
    document.body.style.position = "fixed";
    document.body.style.width = "100%";
    document.body.style.top = `-${scrollY}px`;
    return () => {
      document.body.style.overflow = prev.overflow;
      document.body.style.position = prev.position;
      document.body.style.width = prev.width;
      document.body.style.top = prev.top;
      window.scrollTo(0, scrollY);
    };
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [msgs, loading, kbH]);

  // Pick the most natural-sounding English voice available. iOS exposes
  // "Samantha", "Ava", "Allison", "Karen" — Apple's enhanced/premium voices —
  // which sound far less robotic than the default fallback.
  const pickVoice = () => {
    const voices = window.speechSynthesis?.getVoices() || [];
    const en = voices.filter(v => v.lang && v.lang.toLowerCase().startsWith("en"));
    const prefer = [
      /Ava \(Premium\)/i, /Ava \(Enhanced\)/i, /Ava/i,
      /Allison \(Premium\)/i, /Allison \(Enhanced\)/i, /Allison/i,
      /Samantha \(Premium\)/i, /Samantha \(Enhanced\)/i, /Samantha/i,
      /Karen/i, /Moira/i, /Tessa/i,
      /\(Premium\)/i, /\(Enhanced\)/i, /natural/i,
      /Google US English/i, /Microsoft.*Natural/i,
    ];
    for (const re of prefer) {
      const v = en.find(v => re.test(v.name));
      if (v) return v;
    }
    return en.find(v => v.lang === "en-US") || en[0] || null;
  };

  const speak = (text) => {
    if (!ttsRef.current || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const clean = stripActionBlocks(text)
      .replace(/\*+/g, '').replace(/#+\s*/g, '').replace(/`+/g, '').replace(/[_~>]/g, '')
      .replace(/\$([0-9,]+(\.[0-9]{2})?)/g, (_, n) => n.replace(/,/g, '') + ' dollars')
      .replace(/INV(\d+)/g, 'Invoice $1')
      .replace(/\s{2,}/g, ' ').trim();
    if (!clean) return;
    const utt = new SpeechSynthesisUtterance(clean);
    utt.voice = pickVoice();
    utt.rate = 0.95;   // slightly slower than default — easier to follow
    utt.pitch = 1.0;   // neutral pitch
    utt.volume = 1.0;
    window.speechSynthesis.speak(utt);
  };

  const toggleTts = () => {
    const next = !ttsRef.current;
    ttsRef.current = next;
    setTtsOn(next);
    if (!next) {
      window.speechSynthesis?.cancel();
    } else {
      // User just turned TTS ON — speak the most recent assistant message so
      // they hear something immediately, then continue speaking new replies.
      const last = [...msgs].reverse().find(m => m.role === "assistant" && m.text);
      if (last) speak(last.text);
      lastSpokenIdxRef.current = msgs.length - 1;
    }
  };

  // Speak NEW assistant messages only while TTS is on. Never auto-speak on mount.
  useEffect(() => {
    if (!ttsRef.current) { lastSpokenIdxRef.current = msgs.length - 1; return; }
    const lastIdx = msgs.length - 1;
    if (lastIdx > lastSpokenIdxRef.current) {
      const last = msgs[lastIdx];
      if (last?.role === "assistant" && last.text) speak(last.text);
      lastSpokenIdxRef.current = lastIdx;
    }
  }, [msgs]);

  // Some browsers load voices asynchronously — refresh once they arrive.
  useEffect(() => {
    if (!window.speechSynthesis) return;
    const handler = () => {};
    window.speechSynthesis.addEventListener?.("voiceschanged", handler);
    return () => window.speechSynthesis.removeEventListener?.("voiceschanged", handler);
  }, []);

  useEffect(() => { return () => window.speechSynthesis?.cancel(); }, []);

  // Same protected mic flow as AIChatPanel — see comments there. The
  // earlier version threw synchronously from r.start() on iOS Safari and
  // crashed the React tree.
  const recRef = useRef(null);
  const startListening = () => {
    if (recRef.current) {
      try { recRef.current.stop(); } catch {}
      recRef.current = null;
      setListening(false);
      return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { alert("Voice dictation isn\u2019t supported in this browser. Try Safari on iPhone or Chrome on desktop."); return; }
    let r;
    try { r = new SR(); } catch (err) { alert("Couldn\u2019t start voice: " + (err?.message || err)); return; }
    r.lang = "en-US";
    r.onresult = e => {
      try {
        const transcript = e.results?.[0]?.[0]?.transcript || "";
        setInput(p => (p + " " + transcript).trim());
      } catch {}
    };
    r.onerror = (e) => {
      setListening(false); recRef.current = null;
      const code = e?.error;
      if (code === "not-allowed" || code === "service-not-allowed") {
        alert("Microphone permission denied. Enable it in Settings \u2192 Safari \u2192 Microphone.");
      } else if (code && code !== "aborted" && code !== "no-speech") {
        console.warn("speech recognition error:", code);
      }
    };
    r.onend = () => { setListening(false); recRef.current = null; };
    try {
      r.start();
      recRef.current = r;
      setListening(true);
    } catch (err) {
      console.warn("speech start() threw:", err);
      recRef.current = null;
      setListening(false);
      alert("Couldn\u2019t start voice. If this keeps happening, reload the page.");
    }
  };

  // Book a job on the shared calendar for the agent's schedule_job tool. The
  // same builder the schedule modal uses, so a booking made by asking for it
  // is indistinguishable from one made by hand.
  const scheduleFromChat = async (a) => {
    const client = fuzzyFindClient(getData().clients, a.client_name);
    if (!client) return { error: `No client matching "${a.client_name}".` };
    if (!GCal.isConnected()) return { error: "Google Calendar isn't connected in the app. Jake can connect it once from the Calendar tab." };
    const date = String(a.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "date must be YYYY-MM-DD." };
    const time = /^\d{1,2}:\d{2}$/.test(a.time || "") ? a.time.padStart(5, "0") : "09:00";
    const durationHours = Number(a.duration_hours) > 0 ? Number(a.duration_hours) : 2;
    // Full street address goes in the event's location so it is tappable for
    // directions. Explicit address first, then the client's address on file.
    const location = (a.address || "").trim()
      || [client.address1, client.address2, client.address3].filter(Boolean).join(", ")
      || [client.addresses?.[0]?.line1, client.addresses?.[0]?.line2, client.addresses?.[0]?.line3].filter(Boolean).join(", ")
      || "";
    // No document behind this one, so the job description stands in for the
    // line items and the number is left off the title. The label stays empty
    // so the description is not printed twice.
    const event = buildCalendarEvent(
      {
        client: client.name,
        id: "",
        type: "invoice",
        clientInfo: { phone: client.phone || "" },
        jobAddress: { line1: location },
        items: [{ name: a.job_description }],
        internalNotes: "",
      },
      { start: `${date}T${time}`, minutes: durationHours * 60, label: "" },
      DEFAULT_JOB_MINUTES,
    );
    const resp = await GCal.createEvent(event);
    return {
      ok: true, client: client.name, date, time, duration_hours: durationHours, location: location || null,
      card: { type: "schedule_confirm", clientName: client.name, date, time, durationHours, jobDescription: a.job_description, eventId: resp?.id },
    };
  };

  // One message through the agent loop in src/aiAgent.js: the model looks
  // things up and makes changes through tools, sees each result, and keeps
  // going until the job is done. Replaced the old single-shot call that had
  // to type its actions as JSON into the reply.
  // ─── Suspend and resume (v1.94.0) ──────────────────────────────────────────
  // iOS freezes the WebView when the phone locks or Jake switches apps, which
  // orphans the in-flight fetch to /api/ai. Lisa's loop runs in the browser, so
  // the whole turn used to die there: the spinner never resolved and the answer
  // was gone. The loop in src/aiAgent.js now checkpoints itself after every
  // model call and every tool (see src/agentResume.js for why per-tool and not
  // per-step), so what is left to do here is kill a fetch the suspend already
  // orphaned, pick the turn back up, and push a notification if it finished
  // while Jake was not looking.
  const abortRef = useRef(null);
  const runningRef = useRef(false);
  const hiddenAtRef = useRef(0);
  const resumeCheckedRef = useRef(false);

  // Hidden for longer than this and the connection is assumed dead. Under it,
  // leave the request alone: /api/ai writes a heartbeat every few seconds and
  // the fetch usually survives a glance at a text message, so aborting early
  // would pay for the same Opus turn twice.
  const SUSPEND_ABORT_MS = 25_000;

  const buildCtx = () => ({
    getData,
    calcTotals,
    onAction: (parsed) => onAction(parsed, { strict: true }),
    scheduleJob: scheduleFromChat,
    openDocId,
    cleanText: stripActionBlocks,
  });

  // One turn, either fresh or picked up from a checkpoint.
  const runTurn = async ({ prior, userMsg, resume = null, autoResumesLeft = 1 }) => {
    if (runningRef.current) return;
    runningRef.current = true;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setLoading(true);
    setProgress(resume ? "Picking up where I left off" : "Thinking");
    try {
      const { reply, cards, trace, agentCtx: ctxBlock } = await runAgentMessage({
        priorMsgs: prior || [],
        text: userMsg?.text,
        photos: userMsg?.photos,
        userLabel,
        onProgress: setProgress,
        ctx: buildCtx(),
        userId,
        surface: "agent",
        signal: ctl.signal,
        resume,
      });
      // Keep the context block on the stored user message so later turns
      // replay it byte-for-byte (better prompt caching), and the action trace
      // on the reply so the model remembers what it did.
      setMsgs(p => {
        const out = [...p];
        if (userMsg) {
          const ui = out.lastIndexOf(userMsg);
          if (ui >= 0) out[ui] = { ...userMsg, agentCtx: ctxBlock };
        }
        const [first, ...rest] = cards;
        out.push({ role: "assistant", text: reply, ...(first ? { card: first } : {}), ...(trace ? { agentTrace: trace } : {}) });
        for (const card of rest) out.push({ role: "assistant", text: "", card });
        return out;
      });
      // Finished while the app was in the background: tell his phone, since he
      // is not watching the screen that just updated.
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        notifyTurnFinished({ kind: "done", preview: reply });
      }
    } catch (e) {
      console.error("[agent]", e);
      const cp = e?.resumable && userId ? loadCheckpoint(userId, "agent") : null;
      // Back in the foreground with a live checkpoint: just continue, rather
      // than making Jake re-ask. Capped so a genuinely dead network cannot
      // spin here.
      if (cp && autoResumesLeft > 0 && typeof document !== "undefined" && document.visibilityState === "visible") {
        runningRef.current = false;
        abortRef.current = null;
        return runTurn({ prior, userMsg, resume: cp, autoResumesLeft: autoResumesLeft - 1 });
      }
      if (cp) {
        setMsgs(p => [...p, { role: "assistant", text: `That got cut off when the app went to sleep. ${describeCheckpoint(cp)} Reopen the chat and I will finish it.` }]);
      } else {
        setMsgs(p => [...p, { role: "assistant", text: describeFailure(e) }]);
      }
    }
    abortRef.current = null;
    runningRef.current = false;
    setLoading(false); setProgress("");
  };

  // Opening the chat picks up anything the last session left unfinished.
  useEffect(() => {
    if (resumeCheckedRef.current || !userId) return;
    resumeCheckedRef.current = true;
    const cp = loadCheckpoint(userId, "agent");
    if (cp) runTurn({ prior: [], userMsg: null, resume: cp });
  }, [userId]);

  // Abort a request the suspend already killed, so the turn can resume now
  // instead of waiting out the three-minute timeout in aiAgent.js.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden") { hiddenAtRef.current = Date.now(); return; }
      const away = Date.now() - (hiddenAtRef.current || 0);
      hiddenAtRef.current = 0;
      if (runningRef.current && away > SUSPEND_ABORT_MS) abortRef.current?.abort();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Closing the modal stops the turn. The checkpoint stays on disk, so
  // reopening the chat continues it.
  useEffect(() => () => abortRef.current?.abort(), []);

  const send = async () => {
    const text = input.trim();
    const hasPhotos = pendingPhotos.length > 0;
    if ((!text && !hasPhotos) || loading) return;
    setInput("");
    const photosForSend = pendingPhotos;
    setPendingPhotos([]);
    const userMsg = {
      role: "user",
      text: text || (hasPhotos ? `[${photosForSend.length} photo${photosForSend.length === 1 ? "" : "s"} attached]` : ""),
      photos: photosForSend.length ? photosForSend.map(p => p.dataUrl) : undefined,
    };
    const prior = msgs;
    setMsgs(p => [...p, userMsg]);
    await runTurn({ prior, userMsg });
  };

  const confirmEmail = async (idx) => {
    const { invoiceId } = msgs[idx].card;
    setMsgs(p => p.map((m, i) => i === idx ? { ...m, card: { ...m.card, type: "email_sending" } } : m));
    try {
      const inv = data.invoices.find(i => i.id === invoiceId);
      const client = clientOfDoc(data.clients, inv);
      // Same first-send rule as autoUpdateDueDate in the invoice form: if this
      // outstanding invoice still has its default due date (dueDate === date),
      // bump it to today since the send date is most likely the job completion
      // date. The helper itself needs setForm/onPartialSave (not in scope here),
      // so we persist the equivalent change directly to the DB.
      if (inv && ['outstanding', 'partial', 'net30'].includes(inv.status) && inv.dueDate === inv.date) {
        inv.dueDate = today();
        try { await db.upsertInvoice(inv, false); }
        catch (e) { console.warn('auto due-date update failed:', e); }
      }
      let viewToken = inv?.viewToken;
      if (inv && !viewToken) {
        try { viewToken = await db.ensureViewToken(inv); inv.viewToken = viewToken; }
        catch (e) { console.warn('ensureViewToken failed:', e); }
      }
      const viewLink = viewToken ? `${window.location.origin}/v/${viewToken}` : '';
      await sendInvoiceEmail(inv, client, '', viewLink);
      if (inv?.id) {
        try { await db.recordInvoiceEvent(inv.id, 'sent', client?.email, { kind: 'invoice', via: 'assistant' }); }
        catch (e) { console.warn('recordInvoiceEvent failed:', e); }
      }
      setMsgs(p => p.map((m, i) => i === idx ? { ...m, card: { ...m.card, type: "email_sent" } } : m));
    } catch (e) {
      setMsgs(p => p.map((m, i) => i === idx ? { ...m, card: { ...m.card, type: "email_failed", error: e.message } } : m));
    }
  };

  const createFromEstimate = (estimate) => {
    const newInv = onAction({ action: "create_invoice", createdVia: "app_conversion", createdFrom: estimate.id, invoice: { client: estimate.client || "", client_id: estimate.client_id, clientInfo: estimate.clientInfo, jobAddress: estimate.jobAddress, date: today(), dueDate: today(), items: estimate.items, notes: estimate.notes || "", tax: estimate.tax || TAX_RATE, discount: estimate.discount || 0, discountType: estimate.discountType }, summary: "Invoice created from estimate" });
    setMsgs(p => [...p, { role: "assistant", text: `Created ${newInv.id} from ${estimate.id} — open it to review before sending.`, card: { type: "created", invoice: newInv } }]);
  };

  const bubble = (isUser) => ({ maxWidth: "88%", background: isUser ? NAVY : "#fff", color: isUser ? "#fff" : "#1a1a1a", borderRadius: isUser ? "16px 16px 4px 16px" : "16px 16px 16px 4px", padding: "11px 14px", fontSize: 13, lineHeight: 1.55, boxShadow: "0 1px 4px rgba(0,0,0,0.08)", whiteSpace: "pre-wrap", overflowWrap: "anywhere" });

  return (
    <div style={{ position: "fixed", left: 0, right: 0, top: 0, height: kbH ? `calc(100dvh - ${kbH}px)` : "100dvh", zIndex: 2000, display: "flex", flexDirection: "column", background: LIGHT, maxWidth: 480, margin: "0 auto", overflow: "hidden" }}>
      <style>{`@keyframes bounce{0%,80%,100%{transform:translateY(0)}40%{transform:translateY(-8px)}}`}</style>
      <div style={{ background: NAVY, padding: "14px 16px", display: "flex", alignItems: "center", gap: 12, flexShrink: 0, boxShadow: "0 2px 12px rgba(0,0,0,0.3)" }}>
        <div style={{ width: 36, height: 36, background: ORANGE, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="ai" size={20} color="#fff" /></div>
        <div style={{ flex: 1 }}>
          <div style={{ color: "#fff", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 17, letterSpacing: 1 }}>LISA</div>
          <div style={{ color: "#8899bb", fontSize: 11 }}>{data.invoices.filter(i => i.type !== "estimate").length} invoices · {data.invoices.filter(i => i.type === "estimate").length} estimates · {data.clients.length} clients</div>
        </div>
        <button onClick={toggleTts} title={ttsOn ? "Mute" : "Unmute"} style={{ width: 34, height: 34, borderRadius: 8, border: "none", background: ttsOn ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.04)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name={ttsOn ? "speaker" : "speakerOff"} size={16} color={ttsOn ? "#fff" : "#556688"} /></button>
        <button onClick={() => { if (confirm("Clear all chat history?")) { window.speechSynthesis?.cancel(); onResetChat?.(); } }} title="Clear chat" style={{ width: 34, height: 34, borderRadius: 8, border: "none", background: "rgba(255,255,255,0.04)", cursor: "pointer", color: "#8899bb", fontSize: 11, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 1 }}>CLR</button>
        <button onClick={() => { window.speechSynthesis?.cancel(); onClose(); }} style={{ background: "none", border: "none", color: "#8899bb", cursor: "pointer", fontSize: 28, lineHeight: 1, padding: "0 4px" }}>×</button>
      </div>
      <div style={{ flex: 1, overflowY: "auto", WebkitOverflowScrolling: "touch", padding: "14px 14px 0", minHeight: 0 }}>
        {msgs.map((m, i) => (
          <div key={i} style={{ marginBottom: 12, display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}>
            <div style={bubble(m.role === "user")}>
              {m.photos?.length > 0 && (
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: m.text ? 6 : 0 }}>
                  {m.photos.map((src, j) => (
                    <img key={j} src={src} alt="" style={{ width: 80, height: 80, borderRadius: 6, objectFit: "cover" }} />
                  ))}
                </div>
              )}
              {m.role === "assistant" ? stripActionBlocks(m.text) : m.text}
              {m.estimate && (
                <div style={{ marginTop: 10, borderTop: "1px solid #f0f2f8", paddingTop: 10 }}>
                  {m.estimate.items.map((it, j) => (
                    <div key={j} style={{ marginBottom: 8 }}>
                      <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ fontWeight: 600, flex: 1 }}>{it.name || it.desc}</span><strong style={{ color: ORANGE, marginLeft: 10 }}>{fmt(calcItemTotal(it))}</strong></div>
                      {it.name && it.desc && <div style={{ fontSize: 11, color: "#aaa", marginTop: 3, lineHeight: 1.5, whiteSpace: "pre-line" }}>{it.desc}</div>}
                    </div>
                  ))}
                  <button onClick={() => createFromEstimate(m.estimate)} style={{ ...S.btn("primary"), width: "100%", marginTop: 10, fontSize: 13 }}>+ Create Invoice</button>
                </div>
              )}
              {m.card?.type === "created" && <div onClick={() => onOpenDoc?.(m.card.invoice)} style={{ marginTop: 10, background: "#edfaf3", borderRadius: 8, padding: "10px 12px", display: "flex", alignItems: "center", gap: 10, cursor: "pointer", border: "1.5px solid #b8f0d0" }}><Icon name="check" size={16} color="#27ae60" /><div style={{ flex: 1 }}><div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 15, color: "#27ae60" }}>{m.card.invoice?.id} Created</div>{m.card.invoice?.client && <div style={{ fontSize: 12, color: "#555" }}>{m.card.invoice.client}</div>}{m.card.invoice && <div style={{ fontSize: 13, fontWeight: 700, color: "#27ae60" }}>{fmt(calcTotals(m.card.invoice).total)}</div>}</div><div style={{ fontSize: 11, color: "#27ae60", fontWeight: 600 }}>Open →</div></div>}
              {m.card?.type === "batch_created" && <div style={{ marginTop: 10, background: "#edfaf3", borderRadius: 8, padding: "10px 12px", border: "1.5px solid #b8f0d0" }}>{m.card.invoices.map((inv, j) => <div key={j} onClick={() => onOpenDoc?.(inv)} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", cursor: "pointer", borderBottom: j < m.card.invoices.length - 1 ? "1px solid #d4f5e4" : "none" }}><Icon name="check" size={13} color="#27ae60" /><span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: "#27ae60", flex: 1 }}>{inv.id} · {inv.type === "estimate" ? "Estimate" : "Invoice"}</span><span style={{ fontSize: 12, color: "#27ae60", fontWeight: 700 }}>{fmt(calcTotals(inv).total)}</span><span style={{ fontSize: 10, color: "#27ae60" }}>Open →</span></div>)}</div>}
              {m.card?.type === "added" && <div style={{ marginTop: 10, background: "#edfaf3", borderRadius: 8, padding: "10px 12px", display: "flex", alignItems: "center", gap: 10 }}><Icon name="check" size={16} color="#27ae60" /><div style={{ fontSize: 13, fontWeight: 600, color: "#27ae60" }}>{m.card.count} item{m.card.count !== 1 ? "s" : ""} added to {m.card.invoiceId}</div></div>}
              {m.card?.type === "saved_item" && <div style={{ marginTop: 10, background: "#edf4ff", borderRadius: 8, padding: "10px 12px", display: "flex", alignItems: "center", gap: 10, border: "1.5px solid #c0d8ff" }}><Icon name="items" size={15} color="#2980b9" /><div><div style={{ fontSize: 13, fontWeight: 700, color: "#2980b9" }}>{m.card.item?.name}</div><div style={{ fontSize: 12, color: "#555" }}>{fmt(m.card.item?.price)} saved to My Items</div></div></div>}
              {m.card?.type === "co_draft" && <SendDraftCard draft={m.card.draft}
                onUpdate={(patch) => setMsgs(p => p.map((x, j) => j === i ? { ...x, card: { ...x.card, draft: { ...x.card.draft, ...patch } } } : x))}
                sendSms={async () => { throw new Error('not used'); }} />}
              {m.card?.type === "confirm_sms" && <SendDraftCard draft={{ kind: "sms", phone: m.card.phone, message: m.card.message, invoiceId: m.card.invoiceId, status: m.card.status || "draft", result: m.card.result }}
                onUpdate={(patch) => setMsgs(p => p.map((x, j) => j === i ? { ...x, card: { ...x.card, ...patch } } : x))}
                sendSms={({ phone, message, invoiceId }) => sendLisaText({ phone, message, invoice: invoiceId ? data.invoices.find(x => x.id === invoiceId) : null })} />}
              {m.card?.type === "confirm_yelp" && <SendDraftCard draft={{ kind: "yelp", name: m.card.name, message: m.card.message, status: m.card.status || "draft", result: m.card.result }}
                onUpdate={(patch) => setMsgs(p => p.map((x, j) => j === i ? { ...x, card: { ...x.card, ...patch } } : x))}
                sendYelp={({ message }) => sendLisaYelp({ leadId: m.card.leadId, name: m.card.name, message })} />}
              {m.card?.type === "confirm_email" && <div style={{ marginTop: 10, background: "#f4f6fa", borderRadius: 8, padding: 12 }}><div style={{ fontSize: 13, fontWeight: 600, marginBottom: 2 }}>{m.card.invoiceId} · {fmt(m.card.total)}</div><div style={{ fontSize: 12, color: "#666", marginBottom: 10 }}>Send to: {m.card.email}</div><div style={{ display: "flex", gap: 8 }}><button onClick={() => setMsgs(p => p.map((x, j) => j === i ? { ...x, card: { ...x.card, type: "email_cancelled" } } : x))} style={{ ...S.btn("ghost"), flex: 1, fontSize: 12, padding: "7px 0" }}>Cancel</button><button onClick={() => confirmEmail(i)} style={{ ...S.btn("navy"), flex: 2, fontSize: 12, padding: "7px 0", display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}><Icon name="mail" size={13} color="#fff" /> Confirm Send</button></div></div>}
              {m.card?.type === "email_sending" && <div style={{ marginTop: 10, background: "#f4f6fa", borderRadius: 8, padding: "10px 12px", display: "flex", alignItems: "center", gap: 8 }}>{[0,1,2].map(k => <span key={k} style={{ width: 7, height: 7, borderRadius: "50%", background: ORANGE, display: "inline-block", animation: `bounce 1s ${k*0.18}s infinite` }}/>)}<span style={{ fontSize: 12, color: "#888", marginLeft: 4 }}>Sending…</span></div>}
              {m.card?.type === "email_sent" && <div style={{ marginTop: 10, background: "#edfaf3", borderRadius: 8, padding: "10px 12px", display: "flex", alignItems: "center", gap: 8 }}><Icon name="check" size={15} color="#27ae60" /><span style={{ fontSize: 12, fontWeight: 600, color: "#27ae60" }}>Sent!</span></div>}
              {m.card?.type === "email_cancelled" && <div style={{ marginTop: 10, background: "#f4f6fa", borderRadius: 8, padding: "10px 12px" }}><span style={{ fontSize: 12, color: "#aaa" }}>Email cancelled</span></div>}
              {m.card?.type === "email_failed" && <div style={{ marginTop: 10, background: "#fff0ee", borderRadius: 8, padding: "10px 12px" }}><span style={{ fontSize: 12, color: "#cc4444" }}>Failed: {m.card.error}</span></div>}
              {m.card?.type === "created_client" && <div onClick={() => onOpenClient?.(m.card.client)} style={{ marginTop: 10, background: "#edf4ff", borderRadius: 8, padding: "10px 12px", display: "flex", alignItems: "center", gap: 10, border: "1.5px solid #c0d8ff", cursor: "pointer" }}><Icon name="person" size={16} color="#2980b9" /><div style={{ flex: 1 }}><div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 15, color: "#2980b9" }}>{m.card.client?.name}</div>{m.card.client?.email && <div style={{ fontSize: 12, color: "#555" }}>{m.card.client.email}</div>}{m.card.client?.phone && <div style={{ fontSize: 12, color: "#555" }}>{m.card.client.phone}</div>}</div><div style={{ fontSize: 11, color: "#2980b9", fontWeight: 600 }}>Open →</div></div>}
              {m.card?.type === "schedule_confirm" && (() => {
                const dt = new Date(`${m.card.date}T${m.card.time || "09:00"}`);
                const dateLabel = dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "Pacific/Honolulu" });
                const timeLabel = dt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Pacific/Honolulu" });
                return <div style={{ marginTop: 10, background: "#edfaf3", borderRadius: 8, padding: "10px 12px", display: "flex", alignItems: "center", gap: 10, border: "1.5px solid #b8f0d0" }}><Icon name="calendar" size={16} color="#27ae60" /><div style={{ flex: 1 }}><div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 15, color: "#27ae60" }}>Job Scheduled</div><div style={{ fontSize: 12, color: "#555" }}>{m.card.clientName}</div><div style={{ fontSize: 12, color: "#555" }}>{dateLabel} at {timeLabel} ({m.card.durationHours}h)</div><div style={{ fontSize: 12, color: "#555" }}>{m.card.jobDescription}</div></div></div>;
              })()}
            </div>
          </div>
        ))}
        {loading && <div style={{ display: "flex", marginBottom: 12 }}><div style={{ background: "#fff", borderRadius: "16px 16px 16px 4px", padding: "12px 16px", boxShadow: "0 1px 4px rgba(0,0,0,0.08)", display: "flex", alignItems: "center", gap: 5 }}>{[0,1,2].map(k => <span key={k} style={{ width: 8, height: 8, borderRadius: "50%", background: ORANGE, display: "inline-block", animation: `bounce 1s ${k*0.18}s infinite` }}/>)}{progress && <span style={{ fontSize: 12, color: "#888", marginLeft: 6 }}>{progress}…</span>}</div></div>}
        <div ref={endRef} style={{ height: 14 }} />
      </div>
      {pendingPhotos.length > 0 && (
        <div style={{ background: "#fff", borderTop: "1px solid #dde2ee", padding: "8px 10px", display: "flex", gap: 6, flexWrap: "wrap", maxHeight: 90, overflowY: "auto", flexShrink: 0 }}>
          {pendingPhotos.map((p, i) => (
            <div key={i} style={{ position: "relative", width: 56, height: 56, borderRadius: 8, backgroundImage: `url('${p.dataUrl}')`, backgroundSize: "cover", backgroundPosition: "center", border: "1px solid #dde2ee" }}>
              <button onClick={() => removePendingPhoto(i)} aria-label="Remove photo" style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: "50%", background: "#c33", color: "#fff", border: "none", cursor: "pointer", fontSize: 13, lineHeight: 1, padding: 0 }}>×</button>
            </div>
          ))}
        </div>
      )}
      <div style={{ background: "#fff", borderTop: "1px solid #dde2ee", padding: "10px 12px", display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <input ref={fileInputRef} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={onPickPhotos} />
        <button onClick={() => fileInputRef.current?.click()} aria-label="Attach photos" title="Attach photos" style={{ width: 40, height: 40, borderRadius: 8, border: "none", background: "#f0f2f8", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name="paperclip" size={18} color="#666" /></button>
        <button onClick={startListening} style={{ width: 40, height: 40, borderRadius: 8, border: "none", background: listening ? ORANGE : "#f0f2f8", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name="mic" size={18} color={listening ? "#fff" : "#666"} /></button>
        <input
          type="search"
          name="prompt"
          autoComplete="off"
          autoCorrect="on"
          autoCapitalize="sentences"
          spellCheck={true}
          inputMode="text"
          enterKeyHint="send"
          data-form-type="other"
          data-lpignore="true"
          aria-label="Chat message"
          style={{ flex: 1, border: "1.5px solid #dde2ee", borderRadius: 8, padding: "9px 12px", fontSize: 16, fontFamily: "'Barlow', sans-serif", outline: "none", background: "#f8f9fc", minWidth: 0, WebkitAppearance: "none", appearance: "none" }}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === "Enter" && send()}
          placeholder={listening ? "Listening…" : "Create invoice, add items, send email…"}
        />
        <button onClick={send} style={{ width: 40, height: 40, borderRadius: 8, border: "none", background: NAVY, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name="send" size={17} color="#fff" /></button>
      </div>
    </div>
  );
}

// ─── Item Modal ───────────────────────────────────────────────────────────────
function ItemModal({ item, onSave, onClose, onDelete, onSaveToLibrary }) {
  const [form, setForm] = useState({ name: "", desc: "", qty: 1, price: 0, unit: "ea", discount: 0, discountType: "%", taxable: true, ...item });
  const [saveToItems, setSaveToItems] = useState(false);
  const [improving, setImproving] = useState(false);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const sheetRef = useRef(null);
  const descRef = useRef(null);
  // Auto-grow the description box.
  //
  // This deliberately is NOT an inline `ref={el => ...}` callback. A new arrow
  // function every render makes React detach and reattach the ref on EVERY
  // render, and each pass sets height to "auto" before measuring. With a long
  // description that momentarily collapses the textarea from hundreds of pixels
  // to a single row; the sheet's scrollable height collapses with it, and the
  // browser clamps scrollTop to the new maximum. Restoring the height does not
  // restore the scroll position, so the sheet snapped back to the top on every
  // render and the Done button could not be reached.
  //
  // Keyed on form.desc so it runs when the text actually changes, and the
  // sheet's scroll position is captured and restored around the measurement.
  useLayoutEffect(() => {
    const el = descRef.current;
    if (!el) return;
    const sheet = sheetRef.current;
    const keepTop = sheet ? sheet.scrollTop : null;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
    if (sheet && keepTop !== null && sheet.scrollTop !== keepTop) sheet.scrollTop = keepTop;
  }, [form.desc]);

  const aiImprove = async () => {
    const target = form.name || form.desc;
    if (!target.trim()) return;
    setImproving(true);
    try {
      const reply = await callAI([{ role: "user", content: `Rewrite this plumbing invoice item name as a professional, concise title (6 words max). Return ONLY the rewritten text, no quotes.\n\nOriginal: ${target}` }]);
      set("name", reply.trim().replace(/^["']|["']$/g, ""));
    } catch {}
    setImproving(false);
  };

  const handleDone = () => {
    if (saveToItems && onSaveToLibrary && form.name) {
      onSaveToLibrary({ name: form.name, category: "Custom", price: form.price });
    }
    onSave(form);
    onClose();
  };

  const lineTotal = calcItemTotal(form);

  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 2000, display: "flex", alignItems: "flex-end" }}>
      <div ref={sheetRef} style={{ background: "#fff", width: "100%", borderRadius: "18px 18px 0 0", padding: "22px 20px 32px", maxWidth: 480, margin: "0 auto", maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18 }}>
          <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20, color: NAVY }}>Edit Item</span>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "#bbb", cursor: "pointer", fontSize: 28, lineHeight: 1, padding: "0 4px" }}>×</button>
        </div>

        {/* Name + AI Improve */}
        <div style={{ marginBottom: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
            <label style={S.label}>Item Name</label>
            <button onClick={aiImprove} disabled={improving} style={{ display: "flex", alignItems: "center", gap: 5, background: improving ? "#f4f6fa" : NAVY, color: improving ? "#aaa" : "#fff", border: "none", borderRadius: 6, padding: "4px 10px", fontSize: 11, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 0.8, cursor: improving ? "default" : "pointer" }}>
              <Icon name="ai" size={12} color={improving ? "#aaa" : "#fff"} />{improving ? "Improving…" : "AI Improve"}
            </button>
          </div>
          <input style={{ ...S.input, fontWeight: 600 }} value={form.name} onChange={e => set("name", e.target.value)} placeholder="e.g. Drain Clean – Snake" />
        </div>

        {/* Description */}
        <div style={{ marginBottom: 12 }}>
          <label style={S.label}>Description <span style={{ fontWeight: 400, color: "#aaa", textTransform: "none", letterSpacing: 0 }}>(optional)</span></label>
          <textarea
            style={{ ...S.input, minHeight: 100, resize: "none", color: "#555", overflow: "hidden" }}
            value={form.desc}
            onChange={e => set("desc", e.target.value)}
            ref={descRef}
            placeholder="Notes about the work done…"
          />
        </div>

        {/* Qty / Unit / Price */}
        <div style={{ display: "grid", gridTemplateColumns: "72px 100px 1fr", gap: 10, marginBottom: 12 }}>
          <div>
            <label style={S.label}>Qty</label>
            <input type="number" style={S.input} value={form.qty} onChange={e => set("qty", parseFloat(e.target.value) || 1)} onFocus={selectOnFocus} min={1} />
          </div>
          <div>
            <label style={S.label}>Unit</label>
            <select style={S.input} value={form.unit || "ea"} onChange={e => set("unit", e.target.value)}>
              {["ea", "hrs", "days", "flat rate"].map(u => <option key={u} value={u}>{u}</option>)}
            </select>
          </div>
          <div>
            <label style={S.label}>Unit Price</label>
            <input type="number" style={S.input} value={form.price} onChange={e => set("price", parseFloat(e.target.value) || 0)} onFocus={selectOnFocus} step={0.01} />
          </div>
        </div>

        {/* Discount */}
        <div style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
            <label style={S.label}>Discount</label>
            <div style={{ display: "flex", background: "#f0f2f8", borderRadius: 6, padding: 2, gap: 2 }}>
              {["%", "$"].map(type => (
                <button key={type} onClick={() => set("discountType", type)} style={{ padding: "3px 12px", borderRadius: 4, border: "none", background: form.discountType === type ? "#fff" : "transparent", fontWeight: 700, fontSize: 13, cursor: "pointer", color: form.discountType === type ? NAVY : "#aaa", boxShadow: form.discountType === type ? "0 1px 3px rgba(0,0,0,0.1)" : "none" }}>{type}</button>
              ))}
            </div>
          </div>
          <input type="number" style={S.input} value={form.discount || 0} onChange={e => set("discount", parseFloat(e.target.value) || 0)} onFocus={selectOnFocus} min={0} placeholder="0" />
        </div>

        {/* Line Total */}
        <div style={{ background: "#f8f9fc", borderRadius: 8, padding: "10px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <span style={{ fontSize: 13, color: "#888" }}>Line Total</span>
          <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: ORANGE }}>{fmt(lineTotal)}</span>
        </div>

        {/* Taxable toggle */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderTop: "1px solid #f0f2f8" }}>
          <span style={{ fontSize: 14, color: "#444", fontWeight: 500 }}>Taxable (GET)</span>
          <div onClick={() => set("taxable", !form.taxable)} style={{ width: 44, height: 24, borderRadius: 12, background: form.taxable ? ORANGE : "#dde2ee", cursor: "pointer", position: "relative", transition: "background 0.2s" }}>
            <div style={{ position: "absolute", top: 3, left: form.taxable ? 23 : 3, width: 18, height: 18, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,0.2)", transition: "left 0.2s" }} />
          </div>
        </div>

        {/* Save to My Items toggle */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderTop: "1px solid #f0f2f8", marginBottom: 16 }}>
          <div>
            <span style={{ fontSize: 14, color: "#444", fontWeight: 500 }}>Save to My Items</span>
            <div style={{ fontSize: 11, color: "#aaa", marginTop: 1 }}>Add to saved items library</div>
          </div>
          <div onClick={() => setSaveToItems(!saveToItems)} style={{ width: 44, height: 24, borderRadius: 12, background: saveToItems ? ORANGE : "#dde2ee", cursor: "pointer", position: "relative", transition: "background 0.2s" }}>
            <div style={{ position: "absolute", top: 3, left: saveToItems ? 23 : 3, width: 18, height: 18, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,0.2)", transition: "left 0.2s" }} />
          </div>
        </div>

        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={onDelete} aria-label="Delete line item" style={{ width: 44, height: 44, background: "#fff0ee", border: "1.5px solid #ffd5cc", borderRadius: 8, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name="trash" size={17} color="#cc4444" /></button>
          <button onClick={onClose} style={{ ...S.btn("ghost"), flex: 1 }}>Cancel</button>
          <button onClick={handleDone} style={{ ...S.btn("primary"), flex: 2 }}>Done</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// The client a document belongs to: its client_id first, the name only for
// old documents with no id. By name alone, Lisa's EST1207 ("Alexander", from
// Yelp) lost Alexander Tacderan's profile once the client was renamed
// (2026-11-17): no addresses, no link, Jake had to reassign it.
function clientOfDoc(clients, doc) {
  if (!doc || !Array.isArray(clients)) return undefined;
  return (doc.client_id && clients.find(c => c.id === doc.client_id))
    || clients.find(c => c.name === doc.client);
}

// ─── PDF Preview ──────────────────────────────────────────────────────────────
function PDFPreview({ form, clients, photos = [], changeOrders = null, coJobId = null, showPendingCo = false }) {
  const t = calcTotals(form);
  const clientRecord = clientOfDoc(clients, form) || {};
  const clientData = form.clientInfo || clientRecord;
  // Billing address (where the bill is sent — contractor / property manager)
  // and job site (where the work was performed) are shown as two labeled
  // blocks when they differ, so it's clear who's being billed vs. where the
  // work happened. Single-location clients (most homeowners) collapse to one
  // clean address. Billing falls back to the client's main/flat address.
  const bill = resolveBillTo(form, clientRecord);
  const isEstimate = form.type === "estimate";
  const lateFeeInfo = calcLateFee(form, t);
  const balanceWithFee = Math.max(0, t.balance + (lateFeeInfo.fee || 0));
  const paymentInstructionsText = !isEstimate ? resolvePaymentInstructions() : "";
  // Sum any PayPal processing surcharges across this invoice's payments so
  // the receipt can show 'Processing Fee' on its own line. Without this,
  // the customer sees the gross paid amount and thinks they overpaid.
  const totalSurcharge = (form.payments || []).reduce((s, p) => s + (parseFloat(p.surcharge) || 0), 0);
  const beforePhotos = photos.filter(p => p.type === 'before');
  const afterPhotos  = photos.filter(p => p.type === 'after');
  const otherPhotos  = photos.filter(p => p.type === 'other');

  return (
    <div className="print-area" style={{ padding: "16px 12px 40px" }}>
      <div style={{ background: "#fff", borderRadius: 12, overflow: "hidden", boxShadow: "0 4px 24px rgba(0,0,0,0.12)", maxWidth: 440, margin: "0 auto" }}>
        <div style={{ background: NAVY, padding: "20px 24px", display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <div style={{ color: "#fff", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 21, letterSpacing: 1.5, lineHeight: 1.1 }}>HI GRADE PLUMBING</div>
            <div style={{ color: ORANGE, fontSize: 10, letterSpacing: 2.5, fontWeight: 700, marginTop: 2, fontFamily: "'Barlow Condensed', sans-serif" }}>LLC · HONOLULU, HI</div>
            <div style={{ color: "#6677aa", fontSize: 11, marginTop: 6 }}>License #PJ-13579</div>
            {isGeHalfTax(form) && <div style={{ color: "#6677aa", fontSize: 11, marginTop: 2 }}>Tax ID {GE_LICENSE}</div>}
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 26, letterSpacing: 1, lineHeight: 1 }}>{isEstimate ? "ESTIMATE" : "INVOICE"}</div>
            <div style={{ color: "#fff", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 17, marginTop: 4 }}>{form.id || "DRAFT"}</div>
          </div>
        </div>
        <div style={{ background: NAVY2, padding: "10px 24px", display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px 24px" }}>
          {/* Only the dates that are set: an estimate has no due date, and */}
          {/* Sent / Approved / Job completed appear once they happen. */}
          {docDates(form).filter(([_, val]) => !!val).map(([label, val]) => (
            <div key={label}>
              <div style={{ color: "#6677aa", fontSize: 9, fontWeight: 700, letterSpacing: 1.5, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>{label}</div>
              <div style={{ color: "#dde2ee", fontSize: 13, fontWeight: 600 }}>{fmtDate(val)}</div>
            </div>
          ))}
          <div style={{ marginLeft: "auto" }}><span style={S.pill((form.type === "estimate" ? estimateDisplay(form) : statusDisplay(form)).color)}>{(form.type === "estimate" ? estimateDisplay(form) : statusDisplay(form)).label}</span></div>
        </div>
        {/* Estimates carry a standard 30-day validity — surface that here so */}
        {/* customers know the pricing isn't open-ended. */}
        {isEstimate && (
          <div style={{ background: "#fff8ef", borderBottom: "1px solid #f3e6cc", padding: "8px 24px", color: "#a16f1a", fontSize: 12, fontWeight: 600, fontFamily: "'Barlow', sans-serif", display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 14 }}>ⓘ</span>
            <span>This estimate is valid for 30 days from the date above.</span>
          </div>
        )}
        <div style={{ padding: "16px 24px 14px", borderBottom: "1px solid #f0f2f8" }}>
          <div style={{ fontSize: 9, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 7 }}>Bill To</div>
          {form.client ? (
            <>
              <div style={{ fontWeight: 700, fontSize: 15, color: "#111", marginBottom: 2 }}>{clientData.name || form.client}</div>
              <div style={{ display: "flex", gap: 16, marginBottom: 4, flexWrap: "wrap" }}>
                {clientData.phone && <div style={{ fontSize: 12, color: "#777" }}>{clientData.phone}</div>}
                {clientData.email && <div style={{ fontSize: 12, color: "#999" }}>{clientData.email}</div>}
              </div>
              {bill.split ? (
                <>
                  {(form.showBillingAddress ?? true) && bill.billing.length > 0 && (
                    <div style={{ marginBottom: 4 }}>
                      <div style={{ fontSize: 9, fontWeight: 700, color: "#6677aa", letterSpacing: 1.5, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>Billing Address</div>
                      <div style={{ fontSize: 13, color: "#555", lineHeight: 1.5 }}>{bill.billing.join(", ")}</div>
                    </div>
                  )}
                  {(bill.job.length > 0 || form.jobAddress?.label) && (
                    <div style={{ marginBottom: 4 }}>
                      <div style={{ fontSize: 9, fontWeight: 700, color: "#6677aa", letterSpacing: 1.5, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>Job Site</div>
                      {form.jobAddress?.label && <div style={{ fontSize: 13, fontWeight: 700, color: "#333", lineHeight: 1.4 }}>{form.jobAddress.label}</div>}
                      {bill.job.length > 0 && <div style={{ fontSize: 13, color: "#555", lineHeight: 1.5 }}>{bill.job.join(", ")}</div>}
                    </div>
                  )}
                </>
              ) : (
                (bill.single.length > 0 || form.jobAddress?.label) && (
                  <div>
                    {form.jobAddress?.label && <div style={{ fontSize: 13, fontWeight: 700, color: "#333", lineHeight: 1.4 }}>{form.jobAddress.label}</div>}
                    {bill.single.length > 0 && <div style={{ fontSize: 13, color: "#555", lineHeight: 1.5 }}>{bill.single.join(", ")}</div>}
                  </div>
                )
              )}
            </>
          ) : (
            <div style={{ fontSize: 13, color: "#bbb", fontStyle: "italic" }}>No client selected</div>
          )}
        </div>
        <div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 36px 84px", background: "#f8f9fc", padding: "7px 24px", borderBottom: "1px solid #eaecf0" }}>
            {[["Description", "left"], ["Qty", "center"], ["Amount", "right"]].map(([h, align]) => (
              <div key={h} style={{ fontSize: 9, fontWeight: 700, color: "#6677aa", letterSpacing: 1.5, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", textAlign: align }}>{h}</div>
            ))}
          </div>
          {form.items.map((item, i) => (
            <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 36px 84px", padding: "11px 24px", borderBottom: "1px solid #f4f6fa" }}>
              <div style={{ paddingRight: 8, minWidth: 0, overflowWrap: "break-word", wordBreak: "break-word" }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#222", overflowWrap: "break-word", wordBreak: "break-word" }}>{item.name || item.desc || <span style={{ color: "#ccc" }}>—</span>}</div>
                {item.name && item.desc && (
                  <div style={{ fontSize: 11, color: "#999", marginTop: 2, lineHeight: 1.45, whiteSpace: "pre-wrap", overflowWrap: "break-word", wordBreak: "break-word" }}>
                    {item.desc}
                  </div>
                )}
                {item.discount > 0 && <div style={{ fontSize: 11, color: "#e74c3c", marginTop: 2 }}>Discount: {item.discountType === "%" ? `${item.discount}%` : fmt(item.discount)}</div>}
              </div>
              <div style={{ fontSize: 13, color: "#666", textAlign: "center" }}>{item.qty}</div>
              <div style={{ textAlign: "right" }}>
                {item.discount > 0 ? (
                  <>
                    <div style={{ fontSize: 11, color: "#bbb", textDecoration: "line-through" }}>{fmt((item.qty || 1) * (item.price || 0))}</div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#222" }}>{fmt(calcItemTotal(item))}</div>
                  </>
                ) : (
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#222" }}>{fmt(calcItemTotal(item))}</div>
                )}
              </div>
            </div>
          ))}
        </div>
        <div style={{ padding: "14px 24px 16px", background: "#f8f9fc", borderTop: "1px solid #eaecf0" }}>
          {[["Subtotal", fmt(t.sub)], ...(t.disc > 0 ? [[form.discountType === "%" ? `Discount (${form.discount}%)` : "Discount", "−" + fmt(t.disc)]] : []), [`GET (${form.tax}%)`, fmt(t.taxAmt)]].map(([label, val]) => (
            <div key={label} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: "#666", marginBottom: 6 }}><span>{label}</span><span>{val}</span></div>
          ))}
          <div style={{ display: "flex", justifyContent: "space-between", borderTop: "2px solid #dde2ee", paddingTop: 10, marginTop: 6 }}>
            <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, color: "#111" }}>TOTAL DUE</span>
            <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 21, color: ORANGE }}>{fmt(t.total)}</span>
          </div>
          {totalSurcharge > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, fontSize: 13, color: "#666" }}>
              <span>Processing fee</span>
              <span>+{fmt(totalSurcharge)}</span>
            </div>
          )}
          {t.paid > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, fontSize: 13, color: "#27ae60" }}>
              <span>Paid</span>
              <span>−{fmt(t.paid + totalSurcharge)}</span>
            </div>
          )}
          {lateFeeInfo.fee > 0 && (
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontSize: 13, color: ORANGE, fontWeight: 600 }}>
              <span>Late fee ({lateFeeInfo.months}× {lateFeeInfo.rate}%)</span>
              <span>+{fmt(lateFeeInfo.fee)}</span>
            </div>
          )}
          {(t.paid > 0 || lateFeeInfo.fee > 0) && (
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, paddingTop: 8, borderTop: "1px solid #eee" }}>
              <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, color: balanceWithFee > 0 ? ORANGE : "#27ae60" }}>{balanceWithFee > 0 ? "BALANCE DUE" : "PAID IN FULL"}</span>
              <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 17, color: balanceWithFee > 0 ? ORANGE : "#27ae60" }}>{fmt(balanceWithFee)}</span>
            </div>
          )}
        </div>
        {isEstimate && changeOrders?.length > 0 && (
          <ChangeOrderAddenda list={changeOrders} taxPct={form.tax} estimateTotal={t.total} jobId={coJobId} showPending={showPendingCo} />
        )}
        {form.notes && (
          <div style={{ padding: "13px 24px", borderTop: "1px solid #f0f2f8" }}>
            <div style={{ fontSize: 9, fontWeight: 700, color: "#6677aa", letterSpacing: 1.5, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 6 }}>Notes</div>
            <div style={{ fontSize: 12, color: "#555", lineHeight: 1.65, whiteSpace: "pre-wrap" }}>{form.notes}</div>
          </div>
        )}
        {paymentInstructionsText && (
          <div style={{ padding: "13px 24px 16px", borderTop: "1px solid #f0f2f8" }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: NAVY, letterSpacing: 1.5, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 6 }}>Payment Instructions</div>
            <div style={{ fontSize: 12, color: "#555", lineHeight: 1.65, whiteSpace: "pre-wrap" }}>{paymentInstructionsText}</div>
          </div>
        )}
        {photos.length > 0 && (
          <div style={{ padding: '13px 24px 16px', borderTop: '1px solid #f0f2f8' }}>
            <div style={{ fontSize: 9, fontWeight: 700, color: '#6677aa', letterSpacing: 1.5, textTransform: 'uppercase', fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 10 }}>Job Photos</div>
            {(beforePhotos.length > 0 || afterPhotos.length > 0) && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
                <div>
                  <div style={{ fontSize: 9, fontWeight: 700, color: NAVY, letterSpacing: 1, textTransform: 'uppercase', fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 6 }}>Before</div>
                  {beforePhotos.map(p => (
                    <div key={p.id} style={{ marginBottom: 8 }}>
                      <img src={p.url} alt={p.caption || 'before'} style={{ maxWidth: '100%', borderRadius: 6, display: 'block' }} />
                      {p.caption && <div style={{ fontSize: 10, color: '#888', marginTop: 3 }}>{p.caption}</div>}
                    </div>
                  ))}
                </div>
                <div>
                  <div style={{ fontSize: 9, fontWeight: 700, color: NAVY, letterSpacing: 1, textTransform: 'uppercase', fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 6 }}>After</div>
                  {afterPhotos.map(p => (
                    <div key={p.id} style={{ marginBottom: 8 }}>
                      <img src={p.url} alt={p.caption || 'after'} style={{ maxWidth: '100%', borderRadius: 6, display: 'block' }} />
                      {p.caption && <div style={{ fontSize: 10, color: '#888', marginTop: 3 }}>{p.caption}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {otherPhotos.length > 0 && (
              <div>
                <div style={{ fontSize: 9, fontWeight: 700, color: NAVY, letterSpacing: 1, textTransform: 'uppercase', fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 6 }}>Additional Photos</div>
                {otherPhotos.map(p => (
                  <div key={p.id} style={{ marginBottom: 8 }}>
                    <img src={p.url} alt={p.caption || 'photo'} style={{ maxWidth: '100%', borderRadius: 6, display: 'block' }} />
                    {p.caption && <div style={{ fontSize: 10, color: '#888', marginTop: 3 }}>{p.caption}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        <div style={{ background: NAVY, padding: "13px 24px", textAlign: "center" }}>
          <div style={{ color: "#8899bb", fontSize: 11 }}>Thank you for your business!</div>
          <div style={{ color: "#6677aa", fontSize: 10, marginTop: 3 }}>higradeplumbing.com · (808) 444-5450</div>
          <div style={{ color: "#6677aa", fontSize: 10, marginTop: 2 }}>Pay via Venmo: @HIGP808 · PayPal · Cash · Check</div>
        </div>
      </div>
    </div>
  );
}

// ─── Client Picker Modal ──────────────────────────────────────────────────────
// Bottom-sheet modal for selecting a client on the invoice form.
// Search, edit, create new, and import from iPhone/Android Contacts.
function ClientPickerModal({ clients, selectedName, onClose, onSelect, onSave, onOpenEdit }) {
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [newForm, setNewForm] = useState({ name: "", email: "", email2: "", phone: "", address1: "", unit: "", city: "", state: "HI", zip: "", billingAddress: null });
  const [lookingUp, setLookingUp] = useState(false);
  const [lookingUpBilling, setLookingUpBilling] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState("");
  const clearNewClientDraft = useDraftPersistence(
    'higrade_quick_add_client',
    creating ? newForm : null,
    (draft) => {
      // Migrate old combined address2/address3 keys to separate city/state/zip
      const migrated = { ...draft };
      if (migrated.city === undefined && migrated.address2 !== undefined) {
        const cs = parseCityState(migrated.address2 || '');
        migrated.city = cs.city || '';
        migrated.state = cs.state || 'HI';
        migrated.zip = migrated.address3 || '';
        delete migrated.address2;
        delete migrated.address3;
      }
      setNewForm({ ...migrated, state: migrated.state || 'HI' });
      setCreating(true);
    },
    null
  );

  const q = search.trim().toLowerCase();
  const filtered = q
    ? clients.filter(c => (c.name || "").toLowerCase().includes(q) || (c.email || "").toLowerCase().includes(q) || (c.phone || "").toLowerCase().includes(q))
    : clients;
  const sorted = [...filtered].sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  const handleImport = async () => {
    setImportError("");
    if (!canImportContacts()) {
      setImportError("Contacts import is only available in the iPhone or Android app. Open the installed app to use this.");
      return;
    }
    setImporting(true);
    try {
      const c = await pickContact();
      if (!c) { setImporting(false); return; }
      // Pre-fill the new-client form with the picked contact, let user confirm + save
      setNewForm({
        name: c.name || "",
        email: c.email || "",
        email2: c.email2 || "",
        phone: c.phone || "",
        address1: c.address1 || "",
        unit: "",
        city: c.city || "",
        state: c.state || "HI",
        zip: c.zip || "",
        billingAddress: null,
      });
      setCreating(true);
    } catch (e) {
      setImportError(e.message || "Failed to import");
    }
    setImporting(false);
  };

  const handleSaveNew = async () => {
    if (!newForm.name?.trim()) { alert("Name is required"); return; }
    const bl = newForm.billingAddress || {};
    const billing = (bl.line1 || bl.line2 || bl.city || bl.state || bl.zip)
      ? { line1: bl.line1 || "", line2: bl.line2 || "", city: bl.city || "", state: bl.state || "", zip: bl.zip || "", line3: [bl.city, bl.state, bl.zip].filter(Boolean).join(' ') }
      : null;
    // Build addresses[] from the flat fields so the returned client looks the
    // same as one reloaded from Supabase (where toClient promotes flat → addresses[]).
    // Also fall back to old address2/address3 keys in case a stale localStorage
    // draft was restored before the migration ran.
    const cs = parseCityState(newForm.address2 || '');
    const city = newForm.city || cs.city || '';
    const state = newForm.state || cs.state || '';
    const zip = newForm.zip || newForm.address3 || '';
    const addresses = (newForm.address1 || city || zip)
      ? [{ id: 'primary', label: '', line1: newForm.address1 || '', line2: newForm.unit || '', city, state, zip, line3: [city, state, zip].filter(Boolean).join(' ') }]
      : [];
    const saved = await onSave({ ...newForm, addresses, billingAddress: billing });
    if (saved) {
      clearNewClientDraft();
      onSelect(saved);
      onClose();
    }
  };

  // Render through a portal to document.body. The InvoiceForm carousel uses
  // `transform` + `will-change`, which creates a containing block for any
  // descendant `position: fixed` elements — that pinned this modal to one
  // carousel column instead of the viewport, pushing it off-screen when
  // the iOS keyboard appeared.
  if (creating) {
    return createPortal(
      <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 2000, display: "flex", alignItems: "flex-start", justifyContent: "center" }} onClick={onClose}>
        <div onClick={e => e.stopPropagation()} style={{ background: "#fff", width: "100%", maxWidth: 480, borderRadius: "0 0 16px 16px", padding: "20px 18px 28px", maxHeight: "90vh", overflowY: "auto" }}>
          <div style={{ display: "flex", alignItems: "center", marginBottom: 14, gap: 10 }}>
            <button onClick={() => { clearNewClientDraft(); setCreating(false); }} style={{ background: "none", border: "none", cursor: "pointer", padding: 4 }}><Icon name="back" size={20} /></button>
            <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, letterSpacing: 1, flex: 1 }}>NEW CLIENT</span>
            <button onClick={onClose} style={{ background: "none", border: "none", color: "#888", cursor: "pointer", fontSize: 26, lineHeight: 1, padding: "0 4px" }}>×</button>
          </div>
          {[["name", "Name"], ["email", "Email", "email"], ["email2", "Secondary Email", "email"], ["phone", "Phone", "tel"]].map(([k, label, type]) => (
            <div key={k} style={{ marginBottom: 10 }}>
              <label style={{ ...S.label, marginBottom: 3 }}>{label}</label>
              <input style={S.input} type={type || "text"} value={newForm[k] || ""} onChange={e => setNewForm(f => ({ ...f, [k]: e.target.value }))} />
            </div>
          ))}
          <div style={{ marginBottom: 10 }}>
            <label style={{ ...S.label, marginBottom: 3 }}>Street Address</label>
            <AddressAutocomplete style={S.input} value={newForm.address1 || ""} onChange={v => setNewForm(f => ({ ...f, address1: v }))}
              onSelect={g => setNewForm(f => ({ ...f, address1: g.line1, city: g.city || f.city, state: g.state || f.state, zip: g.zip || f.zip }))}
              onBlur={async () => {
                if (!newForm.address1 || newForm.city || newForm.zip) return;
                setLookingUp(true);
                const r = await geocodeStreet(newForm.address1);
                setLookingUp(false);
                if (r) setNewForm(f => ({ ...f, city: r.city || f.city, state: r.state || f.state, zip: r.zip || f.zip }));
              }} />
            {lookingUp && <div style={{ fontSize: 11, color: "#888", marginTop: 3 }}>Looking up address…</div>}
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={{ ...S.label, marginBottom: 3 }}>Apt / Unit</label>
            <input style={S.input} value={newForm.unit || ""} onChange={e => setNewForm(f => ({ ...f, unit: e.target.value }))} />
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            <div style={{ flex: 2 }}>
              <label style={{ ...S.label, marginBottom: 3 }}>City</label>
              <input style={S.input} value={newForm.city || ""} onChange={e => setNewForm(f => ({ ...f, city: e.target.value }))} />
            </div>
            <div style={{ width: 58 }}>
              <label style={{ ...S.label, marginBottom: 3 }}>State</label>
              <input style={{ ...S.input, textTransform: "uppercase" }} maxLength={2} value={newForm.state || ""} onChange={e => setNewForm(f => ({ ...f, state: e.target.value.toUpperCase() }))} />
            </div>
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={{ ...S.label, marginBottom: 3 }}>ZIP</label>
            <input style={S.input} value={newForm.zip || ""} onChange={e => setNewForm(f => ({ ...f, zip: e.target.value }))} />
          </div>
          <div style={{ marginTop: 16, marginBottom: 4, fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>Billing Address</div>
          <div style={{ fontSize: 11, color: "#999", marginBottom: 10 }}>Leave blank if same as job site above.</div>
          <div style={{ marginBottom: 10 }}>
            <label style={{ ...S.label, marginBottom: 3 }}>Street Address</label>
            <AddressAutocomplete style={S.input} value={newForm.billingAddress?.line1 || ""}
              onChange={v => setNewForm(f => ({ ...f, billingAddress: { ...(f.billingAddress || {}), line1: v } }))}
              onSelect={g => setNewForm(f => ({ ...f, billingAddress: { ...(f.billingAddress || {}), line1: g.line1, city: g.city, state: g.state, zip: g.zip } }))}
              onBlur={async () => {
                const bl = newForm.billingAddress || {};
                if (!bl.line1 || bl.city || bl.zip) return;
                setLookingUpBilling(true);
                const r = await geocodeStreet(bl.line1);
                setLookingUpBilling(false);
                if (r) setNewForm(f => ({ ...f, billingAddress: { ...(f.billingAddress || {}), city: r.city || "", state: r.state || "", zip: r.zip || "" } }));
              }} />
            {lookingUpBilling && <div style={{ fontSize: 11, color: "#888", marginTop: 3 }}>Looking up address…</div>}
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={{ ...S.label, marginBottom: 3 }}>Apt / Unit</label>
            <input style={S.input} value={newForm.billingAddress?.line2 || ""} onChange={e => setNewForm(f => ({ ...f, billingAddress: { ...(f.billingAddress || {}), line2: e.target.value } }))} />
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            <div style={{ flex: 2 }}>
              <label style={{ ...S.label, marginBottom: 3 }}>City</label>
              <input style={S.input} value={newForm.billingAddress?.city || ""} onChange={e => setNewForm(f => ({ ...f, billingAddress: { ...(f.billingAddress || {}), city: e.target.value } }))} />
            </div>
            <div style={{ width: 58 }}>
              <label style={{ ...S.label, marginBottom: 3 }}>State</label>
              <input style={{ ...S.input, textTransform: "uppercase" }} maxLength={2} value={newForm.billingAddress?.state || ""} onChange={e => setNewForm(f => ({ ...f, billingAddress: { ...(f.billingAddress || {}), state: e.target.value.toUpperCase() } }))} />
            </div>
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={{ ...S.label, marginBottom: 3 }}>ZIP</label>
            <input style={S.input} value={newForm.billingAddress?.zip || ""} onChange={e => setNewForm(f => ({ ...f, billingAddress: { ...(f.billingAddress || {}), zip: e.target.value } }))} />
          </div>
          <button onClick={handleSaveNew} style={{ ...S.btn("primary"), width: "100%", marginTop: 8, fontSize: 15, padding: 12 }}>Save Client</button>
        </div>
      </div>,
      document.body
    );
  }

  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 2000, display: "flex", alignItems: "flex-start", justifyContent: "center" }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ background: "#fff", width: "100%", maxWidth: 480, borderRadius: "0 0 16px 16px", padding: "18px 16px 24px", maxHeight: "82vh", display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, letterSpacing: 1 }}>SELECT CLIENT</span>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "#888", cursor: "pointer", fontSize: 26, lineHeight: 1, padding: "0 4px" }}>×</button>
        </div>

        <input
          autoFocus
          style={{ ...S.input, marginBottom: 10 }}
          placeholder="Search clients…"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />

        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <button onClick={() => { setNewForm({ name: search, email: "", email2: "", phone: "", address1: "", unit: "", city: "", state: "HI", zip: "", billingAddress: null }); setCreating(true); }} style={{ ...S.btn("primary"), flex: 1, fontSize: 13, padding: "10px 0", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            <Icon name="plus" size={14} color="#fff" /> New Client
          </button>
          <button onClick={handleImport} disabled={importing} style={{ ...S.btn("navy"), flex: 1, fontSize: 13, padding: "10px 0", display: "flex", alignItems: "center", justifyContent: "center", gap: 6, opacity: importing ? 0.6 : 1 }}>
            <Icon name="person" size={14} color="#fff" /> {importing ? "Opening…" : "From Contacts"}
          </button>
        </div>

        {importError && <div style={{ background: "#fff4f0", border: "1px solid #ffd6c2", color: "#a44222", borderRadius: 8, padding: "8px 10px", fontSize: 12, marginBottom: 10 }}>{importError}</div>}

        <div style={{ flex: 1, overflowY: "auto", borderTop: "1px solid #eee", margin: "0 -16px", padding: "0 16px" }}>
          {sorted.length === 0 && (
            <div style={{ padding: "24px 8px", textAlign: "center", color: "#888", fontSize: 13 }}>
              {clients.length === 0 ? "No clients yet — create one above." : "No matches."}
            </div>
          )}
          {sorted.map(c => {
            const isSelected = c.name === selectedName;
            return (
              <div key={c.id} style={{ display: "flex", alignItems: "center", borderBottom: "1px solid #f1f3f8", padding: "10px 0", gap: 8 }}>
                <div onClick={() => { onSelect(c); onClose(); }} style={{ flex: 1, minWidth: 0, cursor: "pointer" }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: isSelected ? ORANGE : "#1a1a1a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {c.name}{isSelected && <span style={{ fontSize: 11, marginLeft: 8, color: ORANGE }}>✓ selected</span>}
                  </div>
                  {(c.phone || c.email) && (
                    <div style={{ fontSize: 12, color: "#888", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {c.phone}{c.phone && c.email ? " · " : ""}{c.email}
                    </div>
                  )}
                </div>
                <button onClick={() => { onOpenEdit(c); onClose(); }} style={{ background: "none", border: "none", cursor: "pointer", color: ORANGE, fontSize: 12, fontWeight: 700, padding: "6px 8px" }}>Edit</button>
              </div>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
}

// Single line-item row inside the invoice form. Extracted so we can call
// the useLongPress hook per-row (hooks can't be called inside .map). Long-
// press = confirm + remove. Long-press is disabled while reordering so it
// doesn't conflict with the drag handles.
function LineItemRow({ item, i, reordering, dragIdx, setDragIdx, setEditingItem, moveItem, removeItem, descPreview, itemsLength, kind }) {
  // kind (invoices from a signed estimate): a label only since v1.64.0.
  // "estimate" / "co" / "loose" say where the line came from; every line edits.
  const longPress = useLongPress(() => {
    if (reordering) return;
    if (confirm("Delete this line item?")) removeItem(i);
  });
  // Only attach the long-press handlers when not reordering, so the drag
  // handles aren't blocked by pointer-down listeners on the parent.
  const lpProps = reordering ? {} : longPress;
  return (
    <div
      onClick={() => !reordering && setEditingItem(i)}
      {...lpProps}
      draggable={reordering}
      onDragStart={() => setDragIdx(i)}
      onDragOver={e => e.preventDefault()}
      onDrop={() => { if (dragIdx !== null && dragIdx !== i) { moveItem(dragIdx, i); setDragIdx(null); } }}
      data-line-kind={kind || undefined}
      style={{ background: kind === "loose" ? "#fff8f2" : "#fff", borderRadius: 10, padding: "11px 12px", marginBottom: 8, boxShadow: "0 1px 4px rgba(0,0,0,0.06)", borderLeft: kind === "loose" ? `3px solid ${ORANGE}` : undefined, cursor: reordering ? "grab" : "pointer", display: "flex", alignItems: "center", gap: 8, opacity: dragIdx === i ? 0.5 : 1, userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}
    >
      {reordering && <Icon name="grip" size={16} color="#ccc" />}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: (item.name || item.desc) ? "#1a1a1a" : "#bbb", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {item.name || item.desc || "Tap to add item…"}
        </div>
        {descPreview && (
          <div style={{ fontSize: 12, color: "#888", marginTop: 2, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", lineHeight: 1.4 }}>{descPreview}</div>
        )}
        <div style={{ fontSize: 12, color: "#aaa", marginTop: 3, display: "flex", alignItems: "center", gap: 6 }}>
          <span>{item.qty > 1 ? `${item.qty} × ${fmt(item.price)}` : `${fmt(item.price)}${item.unit && item.unit !== "ea" ? " / " + item.unit : ""}`}</span>
          {item.discount > 0 && <span style={{ color: "#e74c3c", fontSize: 11 }}>{item.discountType === "%" ? `−${item.discount}%` : `−${fmt(item.discount)}`}</span>}
          {kind === "estimate" && <span style={{ fontSize: 10.5, color: "#6677aa", fontWeight: 700 }}>From estimate</span>}
          {kind === "co" && <span style={{ fontSize: 10.5, color: "#27ae60", fontWeight: 700 }}>Change order</span>}
          {kind === "loose" && <span style={{ fontSize: 10.5, color: ORANGE, fontWeight: 700 }}>Not on the estimate</span>}
        </div>
      </div>
      {reordering ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <button onClick={e => { e.stopPropagation(); i > 0 && moveItem(i, i - 1); }} style={{ width: 28, height: 28, background: i > 0 ? "#f0f2f8" : "#f8f9fc", border: "none", borderRadius: 6, cursor: i > 0 ? "pointer" : "default", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="arrowUp" size={14} color={i > 0 ? "#555" : "#ddd"} /></button>
          <button onClick={e => { e.stopPropagation(); i < itemsLength - 1 && moveItem(i, i + 1); }} style={{ width: 28, height: 28, background: i < itemsLength - 1 ? "#f0f2f8" : "#f8f9fc", border: "none", borderRadius: 6, cursor: i < itemsLength - 1 ? "pointer" : "default", display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="arrowDown" size={14} color={i < itemsLength - 1 ? "#555" : "#ddd"} /></button>
        </div>
      ) : (
        <>
          <div style={{ flexShrink: 0, textAlign: "right" }}>
            <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, color: NAVY }}>{fmt(calcItemTotal(item))}</div>
          </div>
          <Icon name="chevron" size={16} color="#ccc" />
        </>
      )}
    </div>
  );
}

// ─── Recently Deleted ─────────────────────────────────────────────────────
// Soft-deleted invoices/estimates live here for 30 days. Users can preview
// (read-only InvoiceForm), restore, or permanently delete them.
function RecentlyDeletedTab({ invoices, onRestore, onPermanentDelete, onPreview }) {
  const isEmpty = invoices.length === 0;

  // Days remaining until permanent deletion (30-day window from deletedAt).
  const daysLeft = (inv) => {
    if (!inv.deletedAt) return 30;
    const ms = 30 * 24 * 60 * 60 * 1000 -
                (Date.now() - new Date(inv.deletedAt).getTime());
    return Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)));
  };

  return (
    <div style={{ padding: 16, paddingBottom: 80 }}>
      {/* Header note */}
      <div style={{ fontSize: 13, color: '#888', marginBottom: 16,
                    textAlign: 'center', lineHeight: 1.5 }}>
        Items are permanently deleted after 30 days.
      </div>

      {isEmpty && (
        <div style={{ textAlign: 'center', color: '#aaa',
                      marginTop: 60, fontSize: 15 }}>
          No recently deleted items.
        </div>
      )}

      {/* Invoices section */}
      {invoices.filter(i => i.type !== 'estimate').length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#888',
                        letterSpacing: 1, marginBottom: 8 }}>
            INVOICES
          </div>
          {invoices
            .filter(i => i.type !== 'estimate')
            .map(inv => (
              <DeletedCard key={inv.id} inv={inv} daysLeft={daysLeft}
                onRestore={onRestore} onPermanentDelete={onPermanentDelete}
                onPreview={onPreview} />
            ))}
        </div>
      )}

      {/* Estimates section */}
      {invoices.filter(i => i.type === 'estimate').length > 0 && (
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#888',
                        letterSpacing: 1, marginBottom: 8 }}>
            ESTIMATES
          </div>
          {invoices
            .filter(i => i.type === 'estimate')
            .map(inv => (
              <DeletedCard key={inv.id} inv={inv} daysLeft={daysLeft}
                onRestore={onRestore} onPermanentDelete={onPermanentDelete}
                onPreview={onPreview} />
            ))}
        </div>
      )}
    </div>
  );
}

function DeletedCard({ inv, daysLeft, onRestore, onPermanentDelete, onPreview }) {
  const days = daysLeft(inv);
  const urgent = days <= 3;
  const t = calcTotals(inv);

  return (
    <div style={{ background: '#fff', borderRadius: 12, padding: '14px 16px',
                  marginBottom: 10, boxShadow: '0 1px 4px rgba(0,0,0,0.07)' }}>
      {/* Top row: ID + amount */}
      <div style={{ display: 'flex', justifyContent: 'space-between',
                    alignItems: 'flex-start', marginBottom: 6 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{inv.id}</div>
          <div style={{ fontSize: 13, color: '#888', marginTop: 2 }}>
            {inv.client || 'No client'}
          </div>
        </div>
        <div style={{ fontWeight: 700, fontSize: 15 }}>
          ${t.total.toFixed(2)}
        </div>
      </div>

      {/* Days remaining */}
      <div style={{ fontSize: 12, color: urgent ? '#cc4444' : '#aaa',
                    marginBottom: 10 }}>
        {days === 0
          ? 'Deletes today'
          : `${days} day${days === 1 ? '' : 's'} until permanently deleted`}
      </div>

      {/* Action buttons */}
      <div style={{ display: 'flex', gap: 8 }}>
        <button
          onClick={() => onPreview(inv)}
          style={{ flex: 1, padding: '8px 0', borderRadius: 8, border: 'none',
                   background: '#f0f0f0', fontSize: 13, fontWeight: 600,
                   cursor: 'pointer' }}>
          Preview
        </button>
        <button
          onClick={() => onRestore(inv.id)}
          style={{ flex: 1, padding: '8px 0', borderRadius: 8, border: 'none',
                   background: ORANGE, color: '#fff', fontSize: 13,
                   fontWeight: 600, cursor: 'pointer' }}>
          Restore
        </button>
        <button
          onClick={() => onPermanentDelete(inv.id)}
          style={{ padding: '8px 12px', borderRadius: 8, border: 'none',
                   background: '#fff0f0', color: '#cc4444', fontSize: 13,
                   fontWeight: 600, cursor: 'pointer' }}>
          Delete
        </button>
      </div>
    </div>
  );
}

// When an outstanding invoice is sent for the FIRST time, bump its due date to
// today — the send date is most likely the job completion date. We treat
// "dueDate === date" as the still-default, never-manually-changed state; if the
// two differ, the user already set a custom due date so we leave it alone. Paid
// or approved docs are never touched (only outstanding/partial/net30 qualify).
function autoUpdateDueDate(form, setForm, onPartialSave) {
  const outstanding = ['outstanding', 'partial', 'net30']
    .includes(form.status);
  const isFirstSend = form.dueDate === form.date;
  if (!outstanding || !isFirstSend) return;
  const updated = { ...form, dueDate: today() };
  setForm(updated);
  onPartialSave?.(updated);
}

// A render crash inside the document form shows a message and a way out
// instead of a white screen. Keyed on the document id so opening another one
// starts clean.
class FormBoundary extends Component {
  constructor(props) { super(props); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { console.error('[form]', err, info?.componentStack); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div style={{ padding: 24, color: "#333", fontSize: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 8, color: "#cc3333" }}>This document could not be shown</div>
        <div style={{ marginBottom: 12, wordBreak: "break-word" }}>{String(this.state.err?.message || this.state.err)}</div>
        <button onClick={this.props.onClose} style={{ padding: "10px 18px", borderRadius: 8, border: "none", background: "#1a2540", color: "#fff", fontWeight: 700 }}>Close</button>
      </div>
    );
  }
}

function InvoiceForm({ invoice, defaultType, newDocSeq, clients, savedItems, gcalAuthed, onOpenCalendar, onSave, onPartialSave, onAutoSave, onCancel, onDelete, onSaveItem, onUpdateClient, onCreateClient, onOpenClient, onConvert, onOpenLinked, data, onAIAction, autoSendKind, onAutoSendConsumed, isAdmin, isReadOnly, viewerId, viewerIsAdmin, viewerName, viewerTier, openShift, onShiftChange, onRestore, users, myId }) {
  const blankItem = { name: "", desc: "", qty: 1, price: 0, unit: "ea", discount: 0, discountType: "%", taxable: true };
  // Estimates default to no due date — they're proposals, not bills.
  // The PDF preview will surface a separate "Valid for 30 days" note instead.
  const [form, setForm] = useState(invoice ? { lateFeeWaived: false, discountType: "$", ...invoice, items: Array.isArray(invoice.items) ? invoice.items : [], payments: Array.isArray(invoice.payments) ? invoice.payments : [] } : { type: defaultType || "invoice", client: "", date: today(), dueDate: defaultType === "estimate" ? "" : today(), status: (defaultType || "invoice") === "estimate" ? "draft" : "outstanding", items: [{ ...blankItem }], tax: TAX_RATE, discount: 0, discountType: "$", notes: "", payments: [], lateFeeWaived: false, showBillingAddress: true, assignedTechId: myId || undefined });
  // When previewing a deleted doc (read-only) we open straight to Preview;
  // the Edit tab is disabled below.
  // Migration 086: a commission tech who is not the owner or assigned tech can
  // read the job but RLS refuses every write, so the form is view-only for him.
  // The assigned tech (any tier, apprentice included) edits the job like any
  // tech (RLS allows it, migrations 069/081); a commission-only tech is
  // read-only. `viewerId` is the person being viewed-as, else the signed-in user.
  // v1.28.6: a commission tech now edits the job too (migration 090), so the
  // only locked view is a deleted document.
  const lockedView = isReadOnly;
  // An apprentice edits line items but does not delete the document, record
  // payments or manage signatures. UI-only: RLS must keep payments writable
  // because save_invoice_with_items deletes and re-inserts the whole set.
  const viewerIsApprentice = !viewerIsAdmin && viewerTier === "apprentice";
  const [activeTab, setActiveTab] = useState(lockedView ? "preview" : "edit");
  const [showPriceBook, setShowPriceBook] = useState(false);
  const [showAI, setShowAI] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [editingPayment, setEditingPayment] = useState(null);
  const [editingItem, setEditingItem] = useState(null);
  // ── Change-order mode (v1.57.0) ──────────────────────────────────────────
  // While on, the Line Items section shows the change order's lines instead
  // of the invoice's, and +, Price Book, the line editor and the AI chat all
  // add to and edit those. The change order row is saved as a draft as you go
  // (nothing reaches the customer until Review & send -> Send).
  const [coMode, setCoMode] = useState(null); // { seq, items, note, photos, status }
  const [coEditing, setCoEditing] = useState(null);
  const [coSheet, setCoSheet] = useState(false);
  const [coSaveState, setCoSaveState] = useState('');
  const coModeRef = useRef(null);
  coModeRef.current = coMode;
  const coRowRef = useRef(null);
  const coChainRef = useRef(Promise.resolve());
  const coTimerRef = useRef(null);
  const coSentRef = useRef(false);
  const coListRef = useRef(null);
  const coCardRef = useRef(null);
  // The form scrolls inside its own fixed panel (not the window) under a
  // sticky header, so scrollIntoView parks things behind that header. This
  // scrolls the panel so `el` sits just below it. onlyIfHidden: leave the
  // screen alone when el is already fully visible, else bring it just into
  // view (the way a native list follows a new row).
  const scrollUnderHeader = (el, { onlyIfHidden = false, gap = 10, bottomInset = 0 } = {}) => {
    if (!el) return;
    let sc = el.parentElement;
    while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    if (!sc) return;
    const r = el.getBoundingClientRect();
    const top = formHeaderRef.current?.getBoundingClientRect().bottom ?? sc.getBoundingClientRect().top;
    // bottomInset: a bar pinned over the bottom of the panel (change-order mode).
    const bottom = sc.getBoundingClientRect().bottom - bottomInset;
    let delta = r.top - top - gap;
    if (onlyIfHidden) {
      if (r.top >= top && r.bottom <= bottom - gap) return;
      if (r.top >= top) delta = Math.min(r.bottom - bottom + gap * 2, r.top - top - gap);
    }
    sc.scrollBy({ top: delta, behavior: 'smooth' });
  };
  // After React has painted (two frames), so the measurements are final.
  const afterPaint = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn));
  const [reordering, setReordering] = useState(false);
  const [dragIdx, setDragIdx] = useState(null);
  const [emailStatus, setEmailStatus] = useState("");
  const [showScheduleJob, setShowScheduleJob] = useState(false);
  const [showFollowUp, setShowFollowUp] = useState(false);
  const [showSignature, setShowSignature] = useState(false);
  const [editingClient, setEditingClient] = useState(false);
  const [clientEditVisible, setClientEditVisible] = useState(false);
  const SLIDE_MS = 300;
  useEffect(() => {
    if (!editingClient) return;
    const id = requestAnimationFrame(() => setClientEditVisible(true));
    return () => cancelAnimationFrame(id);
  }, [editingClient]);
  // Inline "+ Add new property" flow on the invoice/estimate form. When set,
  // we render a tiny address form below the Job Site dropdown so the user can
  // add a property without leaving the invoice. On save, we persist to the
  // client and select the new address as the job site.
  const [addingProperty, setAddingProperty] = useState(false);
  const [propertyDraft, setPropertyDraft] = useState(null);
  const [savingProperty, setSavingProperty] = useState(false);
  // Working draft of the client record while editing inline. The full client
  // shape (name/email/phone/addresses[]/billingAddress) so we can reuse the
  // same ClientEditFields component the Clients page uses. Only saved on
  // Done so the user can cancel out by collapsing the editor.
  const [clientDraft, setClientDraft] = useState(null);
  const [savingClient, setSavingClient] = useState(false);
  // Draft persistence for the inline client editor. null state auto-clears the draft.
  // Key is scoped to this invoice so a draft from Invoice A can never bleed into Invoice B.
  const clientDraftKey = 'higrade_client_draft_' + (invoice?.id || 'new');
  const clearClientDraft = useDraftPersistence(
    clientDraftKey,
    clientDraft,
    (draft) => { setClientDraft(draft); setEditingClient(true); },
    null
  );
  const [showClientPicker, setShowClientPicker] = useState(false);
  const [confirmSend, setConfirmSend] = useState(null); // null | "invoice" | "estimate"
  const [sendMethodFor, setSendMethodFor] = useState(null); // null | "invoice" | "estimate"
  const [textPreview, setTextPreview] = useState(null); // null | { kind, phone, body, error, sending }
  // When the user picks Send from the long-press quick-actions menu on the
  // list, the parent opens the form with autoSendKind set. Pop the same
  // send-method sheet the in-form Send Email button uses, exactly once.
  const autoSendConsumedRef = useRef(false);
  useEffect(() => {
    if (!autoSendKind) { autoSendConsumedRef.current = false; return; }
    if (autoSendConsumedRef.current) return;
    autoSendConsumedRef.current = true;
    setSendMethodFor(autoSendKind);
    onAutoSendConsumed?.();
  }, [autoSendKind]);
  const [sending, setSending] = useState(false);
  const [autoSavedId, setAutoSavedId] = useState(invoice?.id || null);
  // Keep a context entry so iOS-reload can navigate back to this invoice if the
  // client editor was open when the app was evicted.
  useEffect(() => {
    const id = invoice?.id || autoSavedId;
    if (clientDraft != null && id) {
      try { localStorage.setItem('higrade_client_draft_ctx', JSON.stringify({ invoiceId: id, key: clientDraftKey })); } catch {}
    } else {
      try { localStorage.removeItem('higrade_client_draft_ctx'); } catch {}
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientDraft, invoice?.id, autoSavedId]);
  const [invoicePhotos, setInvoicePhotos] = useState([]);
  // Per-invoice AI chat history. Lives on the form so toggling the panel
  // closed/open preserves the conversation. Each invoice gets its own bucket
  // in localStorage keyed by id; an unsaved draft uses "draft" until autosave
  // assigns a real id, then we migrate the history to that id's bucket.
  const aiChatGreeting = { role: "assistant", text: "Hey Jake! Describe a job and I'll build the estimate, or tell me to change the client, set the date, mark this paid, etc." };
  const aiChatKey = `higrade_inv_chat_${autoSavedId || "draft"}`;
  const [aiMsgs, setAiMsgs] = useState(() => {
    try {
      const raw = localStorage.getItem(aiChatKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    } catch {}
    return [aiChatGreeting];
  });
  // When the form switches to a different invoice (autoSavedId changes), load
  // that invoice's chat history. This also handles the draft → saved-id
  // transition: if there's no history under the new id but there IS under
  // "draft", carry the draft history over so the user doesn't lose context
  // the first time their invoice is autosaved.
  const aiChatKeyRef = useRef(aiChatKey);
  useEffect(() => {
    if (aiChatKeyRef.current === aiChatKey) return;
    const prevKey = aiChatKeyRef.current;
    aiChatKeyRef.current = aiChatKey;
    try {
      const raw = localStorage.getItem(aiChatKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) { setAiMsgs(parsed); return; }
      }
      // No history under the new key. If we just got an id for what was a
      // draft, migrate the draft history to the new id-keyed slot.
      if (prevKey === "higrade_inv_chat_draft" && aiChatKey !== "higrade_inv_chat_draft") {
        const draftRaw = localStorage.getItem("higrade_inv_chat_draft");
        if (draftRaw) {
          localStorage.setItem(aiChatKey, draftRaw);
          localStorage.removeItem("higrade_inv_chat_draft");
          setAiMsgs(JSON.parse(draftRaw));
          return;
        }
      }
    } catch {}
    setAiMsgs([aiChatGreeting]);
  }, [aiChatKey]);
  // Persist this invoice's chat history on every change. Cap at 200 messages.
  useEffect(() => {
    if (!Array.isArray(aiMsgs)) return;
    try {
      const trimmed = aiMsgs.length > 200 ? aiMsgs.slice(-200) : aiMsgs;
      localStorage.setItem(aiChatKey, JSON.stringify(trimmed));
    } catch {}
  }, [aiMsgs, aiChatKey]);
  const resetAiChat = () => setAiMsgs([aiChatGreeting]);
  // The optimistic-lock token. Tracked in a ref (not state) so the latest
  // value is always available inside flushAutoSaveRef without re-creating
  // the ref on every render. Initialized from the loaded invoice and
  // refreshed after every successful save.
  const updatedAtRef = useRef(invoice?.updatedAt || null);
  // When set, suppresses the unmount-flush autosave. Used by Delete so the
  // form doesn't re-create the row we just deleted.
  const skipFlushRef = useRef(false);
  // Fixed header (NAVY bar + tab bar). useLayoutEffect measures before paint
  // so paddingTop is correct on first render — no content hidden on load.
  const formHeaderRef = useRef(null);
  // Where the PaymentModal should dock its top: flush under the sticky editor
  // header (which sits below the global brand bar). Measuring the header's
  // viewport bottom handles both bars at once; fall back to GLOBAL_HEADER_H if
  // the ref isn't mounted yet.
  const paymentModalTop = () => formHeaderRef.current?.getBoundingClientRect().bottom ?? GLOBAL_HEADER_H;
  // Marks the top of the Line Items / quick-action section so we can scroll
  // Marks the top of the Line Items / quick-action section.
  const aiSectionRef = useRef(null);
  // Lets the AI button focus the chat input the moment the panel mounts.
  const aiInputRef = useRef(null);
  // Note: positioning the panel on open is handled by the input's onFocus
  // keyboard-lift (see AIChatPanel). Since one tap now opens the keyboard and
  // focuses the input, the lift places the input bar just above the keyboard
  // -- a separate open-scroll here only fought with it and over-scrolled.
  // Activity events from invoice_events (sent, opened, etc.)
  const [events, setEvents] = useState([]);
  const [refreshingEvents, setRefreshingEvents] = useState(false);
  const [versions, setVersions] = useState([]);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [undoConfirm, setUndoConfirm] = useState(false);
  const [undoToast, setUndoToast] = useState(false);
  // Admin one-step undo: same restore the History tab does, applied to the
  // version just before the latest snapshot (versions is newest first).
  const canUndo = isAdmin && !lockedView && !invoice?.deleted_at && versions.length >= 2;
  const doUndo = () => {
    const prev = versions[1];
    setUndoConfirm(false);
    if (!prev) return;
    setForm({ discountType: "$", ...(prev.snapshot || {}) });
    setUndoToast(true);
    setTimeout(() => setUndoToast(false), 2000);
    setTimeout(() => refreshHistory(), 1500);
  };
  // The job's other documents (estimate <-> invoice, src/docLinks.js). Their
  // photos and history show on this one too.
  const linkedIds = useMemo(
    () => linkedDocIds({ ...form, id: form.id || autoSavedId }, data?.invoices || []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data?.invoices, form.id, autoSavedId, form.convertedToId, form.downPaymentInvoiceId, form.type]
  );
  const isEstimateDoc = (f) => f.type === "estimate";
  // The invoice this job's change orders live on (v1.58.0): this invoice, or
  // for an approved and converted estimate, the invoice it became. The two
  // documents show the same change orders; approved lines go on the invoice.
  const coInvoiceId = useMemo(() => (isEstimateDoc(form) ? jobInvoiceId({ ...form, id: form.id || autoSavedId }, data?.invoices || []) : (form.id || autoSavedId || null)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data?.invoices, form.id, autoSavedId, form.convertedToId, form.type]);
  const coInvIdRef = useRef(coInvoiceId);
  coInvIdRef.current = coInvoiceId;
  // The estimate's Preview lists the job's approved change orders and its
  // Sent date (v1.58.0); both are read when the Preview tab opens.
  const [jobCoList, setJobCoList] = useState(null);
  const [estSentAt, setEstSentAt] = useState(null);
  useEffect(() => {
    if (!isEstimateDoc(form) || activeTab !== "preview") return;
    let on = true;
    if (coInvoiceId) listChangeOrders(coInvoiceId).then(l => { if (on) setJobCoList(l); }).catch(() => {});
    const id = form.id || autoSavedId;
    if (id) db.firstSentAt(id).then(v => { if (on) setEstSentAt(v); }).catch(() => {});
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coInvoiceId, activeTab, form.id, autoSavedId]);
  useEffect(() => {
    const id = form.id || autoSavedId;
    if (!isEstimateDoc(form) || !id) return;
    db.firstSentAt(id).then(setEstSentAt).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.id, autoSavedId]);
  // The first send stamps the dates it marks: an estimate's Sent date, and an
  // invoice's Job completed (sending the invoice means the work is done) when
  // it is still blank.
  // draft -> sent, by email or by text. Legacy "outstanding" counts as unsent;
  // approved, declined, converted and expired are never walked back by a re-send.
  const markEstimateSent = () => {
    const f = formRef.current;
    if (!isEstimateDoc(f)) return;
    if (!f.status || f.status === "draft" || f.status === "outstanding" || f.status === "pending") {
      const sentForm = { ...f, status: "sent" };
      setForm(sentForm);
      onPartialSave?.(sentForm);
    }
  };
  const afterFirstSend = () => {
    if (isEstimateDoc(formRef.current)) { setEstSentAt(v => v || new Date().toISOString()); return; }
    if (!formRef.current.jobCompletedOn) setCompleted(today());
  };
  // Job dates on an invoice (migration 112). Saved straight away, on their own.
  const [jobDateErr, setJobDateErr] = useState("");
  const setJobDate = async (key, value) => {
    const id = form.id || autoSavedId;
    setForm(f => ({ ...f, [key === "startedOn" ? "jobStartedOn" : "jobCompletedOn"]: value || null }));
    if (!id) return;
    try { await db.setInvoiceJobDates(id, { [key]: value || null }); setJobDateErr(""); }
    catch (e) { setJobDateErr(/job_(started|completed)_on/.test(e?.message || "") ? "Job dates need database update 112 before they save." : "Job date not saved: " + (e?.message || e)); }
  };
  // v1.59.1: three invoice dates, not four. Job started is the invoice date;
  // the due date follows Job completed (completed + 30 on Net 30) until Jake
  // types his own.
  const addDays = (d, n) => { const x = new Date(d + "T00:00:00"); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };
  const dueFor = (base, status) => (base ? (status === "net30" ? addDays(base, 30) : base) : "");
  const dueBase = (f) => f.jobCompletedOn || f.date;
  const dueFollows = (f) => !f.dueDate || f.dueDate === f.date || f.dueDate === dueBase(f) || f.dueDate === dueFor(dueBase(f), f.status) || f.dueDate === dueFor(f.date, f.status);
  const setCompleted = (v) => {
    const f = formRef.current;
    if (v && dueFollows(f)) setForm(x => ({ ...x, jobCompletedOn: v, dueDate: dueFor(v, x.status) }));
    setJobDate("completedOn", v);
  };
  // Sending an invoice means the work is done: stamp Job completed (if blank)
  // and the due date that follows it, before the email/text is built.
  const stampCompletionOnSend = () => {
    const f = formRef.current;
    if (isEstimateDoc(f) || !["outstanding", "partial", "net30"].includes(f.status)) return;
    const done = f.jobCompletedOn || today();
    const next = { ...f, jobCompletedOn: done, dueDate: dueFollows(f) ? dueFor(done, f.status) : f.dueDate };
    setForm(next);
    onPartialSave?.(next);
    if (!f.jobCompletedOn) setJobDate("completedOn", done);
  };
  const linkedKey = linkedIds.join(',');
  const photoIds = () => [form.id || autoSavedId, ...linkedIds].filter(Boolean);
  const [linkedEvents, setLinkedEvents] = useState([]);
  const [linkedVersions, setLinkedVersions] = useState([]);
  const refreshHistory = async () => {
    if (!form.id) return;
    setRefreshingEvents(true);
    try {
      const [evs, vers, ...others] = await Promise.all([
        db.loadInvoiceEvents(form.id),
        db.loadInvoiceVersions(form.id),
        ...linkedIds.map(id => Promise.all([db.loadInvoiceEvents(id), db.loadInvoiceVersions(id)])
          .then(([e, v]) => ({ id, e, v })).catch(() => ({ id, e: [], v: [] }))),
      ]);
      setEvents(evs);
      setVersions(vers);
      setLinkedEvents(others.flatMap(o => (o.e || []).map(ev => ({ ...ev, _doc: o.id }))));
      setLinkedVersions(others.flatMap(o => (o.v || []).map(v => ({ ...v, _doc: o.id }))));
    } catch (e) { console.warn('loadHistory failed:', e); }
    setTimeout(() => setRefreshingEvents(false), 450);
  };
  // Keep old name as alias so existing call-sites don't need to change.
  const refreshEvents = refreshHistory;
  useEffect(() => { refreshHistory(); /* eslint-disable-next-line */ }, [form.id, linkedKey]);
  useEffect(() => { if (activeTab === 'history') refreshHistory(); /* eslint-disable-next-line */ }, [activeTab]);
  useEffect(() => { const ids = photoIds(); if (ids.length) fetchInvoicePhotos(ids).then(setInvoicePhotos); /* eslint-disable-next-line */ }, [form.id, autoSavedId, linkedKey]);
  useEffect(() => { if (activeTab !== 'preview') return; const ids = photoIds(); if (ids.length) fetchInvoicePhotos(ids).then(setInvoicePhotos); /* eslint-disable-next-line */ }, [activeTab]);
  const [autoSaving, setAutoSaving] = useState(false);
  // Debounced auto-save — persists silently while the user edits so the back
  // button and the Save button are interchangeable. We skip the very first
  // render so we don't write the unchanged initial state back to the DB.
  const formRef = useRef(form);
  formRef.current = form;
  // When this screen's copy of the invoice was loaded. A change order approved
  // after this is put into the open form (ChangeOrdersCard).
  const loadedUpdatedAtRef = useRef(invoice?.updatedAt || null);
  const autoSaveTimerRef = useRef(null);
  const skipFirstRef = useRef(true);
  const lastNewSeqRef = useRef(newDocSeq);
  // Bumped every time the form is pointed at a different document. An
  // auto-save started before the switch resolves after it, and its
  // completion block writes autoSavedId and the updatedAt token -- which
  // would re-point the form at the document we just left and hand the new
  // one a stale lock token. Compare the epoch to know the answer is stale.
  const formEpochRef = useRef(0);
  // The first save of a new document mints its number. creatingRef holds that
  // save while it is in flight and createdIdRef the id it got, so a second save
  // that starts before the first answers (a slow connection, or leaving the
  // screen) updates the same document instead of minting another number.
  const creatingRef = useRef(null);
  const createdIdRef = useRef(null);
  // When the parent swaps in a different invoice/estimate (e.g. after Convert
  // or after the AI creates a new doc), reset the form to the new record so we
  // don't keep editing the previous doc's data — which would otherwise get
  // auto-saved back into the new record's row and clobber its type/fields.
  useEffect(() => {
    if (invoice?.id) {
      // This form's own new document just received its number (the parent
      // keeps the form mounted for it). Keep everything typed since, and just
      // learn the id.
      if (!autoSavedId && !formRef.current.id && (creatingRef.current || createdIdRef.current === invoice.id)) {
        createdIdRef.current = invoice.id;
        setForm(f => (f.id ? f : { ...f, id: invoice.id }));
        setAutoSavedId(invoice.id);
        lastNewSeqRef.current = newDocSeq;
        return;
      }
      if (invoice.id !== autoSavedId) {
        createdIdRef.current = null;
        formEpochRef.current += 1;
        setForm({ discountType: "$", ...invoice });
        setAutoSavedId(invoice.id);
        updatedAtRef.current = invoice.updatedAt || null;
        skipFirstRef.current = true; // suppress the auto-save triggered by this reset
        setEditingClient(false);
        setClientDraft(null);
      }
      lastNewSeqRef.current = newDocSeq;
      return;
    }
    // Only reset when the + button actually asked for a new document. Backing
    // out to the list also clears `selected`, and resetting there would blank
    // the form while it is still sliding out -- then the unmount flush would
    // save a form with no id, and autoSaveInvoice would mint a brand-new empty
    // document every time you hit back.
    if (newDocSeq === lastNewSeqRef.current) return;
    lastNewSeqRef.current = newDocSeq;
    // The parent asked for a brand-new document. This branch
    // used to be missing, and it caused real data loss: the form lingers
    // mounted for FORM_SLIDE_MS after you leave it so the slide-out can
    // finish, so tapping + inside that window reused the previous document's
    // state -- including its autoSavedId. Auto-save writes
    // `id: autoSavedId || f.id` with the whole form, so the new document's
    // fields (type included) were saved straight onto the previous
    // document's row. That is how EST0767 ended up with type 'invoice' and
    // got emailed to a customer under an estimate's number. newDocSeq bumps
    // on every + tap so two new documents in a row still reset.
    // Save the document being left before wiping the form. Auto-save debounces
    // for 800ms, so without this the last edits before tapping + are dropped:
    // the reset below replaces the form and the pending timer gets cleared.
    // flushAutoSave reads formRef/autoSavedId synchronously before its first
    // await, so it still sees the outgoing document.
    flushAutoSaveRef.current();
    formEpochRef.current += 1;
    setForm({ type: defaultType || "invoice", client: "", date: today(), dueDate: defaultType === "estimate" ? "" : today(), status: (defaultType || "invoice") === "estimate" ? "draft" : "outstanding", items: [{ ...blankItem }], tax: TAX_RATE, discount: 0, discountType: "$", notes: "", payments: [], lateFeeWaived: false, showBillingAddress: true, assignedTechId: myId || undefined });
    setAutoSavedId(null);
    createdIdRef.current = null;
    creatingRef.current = null;
    updatedAtRef.current = null;
    skipFirstRef.current = true;
    setEditingClient(false);
    setClientDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice?.id, newDocSeq]);
  // If an invoice loaded without a job_address but has a billing_address,
  // copy billing into job so ETA / address display always has something to use.
  useEffect(() => {
    setForm(f => {
      if (!f.jobAddress && f.billingAddress?.line1) {
        return { ...f, jobAddress: f.billingAddress };
      }
      return f;
    });
    // Run once on mount; the client-picker onSelect handles the live case.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Draft persistence — saves form to localStorage on every change so that
  // iOS Safari backgrounding / reload doesn't lose unsaved edits.
  // Scope an unsaved new document's draft by type. Every new document used to
  // share the key 'new', so an abandoned draft invoice would restore into the
  // next new estimate -- the same state-bleed as the EST0767 bug, and one the
  // id/type guards cannot catch because the minted id matches the wrong type
  // it was handed.
  const _invoiceDraftKey = 'higrade_invoice_draft_' + (invoice?.id || ('new-' + (defaultType || 'invoice')));
  const clearInvoiceDraft = useDraftPersistence(_invoiceDraftKey, form, setForm, invoice?.updatedAt, invoice?.id || null);

  const flushAutoSaveRef = useRef(async () => {});
  flushAutoSaveRef.current = async () => {
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (!onAutoSave) return null;
    if (skipFlushRef.current) return null; // Delete in progress — don't re-create
    setAutoSaving(true);
    try {
      // Always send the freshest updatedAt token we know about so the RPC's
      // optimistic-lock check passes after the very first save.
      // Also snapshot the currently-selected job site + billing address from
      // the client onto the invoice so it stays correct even if the client's
      // addresses are edited later.
      const epoch = formEpochRef.current;
      const f = formRef.current;
      // Never persist a document with no client name: opening "+ New" used to
      // mint a blank INV#### on the first debounce. Migration 105 enforces the
      // same rule in the database. The draft layer still keeps the local edit.
      if (!f.client || !String(f.client).trim()) return null;
      const c = clientOfDoc(clients, f);
      const cAddrs = Array.isArray(c?.addresses) ? c.addresses : [];
      // jobAddressId is session-only (never in DB); fall back to the snapshot's
      // embedded id so reopened invoices pick the right address, not the first.
      const effJobId = f.jobAddressId || f.jobAddress?.id || null;
      const pickedJob = (effJobId && cAddrs.find(a => a.id === effJobId)) || f.jobAddress || cAddrs[0] || null;
      // Never inherit, or keep, a "billing address" that is just the job site
      // restated -- the site name alone is the usual shape. Storing one makes
      // the document split into two blocks and print a complex name under
      // "Billing Address", and there is no way to take it off again from the
      // document screen. Checked against the job site being saved, not the
      // stale one on the form.
      const rawBilling = f.billingAddress || c?.billingAddress || null;
      const billing = isJobSiteEcho(rawBilling, pickedJob) ? null : rawBilling;
      // Invariant: an EST#### row is an estimate and an INV#### row is an
      // invoice. Nothing in the app is allowed to break that -- the save RPC
      // upserts on id with `type = excluded.type`, so one bad write silently
      // rewrites what an existing document *is*. Refuse rather than corrupt.
      // A row that is already mismatched (EST0767 and anything else the old
      // bug produced) stays editable, otherwise it could never be repaired.
      let targetId = autoSavedId || f.id || createdIdRef.current;
      if (!targetId && creatingRef.current) {
        const first = await creatingRef.current.catch(() => null);
        if (formEpochRef.current !== epoch) return null;
        targetId = first?.id || createdIdRef.current || null;
      }

      // Invariant: the form's own id must match the row we are about to write.
      //
      // The form carries the id it was loaded with. If those two disagree, the
      // form is holding one document's contents while pointed at another's row
      // -- and saving would overwrite the target with the wrong document. The
      // id/type check below cannot see this when both are the same type, and
      // it is the only thing standing between a display glitch and real data
      // loss, because backing out of the form runs this flush on unmount.
      //
      // A brand-new document legitimately has no f.id until its first save,
      // so only an id that is present and different is a refusal.
      if (targetId && f.id && f.id !== targetId) {
        console.error("Refusing auto-save: form is holding a different document", { formId: f.id, targetId });
        return null;
      }

      if (targetId) {
        const idWantsEstimate = String(targetId).startsWith("EST");
        const formIsEstimate = f.type === "estimate";
        const rowAlreadyMismatched = invoice && invoice.id === targetId
          && (invoice.type === "estimate") !== idWantsEstimate;
        if (!rowAlreadyMismatched && formIsEstimate !== idWantsEstimate) {
          console.error("Refusing auto-save: id/type mismatch", { targetId, type: f.type });
          return null;
        }
      }
      const pending = onAutoSave({
        ...f,
        jobAddress: pickedJob,
        billingAddress: billing,
        id: targetId,
        updatedAt: updatedAtRef.current,
      });
      if (!targetId) creatingRef.current = pending;
      let saved;
      try { saved = await pending; }
      finally { if (creatingRef.current === pending) creatingRef.current = null; }
      if (!targetId && saved?.id && formEpochRef.current === epoch) createdIdRef.current = saved.id;
      // The form moved to a different document while this save was in flight.
      // Applying any of it now would drag the new document back onto the old
      // one's id, so keep the save (it landed) and drop the bookkeeping.
      if (formEpochRef.current !== epoch) return saved;
      // The save found change-order lines on the server this copy did not have
      // (approved while the screen was open) and kept them: show them too, so
      // the next save does not drop them again.
      if (saved?.mergedChangeOrderLines) setForm(ff => ({ ...ff, items: mergeChangeOrderLines(ff.items, saved.items), ...(saved.status ? { status: saved.status } : {}) }));
      if (saved?.id && saved.id !== autoSavedId) setAutoSavedId(saved.id);
      if (saved?.updatedAt) updatedAtRef.current = saved.updatedAt;
      if (saved) clearInvoiceDraft();
      return saved;
    } catch (e) {
      console.error('Auto-save failed (kept local):', e);
      if (e?.code === 'ID_TYPE_MISMATCH') {
        // Migration 039's trigger refused the write. This should be
        // unreachable now, but if it ever fires again say what it means
        // rather than showing a raw database exception.
        alert('Not saved. This document is ' + (autoSavedId || form.id) + ', so it cannot be changed into a ' + (form.type === 'estimate' ? 'estimate' : 'invoice') + '. Use the convert button to create the other document instead.');
      } else {
        alert('Save failed (outer): ' + (e.message || String(e)));
      }
      return null;
    } finally {
      setAutoSaving(false);
    }
  };
  useEffect(() => {
    if (skipFirstRef.current) { skipFirstRef.current = false; return; }
    if (!onAutoSave) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => { flushAutoSaveRef.current(); }, 800);
    return () => { if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);
  // On unmount (back button, navigation away), flush any pending changes and
  // clear the client draft so it can't bleed into a different invoice.
  useEffect(() => {
    return () => { flushAutoSaveRef.current(); clearClientDraft(); try { localStorage.removeItem('higrade_client_draft_ctx'); } catch {} };
  }, []);
  // Also flush to Supabase immediately when iOS sends the page to background.
  useEffect(() => {
    const flush = () => { if (document.visibilityState === 'hidden') flushAutoSaveRef.current(); };
    document.addEventListener('visibilitychange', flush);
    return () => document.removeEventListener('visibilitychange', flush);
  }, []);

  // Visits drive the schedule card. Fall back to the legacy single-appointment
  // fields for a row that predates migration 044.
  const scheduledVisits = (Array.isArray(form.visits) && form.visits.length
    ? form.visits
    : (form.gcalDate ? [{ id: "legacy", start: String(form.gcalDate).slice(0, 16), label: "" }] : [])
  ).filter(v => v && typeof v.start === "string" && v.start.length >= 10).sort((a, b) => a.start.localeCompare(b.start));

  const t = calcTotals(form);
  const isEstimate = form.type === "estimate";
  // Late fee for the running totals on the Edit tab. calcLateFee already
  // returns {fee:0} when the invoice is an estimate, has no overdue balance,
  // or the waiver flag is set. Total owed = principal balance + late fee, so
  // netBalance is what's still owed (negative = a true overpayment past the
  // fee) and balanceWithFee is that clamped at zero for display.
  const lateFeeInfo = calcLateFee(form, t);
  const netBalance = t.balance + (lateFeeInfo.fee || 0);
  const balanceWithFee = Math.max(0, netBalance);
  // A late fee would apply but Jake waived it — used to surface the muted
  // "Late fee: waived" line so the waiver is visible while editing.
  const lateFeeWouldApply = !isEstimate && !!form.lateFeeWaived && calcLateFee({ ...form, lateFeeWaived: false }, t).fee > 0;
  const setField = (k, v) => setForm(f => ({ ...f, [k]: v }));
  // A new document gets its apprentice from the database's insert trigger, which
  // the form never sees. Read it once the row exists so the picker shows the
  // pre-selected default instead of None.
  useEffect(() => {
    if (!isAdmin || !autoSavedId || form.apprenticeId !== undefined) return;
    let cancelled = false;
    db.getInvoiceApprentice(autoSavedId)
      .then(v => { if (!cancelled && v !== undefined) setForm(f => (f.apprenticeId === undefined ? { ...f, apprenticeId: v } : f)); })
      .catch(e => console.warn("getInvoiceApprentice failed:", e));
    return () => { cancelled = true; };
  }, [isAdmin, autoSavedId, form.apprenticeId]);
  const updateItem = (i, updated) => setForm(f => ({ ...f, items: f.items.map((it, j) => j === i ? updated : it) }));
  // v1.28.7: snapshot through the one existing version path, tagged with the
  // event and the acting user. `next` is the form as it will be after the
  // change, since setForm has not rendered yet. Skipped until the document has
  // a saved row (the version table references invoices). Best-effort.
  const snapshotEvent = (eventType, note, next) => {
    const id = form.id || autoSavedId;
    if (!id) return;
    db.recordInvoiceVersion({ ...(next || formRef.current), id }, null, note, eventType)
      .then(() => refreshHistory())
      .catch(e => console.warn('Version snapshot failed:', e));
  };
  const addItem = (name = "", price = 0) => {
    const cur = formRef.current;
    const next = { ...cur, items: [...cur.items, { ...blankItem, name, price }] };
    setForm(f => ({ ...f, items: [...f.items, { ...blankItem, name, price }] }));
    snapshotEvent('line_item_added', "Line item added", next);
  };
  const removeItem = (i) => {
    const cur = formRef.current;
    const next = { ...cur, items: cur.items.filter((_, j) => j !== i) };
    setForm(f => ({ ...f, items: f.items.filter((_, j) => j !== i) }));
    snapshotEvent('line_item_deleted', "Line item deleted", next);
  };
  const moveItem = (from, to) => setForm(f => { const items = [...f.items]; const [moved] = items.splice(from, 1); items.splice(to, 0, moved); return { ...f, items }; });

  const coMeaningful = (it) => !!(String(it.name || '').trim() || String(it.desc || '').trim() || Number(it.price));
  const coSetItems = (fn) => setCoMode(m => (m ? { ...m, items: fn(m.items) } : m));
  // Saves run one after another so the first save's new row is the one every
  // later save updates (two rows for one change order otherwise).
  const coSaveNow = () => {
    if (coTimerRef.current) { clearTimeout(coTimerRef.current); coTimerRef.current = null; }
    coChainRef.current = coChainRef.current.then(async () => {
      const m = coModeRef.current;
      const invId = coInvIdRef.current;
      if (!m || !invId || !m.items.some(coMeaningful)) return;
      setCoSaveState('saving');
      try {
        const r = await saveChangeOrder({ row: coRowRef.current, invoiceId: invId, items: m.items.filter(coMeaningful), note: m.note, photos: m.photos });
        coRowRef.current = r;
        setCoMode(x => (x ? { ...x, seq: r.seq, status: r.status } : x));
        setCoSaveState('saved');
      } catch (e) { setCoSaveState('error: ' + (e.message || e)); }
    });
    return coChainRef.current;
  };
  useEffect(() => {
    if (!coMode) return;
    if (coTimerRef.current) clearTimeout(coTimerRef.current);
    coTimerRef.current = setTimeout(() => { coTimerRef.current = null; coSaveNow(); }, 900);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(coMode?.items || null)]);
  // Leaving the screen mid-edit still saves the change order.
  useEffect(() => () => { if (coTimerRef.current) coSaveNow(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const startChangeOrder = async (row, extra = [], editNew = false) => {
    const invId = coInvIdRef.current;
    if (!invId) return;
    let seq = row?.seq;
    if (!row) {
      try { const list = await listChangeOrders(invId); seq = list.reduce((mx, c) => Math.max(mx, c.seq), 0) + 1; }
      catch (e) { alert(e.message || String(e)); return; }
    }
    coRowRef.current = row || null;
    setCoSaveState(row ? 'saved' : '');
    setShowPriceBook(false); setReordering(false); setEditingItem(null);
    const base = row ? (row.items || []).map(it => ({ ...blankItem, ...it })) : [];
    setCoMode({ seq, status: row?.status || 'draft', items: [...base, ...extra], note: row?.note || '', photos: row?.photos || [] });
    if (editNew && extra.length) setCoEditing(base.length + extra.length - 1);
    afterPaint(() => scrollUnderHeader(aiSectionRef.current));
  };
  // v1.64.1: a deleted change order takes its marked lines off the invoice.
  // On the invoice that is this form; from the estimate it is a write to the
  // invoice (not open), through the app's own action so the local copy follows.
  const removeChangeOrderLines = async (c) => {
    const invId = coInvIdRef.current;
    const mine = (it) => { const m = CO_MARK_RE.exec(it?.desc || ""); return !!m && Number(m[1]) === Number(c.seq); };
    try { await db.recordInvoiceEvent(invId, 'change_order_deleted', null, { seq: c.seq, label: `${invId}-CO${c.seq}`, status: c.status }); }
    catch (e) { console.warn('history event failed:', e); }
    if (!(c.status === 'approved' && c.applied_at)) return;
    if (!isEstimate) {
      const next = { ...formRef.current, items: formRef.current.items.filter(it => !mine(it)) };
      if (next.items.length === formRef.current.items.length) return;
      setForm(f => ({ ...f, items: f.items.filter(it => !mine(it)) }));
      snapshotEvent('line_item_deleted', `Change order ${c.seq} deleted`, next);
      return;
    }
    const fresh = await db.loadInvoiceWithItems(invId).catch(() => null);
    if (!fresh) return;
    const items = (fresh.items || []).filter(it => !mine(it));
    if (items.length !== (fresh.items || []).length) await onAIAction?.({ action: "set_items", invoiceId: invId, items, base: fresh });
  };
  // Jake puts a change order on the invoice himself, no customer sign-off
  // (v1.59.0). The form adds the lines and saves them; nothing races it.
  const [coSignFor, setCoSignFor] = useState(null); // v1.60.2: in-person signature for the change order being built
  const approveWithoutCustomer = async ({ note, photos, signature, name } = {}) => {
    const m = coModeRef.current;
    if (!m) return;
    if (!signature && !confirm(`Add change order ${m.seq} to the invoice now, without the customer's approval?`)) return;
    await coSaveNow();
    let row = coRowRef.current;
    if (!row) throw new Error('The change order has no lines yet.');
    if (note !== undefined || photos) row = await saveChangeOrder({ row, invoiceId: coInvIdRef.current, items: row.items, note, photos });
    const done = await approveChangeOrderInApp(row, signature ? { signature, name } : {});
    try { await db.recordInvoiceEvent(coInvIdRef.current, 'change_order_approved', null, { seq: done.seq, label: `${coInvIdRef.current}-CO${done.seq}`, via: signature ? 'signature' : null, inPerson: !!signature, name: signature ? name : null, total: coTotals(done.items, form.tax).total }); }
    catch (e) { console.warn('history event failed:', e); }
    const lines = coInvoiceLines(done);
    const build = (f) => ({ ...f, status: f.status === "paid" ? "partial" : f.status, items: mergeChangeOrderLines(f.items, lines) });
    setForm(build);
    snapshotEvent('line_item_added', signature ? `Change order ${done.seq} signed in person by ${name}` : `Change order ${done.seq} added without customer approval`, build(formRef.current));
    announceChangeOrders(coInvIdRef.current);
    setCoSheet(false);
    leaveChangeOrderMode();
  };
  // Back to the invoice: land on the Change orders card, where the one just
  // built now shows, instead of wherever the shorter page left the scroll.
  const leaveChangeOrderMode = () => {
    setCoMode(null); setCoEditing(null);
    afterPaint(() => scrollUnderHeader(coCardRef.current));
  };
  const finishChangeOrder = async () => { await coSaveNow(); leaveChangeOrderMode(); };
  // A new change order line comes into view, as a list would; edits to an
  // existing line never move the screen.
  const coCountRef = useRef(0);
  useEffect(() => {
    const n = coMode?.items.length || 0;
    if (coMode && n > coCountRef.current) afterPaint(() => scrollUnderHeader(coListRef.current?.lastElementChild, { onlyIfHidden: true, bottomInset: 84 }));
    coCountRef.current = n;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coMode?.items.length]);
  // The page behind the Review & send sheet must not scroll with it.
  useEffect(() => {
    if (!coSheet) return;
    let sc = aiSectionRef.current?.parentElement;
    while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    if (!sc) return;
    const prev = sc.style.overflowY;
    sc.style.overflowY = 'hidden';
    return () => { sc.style.overflowY = prev; };
  }, [coSheet]);

  const handleAddFromAI = (items, notes) => {
    if (coModeRef.current) {
      coSetItems(xs => [...xs.filter(coMeaningful), ...items.map(it => ({ ...blankItem, name: it.name || it.desc || "", desc: it.name ? it.desc || "" : "", qty: it.qty ?? 1, price: it.price ?? 0, ...(typeof it.taxable === "boolean" ? { taxable: it.taxable } : {}) }))]);
      setShowAI(false);
      return;
    }
    const build = (f) => ({ ...f, items: [...f.items.filter(it => it.name || it.desc || it.price), ...items.map(it => ({ ...blankItem, name: it.name || it.desc || "", desc: it.name ? it.desc || "" : "", qty: it.qty, price: it.price }))], notes: notes ? (f.notes ? f.notes + "\n" + notes : notes) : f.notes });
    setForm(build);
    if (items.length) snapshotEvent('line_item_added', "Line item added", build(formRef.current));
    setShowAI(false);
  };

  // AI "local action" handler — mutates the open form for instant feedback
  // without round-tripping through the DB. Returns true if handled.
  const handleLocalAIAction = async (action) => {
    const a = action || {};
    const validStatus = (s) => ["outstanding", "paid", "partial", "net30"].includes(s);
    // In change-order mode the AI's line edits go to the change order.
    if (coModeRef.current && a.action === "append_items") {
      const add = (a.items || []).map(it => ({ ...blankItem, name: it.name || "", desc: it.desc || "", qty: it.qty ?? 1, price: it.price ?? 0, ...(typeof it.taxable === "boolean" ? { taxable: it.taxable } : {}) }));
      coSetItems(xs => [...xs.filter(coMeaningful), ...add]);
      return true;
    }
    if (coModeRef.current && a.action === "move_item") {
      coSetItems(xs => { const n = [...xs]; const [m] = n.splice(a.from, 1); if (m) n.splice(a.to, 0, m); return n; });
      return true;
    }
    if (coModeRef.current && a.action === "restore_doc") {
      coSetItems(() => (a.snapshot?.items || []).map(it => ({ ...it })));
      return true;
    }
    if (coModeRef.current && (a.action === "remove_item" || a.action === "update_item" || a.action === "duplicate_item")) {
      const idx = (a.itemIndex || 0) - 1;
      if (idx < 0) return false;
      if (a.action === "remove_item") { coSetItems(xs => xs.filter((_, i) => i !== idx)); return true; }
      if (a.action === "duplicate_item") {
        const n = Math.min(20, Math.max(1, Math.floor(Number(a.copies) || 1)));
        coSetItems(xs => xs[idx] ? [...xs, ...Array.from({ length: n }, () => ({ ...xs[idx] }))] : xs);
        return true;
      }
      const c = a.changes || {};
      coSetItems(xs => xs.map((it, i) => i === idx ? {
        ...it,
        ...(typeof c.name === "string" ? { name: c.name } : {}),
        ...(typeof c.desc === "string" ? { desc: c.desc } : {}),
        ...(typeof c.qty === "number" ? { qty: c.qty } : {}),
        ...(typeof c.price === "number" ? { price: c.price } : {}),
        ...(typeof c.taxable === "boolean" ? { taxable: c.taxable } : {}),
      } : it));
      return true;
    }
    switch (a.action) {
      // Email this document: open the normal send screen, which shows the
      // email and recipients and sends only on Jake's tap (v1.56.0).
      case "send_email": {
        if (!form.id && !autoSavedId) return false;
        setConfirmSend(isEstimate ? "estimate" : "invoice");
        return true;
      }
      case "add_items": {
        if (Array.isArray(a.items) && a.items.length) {
          handleAddFromAI(a.items, a.notes);
          return true;
        }
        return false;
      }
      case "update_invoice": {
        const c = a.changes || {};
        setForm(f => {
          const next = { ...f };
          if (typeof c.client === "string") {
            // Fuzzy-match against existing clients (case-insensitive, partial)
            const q = c.client.trim().toLowerCase();
            const exact = clients.find(cl => cl.name.toLowerCase() === q);
            const partial = !exact ? clients.find(cl => cl.name.toLowerCase().includes(q) || q.includes(cl.name.toLowerCase())) : null;
            const matched = exact || partial;
            if (matched) {
              next.client = matched.name;
              const mAddr = (Array.isArray(matched.addresses) && matched.addresses[0]) || null;
              next.clientInfo = { name: matched.name, email: matched.email || "", phone: matched.phone || matched.mobile || "",
                address1: mAddr ? (mAddr.line1 || '') : (matched.address1 || ''),
                address2: mAddr ? (mAddr.line2 || '') : (matched.address2 || ''),
                address3: mAddr ? (mAddr.line3 || '') : (matched.address3 || ''),
              };
            } else {
              next.client = c.client;
              next.clientInfo = null;
            }
          }
          if (typeof c.date === "string") next.date = c.date;
          if (typeof c.dueDate === "string") next.dueDate = c.dueDate;
          if (typeof c.status === "string" && validStatus(c.status)) next.status = c.status;
          if (typeof c.notes === "string") next.notes = c.notes;
          if (typeof c.discount === "number") next.discount = c.discount;
          if (c.discountType === "%" || c.discountType === "$") next.discountType = c.discountType;
          if (typeof c.tax === "number") next.tax = c.tax;
          return next;
        });
        return true;
      }
      case "add_payment": {
        const p = a.payment;
        if (!p || typeof p.amount !== "number") return false;
        setForm(f => {
          const payments = [...(f.payments || []), { amount: p.amount, method: canonicalMethod(p.method) || "Cash", date: p.date || today(), note: p.note || "" }];
          const totals = calcTotals({ ...f, payments });
          // Total owed = principal + late fee. Mark paid only when payments
          // cover both, consistent with the overpaid/balance-due display.
          const netBalance = totals.balance + (calcLateFee({ ...f, payments }, totals).fee || 0);
          const newStatus = netBalance <= 0.005 ? "paid" : (totals.paid > 0 ? "partial" : f.status);
          return { ...f, payments, status: newStatus };
        });
        return true;
      }
      // The estimate assistant (docAgent.js). Unlike add_items it keeps the
      // chat open, so a walk-through can keep going.
      case "append_items": {
        const add = (a.items || []).map(it => ({ ...blankItem, name: it.name || "", desc: it.desc || "", qty: it.qty ?? 1, price: it.price ?? 0, ...(typeof it.taxable === "boolean" ? { taxable: it.taxable } : {}) }));
        if (!add.length) return false;
        const build = (f) => ({ ...f, items: [...f.items.filter(it => it.name || it.desc || it.price), ...add] });
        setForm(build);
        snapshotEvent('line_item_added', "Line item added", build(formRef.current));
        return true;
      }
      case "move_item": {
        const n = formRef.current.items.length;
        if (!(a.from >= 0 && a.from < n)) return false;
        setForm(f => { const items = [...f.items]; const [m] = items.splice(a.from, 1); items.splice(Math.max(0, Math.min(items.length, a.to)), 0, m); return { ...f, items }; });
        return true;
      }
      // Undo for one assistant message: put the lines and totals back.
      case "restore_doc": {
        const snap = a.snapshot;
        if (!snap) return false;
        setForm(f => ({ ...f, items: (snap.items || []).map(it => ({ ...it })), notes: snap.notes, discount: snap.discount, discountType: snap.discountType, tax: snap.tax, payments: snap.payments || f.payments, client: snap.client ?? f.client, clientInfo: snap.clientInfo ?? f.clientInfo }));
        return true;
      }
      case "send_text": {
        if (!form.id && !autoSavedId) return false;
        sendViaText(isEstimate ? "estimate" : "invoice");
        return true;
      }
      case "convert_to_invoice": {
        if (!isEstimate) return false;
        handleConvert();
        return true;
      }
      case "duplicate_item": {
        const idx = (a.itemIndex || 0) - 1;
        const src = formRef.current.items[idx];
        if (idx < 0 || !src) return false;
        const n = Math.min(20, Math.max(1, Math.floor(Number(a.copies) || 1)));
        const copies = Array.from({ length: n }, () => { const { id, ...rest } = src; return { ...rest }; });
        const next = { ...formRef.current, items: [...formRef.current.items, ...copies] };
        setForm(f => ({ ...f, items: [...f.items, ...copies] }));
        snapshotEvent('line_item_added', "Line item duplicated", next);
        return true;
      }
      case "remove_item": {
        const idx = (a.itemIndex || 0) - 1;
        if (idx < 0) return false;
        setForm(f => ({ ...f, items: f.items.filter((_, i) => i !== idx) }));
        snapshotEvent('line_item_deleted', "Line item deleted", { ...formRef.current, items: formRef.current.items.filter((_, i) => i !== idx) });
        return true;
      }
      case "update_item": {
        const idx = (a.itemIndex || 0) - 1;
        const c = a.changes || {};
        if (idx < 0) return false;
        setForm(f => ({
          ...f,
          items: f.items.map((it, i) => i === idx ? {
            ...it,
            ...(typeof c.name === "string" ? { name: c.name } : {}),
            ...(typeof c.desc === "string" ? { desc: c.desc } : {}),
            ...(typeof c.qty === "number" ? { qty: c.qty } : {}),
            ...(typeof c.price === "number" ? { price: c.price } : {}),
            ...(typeof c.taxable === "boolean" ? { taxable: c.taxable } : {}),
          } : it),
        }));
        return true;
      }
      default:
        return false;
    }
  };

  const selectedClient = clientOfDoc(clients, form);
  const clientAddresses = Array.isArray(selectedClient?.addresses) ? selectedClient.addresses : [];
  // What the document would print under "Billing Address", for the Clear
  // billing address button. PDFPreview has its own `bill`; this component did
  // not, and referencing it here threw on render and blanked the whole app.
  const formBill = resolveBillTo(form, selectedClient || {});
  // Resolve which job-site address applies to this invoice.
  // jobAddressId is a session-only field — it is never stored in the DB;
  // only the full jobAddress snapshot is persisted. So on load, jobAddressId
  // is always undefined. Use the snapshot's embedded id as the tiebreaker
  // before falling all the way back to the client's first address.
  const effectiveJobId = form.jobAddressId || form.jobAddress?.id || null;
  const resolvedJobAddress = (() => {
    if (effectiveJobId && clientAddresses.length) {
      const found = clientAddresses.find(a => a.id === effectiveJobId);
      if (found) return found;
    }
    if (form.jobAddress) return form.jobAddress;
    if (clientAddresses.length) return clientAddresses[0];
    return null;
  })();
  const effectiveClientInfo = form.clientInfo || (selectedClient ? {
    name: selectedClient.name,
    email: selectedClient.email || "",
    phone: selectedClient.phone || selectedClient.mobile || "",
    // When a job-site address is resolved, surface ONLY its lines so the rest
    // of the form (PDF, email body, etc.) reflects the property the user picked.
    // Treat the two sources as mutually exclusive: never mix a line from the
    // resolved job address with a line from the legacy flat fields, otherwise a
    // client with both populated produces a hybrid address. Fall back entirely
    // to the legacy flat fields only when no job address resolves at all.
    ...(resolvedJobAddress ? {
      address1: resolvedJobAddress.line1 || "",
      address2: resolvedJobAddress.line2 || "",
      address3: resolvedJobAddress.line3 || "",
    } : {
      address1: selectedClient.address1 || "",
      address2: selectedClient.address2 || "",
      address3: selectedClient.address3 || "",
    }),
  } : null);
  const setClientInfoField = (k, v) => setField("clientInfo", { ...(effectiveClientInfo || {}), [k]: v });

  // Pop the send-method sheet first (Email vs Text). The chosen method then
  // either opens ConfirmSendModal (email) or sendViaText (sms link).
  const handleEmail = () => {
    setSendMethodFor("invoice");
  };

  const handleSendEstimate = () => {
    setSendMethodFor("estimate");
  };

  // Text-message path. Builds the message (with the trackable public link) and
  // opens TextPreviewModal so it can be edited; confirmTextSend then sends it
  // from Lisa's Twilio number through /api/sms-inbound, which logs it to
  // client_messages. We mint/reuse the view token first so the link works.
  const sendViaText = async (kind) => {
    stampCompletionOnSend();
    const client = { ...(selectedClient || {}), ...(effectiveClientInfo || {}) };
    const phone = (client?.phone || "").replace(/[^0-9+]/g, "");
    if (!phone) {
      alert("No phone number on file for this client. Add one in the client record first.");
      return;
    }
    setSendMethodFor(null);
    try {
      let viewToken = form.viewToken || null;
      if (form.id && !viewToken) {
        try {
          viewToken = await db.ensureViewToken(form);
          form.viewToken = viewToken;
        } catch (e) { console.warn('ensureViewToken failed:', e); }
      }
      const viewLink = viewToken ? `${window.location.origin}/v/${viewToken}` : '';
      const t = calcTotals(form);
      const isEst = kind === "estimate";
      const docNum = form.id || (isEst ? "EST0000" : "INV0000");
      const name = client?.name || form.client || "";
      // Honor any custom text template the user saved in Settings, otherwise
      // fall back to the built-in default. All {variables} get filled in.
      // Paid in full: a receipt, not a payment request. The saved custom
      // template is a "view and pay" message, so it is skipped here.
      const paidInFull = !isEst && t.paid > 0 && t.balance <= 0.01;
      const tpl = isEst
        ? (messageTemplates.text_estimate || DEFAULT_ESTIMATE_TEXT)
        : paidInFull
          ? DEFAULT_INVOICE_PAID_TEXT
          : (messageTemplates.text_invoice  || DEFAULT_INVOICE_TEXT);
      const body = renderTemplate(tpl, {
        name: (paidInFull && client?.first_name) || name,
        id: docNum,
        total: fmt(t.total),
        link: viewLink,
        type: isEst ? "estimate" : "invoice",
      });
      setTextPreview({ kind, phone, body, error: "", sending: false });
    } catch (e) {
      alert("Failed to prepare the text: " + (e.message || e));
    }
  };

  const confirmTextSend = async () => {
    const tp = textPreview;
    if (!tp || tp.sending) return;
    setTextPreview({ ...tp, sending: true, error: "" });
    try {
      // sendLisaText posts with the admin session and writes the sms_sent snapshot.
      await sendLisaText({ phone: tp.phone, message: tp.body, invoice: form.id ? form : null });
      if (form.id) {
        try { await db.recordInvoiceEvent(form.id, 'sent', tp.phone, { kind: tp.kind, channel: 'sms' }); }
        catch (e) { console.warn('recordInvoiceEvent failed:', e); }
        afterFirstSend();
        markEstimateSent();
        refreshEvents?.();
      }
      setTextPreview(null);
      setEmailStatus("✓ Sent via Lisa");
      setTimeout(() => setEmailStatus(""), 4000);
    } catch (e) {
      setTextPreview({ ...tp, sending: false, error: e.message || "Failed to send. Try again." });
    }
  };

  // Called after user confirms recipient details in ConfirmSendModal.
  // For estimates, downPaymentPct is the share of the total to bill when the
  // customer signs (0 = none). We persist it on the estimate row before
  // sending so submit-signature.js can read it back when the customer signs.
  const handleConfirmedSend = async ({ name, toAddresses = [], ccAdmin = true, message, downPaymentPct }) => {
    if (isEstimate) autoUpdateDueDate(form, setForm, onPartialSave); else stampCompletionOnSend();
    const primaryEmail = toAddresses[0] || "";
    const client = { ...(selectedClient || {}), ...(effectiveClientInfo || {}), email: primaryEmail, name };
    setSending(true);
    // Persist the chosen down-payment percent on the estimate. Best-effort:
    // if this fails we still send the email, but the customer's signature
    // won't trigger an auto-invoice.
    if (confirmSend === 'estimate' && form.id && typeof downPaymentPct === 'number' && downPaymentPct !== form.downPaymentPct) {
      const updatedForm = { ...form, downPaymentPct };
      setForm(updatedForm);
      try { await onPartialSave?.(updatedForm); }
      catch (e) { console.warn('persist downPaymentPct failed:', e); }
    }
    try {
      // Mint (or reuse) a public view-token so the email link is trackable.
      // Best-effort: if the DB write fails we still send the email, just
      // without a tracked link.
      let viewToken = form.viewToken || null;
      if (form.id && !viewToken) {
        try {
          viewToken = await db.ensureViewToken(form);
          form.viewToken = viewToken; // mutate so subsequent sends reuse it
        } catch (e) { console.warn('ensureViewToken failed:', e); }
      }
      const viewLink = viewToken ? `${window.location.origin}/v/${viewToken}` : '';

      if (confirmSend === "estimate") {
        const t2 = calcTotals(form);
        const items = form.items.map(it => ({ name: it.name, total: calcItemTotal(it).toFixed(2) }));
        await fetch(api("/api/send-estimate"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: primaryEmail, ccAddresses: toAddresses.slice(1), bccAdmin: ccAdmin, clientName: name, estimateId: form.id || "EST0000", total: t2.total.toFixed(2), viewLink, items, message: message || "" }) });
        // Log a "sent" activity event + snapshot version (both best-effort).
        if (form.id) {
          try { await db.recordInvoiceEvent(form.id, 'sent', primaryEmail, { kind: 'estimate' }); }
          catch (e) { console.warn('recordInvoiceEvent failed:', e); }
          afterFirstSend();
          try { await db.recordInvoiceVersion(form, primaryEmail, "Estimate sent", "email_sent"); }
          catch (e) { console.warn('Version snapshot failed:', e); }
        }
        markEstimateSent();
        alert("Estimate sent. The link in the email will be tracked when opened.");
      } else {
        const result = await sendInvoiceEmail(form, client, message, viewLink, toAddresses, ccAdmin);
        if (result?.error) {
          setEmailStatus("Failed");
        } else {
          setEmailStatus("✓ Sent!");
          if (form.id) {
            try { await db.recordInvoiceEvent(form.id, 'sent', primaryEmail, { kind: 'invoice' }); }
            catch (e) { console.warn('recordInvoiceEvent failed:', e); }
            afterFirstSend();
            try { await db.recordInvoiceVersion(form, primaryEmail, "Invoice sent", "email_sent"); }
            catch (e) { console.warn('Version snapshot failed:', e); }
          }
        }
        setTimeout(() => setEmailStatus(""), 4000);
      }
      // Reload events for the History tab so the new "sent" entry shows up.
      if (form.id) refreshEvents?.();
      setConfirmSend(null);
    } catch (e) {
      alert("Failed to send: " + (e.message || e));
      setEmailStatus("Failed");
      setTimeout(() => setEmailStatus(""), 4000);
    } finally {
      setSending(false);
    }
  };

  // Print / Save as PDF — uses native browser print on the Preview tab.
  const handlePrint = () => {
    setActiveTab("preview");
    // Wait a tick for the preview to render before opening the print dialog.
    setTimeout(() => window.print(), 250);
  };

  // Convert estimate ↔ invoice (creates a copy, doesn't replace original).
  const handleConvert = async ({ finishing = false } = {}) => {
    const targetType = isEstimate ? "invoice" : "estimate";
    const msg = targetType === "estimate"
      ? `Create an estimate from this invoice? The invoice is kept, and the two are linked. Payments and the schedule stay on the invoice.`
      : `Create a copy of this as an invoice? The original estimate will be kept (and marked as closed).`;
    // Finishing a half-done conversion asks its own question in convertInvoice.
    if (!finishing && !confirm(msg)) return;
    // Flush the pending auto-save first, the same as handleOpenLinked does.
    // confirm() blocks the event loop, so a debounce timer armed within 800ms
    // of the tap fires the instant it returns — writing the estimate with its
    // ORIGINAL payments and bumping updated_at, which then makes the
    // conversion's own write to that estimate fail the optimistic lock. Since
    // that write is what moves the payments off the estimate, losing it puts
    // the same money on both documents: the exact bug this flow was fixed for.
    // Bounded: a database request that never answers (a stalled connection,
    // often after the phone backgrounded the app) used to leave the screen on
    // "Saving..." forever. Converting without the flush risks the lock problem
    // described above, so stop and say so instead of carrying on.
    let flushTimer;
    const flushed = await Promise.race([
      flushAutoSaveRef.current().then(() => true, (e) => { console.warn('flush before convert failed:', e); return true; }),
      new Promise(r => { flushTimer = setTimeout(() => r(false), 10000); }),
    ]);
    clearTimeout(flushTimer);
    if (!flushed) {
      alert("Still saving after 10 seconds, so the conversion was not started. Check your signal, then close and reopen the app and try again.");
      return;
    }
    // From here the conversion owns this document's row: it writes the
    // estimate as converted (an invoice is left as it is), then opens the other
    // document. Opening it remounts the form (FormBoundary is keyed on the
    // document id since v1.38.5), and the unmount flush would save THIS form's
    // stale copy back over that write -- the estimate came back as an unlinked
    // draft every time. Everything is already flushed above, so suspend this
    // form's saves for the duration and resume if we are still mounted after
    // (the user cancelled, or it failed).
    skipFlushRef.current = true;
    if (autoSaveTimerRef.current) { clearTimeout(autoSaveTimerRef.current); autoSaveTimerRef.current = null; }
    // convertInvoice returns true once it has opened the other document. React
    // unmounts this form after that, in a later commit, so the pause must stay
    // on: lifting it here let the unmount flush through (proven by test). Only
    // a cancel or a failure that stays on this document resumes saving.
    let switched = false;
    try {
      switched = (await onConvert?.({ ...form, updatedAt: updatedAtRef.current }, targetType)) === true;
    } finally {
      if (!switched) skipFlushRef.current = false;
    }
  };

  // ─── Estimate ↔ invoice cross-link ─────────────────────────────────────────
  // A converted estimate records the new invoice's id in convertedToId (the
  // down-payment flow uses downPaymentInvoiceId). There is no column pointing
  // the other way, so the invoice → estimate direction is resolved by scanning
  // the loaded docs for whichever estimate claims this invoice. Once a pair
  // exists the Convert button becomes a jump-to-the-counterpart button, so the
  // two documents are always one tap apart.
  const linkedDoc = useMemo(() => {
    const all = data?.invoices || [];
    const byId = (id) => (id ? all.find(d => d.id === id) : null);
    const linked = isEstimate
      ? (byId(form.convertedToId) || byId(form.downPaymentInvoiceId) || null)
      : (all.find(d => d.type === "estimate" && (d.convertedToId === form.id || d.downPaymentInvoiceId === form.id)) || null);
    if (linked) return linked;
    // No stored link, but under shared numbering (>= 1000) EST1170 and INV1170
    // are the same job. The in-app conversion crashed before storing the link
    // from v1.35.3 to v1.42.0, which left the invoice showing "-> Estimate":
    // a button that deletes the invoice and mints a new estimate. Pair by
    // number instead. `unfinished` marks the estimate side, where tapping
    // finishes the conversion (stores the link) rather than just switching.
    const n = parseInt((/^(?:EST|INV)(\d+)$/.exec(form.id || "") || [])[1], 10);
    if (!Number.isFinite(n) || n < 1000) return null;
    const pad = String(n).padStart(4, "0");
    if (isEstimate) {
      const inv = all.find(d => d.id === `INV${pad}` && d.type === "invoice");
      const claimed = inv && all.some(d => d.id !== form.id && d.convertedToId === inv.id);
      return inv && !claimed ? { ...inv, unfinished: true } : null;
    }
    const est = all.find(d => d.id === `EST${pad}` && d.type === "estimate");
    return est && (!est.convertedToId || est.convertedToId === form.id) ? est : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.invoices, isEstimate, form.id, form.convertedToId, form.downPaymentInvoiceId]);

  // v1.59.0: an invoice that came from a signed estimate. Since v1.64.0 its
  // lines are only labelled (from estimate / change order / added after
  // signing); Jake edits them freely and sends a change order when he wants one.
  // v1.60.3: an estimate opened with a conversion link it only copied from the
  // estimate it was duplicated from: drop the link (and the copied signature),
  // so it converts as its own job. Saved straight away.
  const healedLinkRef = useRef(false);
  useEffect(() => {
    if (healedLinkRef.current || !isEstimate || lockedView || !form.convertedToId) return;
    const all = data?.invoices || [];
    if (!staleConversionLink({ ...form, id: form.id || autoSavedId }, all)) return;
    healedLinkRef.current = true;
    const src = all.find(d => d.id === form.createdFrom);
    const copiedSig = !!(src && form.signedAt && src.signedAt === form.signedAt);
    const fixed = { ...formRef.current, convertedToId: null, downPaymentInvoiceId: formRef.current.downPaymentInvoiceId === form.convertedToId ? null : formRef.current.downPaymentInvoiceId,
      status: ["converted", "approved"].includes(formRef.current.status) ? "draft" : formRef.current.status,
      ...(copiedSig ? { signatureData: null, signedAt: null } : {}) };
    console.warn(`[link] ${fixed.id} carried ${form.convertedToId}'s link from a duplicate; cleared.`);
    setForm(fixed);
    onPartialSave?.(fixed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.convertedToId, data?.invoices]);
  const lockedEst = (!isEstimate && isAdmin && !lockedView) ? signedEstimateFor({ ...form, id: form.id || autoSavedId }, data?.invoices || []) : null;
  // Per invoice line: "estimate" (on the signed estimate), "co" (added by an
  // approved change order), "loose" (added straight to the invoice since), "blank".
  const lineKinds = useMemo(() => {
    if (!lockedEst) return null;
    const k = (it) => [String(it.name || "").trim(), String(it.desc || "").trim(), Number(it.qty ?? 1), Number(it.price ?? 0)].join("|");
    const pool = new Map();
    for (const it of lockedEst.items || []) pool.set(k(it), (pool.get(k(it)) || 0) + 1);
    return form.items.map(it => {
      if (CO_MARK_RE.test(it.desc || "")) return "co";
      const n = pool.get(k(it)) || 0;
      if (n > 0) { pool.set(k(it), n - 1); return "estimate"; }
      return (it.name || it.desc || Number(it.price)) ? "loose" : "blank";
    });
  }, [lockedEst, form.items]);
  // Flush any pending auto-save before swapping the form over, otherwise the
  // in-flight edit would be written against the doc we just navigated away from.
  const handleOpenLinked = async () => {
    if (!linkedDoc) return;
    try { await flushAutoSaveRef.current(); } catch (e) { console.warn('flush before cross-link failed:', e); }
    onOpenLinked?.(linkedDoc);
  };

  const saveSnapshot = async (note) => {
    const id = form.id || autoSavedId;
    if (!id) return;
    setSavingSnapshot(true);
    try {
      await flushAutoSaveRef.current();
      await db.recordInvoiceVersion({ ...formRef.current, id }, null, note || "Manual snapshot");
      await refreshHistory();
    } catch (e) { console.warn('saveSnapshot failed:', e); }
    setSavingSnapshot(false);
  };

  // Save button now means "save and exit". Auto-save already handles the
  // persistence on its own — we just flush any pending change and close.
  const handleSave = async () => {
    if (onAutoSave) {
      await flushAutoSaveRef.current();
      // Record a version snapshot each time the user explicitly saves so
      // the history tab has something to restore from even if never sent.
      const id = form.id || autoSavedId;
      if (id) db.recordInvoiceVersion({ ...formRef.current, id }, null, "Saved").catch(() => {});
      onCancel?.();
    } else {
      onSave(form);
      clearInvoiceDraft();
    }
  };
  // Back arrow flushes pending edits then navigates away.
  const handleBack = async () => {
    await flushAutoSaveRef.current();
    onCancel?.();
  };
  // Edge-swipe-from-left back gesture. App dispatches 'app-back-form'
  // when the form is the active back-able view.
  const closeClientEdit = () => {
    setClientEditVisible(false);
    setTimeout(() => {
      setEditingClient(false);
      setClientDraft(null);
      clearClientDraft();
      try { localStorage.removeItem('higrade_client_draft_ctx'); } catch {}
    }, SLIDE_MS);
  };
  const editingClientRef = useRef(editingClient);
  useEffect(() => { editingClientRef.current = editingClient; }, [editingClient]);
  useEffect(() => {
    const onSwipeBack = () => {
      if (editingClientRef.current) {
        closeClientEdit();
      } else {
        handleBack();
      }
    };
    window.addEventListener('app-back-form', onSwipeBack);
    return () => window.removeEventListener('app-back-form', onSwipeBack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Merge: created → payments → server-side events (sent/opened). Server
  // events use full ISO timestamps; created+payments are just YYYY-MM-DD,
  // so we sort by a unified `sortKey` (timestamp ms).
  const dayMs = (d) => d ? new Date(d + (d.length === 10 ? 'T00:00:00' : '')).getTime() : 0;
  const historyEvents = [
    { date: form.date, label: createdLabel(form, (users || []).find(u => u.id === form.createdBy)?.displayName), type: "created", amount: null, sortKey: dayMs(form.date) },
    ...(form.payments || []).map(p => {
      const m = canonicalMethod(p.method);
      return { date: p.date, label: m ? `${m} payment received` : "Payment received", type: "payment", amount: p.amount, sortKey: dayMs(p.date) + 1 };
    }),
    ...[...events, ...linkedEvents].map(ev => {
      const r = historyRow(ev);
      return r && ev._doc ? { ...r, label: `${r.label} (${ev._doc})` } : r;
    }).filter(Boolean),
  ].sort((a, b) => b.sortKey - a.sortKey);
  function historyRow(ev) {
    {
      const when = ev.created_at;
      // v1.59.3: name the document the event belongs to, not the one on
      // screen: the invoice's History also lists its estimate's events.
      const evDoc = ev._doc || ev.invoice_id || form.id || '';
      const docWord = /^EST/i.test(evDoc) ? 'Estimate' : 'Invoice';
      if (ev.kind === 'sent') {
        const isText = ev.meta?.channel === 'sms';
        const verb = isText ? 'texted' : (ev.recipient ? 'emailed' : 'sent');
        return {
          date: when,
          label: ev.recipient ? `${docWord} ${verb} to ${ev.recipient}` : `${docWord} ${verb}`,
          type: 'sent',
          channel: isText ? 'sms' : 'email',
          amount: null,
          sortKey: new Date(when).getTime(),
        };
      }
      if (ev.kind === 'opened') {
        return {
          date: when,
          label: `${docWord} opened by client`,
          type: 'opened',
          amount: null,
          sortKey: new Date(when).getTime(),
        };
      }
      if (ev.kind === 'change_order_approved') {
        const m = ev.meta || {};
        return {
          date: when,
          label: m.via ? `${m.label || 'Change order'} ${m.inPerson ? 'signed in person' : `approved ${m.via === 'sms' ? 'by text' : 'by signature'}`}${m.name ? ` (${m.name})` : ''}, added to invoice` : `${m.label || 'Change order'} added to invoice without customer approval`,
          type: 'sent',
          amount: m.total ?? null,
          sortKey: new Date(when).getTime(),
        };
      }
      if (ev.kind === 'change_order_deleted') {
        const m = ev.meta || {};
        return { date: when, label: `${m.label || 'Change order'} deleted${m.status === 'approved' ? ', its lines taken off the invoice' : ''}`, type: 'opened', amount: null, sortKey: new Date(when).getTime() };
      }
      if (ev.kind === 'deleted' || ev.kind === 'restored') {
        const m = ev.meta || {};
        const how = ev.kind === 'restored' ? 'restored' : m.via === 'menu' ? 'deleted from the list' : 'deleted by the AI';
        return { date: when, label: `${docWord} ${how}`, type: 'opened', amount: null, sortKey: new Date(when).getTime() };
      }
      if (ev.kind === 'change_order_sent') {
        const m = ev.meta || {};
        const how = [m.email && `emailed to ${m.email}`, m.phone && `texted to ${m.phone}`].filter(Boolean).join(' and ') || 'sent';
        return { date: when, label: `${m.label || 'Change order'} ${how}`, type: 'sent', channel: m.email ? 'email' : 'sms', amount: m.total ?? null, sortKey: new Date(when).getTime() };
      }
      if (ev.kind === 'change_order_declined') {
        const m = ev.meta || {};
        return { date: when, label: `${m.label || 'Change order'} declined by the customer`, type: 'opened', amount: null, sortKey: new Date(when).getTime() };
      }
      if (ev.kind === 'items_edited') {
        const m = ev.meta || {};
        const who = m.editor_name || 'Team member';
        return {
          date: when,
          label: `Line items edited by ${who}`,
          type: 'items_edited',
          badge: m.tier === 'apprentice' ? 'Edited by apprentice' : 'Edited by non-admin',
          changes: Array.isArray(m.changes) ? m.changes : [],
          amount: null,
          sortKey: new Date(when).getTime(),
        };
      }
      return null;
    }
  }

  const TABS = [{ id: "edit", label: "Edit", icon: "pencil" }, { id: "preview", label: "Preview", icon: "eye" }, { id: "history", label: "History", icon: "clock" }, { id: "photos", label: "Photos", icon: "camera" }, ...(isAdmin ? [{ id: "messages", label: "Messages", icon: "messages" }] : [])];
  const tabIdx = Math.max(0, TABS.findIndex(t => t.id === activeTab));

  // Real carousel swipe between Edit / Preview / History. All three panels
  // render side-by-side in a 300%-wide flex track that translates by pixel
  // amounts (pixel-based is more reliable than %, see InvoiceList).
  const [dragX, setDragX] = useState(0);
  const [animating, setAnimating] = useState(false);
  const [viewportW, setViewportW] = useState(0);
  const trackRef = useRef(null);
  const swipeRef = useRef({ x: 0, y: 0, active: false, locked: null, width: 0 });

  useEffect(() => {
    const measure = () => { if (trackRef.current) setViewportW(trackRef.current.offsetWidth); };
    measure();
    window.addEventListener("resize", measure);
    // iOS fires resize / orientationchange before the new layout is final, so
    // a width read there can be stale and leave the tabs offset. A
    // ResizeObserver reports the size after layout (v1.57.3).
    const ro = typeof ResizeObserver !== "undefined" && trackRef.current ? new ResizeObserver(measure) : null;
    ro?.observe(trackRef.current);
    return () => { window.removeEventListener("resize", measure); ro?.disconnect(); };
  }, []);

  const goToTab = (nextId) => {
    // Edit is disabled in read-only preview mode via the tab button itself.
    if (nextId === activeTab) { setDragX(0); return; }
    setShowPriceBook(false);
    setAnimating(true);
    setActiveTab(nextId);
    setDragX(0);
    setTimeout(() => setAnimating(false), 260);
  };

  const onTabsTouchStart = (e) => {
    if (animating) return;
    // If the touch started inside an element opted out of horizontal swiping
    // (e.g. the AI chat panel, modals), don't engage the tab swiper at all.
    // Without this guard, tapping the chat input and dragging the caret
    // (or even tiny iOS auto-scroll movements while the keyboard opens)
    // gets interpreted as a tab swipe, which translates the whole track
    // horizontally and visibly shoves the chat box around.
    if (e.target?.closest?.('[data-no-swipe="true"]')) {
      swipeRef.current = { x: 0, y: 0, active: false, locked: null, width: 0 };
      return;
    }
    // Don't engage the swiper when the user touches a text field — they
    // need to tap, drag to select text, and scroll without swiping tabs.
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      swipeRef.current = { x: 0, y: 0, active: false, locked: null, width: 0 };
      return;
    }
    const t = e.touches[0];
    const width = trackRef.current?.offsetWidth || window.innerWidth;
    swipeRef.current = { x: t.clientX, y: t.clientY, active: true, locked: null, width };
    setDragX(0);
  };
  const onTabsTouchMove = (e) => {
    if (!swipeRef.current.active) return;
    const t = e.touches[0];
    const dx = t.clientX - swipeRef.current.x;
    const dy = t.clientY - swipeRef.current.y;
    if (swipeRef.current.locked === null && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
      swipeRef.current.locked = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    }
    if (swipeRef.current.locked === "x") {
      let clamped = dx;
      if ((tabIdx === 0 && dx > 0) || (tabIdx === TABS.length - 1 && dx < 0)) {
        clamped = dx * 0.3; // rubber-band past edges
      }
      setDragX(clamped);
    }
  };
  const onTabsTouchEnd = () => {
    if (swipeRef.current.locked === "x") {
      const width = swipeRef.current.width || 1;
      const ratio = dragX / width;
      const threshold = 0.18;
      let nextIdx = tabIdx;
      if (ratio < -threshold && tabIdx < TABS.length - 1) { nextIdx = tabIdx + 1; }
      else if (ratio > threshold && tabIdx > 0) { nextIdx = tabIdx - 1; }
      goToTab(TABS[nextIdx].id);
    } else {
      setDragX(0);
    }
    swipeRef.current = { x: 0, y: 0, active: false, locked: null, width: 0 };
  };

  const trackTransform = `translate3d(${-tabIdx * viewportW + dragX}px, 0, 0)`;
  const trackTransition = animating ? "transform 0.26s cubic-bezier(0.22, 0.61, 0.36, 1)" : (swipeRef.current.locked === "x" ? "none" : "transform 0.2s ease-out");

  return (
    <>
    <div onTouchStart={onTabsTouchStart} onTouchMove={onTabsTouchMove} onTouchEnd={onTabsTouchEnd} onTouchCancel={onTabsTouchEnd} style={{ paddingBottom: 100, background: LIGHT, minHeight: "100%" }}>
      {showPayment && <PaymentModal invoice={form} topOffset={paymentModalTop()} onClose={() => setShowPayment(false)} onSave={(updated) => { setForm(updated); onPartialSave?.(updated); }} />}
      {editingPayment && (
        <PaymentModal
          invoice={form}
          existingPayment={editingPayment}
          topOffset={paymentModalTop()}
          onClose={() => setEditingPayment(null)}
          onSave={(updated) => {
            setForm(updated);
            onPartialSave?.(updated);
            setEditingPayment(null);
          }}
        />
      )}
      {sendMethodFor && <SendMethodSheet
        kind={sendMethodFor}
        invoice={form}
        client={{ ...(selectedClient || {}), ...(effectiveClientInfo || {}) }}
        onClose={() => setSendMethodFor(null)}
        onPickEmail={() => { const k = sendMethodFor; setSendMethodFor(null); setConfirmSend(k); }}
        onPickText={() => sendViaText(sendMethodFor)}
      />}
      {textPreview && <TextPreviewModal
        kind={textPreview.kind}
        phone={textPreview.phone}
        body={textPreview.body}
        error={textPreview.error}
        sending={textPreview.sending}
        onChange={v => setTextPreview(p => ({ ...p, body: v }))}
        onSend={confirmTextSend}
        onClose={() => setTextPreview(null)}
      />}
      {confirmSend && <ConfirmSendModal kind={confirmSend} invoice={form} client={{ ...(selectedClient || {}), ...(effectiveClientInfo || {}) }} sending={sending} onClose={() => !sending && setConfirmSend(null)} onConfirm={handleConfirmedSend} />}
      {showScheduleJob && <ScheduleJobModal invoice={form} gcalAuthed={gcalAuthed} defaultMinutes={parseInt(data?.settings?.gcal_default_minutes, 10) || DEFAULT_JOB_MINUTES} onClose={() => setShowScheduleJob(false)} onSave={fields => { const updated = { ...form, ...fields }; setForm(updated); onPartialSave?.(updated); }} />}
      {showFollowUp && <FollowUpModal invoice={form} gcalAuthed={gcalAuthed} onClose={() => setShowFollowUp(false)} onSave={fields => { const updated = { ...form, ...fields }; setForm(updated); onPartialSave?.(updated); }} />}
      {/* Portaled to <body> like the change order one below: inside the form it opened
          above the scrolled panel and the app looked frozen (v1.63.2). */}
      {showSignature && createPortal(<InPersonSignatureModal estimate={form} onClose={() => setShowSignature(false)} onSave={sigData => { const updated = { ...form, signatureData: sigData, signedAt: new Date().toISOString(), status: "approved" }; setForm(updated); setShowSignature(false); onPartialSave?.(updated); }} />, document.body)}
      {coMode && coEditing !== null && coMode.items[coEditing] && (
        <ItemModal
          item={coMode.items[coEditing]}
          onSave={(updated) => coSetItems(xs => xs.map((it, j) => j === coEditing ? updated : it))}
          onClose={() => setCoEditing(null)}
          onDelete={() => { coSetItems(xs => xs.filter((_, j) => j !== coEditing)); setCoEditing(null); }}
          onSaveToLibrary={onSaveItem}
        />
      )}
      {/* Portaled to <body>: inside the form, position:fixed would be relative
          to the tab carousel's transform and open off-screen once you have
          scrolled (v1.57.2). */}
      {coSignFor && coMode && createPortal(
        <InPersonSignatureModal
          estimate={form}
          co={{ label: `${coInvoiceId}-CO${coMode.seq}`, seq: coMode.seq, lines: coMode.items.filter(coMeaningful), total: coTotals(coMode.items.filter(coMeaningful), form.tax).total }}
          onClose={() => setCoSignFor(null)}
          onSave={async (sig, name) => {
            const extra = coSignFor;
            setCoSignFor(null);
            try { await approveWithoutCustomer({ ...extra, signature: sig, name }); }
            catch (e) { alert("Not saved: " + (e.message || e)); }
          }}
        />,
        document.body
      )}
      {coSheet && coMode && createPortal(
        <ChangeOrderSendSheet
          invoiceId={coInvoiceId}
          linkedIds={linkedIds}
          row={coRowRef.current}
          items={coMode.items.filter(coMeaningful)}
          taxPct={form.tax}
          phone={selectedClient?.mobile || selectedClient?.phone || effectiveClientInfo?.phone || ""}
          email={selectedClient?.email || effectiveClientInfo?.email || ""}
          onSaved={(r) => { coRowRef.current = r; setCoMode(m => (m ? { ...m, seq: r.seq, note: r.note || '', photos: r.photos || [] } : m)); }}
          onSent={() => { coSentRef.current = true; }}
          onApproveNow={isEstimate ? undefined : approveWithoutCustomer}
          onSignNow={isEstimate ? undefined : async ({ note, photos }) => { setCoSignFor({ note, photos }); }}
          onClose={() => {
            setCoSheet(false);
            // Sent: the change order is done, back to the invoice's own lines.
            if (coSentRef.current) { coSentRef.current = false; leaveChangeOrderMode(); }
          }}
        />,
        document.body
      )}
      {editingItem !== null && (
        <ItemModal
          item={form.items[editingItem]}
          onSave={(updated) => updateItem(editingItem, updated)}
          onClose={() => setEditingItem(null)}
          onDelete={() => { removeItem(editingItem); setEditingItem(null); }}
          onSaveToLibrary={onSaveItem}
        />
      )}
      {showPriceBook && activeTab === "edit" && (
        <PriceBook
          items={savedItems}
          onSelect={item => {
            if (coModeRef.current) {
              coSetItems(xs => [...xs.filter(coMeaningful), { ...blankItem, name: item.name, desc: item.desc || "", price: item.price, taxable: item.taxable ?? true }]);
              setShowPriceBook(false);
              return;
            }
            const add = (f) => ({ ...f, items: [...f.items, { ...blankItem, name: item.name, desc: item.desc || "", price: item.price, taxable: item.taxable ?? true }] });
            setForm(add);
            snapshotEvent('line_item_added', "Line item added", add(formRef.current));
            setShowPriceBook(false);
          }}
          onClose={() => setShowPriceBook(false)}
        />
      )}

      <div ref={formHeaderRef} style={{ position: "sticky", top: 0, zIndex: 100 }}>
      <div style={{ background: NAVY, padding: "14px 16px", display: "flex", alignItems: "center", gap: 12, boxShadow: "0 2px 12px rgba(0,0,0,0.3)" }}>
        <button onClick={handleBack} style={{ background: "none", border: "none", color: "#fff", cursor: "pointer", padding: 4 }}><Icon name="back" size={22} color="#fff" /></button>
        <span style={{ color: "#fff", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, letterSpacing: 1, flex: 1, display: "flex", alignItems: "center", gap: 8 }}>
          {invoice ? invoice.id : autoSavedId || (isEstimate ? "New Estimate" : "New Invoice")}
          {autoSaving && <span style={{ fontSize: 10, fontWeight: 500, color: "#8899bb", letterSpacing: 0.5, textTransform: "none" }}>Saving…</span>}
        </span>
        {isReadOnly
          ? <button onClick={() => { skipFlushRef.current = true; if (autoSaveTimerRef.current) { clearTimeout(autoSaveTimerRef.current); autoSaveTimerRef.current = null; } onRestore?.(form.id); }} style={S.btn("primary")}>Restore</button>
          : <button onClick={handleSave} style={S.btn("primary")}>Done</button>}
      </div>

      <div style={{ display: "flex", background: "#fff", borderBottom: "2px solid #eaecf0" }}>
        {TABS.map(tab => {
          // In read-only preview, the Edit tab is shown grayed and inert.
          const editDisabled = lockedView && tab.id === "edit";
          return (
          <button key={tab.id} disabled={editDisabled} onClick={() => { if (!editDisabled) goToTab(tab.id); }} style={{ flex: 1, padding: "10px 4px 9px", background: "none", border: "none", borderBottom: activeTab === tab.id ? `3px solid ${ORANGE}` : "3px solid transparent", color: editDisabled ? "#d4d7e0" : (activeTab === tab.id ? ORANGE : "#999"), fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 12, letterSpacing: 1, textTransform: "uppercase", cursor: editDisabled ? "default" : "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
            <Icon name={tab.icon} size={15} color={editDisabled ? "#d4d7e0" : (activeTab === tab.id ? ORANGE : "#bbb")} />{tab.label}
          </button>
          );
        })}
      </div>
      {invoice && !isReadOnly && <JobClockButton invoice={invoice} openShift={openShift} onShiftChange={onShiftChange} />}
      </div>

      {/* The tabs slide by transform, never by scrolling, so this frame's
          scrollLeft must stay 0. A browser bringing a focused field or a
          tapped button into view can nudge it sideways anyway, which left
          the whole form cut off on the left (seen in testing, v1.57.2). */}
      <div ref={trackRef} onScroll={e => { if (e.currentTarget.scrollLeft) e.currentTarget.scrollLeft = 0; }} style={{ overflow: "hidden", touchAction: "pan-y" }}>
      <div style={{ display: "flex", width: viewportW ? viewportW * TABS.length : "300%", transform: trackTransform, transition: trackTransition, willChange: "transform", alignItems: "flex-start" }}>
      {/* Non-active tabs collapse to maxHeight 0 at rest so the track only
          grows to fit the active panel's natural height (eliminates the dead
          space that the much-taller History panel would otherwise leave on the
          shorter Edit panel). During a swipe drag or settle animation, all
          panels expand back to natural height so the user actually sees the
          neighboring tab slide in horizontally. */}
      <div style={{ width: viewportW || `${100 / TABS.length}%`, flexShrink: 0, maxHeight: (tabIdx === 0 || dragX !== 0 || animating) ? "none" : 0, overflow: (tabIdx === 0 || dragX !== 0 || animating) ? "visible" : "hidden" }}>
        <div>

          {undoConfirm && (
            <div onClick={() => setUndoConfirm(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 5000, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
              <div onClick={e => e.stopPropagation()} style={{ background: "#fff", borderRadius: 12, padding: 20, width: "100%", maxWidth: 320 }}>
                <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>Undo last change?</div>
                <div style={{ fontSize: 13, color: "#777", marginBottom: 16 }}>Restores v{versions[1]?.version_number}. Your current edits will be replaced.</div>
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <button onClick={() => setUndoConfirm(false)} style={{ ...S.btn("ghost"), border: "1px solid #dde2ee" }}>Cancel</button>
                  <button onClick={doUndo} style={S.btn("primary")}>Undo</button>
                </div>
              </div>
            </div>
          )}
          {undoToast && (
            <div style={{ position: "fixed", bottom: NAV_CLEARANCE, left: "50%", transform: "translateX(-50%)", background: "#1a1a1a", color: "#fff", padding: "10px 18px", borderRadius: 20, fontSize: 13, fontWeight: 600, zIndex: 5001 }}>Undone</div>
          )}
          {/* Bill To */}
          {(() => { const bc = clients.find(c => (form.client_id && c.id === form.client_id) || (!form.client_id && c.name === form.client)); return bc?.blacklisted ? (
            <div style={{ background: "#c0392b", color: "#fff", padding: "10px 16px", fontSize: 13, fontWeight: 700, marginTop: 16 }}>Blacklisted{bc.blacklistReason ? `: ${bc.blacklistReason}` : ""}</div>
          ) : null; })()}
          <div style={{ padding: "16px 16px 0" }}>
            <label style={S.label}>Bill To</label>
            <button
              type="button"
              onClick={() => setShowClientPicker(true)}
              style={{ ...S.input, textAlign: "left", display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer", background: "#fff" }}
            >
              <span style={{ color: form.client ? "#1a1a1a" : "#999" }}>{form.client || "Select client…"}</span>
              <Icon name="chevron" size={16} color="#888" />
            </button>
            {showClientPicker && (
              <ClientPickerModal
                clients={clients}
                selectedName={form.client}
                onClose={() => setShowClientPicker(false)}
                onSelect={(c) => {
                  // Pick the client's first job-site address by default. The
                  // resolvedJobAddress logic above will fall back to legacy
                  // flat fields if addresses[] is empty.
                  const cAddresses = Array.isArray(c.addresses) ? c.addresses : [];
                  const defaultAddr = cAddresses[0] || null;
                  // Treat the job-site address and the legacy flat fields as
                  // mutually exclusive: if a job-site address exists use ONLY
                  // its lines, otherwise fall back entirely to the flat fields.
                  // Per-line fallback ("addr.line2 || c.address2") would mix a
                  // line from one source with a line from the other, producing
                  // hybrid display strings like "92-1307 Hunekai St, 864 Aalapapa Dr".
                  const displayLine1 = defaultAddr ? (defaultAddr.line1 || "") : (c.address1 || "");
                  const displayLine2 = defaultAddr ? (defaultAddr.line2 || "") : (c.address2 || "");
                  const displayLine3 = defaultAddr ? (defaultAddr.line3 || "") : (c.address3 || "");
                  const billing = c.billingAddress || null;
                  setForm(f => ({
                    ...f,
                    client: c.name,
                    client_id: c.id,
                    clientInfo: { name: c.name, email: c.email || "", phone: c.phone || c.mobile || "", address1: displayLine1, address2: displayLine2, address3: displayLine3 },
                    jobAddressId: defaultAddr?.id || null,
                    jobAddress: defaultAddr || billing || null,
                    billingAddress: billing,
                    // GE half tax follows the client. Moving off a GE client
                    // puts the standard rate back; any other custom rate stays.
                    ...(c.geHalfTax ? { tax: GE_HALF_RATE } : isGeHalfTax(f) ? { tax: TAX_RATE } : {}),
                  }));
                  setEditingClient(false);
                  setClientDraft(null);
                }}
                onSave={async (newClient) => {
                  if (!onCreateClient) return null;
                  return await onCreateClient(newClient);
                }}
                onOpenEdit={(c) => onOpenClient?.(c)}
              />
            )}
            {selectedClient && !editingClient && (
              <div style={{ background: "#fff", borderRadius: 8, padding: "10px 13px", marginTop: 8, border: "1px solid #e8ecf4", display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {effectiveClientInfo?.address1 && clientAddresses.length === 0 && <div style={{ fontSize: 13, color: "#444", marginBottom: 3 }}>{effectiveClientInfo.address1}{effectiveClientInfo.address2 ? ", " + effectiveClientInfo.address2 : ""}{effectiveClientInfo.address3 ? (effectiveClientInfo.address2 ? " " : ", ") + effectiveClientInfo.address3 : ""}</div>}
                  <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                    {effectiveClientInfo?.phone && <span style={{ fontSize: 12, color: "#777" }}>{effectiveClientInfo.phone}</span>}
                    {effectiveClientInfo?.email && <span style={{ fontSize: 12, color: "#999" }}>{effectiveClientInfo.email}</span>}
                  </div>
                </div>
                <button onClick={() => {
                  // Seed the draft from the selected client (or, when only an
                  // ad-hoc clientInfo exists, from that). This keeps the
                  // working state separate so the user can cancel without
                  // dirtying the invoice.
                  if (selectedClient) {
                    setClientDraft({
                      ...emptyClient(),
                      ...selectedClient,
                      // Same fallback as ClientsTab.startEdit — the real number
                      // can live in `mobile` alone, and the form only shows `phone`.
                      phone: selectedClient.phone || selectedClient.mobile || "",
                      addresses: Array.isArray(selectedClient.addresses) ? [...selectedClient.addresses] : [],
                    });
                  } else if (effectiveClientInfo) {
                    setClientDraft({
                      ...emptyClient(),
                      name: effectiveClientInfo.name || "",
                      email: effectiveClientInfo.email || "",
                      phone: effectiveClientInfo.phone || "",
                      addresses: (effectiveClientInfo.address1 || effectiveClientInfo.address2 || effectiveClientInfo.address3) ? [{
                        id: newAddressId(),
                        label: "",
                        line1: effectiveClientInfo.address1 || "",
                        line2: effectiveClientInfo.address2 || "",
                        line3: effectiveClientInfo.address3 || "",
                      }] : [],
                    });
                  } else {
                    setClientDraft(emptyClient());
                  }
                  setEditingClient(true);
                }} style={{ background: "none", border: "none", cursor: "pointer", color: ORANGE, fontSize: 12, fontWeight: 700, padding: "0 0 0 10px", flexShrink: 0 }}>Edit</button>
              </div>
            )}
            {selectedClient && !editingClient && clientAddresses.length >= 1 && (
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8, flexWrap: "wrap" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", userSelect: "none" }}>
                  <input
                    type="checkbox"
                    checked={form.showBillingAddress ?? true}
                    onChange={e => setForm(f => ({ ...f, showBillingAddress: e.target.checked }))}
                    style={{ width: 16, height: 16, accentColor: NAVY, cursor: "pointer" }}
                  />
                  <span style={{ fontSize: 13, color: "#555" }}>Show billing address</span>
                </label>
                {/* The checkbox only hides the block; the value stays on the
                    document and in the client record. Without this there is no
                    way to REMOVE a wrong billing address from this screen. */}
                {formBill.billing.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!confirm("Remove the billing address from this document?\n\n" + formBill.billing.join(", ") + "\n\nThe job site address is not affected.")) return;
                      setForm(f => ({ ...f, billingAddress: null, showBillingAddress: true }));
                    }}
                    style={{ background: "none", border: "none", cursor: "pointer", color: ORANGE, fontSize: 12, fontWeight: 700, padding: 0 }}
                  >Clear billing address</button>
                )}
              </div>
            )}
            {selectedClient && !editingClient && clientAddresses.length >= 1 && !addingProperty && (
              <div style={{ marginTop: 8 }}>
                <label style={{ ...S.label, marginBottom: 4 }}>Job Site</label>
                <select
                  style={{ ...S.input, background: "#fff", cursor: "pointer" }}
                  value={effectiveJobId || clientAddresses[0]?.id || ""}
                  onChange={e => {
                    const newId = e.target.value;
                    if (newId === "__add_property__") {
                      setPropertyDraft({ id: newAddressId(), label: "", nickname: "", line1: "", line2: "", city: "", state: "HI", zip: "" });
                      setAddingProperty(true);
                      return;
                    }
                    const picked = clientAddresses.find(a => a.id === newId) || null;
                    setForm(f => ({
                      ...f,
                      jobAddressId: newId,
                      jobAddress: picked,
                      // Refresh the displayed address lines on the form's
                      // clientInfo snapshot so the rest of the UI (PDFs, email
                      // bodies, line on the bill-to card) follows the pick.
                      clientInfo: {
                        ...(f.clientInfo || {}),
                        name: f.clientInfo?.name || selectedClient.name,
                        email: f.clientInfo?.email ?? (selectedClient.email || ""),
                        phone: f.clientInfo?.phone ?? (selectedClient.phone || selectedClient.mobile || ""),
                        address1: picked?.line1 || "",
                        address2: picked?.line2 || "",
                        address3: picked?.line3 || "",
                      },
                    }));
                  }}
                >
                  {clientAddresses.map(a => {
                    const label = a.label || a.line1 || "Address";
                    const sub = [a.line1, a.line2].filter(Boolean).join(", ");
                    const display = a.label && sub ? `${label} — ${sub}` : (label || sub);
                    return <option key={a.id} value={a.id}>{display}</option>;
                  })}
                  <option value="__add_property__">+ Add new property…</option>
                </select>
                {isAdmin && resolvedJobAddress?.nickname && (
                  <div style={{ fontSize: 12, color: "#8899bb", fontStyle: "italic", marginTop: 4, paddingLeft: 2 }}>
                    {resolvedJobAddress.nickname}
                  </div>
                )}
              </div>
            )}
            {addingProperty && propertyDraft && (
              <div style={{ background: "#fff", borderRadius: 8, padding: "14px 13px", marginTop: 8, border: "1px solid #e8ecf4" }}>
                <div style={{ ...S.label, marginBottom: 8 }}>Add Property</div>
                <input
                  style={{ ...S.input, marginBottom: 8 }}
                  placeholder="Name (e.g. Unit 4B)"
                  value={propertyDraft.label}
                  onChange={e => setPropertyDraft(p => ({ ...p, label: e.target.value }))}
                />
                {isAdmin && (
                  <input
                    style={{ ...S.input, marginBottom: 8, borderStyle: "dashed", fontSize: 12 }}
                    placeholder="Internal nickname — admin only, not on invoice"
                    value={propertyDraft.nickname || ""}
                    onChange={e => setPropertyDraft(p => ({ ...p, nickname: e.target.value }))}
                  />
                )}
                <AddressAutocomplete
                  style={{ ...S.input, marginBottom: 8 }}
                  placeholder="Street address"
                  value={propertyDraft.line1}
                  onChange={v => setPropertyDraft(p => ({ ...p, line1: v }))}
                  onSelect={g => setPropertyDraft(p => ({ ...p, line1: g.line1, city: g.city, state: g.state, zip: g.zip }))}
                  onBlur={async e => {
                    if (!propertyDraft.city && !propertyDraft.zip) {
                      const geo = await geocodeStreet(e.target.value);
                      if (geo) setPropertyDraft(p => ({ ...p, ...geo }));
                    }
                  }}
                />
                <input
                  style={{ ...S.input, marginBottom: 8 }}
                  placeholder="Apt / Suite (optional)"
                  value={propertyDraft.line2}
                  onChange={e => setPropertyDraft(p => ({ ...p, line2: e.target.value }))}
                />
                <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
                  <input style={{ ...S.input, flex: 1 }} value={propertyDraft.city || ""} onChange={e => setPropertyDraft(p => ({ ...p, city: e.target.value }))} placeholder="City" />
                  <input style={{ ...S.input, width: 58, textTransform: "uppercase" }} value={propertyDraft.state || ""} onChange={e => setPropertyDraft(p => ({ ...p, state: e.target.value.toUpperCase().slice(0, 2) }))} placeholder="ST" maxLength={2} />
                  <input style={{ ...S.input, width: 80 }} value={propertyDraft.zip || ""} onChange={e => setPropertyDraft(p => ({ ...p, zip: e.target.value }))} placeholder="ZIP" maxLength={10} />
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => { setAddingProperty(false); setPropertyDraft(null); }}
                    style={{ ...S.btn("ghost"), fontSize: 13, flex: 1, padding: "9px 0" }}
                    disabled={savingProperty}
                  >Cancel</button>
                  <button
                    type="button"
                    disabled={savingProperty || !(propertyDraft.line1 || propertyDraft.label)}
                    onClick={async () => {
                      // Append the new property to the client's addresses, save
                      // it, then select it as the job site on this invoice.
                      setSavingProperty(true);
                      try {
                        const newProp = {
                          ...propertyDraft,
                          line3: [propertyDraft.city, propertyDraft.state, propertyDraft.zip].filter(Boolean).join(" "),
                        };
                        const updatedAddresses = [...(selectedClient.addresses || []), newProp];
                        const updated = { ...selectedClient, addresses: updatedAddresses };
                        if (selectedClient.id && onUpdateClient) {
                          await onUpdateClient(updated);
                        }
                        setForm(f => ({
                          ...f,
                          jobAddressId: newProp.id,
                          jobAddress: newProp,
                          clientInfo: {
                            ...(f.clientInfo || {}),
                            name: f.clientInfo?.name || selectedClient.name,
                            email: f.clientInfo?.email ?? (selectedClient.email || ""),
                            phone: f.clientInfo?.phone ?? (selectedClient.phone || selectedClient.mobile || ""),
                            address1: newProp.line1 || "",
                            address2: newProp.line2 || "",
                            address3: newProp.line3 || "",
                          },
                        }));
                        setAddingProperty(false);
                        setPropertyDraft(null);
                      } catch (e) {
                        console.error("Failed to add property:", e);
                        alert("Could not add property. Please try again.");
                      } finally {
                        setSavingProperty(false);
                      }
                    }}
                    style={{ ...S.btn("primary"), fontSize: 13, flex: 1, padding: "9px 0", opacity: savingProperty ? 0.7 : 1 }}
                  >{savingProperty ? "Saving…" : "Save"}</button>
                </div>
              </div>
            )}
            {/* client-edit overlay rendered at bottom of InvoiceForm return */}
          </div>

          {form.client && (
            <div style={{ padding: "12px 16px 0" }}>
              <OnMyWay
                invoiceId={form.id || autoSavedId}
                clientPhone={selectedClient?.mobile || selectedClient?.phone || effectiveClientInfo?.phone || ""}
                clientName={effectiveClientInfo?.name || selectedClient?.name || form.client || ""}
                techName={viewerName}
                jobAddress={form.jobAddress || null}
                onSent={() => snapshotEvent('sms_sent', "Text sent (On My Way)")}
                billingAddress={
                  form.billingAddress ||
                  (effectiveClientInfo?.address1 ? { line1: effectiveClientInfo.address1, line2: effectiveClientInfo.address2 || "", line3: effectiveClientInfo.address3 || "" } : null)
                }
              />
            </div>
          )}

          {/* Dates — estimates have no due date by default. Show a single full-width */}
          {/* date picker for estimates and the usual two-column grid for invoices. */}
          <div style={{ padding: "12px 16px 0", display: "grid", gridTemplateColumns: isEstimate ? "1fr" : "1fr 1fr", gap: 10 }}>
            {isEstimate && <div style={{ minWidth: 0 }}><label style={S.label}>Estimate Date</label><input type="date" style={S.input} value={form.date} onChange={e => setField("date", e.target.value)} /></div>}
            {/* v1.58.0: the estimate marks when it was sent and approved. */}
            {isEstimate && (estSentAt || form.signedAt) && (
              <div data-est-dates style={{ fontSize: 12, color: "#6677aa", marginTop: -2 }}>
                {[estSentAt && `Sent ${fmtDate(hiDay(estSentAt))}`, form.signedAt && `Approved ${fmtDate(hiDay(form.signedAt))}`].filter(Boolean).join(" · ")}
              </div>
            )}
            {/* v1.59.1: an invoice has three dates. Job Started is the invoice */}
            {/* date; the due date follows Job Completed unless Jake changes it. */}
            {!isEstimate && (
              <div style={{ minWidth: 0 }}>
                <label style={S.label}>Job Started</label>
                <input aria-label="Job started" type="date" style={S.input} value={form.date || ""} onChange={e => {
                  const v = e.target.value;
                  setForm(f => ({ ...f, date: v, ...(!f.jobCompletedOn && dueFollows(f) ? { dueDate: dueFor(v, f.status) } : {}) }));
                }} />
              </div>
            )}
            {!isEstimate && (
              <div style={{ minWidth: 0 }}>
                <label style={S.label}>Job Completed</label>
                <input aria-label="Job completed" type="date" style={S.input} value={form.jobCompletedOn || ""} onChange={e => setCompleted(e.target.value)} />
                {!form.jobCompletedOn && <button type="button" onClick={() => setCompleted(today())} style={{ background: "none", border: "none", color: ORANGE, fontSize: 12, fontWeight: 700, padding: "4px 0 0", cursor: "pointer" }}>Done today</button>}
              </div>
            )}
            {!isEstimate && (
              <div style={{ minWidth: 0, gridColumn: "1 / -1" }}>
                <label style={S.label}>Due Date</label>
                <input aria-label="Due date" type="date" style={S.input} value={form.dueDate || ""} onChange={e => setField("dueDate", e.target.value)} />
                <div data-due-hint style={{ fontSize: 11.5, color: "#888", marginTop: 3 }}>
                  {form.dueDate && form.dueDate === dueFor(dueBase(form), form.status)
                    ? (form.status === "net30" ? `Net 30: 30 days after the job ${form.jobCompletedOn ? "was completed" : "started"}.` : form.jobCompletedOn ? "Due on completion (follows Job Completed)." : "Due on completion: follows Job Completed once it is set.")
                    : <>Custom due date. <button type="button" onClick={() => setField("dueDate", dueFor(dueBase(form), form.status))} style={{ background: "none", border: "none", color: ORANGE, fontSize: 11.5, fontWeight: 700, padding: 0, cursor: "pointer" }}>{form.status === "net30" ? "Use Net 30" : "Use completion date"}</button></>}
                </div>
              </div>
            )}
            {!isEstimate && jobDateErr && <div style={{ gridColumn: "1 / -1", fontSize: 12, color: "#c0392b" }}>{jobDateErr}</div>}
          </div>

          {/* Role on this job (v1.88.0), one picker per apprentice-tier tech.
              Jake, 2026-11-18: Kaulana is in between, "sometimes he does jobs
              solo and sometimes I'm there with him or I sell the job without
              him first." One profile, the role is per job. It only sets the
              three pickers below (assigned tech, apprentice, commission), which
              stay for anything unusual. */}
          {isAdmin && (invoice?.id || form.id || autoSavedId) && (users || []).filter(u => u.tier === "apprentice").map(u => {
            const docId = autoSavedId || invoice?.id || form.id;
            const role = form.commissionTechId === u.id && form.assignedTechId === u.id ? "service"
              : form.apprenticeId === u.id ? "apprentice"
              : (form.assignedTechId === u.id || form.commissionTechId === u.id) ? "custom" : "none";
            const first = (u.displayName || "Tech").split(" ")[0];
            const setRole = async (next) => {
              const prev = { assignedTechId: form.assignedTechId, apprenticeId: form.apprenticeId, commissionTechId: form.commissionTechId };
              try {
                if (next === "service") {
                  setField("assignedTechId", u.id);
                  if (form.commissionTechId !== u.id) { setField("commissionTechId", u.id); await db.setInvoiceCommissionTech(docId, u.id); }
                  if (form.apprenticeId === u.id) { setField("apprenticeId", null); await db.setInvoiceApprentice(docId, null); }
                } else if (next === "apprentice") {
                  if (!form.assignedTechId || form.assignedTechId === u.id) setField("assignedTechId", myId || null);
                  if (form.commissionTechId === u.id) { setField("commissionTechId", null); await db.setInvoiceCommissionTech(docId, null); }
                  if (form.apprenticeId !== u.id) { setField("apprenticeId", u.id); await db.setInvoiceApprentice(docId, u.id); }
                } else {
                  if (form.assignedTechId === u.id) setField("assignedTechId", null);
                  if (form.commissionTechId === u.id) { setField("commissionTechId", null); await db.setInvoiceCommissionTech(docId, null); }
                  if (form.apprenticeId === u.id) { setField("apprenticeId", null); await db.setInvoiceApprentice(docId, null); }
                }
              } catch (err) {
                console.warn("role change failed:", err);
                setField("assignedTechId", prev.assignedTechId); setField("apprenticeId", prev.apprenticeId); setField("commissionTechId", prev.commissionTechId);
                alert(`Could not change ${first}'s role on this job. Nothing was changed.`);
              }
            };
            return (
              <div key={u.id} style={{ padding: "12px 16px 0" }}>
                <label style={S.label}>{first} on this job</label>
                <div style={{ display: "flex", gap: 6 }}>
                  {[["none", "Not on job"], ["apprentice", "Apprentice"], ["service", "Service Tech"]].map(([k, label]) => (
                    <button key={k} type="button" onClick={() => role !== k && setRole(k)}
                      style={{ ...S.btn(role === k ? "primary" : "ghost"), flex: 1, fontSize: 12, padding: "8px 6px" }}>{label}</button>
                  ))}
                </div>
                <div style={{ fontSize: 10, color: "#aaa", marginTop: 4 }}>
                  {role === "service" ? `${first} ran it solo: assigned to him, commission on, counts on his tech scorecard.`
                    : role === "apprentice" ? `With you, or you sold it: hourly only, counts toward ${first}'s learning.`
                    : role === "custom" ? "Set by hand below. Tap a role to reset it."
                    : `${first} is not on this job.`}
                </div>
              </div>
            );
          })}
          {/* Assigned tech (migration 053). Admin-only: a plumber does not get
              to reassign their own jobs, which is the whole integrity of the
              scorecard. Empty string is the sentinel for "clear it" — db.js
              turns null into the literal 'none' the RPC understands, because
              a plain null means "leave it alone" to any outside writer. */}
          {isAdmin && (
            <div style={{ padding: "12px 16px 0" }}>
              <label style={S.label}>Assigned Tech</label>
              <select
                style={S.input}
                value={form.assignedTechId || ""}
                onChange={e => setField("assignedTechId", e.target.value || null)}
              >
                <option value="">Unassigned</option>
                {(users || []).filter(u => u.id === form.assignedTechId || ["service_tech", "journeyman", "admin", "apprentice"].includes(u.tier)).map(u => (
                  <option key={u.id} value={u.id}>
                    {(u.displayName || "Unnamed") + (u.id === myId ? " (me)" : "")}
                  </option>
                ))}
              </select>
              <div style={{ fontSize: 10, color: "#aaa", marginTop: 4 }}>
                The primary tech who ran the job. Drives the tech scorecard in Reports.
              </div>
            </div>
          )}

          {/* Apprentice on this job (migration 094). New documents start on the
              Default Apprentice from Settings (stamped by the database on
              insert); this picker changes or clears it per job and saves at
              once, like the commission picker below. It is not the commission
              setting: that one decides pay and starts at Hourly only. Shown once
              the document has a saved row, since there is nothing to write to
              before that. undefined = not loaded yet; null = no apprentice. */}
          {isAdmin && autoSavedId && (
            <div style={{ padding: "12px 16px 0" }}>
              <label style={S.label}>Apprentice on this job</label>
              <select
                style={S.input}
                value={form.apprenticeId || ""}
                disabled={form.apprenticeId === undefined}
                onChange={async (e) => {
                  const v = e.target.value || null;
                  const prev = form.apprenticeId;
                  setField("apprenticeId", v);
                  try { await db.setInvoiceApprentice(autoSavedId, v); }
                  catch (err) { console.warn("setInvoiceApprentice failed:", err); setField("apprenticeId", prev); }
                }}
              >
                <option value="">{form.apprenticeId === undefined ? "Loading..." : "None"}</option>
                {(users || []).filter(u => u.id === form.apprenticeId || (u.role !== "admin" && u.tier !== "admin")).map(u => (
                  <option key={u.id} value={u.id}>{u.displayName || "Unnamed"}</option>
                ))}
              </select>
              <div style={{ fontSize: 10, color: "#aaa", marginTop: 4 }}>
                Starts on your Default Apprentice. Change or clear it for this job.
              </div>
            </div>
          )}

          {/* Commission + material cost (migration 075). Admin-only, and
              saved immediately on change rather than waiting for the
              document's own Save button — these are pay-affecting fields,
              not part of what gets drafted and revised, and the database
              pins both against anyone but Jake regardless of what this form
              sends. Shown for any document that has an id (saved or already
              auto-saved): there is nothing to flag before it has one. */}
          {isAdmin && (invoice?.id || form.id || autoSavedId) && (
            <div style={{ padding: "12px 16px 0" }}>
              <label style={S.label}>Commission</label>
              <select
                style={S.input}
                value={form.commissionTechId || ""}
                onChange={async (e) => {
                  const v = e.target.value || null;
                  setField("commissionTechId", v);
                  try { await db.setInvoiceCommissionTech(invoice?.id || form.id || autoSavedId, v); }
                  catch (err) { console.warn("setInvoiceCommissionTech failed:", err); }
                }}
              >
                <option value="">Hourly only (no commission)</option>
                {(users || []).filter(u => u.id === form.commissionTechId || u.tier === "apprentice").map(u => (
                  <option key={u.id} value={u.id}>
                    {(u.displayName || "Unnamed") + (u.id === myId ? " (me)" : "")}
                  </option>
                ))}
              </select>
              {(() => {
                const entries = form.materialEntries?.length
                  ? form.materialEntries
                  : (Number(form.materialCost) > 0 ? [{ id: "legacy", desc: "Materials", amount: Number(form.materialCost) }] : []);
                const total = entries.reduce((t, e) => t + (Number(e.amount) || 0), 0);
                const persist = async (next) => {
                  setField("materialEntries", next);
                  setField("materialCost", next.reduce((t, e) => t + (Number(e.amount) || 0), 0));
                  try { await db.setInvoiceMaterialEntries(invoice?.id || form.id || autoSavedId, next); }
                  catch (err) { console.warn("setInvoiceMaterialEntries failed:", err); }
                };
                const inp = { ...S.input, padding: "6px 8px", fontSize: 13 };
                return (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                      <label style={{ ...S.label, marginBottom: 0 }}>Materials</label>
                      <span style={{ fontWeight: 700, fontSize: 14 }}>{fmt(total)}</span>
                    </div>
                    {entries.map((e, k) => (
                      <div key={e.id} style={{ display: "flex", gap: 6, marginBottom: 6, alignItems: "center" }}>
                        <input style={{ ...inp, flex: 1, minWidth: 0 }} placeholder="Description" defaultValue={e.desc}
                          onBlur={ev => { if (ev.target.value !== e.desc) persist(entries.map((x, n) => n === k ? { ...x, desc: ev.target.value } : x)); }} />
                        <input style={{ ...inp, width: 84 }} type="number" step="0.01" min="0" inputMode="decimal" placeholder="0.00" defaultValue={e.amount || ""}
                          onBlur={ev => { const v = Math.max(0, Number(ev.target.value) || 0); if (v !== Number(e.amount)) persist(entries.map((x, n) => n === k ? { ...x, amount: v } : x)); }} />
                        <button onClick={() => persist(entries.filter((_, n) => n !== k))} style={{ background: "none", border: "none", cursor: "pointer", padding: 4 }}><Icon name="trash" size={16} color="#cc4444" /></button>
                      </div>
                    ))}
                    <button onClick={() => persist([...entries, { id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())), desc: "", amount: 0 }])}
                      style={{ ...S.btn("ghost"), fontSize: 12, padding: "6px 12px" }}>+ Add material</button>
                  </div>
                );
              })()}
              <div style={{ fontSize: 10, color: "#aaa", marginTop: 4, lineHeight: 1.5 }}>
                Commission pays on total minus material cost, only once this
                is marked Paid. He was solo, sold it, and collected it — if
                you did any of those, leave this on Hourly only.
              </div>
            </div>
          )}

          {/* Line Items */}
          <div ref={aiSectionRef} style={{ padding: "16px 16px 0" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 6 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: coMode ? ORANGE : "#6677aa", letterSpacing: 1, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", flexShrink: 0 }}>{coMode ? `Change order ${coMode.seq}` : "Line Items"}</span>
              <div style={{ display: "flex", gap: 6, overflowX: "auto", flexShrink: 1, minWidth: 0 }}>
                <button onClick={() => { setReordering(!reordering); setShowAI(false); setShowPriceBook(false); }} style={{ ...S.btn(reordering ? "primary" : "ghost"), fontSize: 11, padding: "5px 9px", display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                  <Icon name="grip" size={12} color={reordering ? "#fff" : "#444"} />{reordering ? "Done" : "Reorder"}
                </button>
                {!reordering && <>
                  <button onClick={() => {
                    if (showAI) { setShowAI(false); return; }
                    // Mount the panel synchronously (flushSync) so its input
                    // exists in the DOM before this tap handler returns, then
                    // focus it within the same user gesture. iOS Safari only
                    // opens the keyboard for a programmatic focus that happens
                    // inside the tap, so this is what makes one tap land the
                    // cursor in the box with the keyboard already up.
                    flushSync(() => { setShowAI(true); setShowPriceBook(false); });
                    aiInputRef.current?.focus();
                  }} style={{ ...S.btn(showAI ? "primary" : "ghost"), fontSize: 12, padding: "6px 10px", display: "flex", alignItems: "center", gap: 5, flexShrink: 0 }}><Icon name="ai" size={13} color={showAI ? "#fff" : "#444"} /> AI</button>
                  <button onClick={() => { setShowPriceBook(!showPriceBook); setShowAI(false); }} style={{ ...S.btn(showPriceBook ? "navy" : "ghost"), fontSize: 12, padding: "6px 12px", flexShrink: 0 }}>Price Book</button>
                  <button onClick={() => (coMode ? coSetItems(xs => [...xs, { ...blankItem }]) : addItem())} aria-label={coMode ? "Add change order line" : "Add line item"} style={{ ...S.btn("primary"), padding: "6px 10px", flexShrink: 0 }}><Icon name="plus" size={16} color="#fff" /></button>
                </>}
              </div>
            </div>

            {coMode && (
              <div style={{ background: "#fff4ec", border: `1.5px solid ${ORANGE}`, borderRadius: 10, padding: "9px 12px", marginBottom: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "#1a1a1a" }}>Building change order {coMode.seq}{coMode.status === "sent" ? " · already sent" : ""}</div>
                <div style={{ fontSize: 12, color: "#555", marginTop: 2, lineHeight: 1.4 }}>
                  Lines added here go to the customer for approval, then join the invoice.
                  {(() => { const n = form.items.filter(it => it.name || it.desc || it.price).length; return n ? ` Invoice lines (${n}) are hidden for now.` : ""; })()}
                </div>
              </div>
            )}
            {/* Pinned to the bottom while building, so the total and Review &
                send stay in reach however long the list gets. Portaled: the
                form's tab carousel uses a transform, which would otherwise
                make position:fixed relative to it. Hidden while a sheet, the
                line editor or the AI chat is in front. */}
            {coMode && !coSheet && coEditing === null && !showPriceBook && !showAI && createPortal(
              <div role="region" aria-label="Change order actions" style={{ position: "fixed", left: "50%", transform: "translateX(-50%)", bottom: NAV_CLEARANCE, width: "100%", maxWidth: 480, zIndex: 1250, background: "#fff", borderTop: "1px solid #e3e7f0", boxShadow: "0 -4px 16px rgba(10,22,40,0.10)", padding: "10px 16px 10px", display: "flex", alignItems: "center", gap: 10, boxSizing: "border-box", fontFamily: "'Barlow', sans-serif" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 11, color: ORANGE, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>Change order {coMode.seq}</div>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#1a1a1a", lineHeight: 1.1 }}>{fmt(coTotals(coMode.items.filter(coMeaningful), form.tax).total)}</div>
                  <div style={{ fontSize: 10.5, color: /^error/.test(coSaveState) ? "#c0392b" : "#999", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{coSaveState === "saving" ? "Saving draft…" : coSaveState === "saved" ? "Draft saved" : /^error/.test(coSaveState) ? coSaveState.replace(/^error: /, "Not saved: ") : "Not saved yet"}</div>
                </div>
                <button onClick={finishChangeOrder} style={{ ...S.btn("ghost"), fontSize: 13, padding: "10px 12px", flexShrink: 0 }}>Done for now</button>
                <button onClick={async () => { await coSaveNow(); setCoSheet(true); }} disabled={!coMode.items.some(coMeaningful)} style={{ ...S.btn("primary"), fontSize: 13, padding: "10px 14px", flexShrink: 0, opacity: coMode.items.some(coMeaningful) ? 1 : 0.5 }}>Review &amp; send</button>
              </div>,
              document.body
            )}

            {showAI && <div style={{ marginBottom: 12 }}><AIChatPanel msgs={aiMsgs} setMsgs={setAiMsgs} onResetChat={resetAiChat} onAddItems={handleAddFromAI} data={data} currentInvoice={coMode ? { ...form, items: coMode.items, coModeSeq: coMode.seq, coInvoiceId } : { ...form, coInvoiceId, lockedFromEstimate: lockedEst?.id || null }} onLocalAction={handleLocalAIAction} onGlobalAction={onAIAction} inputRef={aiInputRef} userLabel={`${viewerName || "unknown"} (${viewerTier || (viewerIsAdmin ? "admin" : "tech")})`} topInset={() => formHeaderRef.current?.getBoundingClientRect().bottom ?? 0} /></div>}

            {coMode && coMode.items.length === 0 && (
              <div style={{ fontSize: 13, color: "#999", padding: "8px 2px 12px" }}>No change order lines yet. Tap +, Price Book or AI.</div>
            )}
            {coMode && <div ref={coListRef}>{coMode.items.map((item, i) => (
              <LineItemRow
                key={"co" + i}
                item={item}
                i={i}
                reordering={reordering}
                dragIdx={dragIdx}
                setDragIdx={setDragIdx}
                setEditingItem={setCoEditing}
                moveItem={(from, to) => coSetItems(xs => { const ys = [...xs]; const [m] = ys.splice(from, 1); ys.splice(to, 0, m); return ys; })}
                removeItem={(idx) => coSetItems(xs => xs.filter((_, j) => j !== idx))}
                descPreview={item.desc?.replace(/\n/g, " · ") || ""}
                itemsLength={coMode.items.length}
              />
            ))}</div>}
            {coMode && <div aria-hidden="true" style={{ height: `calc(84px + ${NAV_CLEARANCE})` }} />}

            {/* An invoice from a signed estimate: lines are labelled by where they
                came from, but all of them edit freely (v1.64.0). */}
            {!coMode && lockedEst && (
              <div data-locked-note style={{ fontSize: 12, color: "#6677aa", margin: "0 2px 8px", lineHeight: 1.4 }}>
                Labels show what was on the signed estimate {lockedEst.id}. Edit, delete or add lines freely; use + Change order below when you want the customer to approve in writing.
              </div>
            )}
            {/* Item rows */}
            {!coMode && form.items.map((item, i) => {
              const descPreview = item.desc?.replace(/\n/g, " · ") || "";
              return (
                <LineItemRow
                  key={i}
                  item={item}
                  i={i}
                  kind={lineKinds?.[i]}
                  reordering={reordering}
                  dragIdx={dragIdx}
                  setDragIdx={setDragIdx}
                  setEditingItem={setEditingItem}
                  moveItem={moveItem}
                  removeItem={removeItem}
                  descPreview={descPreview}
                  itemsLength={form.items.length}
                />
              );
            })}
            {/* Change orders (migration 111): extra work the customer approves
                mid-job, right under the invoice's own lines (v1.57.1). Hidden,
                not unmounted, while one is being built: the orange banner
                above takes its place. */}
            {isAdmin && !lockedView && coInvoiceId && (
              <div ref={coCardRef} style={{ display: coMode ? "none" : "block", marginBottom: 12 }}>
                <ChangeOrdersCard
                  invoiceId={coInvoiceId}
                  onEstimate={isEstimate}
                  linkedIds={linkedIds}
                  taxPct={form.tax}
                  clientPhone={selectedClient?.mobile || selectedClient?.phone || effectiveClientInfo?.phone || ""}
                  clientEmail={selectedClient?.email || effectiveClientInfo?.email || ""}
                  loadedUpdatedAt={loadedUpdatedAtRef.current}
                  onBuild={startChangeOrder}
                  building={!!coMode}
                  onApprovedLines={isEstimate ? undefined : (lines) => setForm(f => ({ ...f, items: mergeChangeOrderLines(f.items, lines) }))}
                  onDeleted={removeChangeOrderLines}
                />
              </div>
            )}
          </div>

          {/* Tax & Discount */}
          <div style={{ padding: "4px 16px 0", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div style={{ minWidth: 0 }}>
              {/* Match the height of the Discount label+toggle row so inputs
                  line up across columns. */}
              <div style={{ display: "flex", alignItems: "center", height: 24, marginBottom: 4 }}>
                <label style={S.label}>Tax %</label>
              </div>
              <input type="number" style={S.input} value={form.tax} onChange={e => setField("tax", parseFloat(e.target.value) || 0)} onFocus={selectOnFocus} step={0.001} />
              {/* GE half tax: offered when the client is set up for it, or
                  the invoice already uses it. Off puts the standard rate back. */}
              {(isGeHalfTax(form) || clients.find(c => (form.client_id && c.id === form.client_id) || (!form.client_id && c.name === form.client))?.geHalfTax) && (
                <div onClick={() => setField("tax", isGeHalfTax(form) ? TAX_RATE : GE_HALF_RATE)} style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, cursor: "pointer", userSelect: "none" }}>
                  <div style={{ width: 36, height: 20, borderRadius: 10, background: isGeHalfTax(form) ? ORANGE : "#dde2ee", position: "relative", transition: "background 0.2s", flexShrink: 0 }}>
                    <div style={{ position: "absolute", top: 2, left: isGeHalfTax(form) ? 18 : 2, width: 16, height: 16, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,0.2)", transition: "left 0.2s" }} />
                  </div>
                  <span style={{ fontSize: 12, color: "#444", fontWeight: 600 }}>GE half tax (0.5%)</span>
                </div>
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", height: 24, marginBottom: 4 }}>
                <label style={S.label}>Discount</label>
                <div style={{ display: "flex", background: "#f0f2f8", borderRadius: 6, padding: 2, gap: 2 }}>
                  {["%", "$"].map(type => (
                    <button key={type} onClick={() => setField("discountType", type)} style={{ padding: "3px 10px", borderRadius: 4, border: "none", background: (form.discountType || "$") === type ? "#fff" : "transparent", fontWeight: 700, fontSize: 12, cursor: "pointer", color: (form.discountType || "$") === type ? NAVY : "#aaa", boxShadow: (form.discountType || "$") === type ? "0 1px 3px rgba(0,0,0,0.1)" : "none" }}>{type}</button>
                  ))}
                </div>
              </div>
              <input type="number" style={S.input} value={form.discount} onChange={e => setField("discount", parseFloat(e.target.value) || 0)} onFocus={selectOnFocus} min={0} />
            </div>
          </div>

          {/* Notes — customer-facing. Rendered on the invoice, the PDF and the
              public /v/<token> viewer. Relabelled so it can't be confused with
              the internal box directly below it. */}
          <div style={{ padding: "12px 16px 0" }}>
            <label style={S.label}>Customer Notes</label>
            <textarea style={{ ...S.input, height: 72, resize: "none" }} value={form.notes} onChange={e => setField("notes", e.target.value)} placeholder="Job notes, payment instructions… (the customer sees this)" />
          </div>

          {/* Internal notes — staff only, never leaves the app. On AI-captured
              leads this arrives pre-filled with what the caller told Lisa.
              /api/public-invoice allowlists the columns it returns, so
              internal_notes is not sent to the customer viewer. */}
          <div style={{ padding: "12px 16px 0" }}>
            <label style={{ ...S.label, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              Internal Notes
              <span style={{ fontSize: 9, fontWeight: 800, letterSpacing: 0.6, color: "#8a6d1f", background: "#fff8e6", border: "1px solid #f0dfae", borderRadius: 3, padding: "1px 5px" }}>
                STAFF ONLY
              </span>
              {form.source === "ai_lead" && (
                <span style={{ fontSize: 9, fontWeight: 800, letterSpacing: 0.6, color: "#1f6b4a", background: "#eaf7f0", border: "1px solid #b9e3cd", borderRadius: 3, padding: "1px 5px" }}>
                  FROM LISA
                </span>
              )}
            </label>
            <textarea
              style={{ ...S.input, height: 132, resize: "vertical", lineHeight: 1.5 }}
              value={form.internalNotes || ""}
              onChange={e => setField("internalNotes", e.target.value)}
              placeholder="Call details, gate code, dog in the yard, account history… Never shown to the customer."
            />
            {/* Lisa's calls about this job, playable here. Renders nothing
                when there are none; admins only (migration 067). */}
            {isAdmin && <CallRecordings docId={form.id} convertedToId={form.convertedToId} />}
          </div>

          {/* Schedule & Reminders */}
          <div style={{ padding: "12px 16px 0" }}>
            <label style={S.label}>Schedule &amp; Reminders</label>
            <div style={{ background: "#fff", borderRadius: 10, overflow: "hidden", boxShadow: "0 1px 4px rgba(0,0,0,0.06)" }}>
              <div style={{ padding: "12px 14px", borderBottom: "1px solid #f0f2f8", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Icon name="calendar" size={16} color={scheduledVisits.length ? ORANGE : "#ccc"} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, color: "#333" }}>Schedule Job</div>
                    {scheduledVisits.length === 0 && <div style={{ fontSize: 12, color: "#aaa", marginTop: 1 }}>Not scheduled</div>}
                    {/* Every visit, each one a link into the calendar on its
                        own day. This used to read form.gcalDate, which the
                        database fills in from the visits only after the write
                        lands — so the card sat blank until a reload. */}
                    {scheduledVisits.map((v, i) => (
                      <div
                        key={v.id || i}
                        onClick={() => onOpenCalendar?.(v.start.slice(0, 10))}
                        style={{ marginTop: 3, cursor: onOpenCalendar ? "pointer" : "default" }}
                      >
                        <div style={{ fontSize: 12, color: ORANGE, fontWeight: 600 }}>
                          {scheduledVisits.length > 1 && <span style={{ color: "#8899bb" }}>{i + 1}. </span>}
                          {fmtDate(v.start.slice(0, 10))} {v.start.slice(11, 16)}
                          {onOpenCalendar && <span style={{ color: "#8899bb", fontWeight: 400 }}> ›</span>}
                        </div>
                        {/* A visit booked while Google was disconnected has no
                            event. Nothing server-side will create it later —
                            push_invoice_to_calendar skips any invoice that
                            already has an event id — so say so rather than
                            leave it quietly missing from the calendar. */}
                        {v.id !== "legacy" && (!v.eventId || v.pending) && (
                          <div style={{ fontSize: 10, color: "#cc7722", marginTop: 1 }}>
                            {gcalAuthed && GCal.isConfigured()
                              ? "Syncing to Google Calendar…"
                              : "Waiting on Google Calendar — connect it and this will sync"}
                          </div>
                        )}
                        {String(v.label || "").trim() && (
                          <div style={{ fontSize: 11, color: "#777", whiteSpace: "pre-wrap", marginTop: 1 }}>{String(v.label).trim()}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                <button onClick={() => setShowScheduleJob(true)} style={{ ...S.btn(scheduledVisits.length ? "primary" : "ghost"), fontSize: 12, padding: "6px 12px" }}>{scheduledVisits.length ? "Edit" : "Set Date"}</button>
              </div>
              <div style={{ padding: "12px 14px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Icon name="bell" size={16} color={form.followUpDate ? "#2980b9" : "#ccc"} />
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 500, color: "#333" }}>Follow-Up Reminder</div>
                    {form.followUpDate && <div style={{ fontSize: 12, color: "#2980b9", marginTop: 1 }}>{fmtDate(form.followUpDate)}</div>}
                  </div>
                </div>
                <button onClick={() => setShowFollowUp(true)} style={{ ...S.btn(form.followUpDate ? "navy" : "ghost"), fontSize: 12, padding: "6px 12px" }}>{form.followUpDate ? "Edit" : "Remind"}</button>
              </div>
            </div>
          </div>

          {/* Status */}
          <div style={{ padding: "12px 16px 0" }}>
            <label style={S.label}>Status</label>
            <div style={{ display: "flex", gap: 8 }}>
              {(form.type === "estimate" ? [["draft", "Draft"], ["sent", "Sent"], ["approved", "Approved"]] : [["outstanding", "Outstanding"], ["net30", "Net 30"], ["paid", "Paid"]]).map(([s, label]) => (
                <button key={s} onClick={() => {
                  // Selecting Net 30 also bumps the due date to invoice date + 30 days.
                  // We only auto-set when transitioning INTO net30 so users who tweaked
                  // the due date manually after selecting net30 don't get clobbered.
                  if (s !== "net30" && form.status === "net30" && dueFollows(form)) {
                    setForm(f => ({ ...f, status: s, dueDate: dueFor(dueBase(f), s) }));
                    return;
                  }
                  if (s === "net30" && form.status !== "net30") {
                    const base = dueBase(form) ? new Date(dueBase(form) + "T00:00:00") : new Date();
                    if (!isNaN(base)) {
                      base.setDate(base.getDate() + 30);
                      const yyyy = base.getFullYear();
                      const mm = String(base.getMonth() + 1).padStart(2, "0");
                      const dd = String(base.getDate()).padStart(2, "0");
                      setForm(f => ({ ...f, status: "net30", dueDate: `${yyyy}-${mm}-${dd}` }));
                      return;
                    }
                  }
                  setField("status", s);
                }} style={{ ...S.btn((form.type === "estimate" && s === "sent" && estimateDisplay(form).label === "Sent") || (form.status === s && !(form.type === "estimate" && s === "draft" && estimateDisplay(form).label === "Sent")) ? "primary" : "ghost"), flex: 1, fontSize: 13 }}>{label}</button>
              ))}
            </div>
          </div>

          {/* Totals */}
          <div style={{ margin: "16px 16px 0", background: "#fff", borderRadius: 12, padding: 16, boxShadow: "0 1px 6px rgba(0,0,0,0.07)" }}>
            {[["Subtotal", fmt(t.sub)], ...(t.disc > 0 ? [[form.discountType === "%" ? `Discount (${form.discount}%)` : "Discount", "−" + fmt(t.disc)]] : []), ["GET (" + form.tax + "%)", fmt(t.taxAmt)]].map(([label, val]) => (
              <div key={label} style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, fontSize: 14, color: "#666" }}><span>{label}</span><span>{val}</span></div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", borderTop: "2px solid #eee", paddingTop: 10, marginTop: 4 }}>
              <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18 }}>Total</span>
              <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 22, color: ORANGE }}>{fmt(t.total)}</span>
            </div>
            {((form.payments || []).length > 0 || lateFeeInfo.fee > 0 || lateFeeWouldApply) && (
              <div>
                {(form.payments || []).length > 0 && (
                  <div style={{ marginTop: 10, borderTop: "1px solid #eee", paddingTop: 8 }}>
                    {form.payments.map((p, i) => {
                      const mc = methodStyle(p.method).color;
                      // PayPal payments are real captured transactions — lock them
                      // from edit/delete. Everything else is tappable to edit.
                      const isPayPal = !!p.paypal_capture_id;
                      return (
                        <div
                          key={p.id || i}
                          onClick={() => { if (!isPayPal && !viewerIsApprentice) setEditingPayment(p); }}
                          style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, cursor: isPayPal ? "default" : "pointer" }}>
                          <div style={{ width: 6, height: 6, borderRadius: "50%", background: mc, flexShrink: 0 }} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ fontSize: 13, fontWeight: 600, color: mc }}>{canonicalMethod(p.method)}</span>
                            <span style={{ fontSize: 12, color: "#aaa", marginLeft: 6 }}>{fmtDate(p.date)}</span>
                            {isPayPal && <span style={{ fontSize: 10, fontWeight: 700, color: "#0070ba", background: "#e6f0fa", borderRadius: 4, padding: "1px 5px", marginLeft: 6, textTransform: "uppercase", letterSpacing: 0.3 }}>PayPal</span>}
                            {p.note && <div style={{ fontSize: 11, color: "#999", marginTop: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.note}</div>}
                          </div>
                          <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, color: mc, flexShrink: 0 }}>−{fmt(p.amount)}</span>
                          {!isPayPal && <Icon name="pen" size={16} color="#666" />}
                        </div>
                      );
                    })}
                  </div>
                )}
                {/* Late fee row — visible on the Edit tab so Jake sees the running */}
                {/* total he actually charges. The "Waive" link drops the fee; he */}
                {/* must hit Done to persist (lateFeeWaived saves with the invoice). */}
                {lateFeeInfo.fee > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "4px 0", marginTop: 8 }}>
                    <div style={{ fontSize: 13, color: ORANGE, fontWeight: 600 }}>
                      Late fee ({lateFeeInfo.months}× {lateFeeInfo.rate}%)
                      <span
                        onClick={() => setForm(f => ({ ...f, lateFeeWaived: true }))}
                        style={{ marginLeft: 10, fontSize: 11, color: "#888", textDecoration: "underline", cursor: "pointer" }}>
                        Waive
                      </span>
                      <span style={{ marginLeft: 6, fontSize: 11, color: "#bbb" }}>(tap Done to save)</span>
                    </div>
                    <div style={{ fontSize: 13, color: ORANGE, fontWeight: 600 }}>
                      +${lateFeeInfo.fee.toFixed(2)}
                    </div>
                  </div>
                )}
                {/* Waiver is active and a fee would otherwise apply — show it muted */}
                {/* so the waiver is visible, with an Undo to restore the fee. */}
                {lateFeeWouldApply && (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "4px 0", marginTop: 8 }}>
                    <div style={{ fontSize: 13, color: "#999", fontStyle: "italic" }}>
                      Late fee: waived
                      <span
                        onClick={() => setForm(f => ({ ...f, lateFeeWaived: false }))}
                        style={{ marginLeft: 10, fontSize: 11, color: "#888", textDecoration: "underline", cursor: "pointer", fontStyle: "normal" }}>
                        Undo
                      </span>
                      <span style={{ marginLeft: 6, fontSize: 11, color: "#bbb" }}>(tap Done to save)</span>
                    </div>
                  </div>
                )}
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, borderTop: "2px solid #eee", paddingTop: 8 }}>
                  <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16 }}>Balance Due</span>
                  <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: netBalance < -0.01 ? "#cc4444" : netBalance <= 0.01 ? "#27ae60" : ORANGE }}>{fmt(lateFeeInfo.fee > 0 ? balanceWithFee : Math.max(0, t.balance))}</span>
                </div>
                {netBalance < -0.01 && <div style={{ fontSize: 11, color: "#cc4444", textAlign: "right", marginTop: 2 }}>⚠ Overpaid by {fmt(Math.abs(netBalance))}</div>}
              </div>
            )}
          </div>

          {/* Signature Section (estimates only) */}
          {isEstimate && !viewerIsApprentice && (
            <div style={{ padding: "12px 16px 0" }}>
              <label style={S.label}>Client Signature</label>
              {form.signatureData ? (
                <div style={{ background: "#fff", borderRadius: 10, padding: 14, boxShadow: "0 1px 4px rgba(0,0,0,0.06)" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={S.pill("#27ae60")}>✓ Approved</span>
                      {form.signedAt && <span style={{ fontSize: 11, color: "#aaa" }}>{new Date(form.signedAt).toLocaleDateString()}</span>}
                    </div>
                    <button onClick={() => { if (confirm("Void this signature? This cannot be undone.")) { setField("signatureData", null); setField("signedAt", null); setField("status", form.type === "estimate" ? "sent" : "outstanding"); }}} style={{ background: "none", border: "1px solid #e74c3c", color: "#e74c3c", borderRadius: 6, padding: "4px 10px", fontSize: 11, cursor: "pointer", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 0.5 }}>Void</button>
                  </div>
                  <img src={form.signatureData} style={{ maxWidth: "100%", border: "1px solid #eee", borderRadius: 6, background: "#fafafa" }} alt="Signature" />
                </div>
              ) : (
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={() => setShowSignature(true)} style={{ ...S.btn("navy"), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                    <Icon name="pen" size={15} color="#fff" /> Get Signature
                  </button>
                  <button onClick={handleSendEstimate} style={{ ...S.btn("ghost"), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                    <Icon name="mail" size={15} color="#444" /> Send for Sig
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Actions */}
          <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            {canUndo && (
            <div style={{ padding: "16px 16px 0", display: "flex", justifyContent: "center" }}>
              <button onClick={() => setUndoConfirm(true)} style={{ ...S.btn("ghost"), fontSize: 12, padding: "6px 14px", border: "1px solid #dde2ee" }}>Undo</button>
            </div>
          )}
          <button onClick={handleSave} style={{ ...S.btn("primary"), fontSize: 16, padding: 14 }}>{isEstimate ? "Done — Save Estimate" : "Done — Save Invoice"}</button>
            <div style={{ display: "flex", gap: 10 }}>
              {!viewerIsApprentice && <button onClick={() => setShowPayment(true)} style={{ ...S.btn("green"), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}><Icon name="payment" size={16} color="#fff" /> {isEstimate ? "Down Payment" : "Record Payment"}</button>}
              <button onClick={isEstimate ? handleSendEstimate : handleEmail} style={{ ...S.btn("navy"), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}><Icon name="mail" size={16} color="#fff" /> {emailStatus || "Send Email"}</button>
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button onClick={handlePrint} style={{ ...S.btn("ghost"), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}><Icon name="print" size={16} color="#444" /> Print / PDF</button>
              {invoice && linkedDoc && (
                <button onClick={linkedDoc.unfinished && onConvert ? () => handleConvert({ finishing: true }) : handleOpenLinked} style={{ ...S.btn("ghost"), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                  <Icon name="swap" size={16} color={ORANGE} /> {isEstimate ? "→ " : "← "}{linkedDoc.id}
                </button>
              )}
              {invoice && !linkedDoc && onConvert && (
                <button onClick={() => handleConvert()} style={{ ...S.btn("ghost"), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
                  <Icon name="swap" size={16} color="#444" /> {isEstimate ? "→ Invoice" : "→ Estimate"}
                </button>
              )}
            </div>
            {/* TODO PayPal integration — add a "Send via PayPal" button here */}
          </div>
        </div>

      </div>
      <div style={{ width: viewportW || `${100 / TABS.length}%`, flexShrink: 0, maxHeight: (tabIdx === 1 || dragX !== 0 || animating) ? "none" : 0, overflow: (tabIdx === 1 || dragX !== 0 || animating) ? "visible" : "hidden" }}>
        {!viewerIsAdmin && (invoice || autoSavedId) && (
          <JobContactActions
            name={effectiveClientInfo?.name || form.client || ""}
            phone={selectedClient?.mobile || selectedClient?.phone || effectiveClientInfo?.phone || ""}
            jobAddress={form.jobAddress || null}
            fallbackAddress={effectiveClientInfo?.address1 ? { line1: effectiveClientInfo.address1, line2: effectiveClientInfo.address2 || "", line3: effectiveClientInfo.address3 || "" } : null}
            techName={viewerName}
            invoiceId={form.id || autoSavedId}
          />
        )}
        <PDFPreview form={isEstimate ? { ...form, sentAt: estSentAt } : form} clients={clients} photos={invoicePhotos} changeOrders={isEstimate ? jobCoList : null} coJobId={coInvoiceId} showPendingCo />
      </div>
      <div style={{ width: viewportW || `${100 / TABS.length}%`, flexShrink: 0, maxHeight: (tabIdx === 2 || dragX !== 0 || animating) ? "none" : 0, overflow: (tabIdx === 2 || dragX !== 0 || animating) ? "visible" : "hidden" }}>
        <div style={{ padding: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20, gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 1, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>Activity Log</span>
              <button
                onClick={refreshEvents}
                aria-label="Refresh"
                style={{ background: "#fff", border: "1px solid #e8ecf4", borderRadius: 999, width: 28, height: 28, padding: 0, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
              >
                <span style={{ display: "inline-flex", animation: refreshingEvents ? "spin 0.7s linear infinite" : "none" }}>
                  <Icon name="history" size={14} color="#6677aa" />
                </span>
              </button>
            </div>
            {!lockedView && !viewerIsApprentice && <button onClick={() => setShowPayment(true)} style={{ ...S.btn("green"), fontSize: 12, padding: "7px 14px", display: "flex", alignItems: "center", gap: 6 }}><Icon name="payment" size={14} color="#fff" /> {isEstimate ? "Down Payment" : "Record Payment"}</button>}
          </div>
          <div style={{ position: "relative" }}>
            {historyEvents.length > 1 && <div style={{ position: "absolute", left: 17, top: 18, bottom: 18, width: 2, background: "#e8ecf4" }} />}
            {historyEvents.map((ev, i) => {
              const palette = ev.type === 'payment' ? { bg: '#e8f8ef', stroke: '#27ae60', icon: 'payment' }
                : ev.type === 'sent'    ? (ev.channel === 'sms'
                    ? { bg: '#e8f8ef', stroke: '#27ae60', icon: 'phone' }
                    : { bg: '#eaf2ff', stroke: '#2c6ed4', icon: 'mail' })
                : ev.type === 'opened'  ? { bg: '#fff1e0', stroke: '#E8622A', icon: 'eye' }
                : ev.type === 'items_edited' ? { bg: '#f3e8ff', stroke: '#8e44ad', icon: 'pencil' }
                : { bg: '#eef0fa', stroke: '#8899bb', icon: 'invoice' };
              // For sent/opened we have full timestamps; show "Apr 30, 12:42 AM".
              const fmtTime = (iso) => {
                try { return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
                catch { return fmtDate(iso); }
              };
              const dateLabel = (ev.type === 'sent' || ev.type === 'opened' || ev.type === 'items_edited') ? fmtTime(ev.date) : fmtDate(ev.date);
              return (
                <div key={i} style={{ display: "flex", gap: 14, marginBottom: 14, position: "relative" }}>
                  <div style={{ width: 36, height: 36, borderRadius: "50%", flexShrink: 0, background: palette.bg, border: `2px solid ${palette.stroke}`, display: "flex", alignItems: "center", justifyContent: "center", position: "relative", zIndex: 1 }}>
                    <Icon name={palette.icon} size={15} color={palette.stroke} />
                  </div>
                  <div style={{ flex: 1, background: "#fff", borderRadius: 10, padding: "11px 14px", boxShadow: "0 1px 4px rgba(0,0,0,0.06)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                      <div><div style={{ fontSize: 14, fontWeight: 600, color: "#1a1a1a", marginBottom: 2 }}>{ev.label}</div><div style={{ fontSize: 12, color: "#aaa" }}>{dateLabel}</div></div>
                      {ev.amount != null && <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 17, color: "#27ae60" }}>{fmt(ev.amount)}</div>}
                    </div>
                    {ev.type === 'items_edited' && (
                      <div style={{ marginTop: 8 }}>
                        <span style={{ display: "inline-block", background: "#8e44ad", color: "#fff", borderRadius: 999, padding: "2px 10px", fontSize: 10, fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>{ev.badge}</span>
                        {ev.changes.map((c, ci) => {
                          const money = (n) => fmt(Number(n) || 0);
                          const names = { qty: "qty", price: "price", unit: "unit", discount: "discount", desc: "description" };
                          const text = c.op === 'add' ? `Added "${c.name}" (${c.qty} x ${money(c.price)})`
                            : c.op === 'delete' ? `Deleted "${c.name}" (${c.qty} x ${money(c.price)})`
                            : `Changed "${c.name}": ` + Object.entries(c.delta || {}).map(([k, [from, to]]) => k === 'desc' ? 'description edited' : `${names[k] || k} ${k === 'price' ? money(from) : from} to ${k === 'price' ? money(to) : to}`).join(", ");
                          return <div key={ci} style={{ fontSize: 12, color: "#5b2d78", background: "#f8f1ff", borderRadius: 6, padding: "4px 8px", marginTop: 5 }}>{text}</div>;
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {(form.payments || []).length > 0 && (
            <div style={{ background: "#fff", borderRadius: 12, padding: "14px 16px", marginTop: 8, boxShadow: "0 1px 6px rgba(0,0,0,0.07)" }} data-marker="history-totals">
              {[[isEstimate ? "Estimate Total" : "Invoice Total", fmt(t.total), "#222"], [isEstimate ? "Down Payment" : "Total Paid", fmt(t.paid), "#27ae60"], [isEstimate ? "Remaining" : "Balance Due", fmt(Math.max(0, t.balance)), t.balance <= 0 ? "#27ae60" : ORANGE]].map(([label, val, color]) => (
                <div key={label} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #f4f6fa" }}>
                  <span style={{ fontSize: 13, color: "#777" }}>{label}</span>
                  <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 15, color }}>{val}</span>
                </div>
              ))}
            </div>
          )}

          {/* Version snapshots */}
          {(form.id || autoSavedId) && (
            <div style={{ marginTop: 24 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 1, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>Saved Versions</span>
                <button
                  onClick={() => saveSnapshot()}
                  disabled={savingSnapshot}
                  style={{ ...S.btn("ghost"), fontSize: 12, padding: "6px 12px", border: "1px solid #dde2ee", opacity: savingSnapshot ? 0.6 : 1 }}
                >{savingSnapshot ? "Saving…" : "Save snapshot"}</button>
              </div>
              {versions.length === 0 && linkedVersions.length === 0 && (
                <div style={{ background: "#fff", borderRadius: 10, padding: "14px 16px", boxShadow: "0 1px 4px rgba(0,0,0,0.06)", fontSize: 13, color: "#aaa" }}>
                  No snapshots yet. Versions are saved each time you send or save.
                </div>
              )}
              {[...versions, ...linkedVersions].sort((a, b) => String(b.sent_at || b.created_at || '').localeCompare(String(a.sent_at || a.created_at || ''))).map((v) => {
                const snap = v.snapshot || {};
                const snapTotals = calcTotals(snap);
                const fmtTs = (ts) => { try { return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch { return ts; } };
                const itemCount = (snap.items || []).length;
                return (
                  <div key={v.id} style={{ background: "#fff", borderRadius: 10, padding: "12px 14px", marginBottom: 10, boxShadow: "0 1px 4px rgba(0,0,0,0.06)", ...(isBlue(v.event_type) ? { borderLeft: "4px solid #2980b9", background: "#f3f8fd" } : {}) }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: isBlue(v.event_type) ? "#2980b9" : "#1a1a1a" }}>
                          {v._doc ? `${v._doc} ` : ""}v{v.version_number} — {EVENT_LABELS[v.event_type] || v.note || "Snapshot"}
                        </div>
                        {v.event_type && <div style={{ fontSize: 11, fontWeight: 600, color: v.event_type === "email_sent" || v.event_type === "sms_sent" ? "#2980b9" : "#777", marginTop: 2 }}>
                          {v.triggered_by_name ? `By ${v.triggered_by_name}` : "By unknown user"}{v.triggered_by_tier ? ` (${TIER_LABELS[v.triggered_by_tier] || v.triggered_by_tier})` : ""}
                        </div>}
                        <div style={{ fontSize: 12, color: "#aaa", marginTop: 2 }}>{fmtTs(v.sent_at || v.created_at)}</div>
                        <div style={{ fontSize: 12, color: "#777", marginTop: 4 }}>
                          {itemCount} line item{itemCount !== 1 ? "s" : ""} · Total {fmt(snapTotals.total)}
                        </div>
                        {v.sent_to && <div style={{ fontSize: 11, color: "#aaa", marginTop: 2 }}>Sent to {v.sent_to}</div>}
                      </div>
                      {!lockedView && <button
                        onClick={() => {
                          if (v._doc) {
                            // A version of the job's other document: take its
                            // shared parts (items, notes, tax, discount) only;
                            // this document keeps its own number and type.
                            if (!confirm(`Restore line items and notes from ${v._doc} v${v.version_number}? Your current edits will be replaced.`)) return;
                            setForm(f => ({ ...f, ...sharedPatch(snap) }));
                            goToTab("edit");
                            return;
                          }
                          if (!confirm(`Restore v${v.version_number}? Your current edits will be replaced.`)) return;
                          setForm({ discountType: "$", ...snap });
                          goToTab("edit");
                        }}
                        style={{ ...S.btn("ghost"), fontSize: 12, padding: "6px 12px", border: "1px solid #dde2ee", flexShrink: 0 }}
                      >Restore</button>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <div style={{ width: viewportW || `${100 / TABS.length}%`, flexShrink: 0, maxHeight: (tabIdx === 3 || dragX !== 0 || animating) ? "none" : 0, overflow: (tabIdx === 3 || dragX !== 0 || animating) ? "visible" : "hidden" }}>
        <div style={{ padding: 16 }}>
          <JobPhotos invoiceId={form.id || autoSavedId} linkedIds={linkedIds} />
        </div>
      </div>
      {TABS.some(t => t.id === "messages") && (
        <div style={{ width: viewportW || `${100 / TABS.length}%`, flexShrink: 0, maxHeight: (tabIdx === 4 || dragX !== 0 || animating) ? "none" : 0, overflow: (tabIdx === 4 || dragX !== 0 || animating) ? "visible" : "hidden" }}>
          <div style={{ padding: 16 }}>
            {tabIdx === 4 && (selectedClient?.id
              ? <ClientThread client={selectedClient} canReply={isAdmin} />
              : <div style={{ color: "#8899bb", fontSize: 13, textAlign: "center", padding: 24 }}>Pick a saved client to see their text messages.</div>)}
          </div>
        </div>
      )}
      </div>
      </div>
    </div>

    {/* Full-screen client-edit overlay — slides in from the right like a native page */}
    {editingClient && clientDraft && (
      <div style={{ position: "fixed", top: 0, bottom: 0, left: "50%", width: "100%", maxWidth: 480, zIndex: 600, background: LIGHT, overflowY: "auto", transform: clientEditVisible ? "translateX(-50%)" : "translateX(calc(-50% + 100vw))", transition: `transform ${SLIDE_MS}ms cubic-bezier(0.25, 0.46, 0.45, 0.94)` }}>
        <div style={{ background: NAVY, padding: "12px 16px", display: "flex", alignItems: "center", gap: 12, position: "sticky", top: 0, zIndex: 1 }}>
          <button
            type="button"
            onClick={closeClientEdit}
            style={{ background: "none", border: "none", cursor: "pointer", padding: 4 }}
          ><Icon name="back" size={22} color="#fff" /></button>
          <span style={{ color: "#fff", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20 }}>
            {selectedClient?.id ? "Edit Client" : "New Client"}
          </span>
        </div>
        <div style={{ padding: 16, paddingBottom: `calc(40px + ${NAV_CLEARANCE})` }}>
          <ClientEditFields value={clientDraft} onChange={setClientDraft} isAdmin={isAdmin} />
          <button
            type="button"
            disabled={savingClient}
            onClick={async () => {
              const grandfathered = selectedClient?.id && clientDraft.name?.trim();
              if (!clientDraft.firstName?.trim() && !grandfathered) {
                alert("First name is required");
                return;
              }
              const cleaned = normalizeClientDraft({ ...clientDraft, name: clientDraft.name || form.client || "" });
              setSavingClient(true);
              try {
                let saved = cleaned;
                if (selectedClient?.id) {
                  await onUpdateClient?.({ ...cleaned, id: selectedClient.id });
                  saved = { ...cleaned, id: selectedClient.id };
                } else if (cleaned.name && onCreateClient) {
                  const created = await onCreateClient(cleaned);
                  if (created?.id) saved = { ...cleaned, id: created.id };
                }
                const addrs = saved.addresses || [];
                const stillThere = form.jobAddressId && addrs.find(a => a.id === form.jobAddressId);
                const pickedJob = stillThere || addrs[0] || null;
                setForm(f => ({
                  ...f,
                  client: saved.name || f.client,
                  client_id: saved.id || f.client_id,
                  jobAddressId: pickedJob?.id || null,
                  jobAddress: pickedJob || null,
                  billingAddress: saved.billingAddress || null,
                  // GE half tax switched in this edit: carry it to this
                  // document. An untouched flag leaves the rate alone.
                  ...(!!saved.geHalfTax !== !!selectedClient?.geHalfTax
                    ? (saved.geHalfTax ? { tax: GE_HALF_RATE } : isGeHalfTax(f) ? { tax: TAX_RATE } : {})
                    : {}),
                  clientInfo: {
                    name: saved.name || f.clientInfo?.name || "",
                    email: saved.email || "",
                    phone: saved.phone || "",
                    address1: pickedJob?.line1 || "",
                    address2: pickedJob?.line2 || "",
                    address3: pickedJob?.line3 || "",
                  },
                }));
                closeClientEdit();
              } catch (e) {
                console.error('Failed to save client profile:', e);
                alert('Could not save client. Please try again.');
              } finally {
                setSavingClient(false);
              }
            }}
            style={{ ...S.btn("primary"), width: "100%", marginTop: 12, fontSize: 16, padding: 14, opacity: savingClient ? 0.7 : 1 }}
          >{savingClient ? "Saving…" : "Save Client"}</button>
        </div>
      </div>
    )}
    </>
  );
}

// Quick-actions sheet shown when the user long-presses an invoice or
// estimate card on the list. Mirrors Invoice Simple's iOS action sheet.
// Buttons differ by document type:
//   invoice:  Delete · Share · Send · Print · Get link · Mark paid/unpaid · Duplicate
//   estimate: Delete · Share · Send · Print · Get link · Convert to invoice · Duplicate
// Stays a controlled component so the parent owns dismissal and can
// chain follow-up UI (e.g. opening the form after Duplicate).
function InvoiceQuickActionsMenu({ inv, onClose, canDelete, onDelete, onShare, onSend, onPrint, onGetLink, onTogglePaid, onConvert, onDuplicate, onToggleDeclined }) {
  if (!inv) return null;
  const isEstimate = inv.type === 'estimate';
  const isPaid = inv.status === 'paid';
  const declined = isEstimate && estimateDeclined(inv);
  // A converted estimate is sold work, so it cannot be turned down.
  const canDecline = isEstimate && !inv.convertedToId;
  // Each action wraps onClose so the sheet dismisses immediately on tap,
  // even if the underlying action does async work.
  const wrap = (fn) => () => { onClose?.(); setTimeout(() => fn?.(), 0); };
  const itemBase = {
    width: '100%',
    background: '#fff',
    border: 'none',
    borderTop: '0.5px solid #e8ecf4',
    padding: '16px 18px',
    fontSize: 17,
    fontFamily: "'Barlow', sans-serif",
    fontWeight: 600,
    color: NAVY,
    textAlign: 'center',
    cursor: 'pointer',
    WebkitTapHighlightColor: 'rgba(0,0,0,0.06)',
  };
  const sheet = {
    background: '#fff',
    borderRadius: 14,
    overflow: 'hidden',
    width: 'min(360px, calc(100vw - 32px))',
    boxShadow: '0 24px 60px rgba(10,22,40,0.35)',
  };
  const heading = { ...itemBase, borderTop: 'none', color: '#888', fontSize: 13, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', padding: '14px 18px 10px', cursor: 'default' };
  const cancelBtn = { ...itemBase, marginTop: 10, borderTop: 'none', borderRadius: 14, fontWeight: 700 };
  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(10,22,40,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: 16 }}
    >
      <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto' }}>
        <div style={sheet}>
          <div style={heading}>{inv.id}</div>
          {canDelete && <button onClick={wrap(onDelete)} style={{ ...itemBase, color: '#cc4444', fontWeight: 700 }}>Delete</button>}
          <button onClick={wrap(onShare)}    style={itemBase}>Share</button>
          <button onClick={wrap(onSend)}     style={itemBase}>Send</button>
          <button onClick={wrap(onPrint)}    style={itemBase}>Print</button>
          <button onClick={wrap(onGetLink)}  style={itemBase}>Get link</button>
          {isEstimate
            ? <button onClick={wrap(onConvert)} style={itemBase}>Convert to invoice</button>
            : <button onClick={wrap(onTogglePaid)} style={itemBase}>{isPaid ? 'Mark unpaid' : 'Mark paid'}</button>}
          {canDecline && (
            <button onClick={wrap(onToggleDeclined)} style={itemBase}>
              {declined ? 'Put back in play' : 'Customer declined'}
            </button>
          )}
          <button onClick={wrap(onDuplicate)} style={itemBase}>Duplicate</button>
        </div>
        <button onClick={onClose} style={{ ...sheet, ...cancelBtn }}>Cancel</button>
      </div>
    </div>
  );
}

// Why an estimate was turned down. Presets rather than a text box because this
// gets tapped on a phone, often standing in someone's driveway. The reason is
// optional on the server, so "Skip" still records the decline.
const DECLINE_REASONS = [
  'Too expensive',
  'Went with someone else',
  'Job cancelled',
  'Never heard back',
  'Doing it themselves',
];
function DeclineReasonSheet({ inv, onClose, onPick }) {
  if (!inv) return null;
  const itemBase = {
    width: '100%', background: '#fff', border: 'none', borderTop: '0.5px solid #e8ecf4',
    padding: '16px 18px', fontSize: 17, fontFamily: "'Barlow', sans-serif", fontWeight: 600,
    color: NAVY, textAlign: 'center', cursor: 'pointer', WebkitTapHighlightColor: 'rgba(0,0,0,0.06)',
  };
  const sheet = {
    background: '#fff', borderRadius: 14, overflow: 'hidden',
    width: 'min(360px, calc(100vw - 32px))', boxShadow: '0 24px 60px rgba(10,22,40,0.35)',
  };
  const heading = { ...itemBase, borderTop: 'none', color: '#888', fontSize: 13, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', padding: '14px 18px 10px', cursor: 'default' };
  const pick = (reason) => () => { onClose?.(); setTimeout(() => onPick?.(reason), 0); };
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(10,22,40,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2100, padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', maxHeight: 'calc(100vh - 32px)', overflowY: 'auto' }}>
        <div style={sheet}>
          <div style={heading}>{inv.id} — why?</div>
          {DECLINE_REASONS.map(r => (
            <button key={r} onClick={pick(r)} style={itemBase}>{r}</button>
          ))}
          <button onClick={pick(null)} style={{ ...itemBase, color: '#888' }}>Skip, just mark it declined</button>
        </div>
        <button onClick={onClose} style={{ ...sheet, ...itemBase, marginTop: 10, borderTop: 'none', borderRadius: 14, fontWeight: 700 }}>Cancel</button>
      </div>
    </div>
  );
}

// ─── Invoice List ─────────────────────────────────────────────────────────────
// Single invoice card on the list screen. Extracted into its own component
// so we can call the useLongPress hook per-card (hooks can't be called inside
// a .map() callback). Long-press opens the quick-actions sheet; tap opens
// the invoice.
function InvoiceListCard({ inv, onSelect, onLongPress, statusLabel, pillColor, lastMethod, amountColor, displayAmt }) {
  const longPress = useLongPress(() => {
    if (onLongPress) onLongPress(inv);
  });
  return (
    <div
      onClick={() => onSelect(inv)}
      {...longPress}
      style={{ ...S.card, padding: "12px 14px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}
    >
      <div>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 2 }}>{inv.client}</div>
        <div style={{ fontSize: 12, color: "#888" }}>{inv.id} · {inv.date}</div>
      </div>
      <div style={{ textAlign: "right" }}>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 17, color: amountColor }}>{displayAmt}</div>
        <div style={{ display: "flex", gap: 4, justifyContent: "flex-end", alignItems: "center", marginTop: 2 }}>
          {lastMethod && <span style={{ fontSize: 9, fontWeight: 700, color: "#8899bb", letterSpacing: 0.5, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>{lastMethod}</span>}
          <span style={S.pill(pillColor)}>{statusLabel}</span>
        </div>
      </div>
    </div>
  );
}

// Single estimate card on the list screen. Same long-press treatment as
// invoices: hold to open the quick-actions sheet, tap to open the form.
function EstimateListCard({ inv, onSelect, onLongPress, pillLabel, pillColor, total }) {
  const longPress = useLongPress(() => {
    if (onLongPress) onLongPress(inv);
  });
  return (
    <div
      onClick={() => onSelect(inv)}
      {...longPress}
      style={{ ...S.card, padding: "12px 14px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}
    >
      <div>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 2 }}>{inv.client || "No client"}</div>
        <div style={{ fontSize: 12, color: "#888" }}>{inv.id} · {inv.date}</div>
      </div>
      <div style={{ textAlign: "right" }}>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 17, color: ORANGE }}>{fmt(total)}</div>
        <span style={S.pill(pillColor)}>{pillLabel}</span>
      </div>
    </div>
  );
}

// Never sent to the client, by the same rules as the Unsent query Jake runs
// in SQL: no 'sent' event, not paid or void, no payments, not an invoice
// that some estimate converted into, and not an estimate whose converted
// invoice was sent. `allDocs` is both types, for the conversion checks.
function unsentIdsFor(allDocs) {
  if (!db.sentIdsLoaded()) return new Set();
  const convertedInto = new Set(allDocs.map(d => d.convertedToId).filter(Boolean));
  return new Set(allDocs.filter(d =>
    !d.deletedAt
    && (d.type === "invoice" || d.type === "estimate")
    && d.status !== "paid" && d.status !== "void"
    && !db.wasSent(d.id)
    && !convertedInto.has(d.id)
    && !(d.convertedToId && db.wasSent(d.convertedToId))
    && !(d.payments || []).length
  ).map(d => d.id));
}

// Keeps a CSS scroll-snap carousel (the Invoices and Estimates list tabs)
// exactly on a column (v1.57.3). Native snapping alone is not enough on iOS
// Safari: a snap can be left unfinished when the list redraws mid-swipe, when
// the width changes, or when a smooth scroll to a tapped tab is still running,
// and the old 400ms "programmatic" window then read a half-way position as a
// swipe and jumped to the wrong tab. That is the left/right misalignment.
// Here: once scrolling stops (and no finger is down) the track is squared to
// the nearest column and the tab follows; a width change or coming back to the
// app re-pins it instantly. Returns the onScroll handler for the track.
function useSnapCarousel(trackRef, index, count, setIndex) {
  const indexRef = useRef(index);
  indexRef.current = index;
  const settleRef = useRef(null);
  const touchingRef = useRef(false);
  // A tapped tab is a firm destination: if the glide stops short (snap-stop
  // halts it at each column on the way), keep going. A finger cancels it.
  const targetRef = useRef(null);
  const hopsRef = useRef(0);
  const pin = (smooth) => {
    const el = trackRef.current;
    if (!el || !el.clientWidth) return;
    const target = el.clientWidth * indexRef.current;
    if (Math.abs(el.scrollLeft - target) < 1) return;
    if (smooth) el.scrollTo({ left: target, behavior: "smooth" });
    else el.scrollLeft = target;
  };
  const settle = () => {
    clearTimeout(settleRef.current);
    settleRef.current = setTimeout(() => {
      const el = trackRef.current;
      if (!el || !el.clientWidth) return;
      if (touchingRef.current) return settle();
      if (targetRef.current != null) {
        const goal = targetRef.current * el.clientWidth;
        if (Math.abs(el.scrollLeft - goal) < 1) { targetRef.current = null; hopsRef.current = 0; return; }
        hopsRef.current += 1;
        if (hopsRef.current > count) el.scrollLeft = goal;
        else el.scrollTo({ left: goal, behavior: "smooth" });
        return settle();
      }
      const idx = Math.max(0, Math.min(count - 1, Math.round(el.scrollLeft / el.clientWidth)));
      if (idx !== indexRef.current) { indexRef.current = idx; targetRef.current = idx; setIndex(idx); }
      const target = idx * el.clientWidth;
      if (Math.abs(el.scrollLeft - target) >= 1) el.scrollTo({ left: target, behavior: "smooth" });
    }, 160);
  };
  useLayoutEffect(() => { pin(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A tapped tab: glide there; settle() squares it if anything interrupts.
  useEffect(() => { targetRef.current = index; hopsRef.current = 0; pin(true); settle(); }, [index]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const down = () => { touchingRef.current = true; targetRef.current = null; };
    const up = () => { touchingRef.current = false; settle(); };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchend", up, { passive: true });
    el.addEventListener("touchcancel", up, { passive: true });
    let w = el.clientWidth;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      if (el.clientWidth && el.clientWidth !== w) { w = el.clientWidth; pin(false); }
    }) : null;
    ro?.observe(el);
    const back = () => { if (document.visibilityState === "visible") pin(false); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    return () => {
      el.removeEventListener("touchstart", down); el.removeEventListener("touchend", up); el.removeEventListener("touchcancel", up);
      ro?.disconnect();
      document.removeEventListener("visibilitychange", back); window.removeEventListener("pageshow", back);
      clearTimeout(settleRef.current);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return settle;
}

function InvoiceList({ isAdmin, invoices, allDocs, onNew, onSelect, onDelete, onShare, onSend, onPrint, onGetLink, onTogglePaid, onRecordPayment, onDuplicate, setSubHeader }) {
  const TABS = ["all", "outstanding", "unsent", "paid"];
  const [tab, setTab] = useState("all");
  const [search, setSearch] = useState("");
  const unsentIds = unsentIdsFor(allDocs || invoices);
  // Active invoice for the long-press quick-actions sheet. null means closed.
  const [menuInv, setMenuInv] = useState(null);
  // When set, opens the PaymentModal so the user can pick a payment method
  // for the "Mark paid" quick action instead of recording a synthetic Other payment.
  const [payInv, setPayInv] = useState(null);
  const tabIndex = TABS.indexOf(tab);
  // Native CSS scroll-snap carousel. Each column is `width: 100%` of the
  // scroll container, and the container has `scroll-snap-type: x mandatory`
  // so swipes snap exactly to the next column. No JS measurement, no manual
  // translate math — the browser handles everything correctly regardless of
  // page scroll position or sticky-header state.
  const trackRef = useRef(null);
  const onScroll = useSnapCarousel(trackRef, tabIndex, TABS.length, (i) => setTab(TABS[i]));

  const goToTab = (next) => {
    if (next === tab) return;
    setTab(next); // useEffect above will scroll to the new column
  };

  // Always sort by invoice date descending so newly inserted rows (e.g. from
  // an estimate-to-invoice convert) land in the correct chronological slot
  // regardless of how App's in-memory array was mutated. ID is the tiebreaker
  // when two invoices share a date.
  const byDateDesc = (a, b) => {
    const ad = a.date || ""; const bd = b.date || "";
    if (ad !== bd) return ad < bd ? 1 : -1;
    return (a.id || "") < (b.id || "") ? 1 : -1;
  };
  const filterFor = (key) => invoices
    .filter(inv => key === "all" ? true : key === "outstanding" ? (inv.status === "outstanding" || inv.status === "net30" || inv.status === "partial") : key === "unsent" ? unsentIds.has(inv.id) : inv.status === key)
    .filter(inv => matchesSearch(inv, search))
    .sort(byDateDesc);
  const outstanding = invoices.filter(i => i.status === "outstanding" || i.status === "net30" || i.status === "partial").reduce((s, i) => s + calcTotals(i).balance, 0);
  const paidThisYear = invoices.filter(i => i.status === "paid" && (i.year === 2026 || i.date?.startsWith("2026"))).reduce((s, i) => s + calcTotals(i).total, 0);

  // Render KPI strip + filter tabs into the App-level sticky slot. Slot is
  // keyed by tab name ("invoices") so stale pushes can't blank a new tab.
  useEffect(() => {
    setSubHeader?.("invoices",
      <>
        <div style={{ background: NAVY2, padding: "12px 16px", display: "flex", justifyContent: "space-between" }}>
          <div><div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Outstanding</div><div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20 }}>{fmt(outstanding)}</div></div>
          <div style={{ textAlign: "right" }}><div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>2026 Paid</div><div style={{ color: "#4ecb71", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20 }}>{fmt(paidThisYear)}</div></div>
        </div>
        <SearchBar value={search} onChange={setSearch} placeholder="Search invoices, clients, line items" />
        <div style={{ display: "flex", background: "#fff", borderBottom: "1px solid #eee" }}>
          {TABS.map(t => (
            <button key={t} onClick={() => goToTab(t)} style={{ flex: 1, padding: "10px 4px", background: "none", border: "none", borderBottom: tab === t ? `2px solid ${ORANGE}` : "2px solid transparent", color: tab === t ? ORANGE : "#888", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, letterSpacing: 1, textTransform: "uppercase", cursor: "pointer", transition: "border-color 0.15s, color 0.15s" }}>{t}</button>
          ))}
        </div>
      </>
    );
  }, [tab, outstanding, paidThisYear, search, setSubHeader]);

  // Render one column per tab inside a flex track, then translate the track.
  // This produces a real carousel feel: the next/previous tab visibly slides
  // in from the side as you drag, and snaps with a smooth animation on release.
  const renderColumn = (key) => {
    const list = filterFor(key);
    const yrs = [...new Set(list.map(i => i.year || new Date(i.date).getFullYear()))].sort((a, b) => b - a);
    const yrTotal = (yr) => list.filter(i => (i.year || new Date(i.date).getFullYear()) === yr).reduce((s, i) => s + calcTotals(i).total, 0);
    if (list.length === 0) {
      return (
        <div style={{ padding: "48px 24px", textAlign: "center" }}>
          <Icon name="invoice" size={48} color="#dde2ee" />
          <div style={{ fontSize: 16, fontWeight: 600, color: "#888", marginTop: 16, marginBottom: 8 }}>No {key === "all" ? "" : key + " "}invoices</div>
          <div style={{ fontSize: 13, color: "#aaa" }}>{key === "paid" ? "Paid invoices will show up here." : key === "outstanding" ? "Unpaid invoices will show up here." : key === "unsent" ? "Invoices never sent to the client show up here." : "Tap + to create your first invoice"}</div>
        </div>
      );
    }
    return yrs.map(yr => (
      <div key={yr}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 4px", marginBottom: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "#8899bb", letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>{yr}</span>
          <span style={{ fontSize: 13, fontWeight: 700, color: "#555" }}>{fmt(yrTotal(yr))}</span>
        </div>
        {list.filter(i => (i.year || new Date(i.date).getFullYear()) === yr).map(inv => {
          const t = calcTotals(inv);
          const { label: statusLabel, color: pillColor } = statusDisplay(inv);
          const lastMethod = inv.status === "paid" && (inv.payments || []).length > 0 ? inv.payments[inv.payments.length - 1].method : null;
          const amountColor = inv.status === "paid" ? "#4ecb71" : inv.status === "partial" ? "#f39c12" : ORANGE;
          // Amount owed shown on the card must include any accrued late fee,
          // otherwise the card under-reports what the customer actually owes.
          const lateFeeInfo = calcLateFee(inv, t);
          const balanceWithFee = Math.max(0, t.balance + (lateFeeInfo.fee || 0));
          const displayAmt = inv.status !== "paid" && (t.paid > 0 || lateFeeInfo.fee > 0) ? fmt(balanceWithFee) : fmt(t.total);
          return (
            <InvoiceListCard key={inv.id} inv={inv} onSelect={onSelect} onLongPress={setMenuInv} statusLabel={statusLabel} pillColor={pillColor} lastMethod={lastMethod} amountColor={amountColor} displayAmt={displayAmt} />
          );
        })}
      </div>
    ));
  };

  return (
    <div>
      <div
        ref={trackRef}
        onScroll={onScroll}
        style={{
          display: "flex",
          overflowX: "auto",
          overflowY: "hidden",
          scrollSnapType: "x mandatory",
          WebkitOverflowScrolling: "touch",
          scrollbarWidth: "none",
          minHeight: "calc(100vh - 280px)",
        }}
      >
        {TABS.map(key => (
          <div
            key={key}
            style={{
              flex: "0 0 100%",
              width: "100%",
              scrollSnapAlign: "start",
              scrollSnapStop: "always",
              padding: "12px 12px 0",
              boxSizing: "border-box",
              minHeight: "calc(100vh - 280px)",
            }}
          >
            {renderColumn(key)}
          </div>
        ))}
      </div>
      {menuInv && (
        <InvoiceQuickActionsMenu
          inv={menuInv}
          canDelete={isAdmin}
          onClose={() => setMenuInv(null)}
          onDelete={() => { if (confirm(`Move invoice ${menuInv.id} to Recently Deleted?\n\nYou have 30 days to restore it.`)) onDelete?.(menuInv.id); }}
          onShare={() => onShare?.(menuInv)}
          onSend={() => onSend?.(menuInv)}
          onPrint={() => onPrint?.(menuInv)}
          onGetLink={() => onGetLink?.(menuInv)}
          onTogglePaid={() => {
            // Mark unpaid → reuse the existing toggle which strips synthetic rows.
            // Mark paid → open the payment modal so the user can pick a method.
            if (menuInv.status === 'paid') onTogglePaid?.(menuInv);
            else setPayInv(menuInv);
          }}
          onDuplicate={() => onDuplicate?.(menuInv)}
        />
      )}
      {payInv && (
        <PaymentModal
          invoice={payInv}
          onClose={() => setPayInv(null)}
          onSave={(updated) => { onRecordPayment?.(updated); setPayInv(null); }}
        />
      )}
    </div>
  );
}

// ─── Estimates Tab ────────────────────────────────────────────────────────────
function EstimatesTab({ isAdmin, invoices, allDocs, onNew, onSelect, onDelete, onShare, onSend, onPrint, onGetLink, onConvert, onDuplicate, onToggleDeclined, setSubHeader }) {
  const TABS = ["all", "open", "unsent", "closed"];
  const [tab, setTab] = useState("all");
  const unsentIds = unsentIdsFor(allDocs || invoices);
  const [search, setSearch] = useState("");
  // Active estimate for the long-press quick-actions sheet. null means closed.
  const [menuInv, setMenuInv] = useState(null);
  const [declineInv, setDeclineInv] = useState(null);
  const tabIndex = TABS.indexOf(tab);
  // Year filter for the KPI strip + list. Defaults to the current year so
  // the close-rate metric reflects this year's pipeline (years of historical
  // estimates would otherwise drown out current performance). "all" is also
  // an option for users who want the lifetime view.
  const yearOf = (i) => i.year || (i.date ? new Date(i.date).getFullYear() : null);
  const availableYears = useMemo(() => {
    const ys = new Set();
    for (const i of invoices) { const y = yearOf(i); if (y) ys.add(y); }
    return [...ys].sort((a, b) => b - a);
  }, [invoices]);
  const [yearFilter, setYearFilter] = useState(new Date().getFullYear());
  // Native scroll-snap carousel, kept on a column by useSnapCarousel.
  const trackRef = useRef(null);
  const onScroll = useSnapCarousel(trackRef, tabIndex, TABS.length, (i) => setTab(TABS[i]));

  const goToTab = (next) => {
    if (next === tab) return;
    setTab(next);
  };

  // Closed = signed/approved OR converted to invoice (Jake's definition)
  const isClosed = estimateClosed;
  // Apply the year filter consistently to both the list and the KPI metrics
  // so the numbers always match what the user is currently looking at.
  const inYear = (inv) => yearFilter === "all" || yearOf(inv) === yearFilter;
  // Sort by date desc so converted/new estimates always land in the right
  // chronological slot (matches InvoiceList behavior).
  const byDateDescEst = (a, b) => {
    const ad = a.date || ""; const bd = b.date || "";
    if (ad !== bd) return ad < bd ? 1 : -1;
    return (a.id || "") < (b.id || "") ? 1 : -1;
  };
  const filterFor = (key) => invoices
    .filter(inYear)
    .filter(inv => key === "all" ? true : key === "open" ? !isClosed(inv) : key === "unsent" ? unsentIds.has(inv.id) : isClosed(inv))
    .filter(inv => matchesSearch(inv, search))
    .sort(byDateDescEst);

  const yearScoped = invoices.filter(inYear);
  const openTotal = yearScoped.filter(i => !isClosed(i)).reduce((s, i) => s + calcTotals(i).total, 0);
  // Closed-won, not merely closed. Declined estimates are lost money and must
  // not count toward either figure.
  const closedTotal = yearScoped.filter(estimateWon).reduce((s, i) => s + calcTotals(i).total, 0);
  const closeRate = yearScoped.length === 0 ? 0 : Math.round(yearScoped.filter(estimateWon).length / yearScoped.length * 100);

  // Render KPI strip + filter tabs into the App-level sticky slot. Slot is
  // keyed by tab name ("estimates") so stale pushes can't blank a new tab.
  useEffect(() => {
    setSubHeader?.("estimates",
      <>
        <div style={{ background: NAVY2, padding: "10px 16px 12px" }}>
          {/* Year selector. Sits just above the KPIs so it's clear the
              numbers below are scoped to the chosen year. */}
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
            <select
              value={yearFilter}
              onChange={e => {
                const v = e.target.value;
                setYearFilter(v === "all" ? "all" : parseInt(v, 10));
              }}
              style={{ background: "rgba(255,255,255,0.08)", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 6, padding: "4px 10px", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, letterSpacing: 0.5, cursor: "pointer" }}
            >
              {availableYears.map(y => <option key={y} value={y} style={{ color: "#222" }}>{y}</option>)}
              <option value="all" style={{ color: "#222" }}>All years</option>
            </select>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <div><div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Open</div><div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20 }}>{fmt(openTotal)}</div></div>
            <div style={{ textAlign: "center" }}><div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Close Rate</div><div style={{ color: "#4ecb71", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20 }}>{closeRate}%</div></div>
            <div style={{ textAlign: "right" }}><div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Closed</div><div style={{ color: "#4ecb71", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20 }}>{fmt(closedTotal)}</div></div>
          </div>
        </div>
        <SearchBar value={search} onChange={setSearch} placeholder="Search estimates, clients, line items" />
        <div style={{ display: "flex", background: "#fff", borderBottom: "1px solid #eee" }}>
          {TABS.map(t => (
            <button key={t} onClick={() => goToTab(t)} style={{ flex: 1, padding: "10px 4px", background: "none", border: "none", borderBottom: tab === t ? `2px solid ${ORANGE}` : "2px solid transparent", color: tab === t ? ORANGE : "#888", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, letterSpacing: 1, textTransform: "uppercase", cursor: "pointer", transition: "border-color 0.15s, color 0.15s" }}>{t}</button>
          ))}
        </div>
      </>
    );
  }, [tab, openTotal, closedTotal, closeRate, search, setSubHeader, yearFilter, availableYears]);

  const renderColumn = (key) => {
    const list = filterFor(key);
    const yrs = [...new Set(list.map(i => i.year || new Date(i.date).getFullYear()))].sort((a, b) => b - a);
    const yrTotal = (yr) => list.filter(i => (i.year || new Date(i.date).getFullYear()) === yr).reduce((s, i) => s + calcTotals(i).total, 0);
    if (list.length === 0) {
      return (
        <div style={{ padding: "48px 24px", textAlign: "center" }}>
          <Icon name="estimates" size={48} color="#dde2ee" />
          <div style={{ fontSize: 16, fontWeight: 600, color: "#888", marginTop: 16, marginBottom: 8 }}>No {key === "all" ? "" : key + " "}estimates</div>
          <div style={{ fontSize: 13, color: "#aaa" }}>{key === "closed" ? "Approved or converted estimates will show up here." : key === "open" ? "Pending estimates will show up here." : key === "unsent" ? "Estimates never sent to the client show up here." : "Tap + to create your first estimate"}</div>
        </div>
      );
    }
    return yrs.map(yr => (
      <div key={yr}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 4px", marginBottom: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "#8899bb", letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>{yr}</span>
          <span style={{ fontSize: 13, fontWeight: 700, color: "#555" }}>{fmt(yrTotal(yr))}</span>
        </div>
        {list.filter(i => (i.year || new Date(i.date).getFullYear()) === yr).map(inv => {
          const t = calcTotals(inv);
          const pill = estimateDisplay(inv);
          const pillLabel = pill.label;
          const pillColor = pill.color;
          return (
            <EstimateListCard key={inv.id} inv={inv} onSelect={onSelect} onLongPress={setMenuInv} pillLabel={pillLabel} pillColor={pillColor} total={t.total} />
          );
        })}
      </div>
    ));
  };

  return (
    <div>
      <div
        ref={trackRef}
        onScroll={onScroll}
        style={{
          display: "flex",
          overflowX: "auto",
          overflowY: "hidden",
          scrollSnapType: "x mandatory",
          WebkitOverflowScrolling: "touch",
          scrollbarWidth: "none",
          minHeight: "calc(100vh - 280px)",
        }}
      >
        {TABS.map(key => (
          <div
            key={key}
            style={{
              flex: "0 0 100%",
              width: "100%",
              scrollSnapAlign: "start",
              scrollSnapStop: "always",
              padding: "12px 12px 0",
              boxSizing: "border-box",
              minHeight: "calc(100vh - 280px)",
            }}
          >
            {renderColumn(key)}
          </div>
        ))}
      </div>
      {menuInv && (
        <InvoiceQuickActionsMenu
          inv={menuInv}
          canDelete={isAdmin}
          onClose={() => setMenuInv(null)}
          onDelete={() => { if (confirm(`Move estimate ${menuInv.id} to Recently Deleted?\n\nYou have 30 days to restore it.`)) onDelete?.(menuInv.id); }}
          onShare={() => onShare?.(menuInv)}
          onSend={() => onSend?.(menuInv)}
          onPrint={() => onPrint?.(menuInv)}
          onGetLink={() => onGetLink?.(menuInv)}
          onConvert={() => onConvert?.(menuInv)}
          onDuplicate={() => onDuplicate?.(menuInv)}
          onToggleDeclined={() => {
            // Already declined means this is an undo, which needs no reason.
            if (estimateDeclined(menuInv)) onToggleDeclined?.(menuInv, false, null);
            else setDeclineInv(menuInv);
          }}
        />
      )}
      {declineInv && (
        <DeclineReasonSheet
          inv={declineInv}
          onClose={() => setDeclineInv(null)}
          onPick={(reason) => onToggleDeclined?.(declineInv, true, reason)}
        />
      )}
    </div>
  );
}

// ─── Clients Tab ──────────────────────────────────────────────────────────────
// Generate a stable-ish unique id for a job-site address. Doesn't need to be
// cryptographically random — just unique within a single client.
function newAddressId() {
  return "a_" + Math.random().toString(36).slice(2, 10);
}

function emptyClient() {
  return {
    name: "", firstName: "", lastName: "", companyName: "", email: "", email2: "", phone: "", contact: "",
    notes: "",
    addresses: [],
    billingAddress: null,
    // Legacy flat fields kept blank
    address1: "", unit: "", address2: "", address3: "",
  };
}

// Shared client editor — used by both ClientsTab and InvoiceForm so adding a
// new property from inside an invoice goes through the same UI as editing on
// the Clients page. Pure controlled component: render the working draft and
// emit changes upward via `onChange`.
function ClientEditFields({ value, onChange, compact, isAdmin }) {
  const form = value || emptyClient();
  const setField = (k, v) => onChange({ ...form, [k]: v });
  const addresses = Array.isArray(form.addresses) ? form.addresses : [];
  const setAddrField = (idx, field, val) => {
    const next = [...addresses];
    next[idx] = { ...next[idx], [field]: val };
    onChange({ ...form, addresses: next });
  };
  const setAddrFields = (idx, fields) => {
    const next = [...addresses];
    next[idx] = { ...next[idx], ...fields };
    onChange({ ...form, addresses: next });
  };
  const addAddress = () => {
    onChange({ ...form, addresses: [...addresses, { id: newAddressId(), label: "", line1: "", line2: "", city: "", state: "HI", zip: "" }] });
  };
  const removeAddress = (idx) => {
    onChange({ ...form, addresses: addresses.filter((_, i) => i !== idx) });
  };
  const billing = form.billingAddress || {};
  const setBillingField = (field, val) => {
    onChange({ ...form, billingAddress: { ...billing, [field]: val } });
  };
  const setBillingFields = (fields) => {
    onChange({ ...form, billingAddress: { ...billing, ...fields } });
  };
  // In compact mode (used inside the invoice form) we drop the heavier
  // padding and tighten the section labels so the editor fits cleanly
  // inside the bill-to card.
  const sectionLabelStyle = { fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" };
  return (
    <div>
      {[["firstName", "First name"], ["lastName", "Last name"], ["companyName", "Company (optional)"], ["email", "Email"], ["email2", "Secondary Email"], ["phone", "Phone"]].map(([k, l]) => (
        <div key={k} style={{ marginBottom: compact ? 9 : 12 }}>
          <label style={{ ...S.label, marginBottom: compact ? 3 : 4 }}>{l}</label>
          <input style={S.input} value={form[k] || ""} onChange={e => setField(k, e.target.value)} type={k === "email" || k === "email2" ? "email" : "text"} />
        </div>
      ))}

      {/* Job sites — for property managers, multiple sites per client */}
      <div style={{ marginTop: compact ? 14 : 18, marginBottom: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={sectionLabelStyle}>Job Sites / Properties</span>
        <button type="button" onClick={addAddress} style={{ ...S.btn("primary"), padding: "6px 12px", fontSize: 12 }}>+ Add</button>
      </div>
      {addresses.length === 0 && (
        <div style={{ background: "#f4f6fa", borderRadius: 8, padding: "14px 12px", fontSize: 12, color: "#888", marginBottom: 12 }}>
          No job sites yet. Tap + Add to enter the first property address. For a property manager, add one entry per property and give each a nickname (e.g. "Kaimuki Duplex").
        </div>
      )}
      {addresses.map((a, idx) => (
        <div key={a.id || idx} style={{ background: "#fafbfd", border: "1px solid #dde2ee", borderRadius: 8, padding: 12, marginBottom: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <span style={{ ...sectionLabelStyle, letterSpacing: 1 }}>Property {idx + 1}</span>
            <button type="button" onClick={() => { if (confirm("Remove this property?")) removeAddress(idx); }} style={{ background: "none", border: "none", color: "#cc4444", fontSize: 12, cursor: "pointer", padding: 4 }}>Remove</button>
          </div>
          <input style={{ ...S.input, marginBottom: 6 }} value={a.label || ""} onChange={e => setAddrField(idx, "label", e.target.value)} placeholder="Name (e.g. Unit 4B, Kaimuki Duplex)" />
          {isAdmin && (
            <input style={{ ...S.input, marginBottom: 6, borderStyle: "dashed", fontSize: 12 }} value={a.nickname || ""} onChange={e => setAddrField(idx, "nickname", e.target.value)} placeholder="Internal nickname — admin only, not shown on invoice" />
          )}
          <AddressAutocomplete style={{ ...S.input, marginBottom: 6 }} value={a.line1 || ""} onChange={v => setAddrField(idx, "line1", v)} placeholder="Street Address"
            onSelect={g => setAddrFields(idx, { line1: g.line1, city: g.city, state: g.state, zip: g.zip })}
            onBlur={async e => {
              if (!a.city && !a.zip) {
                const geo = await geocodeStreet(e.target.value);
                if (geo) setAddrFields(idx, geo);
              }
            }}
          />
          <input style={{ ...S.input, marginBottom: 6 }} value={a.line2 || ""} onChange={e => setAddrField(idx, "line2", e.target.value)} placeholder="Apt / Unit / Suite (optional)" />
          <div style={{ display: "flex", gap: 6, marginBottom: isAdmin ? 6 : 0 }}>
            <input style={{ ...S.input, flex: 1 }} value={a.city || ""} onChange={e => setAddrField(idx, "city", e.target.value)} placeholder="City" />
            <input style={{ ...S.input, width: 58, textTransform: "uppercase" }} value={a.state || ""} onChange={e => setAddrField(idx, "state", e.target.value.toUpperCase().slice(0, 2))} placeholder="ST" maxLength={2} />
            <input style={{ ...S.input, width: 80 }} value={a.zip || ""} onChange={e => setAddrField(idx, "zip", e.target.value)} placeholder="ZIP" maxLength={10} />
          </div>
          {isAdmin && (
            <textarea
              style={{ ...S.input, height: 60, resize: "none", fontSize: 12 }}
              value={a.notes || ""}
              onChange={e => setAddrField(idx, "notes", e.target.value)}
              placeholder="Admin notes — gate code, water shutoff, tenant info…"
            />
          )}
        </div>
      ))}

      {/* Billing address — single, separate from job sites */}
      <div style={{ marginTop: compact ? 14 : 18, marginBottom: 8 }}>
        <span style={sectionLabelStyle}>Billing Address</span>
      </div>
      <div style={{ background: "#fafbfd", border: "1px solid #dde2ee", borderRadius: 8, padding: 12, marginBottom: 4 }}>
        <div style={{ fontSize: 11, color: "#888", marginBottom: 8 }}>Where invoices and statements are mailed/emailed. Leave blank to use the first job site.</div>
        <AddressAutocomplete style={{ ...S.input, marginBottom: 6 }} value={billing.line1 || ""} onChange={v => setBillingField("line1", v)} placeholder="Street Address"
          onSelect={g => setBillingFields({ line1: g.line1, city: g.city, state: g.state, zip: g.zip })}
          onBlur={async e => {
            if (!billing.city && !billing.zip) {
              const geo = await geocodeStreet(e.target.value);
              if (geo) setBillingFields(geo);
            }
          }}
        />
        <input style={{ ...S.input, marginBottom: 6 }} value={billing.line2 || ""} onChange={e => setBillingField("line2", e.target.value)} placeholder="Apt / Unit / Suite (optional)" />
        <div style={{ display: "flex", gap: 6 }}>
          <input style={{ ...S.input, flex: 1 }} value={billing.city || ""} onChange={e => setBillingField("city", e.target.value)} placeholder="City" />
          <input style={{ ...S.input, width: 58, textTransform: "uppercase" }} value={billing.state || ""} onChange={e => setBillingField("state", e.target.value.toUpperCase().slice(0, 2))} placeholder="ST" maxLength={2} />
          <input style={{ ...S.input, width: 80 }} value={billing.zip || ""} onChange={e => setBillingField("zip", e.target.value)} placeholder="ZIP" maxLength={10} />
        </div>
      </div>

      {/* GE half tax: this client is a GC we sub for. New invoices default to
          0.5% and print the GE license number; each invoice can switch it off. */}
      <div onClick={() => setField("geHalfTax", !form.geHalfTax)} style={{ marginTop: compact ? 14 : 18, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, background: "#fafbfd", border: "1px solid #dde2ee", borderRadius: 8, padding: "10px 12px", cursor: "pointer", userSelect: "none" }}>
        <div>
          <div style={{ fontSize: 14, color: "#444", fontWeight: 600 }}>GE half tax (0.5%)</div>
          <div style={{ fontSize: 11, color: "#888", marginTop: 2 }}>Subcontract work. New invoices default to 0.5% and show Tax ID {GE_LICENSE}.</div>
        </div>
        <div style={{ width: 44, height: 24, borderRadius: 12, background: form.geHalfTax ? ORANGE : "#dde2ee", position: "relative", transition: "background 0.2s", flexShrink: 0 }}>
          <div style={{ position: "absolute", top: 3, left: form.geHalfTax ? 23 : 3, width: 18, height: 18, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,0.2)", transition: "left 0.2s" }} />
        </div>
      </div>

      {isAdmin && (
        <div style={{ marginTop: compact ? 14 : 18, background: form.blacklisted ? "#fff5f5" : "#fafbfd", border: `1px solid ${form.blacklisted ? "#e0a0a0" : "#dde2ee"}`, borderRadius: 8, padding: "10px 12px" }}>
          <div onClick={() => setField("blacklisted", !form.blacklisted)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, cursor: "pointer", userSelect: "none" }}>
            <div>
              <div style={{ fontSize: 14, color: "#444", fontWeight: 600 }}>Blacklist</div>
              <div style={{ fontSize: 11, color: "#888", marginTop: 2 }}>Lisa will not book or text this client. Documents still work, with a warning.</div>
            </div>
            <div style={{ width: 44, height: 24, borderRadius: 12, background: form.blacklisted ? "#c0392b" : "#dde2ee", position: "relative", transition: "background 0.2s", flexShrink: 0 }}>
              <div style={{ position: "absolute", top: 3, left: form.blacklisted ? 23 : 3, width: 18, height: 18, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 3px rgba(0,0,0,0.2)", transition: "left 0.2s" }} />
            </div>
          </div>
          {form.blacklisted && (
            <input style={{ ...S.input, marginTop: 10 }} value={form.blacklistReason || ""} onChange={e => setField("blacklistReason", e.target.value)} placeholder="Reason" />
          )}
        </div>
      )}

      {isAdmin && (
        <div style={{ marginTop: compact ? 14 : 18 }}>
          <div style={{ ...sectionLabelStyle, marginBottom: 6 }}>Admin Notes</div>
          <textarea
            style={{ ...S.input, height: 72, resize: "none" }}
            value={form.notes || ""}
            onChange={e => setField("notes", e.target.value)}
            placeholder="Internal notes — visible to admin only. Gate codes, account history, special instructions…"
          />
        </div>
      )}
    </div>
  );
}

// Normalize a draft client before save: ensure every address has an id,
// parse legacy line3 into city/state/zip if needed, and compute line3.
function normalizeClientDraft(draft) {
  // The form no longer has a raw Name box — name is derived from first/last
  // so the many places that still key off client.name (invoice matching,
  // client creation gating) keep working untouched.
  const derivedName = [draft.firstName, draft.lastName].filter(Boolean).join(" ").trim();
  return {
    ...draft,
    name: derivedName || draft.name || "",
    addresses: (draft.addresses || []).map(a => {
      let city = a.city || "", state = a.state || "", zip = a.zip || "";
      // Back-compat: if no parsed fields but line3 exists, extract from it
      if (!city && !state && !zip && a.line3) {
        const zipM = a.line3.match(/\b(\d{5}(?:-\d{4})?)\s*$/);
        zip = zipM ? zipM[1] : "";
        const rest = zipM ? a.line3.slice(0, a.line3.length - zipM[0].length).trim() : a.line3.trim();
        const csM = rest.match(/^(.*?)(?:,\s+|\s+)([A-Z]{2})$/);
        if (csM) { city = csM[1].trim(); state = csM[2]; } else { city = rest; }
      }
      const line3 = [city, state, zip].filter(Boolean).join(" ");
      return {
        id: a.id || newAddressId(),
        label: a.label || "",
        nickname: a.nickname || "",
        line1: a.line1 || "",
        line2: a.line2 || "",
        line3,
        city,
        state,
        zip,
        notes: a.notes || "",
      };
    }),
  };
}

// ─── CSV Importer (Invoice Simple → HI Grade) ─────────────────────────────────
// RFC 4180-ish CSV parser. Handles quoted fields, escaped quotes (""),
// CRLF line endings, and commas inside quotes. Returns { headers, rows }.
function parseCSV(text) {
  const rows = [];
  let cur = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  // Strip BOM
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQuotes = true; i++; continue; }
    if (c === ',') { cur.push(field); field = ""; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { cur.push(field); rows.push(cur); cur = []; field = ""; i++; continue; }
    field += c; i++;
  }
  // Flush last field/row
  if (field.length > 0 || cur.length > 0) { cur.push(field); rows.push(cur); }
  // Drop trailing empty rows
  while (rows.length && rows[rows.length - 1].every(f => !f.trim())) rows.pop();
  if (rows.length === 0) return { headers: [], rows: [] };
  const headers = rows[0].map(h => h.trim());
  const data = rows.slice(1).map(r => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = (r[idx] || "").trim(); });
    return obj;
  });
  return { headers, rows: data };
}

// Find the first matching column name (case-insensitive, trimmed) from a list
// of candidate names. Returns the actual header string from `headers` or "".
function matchHeader(headers, candidates) {
  const lower = headers.map(h => h.toLowerCase().trim());
  for (const cand of candidates) {
    const idx = lower.indexOf(cand.toLowerCase());
    if (idx >= 0) return headers[idx];
  }
  return "";
}

// Auto-detect column mapping from CSV headers. Covers Invoice Simple's
// likely column names plus common variants from QuickBooks, Bookipi, etc.
function autoMapColumns(headers) {
  return {
    name:    matchHeader(headers, ["name", "client name", "customer name", "customer", "client", "contact name", "company name", "company", "display name", "display_name", "displayname", "full name"]),
    email:   matchHeader(headers, ["email", "email address", "primary email", "e-mail"]),
    email2:  matchHeader(headers, ["email 2", "secondary email", "alt email", "email2", "other email"]),
    phone:   matchHeader(headers, ["phone", "phone number", "primary phone", "mobile", "mobile phone", "telephone", "contact phone", "phonenumber"]),
    line1:   matchHeader(headers, ["address", "address 1", "address1", "street", "street address", "address line 1", "billing address", "billing address 1", "billing street", "shipping address", "shipping street"]),
    line2:   matchHeader(headers, ["address 2", "address2", "address line 2", "billing address 2", "shipping address 2", "unit", "apt", "suite"]),
    city:    matchHeader(headers, ["city", "town", "billing city", "shipping city"]),
    state:   matchHeader(headers, ["state", "province", "region", "billing state", "billing state or province", "shipping state"]),
    zip:     matchHeader(headers, ["zip", "zip code", "postal code", "post code", "postcode", "billing zip", "billing postal code", "shipping zip", "shipping postal code"]),
    country: matchHeader(headers, ["country", "billing country", "shipping country"]),
    notes:   matchHeader(headers, ["notes", "note", "memo", "comments"]),
  };
}

// Build a HI Grade client object from a parsed CSV row + the chosen mapping.
// City/State/Zip are folded into a single "line3" (matches the existing schema).
function csvRowToClient(row, m) {
  const get = (k) => (m[k] && row[m[k]]) ? row[m[k]].trim() : "";
  const line1 = get("line1");
  const line2 = get("line2");
  const city = get("city");
  const state = get("state");
  const zip = get("zip");
  // Compose "City, ST Zip" — only include parts present.
  let line3 = "";
  if (city || state || zip) {
    const cs = [city, state].filter(Boolean).join(", ");
    line3 = [cs, zip].filter(Boolean).join(" ").trim();
  }
  const addresses = [];
  if (line1 || line2 || line3) {
    addresses.push({ id: newAddressId(), label: "", line1, line2, line3 });
  }
  return {
    name: get("name"),
    email: get("email"),
    email2: get("email2"),
    phone: get("phone"),
    contact: "",
    addresses,
    billingAddress: null,
    address1: "", address2: "", address3: "",
  };
}

function ImportClientsModal({ existingClients, onClose, onImport }) {
  // step: "pick" → choose file, "map" → review/adjust column mapping + preview,
  //       "importing" → progress bar, "done" → summary
  const [step, setStep] = useState("pick");
  const [headers, setHeaders] = useState([]);
  const [rows, setRows] = useState([]);
  const [mapping, setMapping] = useState({});
  const [error, setError] = useState("");
  const [progress, setProgress] = useState({ done: 0, total: 0, errors: [] });
  const [skipDuplicates, setSkipDuplicates] = useState(true);

  const fileRef = useRef(null);

  const onFile = async (file) => {
    setError("");
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setError("File is over 5 MB. Try a smaller export."); return; }
    try {
      const text = await file.text();
      const { headers: hs, rows: rs } = parseCSV(text);
      if (hs.length === 0 || rs.length === 0) {
        setError("No rows found in this CSV. Make sure the first line is column headers.");
        return;
      }
      setHeaders(hs);
      setRows(rs);
      setMapping(autoMapColumns(hs));
      setStep("map");
    } catch (e) {
      setError("Could not read this file: " + (e.message || e));
    }
  };

  // Invoice Simple's only CSV export is the Invoice Summary — one row per
  // invoice with the client name/email/phone/address embedded as columns.
  // Same client appears N times if they have N invoices. Dedupe by
  // case-insensitive name, keeping the first non-blank value for each
  // contact field (so an empty cell on a later invoice doesn't wipe out
  // a real value from an earlier one).
  const previewClients = useMemo(() => {
    const all = rows.map(r => csvRowToClient(r, mapping));
    const byName = new Map();
    for (const c of all) {
      const key = (c.name || "").trim().toLowerCase();
      if (!key) continue;
      const prev = byName.get(key);
      if (!prev) { byName.set(key, c); continue; }
      // Merge: prefer first non-empty value for each scalar field, and
      // keep the first address that has any line populated.
      prev.email = prev.email || c.email;
      prev.email2 = prev.email2 || c.email2;
      prev.phone = prev.phone || c.phone;
      if ((!prev.addresses || prev.addresses.length === 0) && c.addresses && c.addresses.length) {
        prev.addresses = c.addresses;
      }
    }
    return Array.from(byName.values());
  }, [rows, mapping]);
  const validPreview = previewClients.filter(c => c.name && c.name.trim());
  // Count of rows that had no name in the chosen Name column — separate from
  // dedupe collapse, so the user knows if rows fell through entirely.
  const skippedNoName = rows.filter(r => {
    const n = mapping.name ? (r[mapping.name] || "").trim() : "";
    return !n;
  }).length;

  const existingNames = useMemo(() => new Set((existingClients || []).map(c => (c.name || "").trim().toLowerCase())), [existingClients]);
  const duplicates = validPreview.filter(c => existingNames.has(c.name.trim().toLowerCase()));
  const toImport = skipDuplicates ? validPreview.filter(c => !existingNames.has(c.name.trim().toLowerCase())) : validPreview;

  const runImport = async () => {
    setStep("importing");
    setProgress({ done: 0, total: toImport.length, errors: [] });
    const errors = [];
    let done = 0;
    for (const c of toImport) {
      try {
        await onImport(c);
      } catch (e) {
        errors.push({ name: c.name, message: e.message || String(e) });
      }
      done++;
      setProgress({ done, total: toImport.length, errors: [...errors] });
    }
    setStep("done");
  };

  const fieldLabels = {
    name: "Name *",
    email: "Email",
    email2: "Secondary Email",
    phone: "Phone",
    line1: "Address Line 1",
    line2: "Address Line 2",
    city: "City",
    state: "State",
    zip: "Zip",
    country: "Country (ignored)",
    notes: "Notes (ignored)",
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 2000, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ background: "#fff", width: "100%", maxWidth: 480, maxHeight: "92vh", borderTopLeftRadius: 14, borderTopRightRadius: 14, overflow: "hidden", display: "flex", flexDirection: "column" }}>
        {/* Header */}
        <div style={{ background: NAVY2, color: "#fff", padding: "14px 16px", display: "flex", alignItems: "center", gap: 10 }}>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "#fff", fontSize: 22, cursor: "pointer", padding: 0, lineHeight: 1 }}>×</button>
          <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18 }}>Import Clients from CSV</span>
        </div>

        <div style={{ flex: 1, overflowY: "auto", padding: 14 }}>
          {step === "pick" && (
            <div>
              <div style={{ fontSize: 13, color: "#444", marginBottom: 10, lineHeight: 1.45 }}>
                Export your data from Invoice Simple, then choose the CSV file here.
              </div>
              <div style={{ background: "#fafbfd", border: "1px solid #dde2ee", borderRadius: 8, padding: 12, marginBottom: 14, fontSize: 12, color: "#555", lineHeight: 1.5 }}>
                <div style={{ fontWeight: 700, color: "#222", marginBottom: 6 }}>How to export from Invoice Simple</div>
                Invoice Simple has no client-only export, but their <b>Invoice Summary</b> CSV includes each client’s name, email, phone, and address on every invoice row. We’ll dedupe by name and pull out the unique clients automatically.
                <div style={{ marginTop: 8 }}>
                  In the Invoice Simple app: <b>Settings → Export Invoice Summary</b>, pick the widest date range it offers, choose <b>CSV</b>, then save the file and pick it here.
                </div>
              </div>
              <button onClick={() => fileRef.current?.click()} style={{ ...S.btn("primary"), width: "100%", padding: 14, fontSize: 15 }}>Choose CSV File</button>
              <input ref={fileRef} type="file" accept=".csv,text/csv" style={{ display: "none" }} onChange={e => onFile(e.target.files?.[0])} />
              {error && <div style={{ marginTop: 12, padding: 10, background: "#fdecec", color: "#cc4444", borderRadius: 6, fontSize: 13 }}>{error}</div>}
            </div>
          )}

          {step === "map" && (
            <div>
              <div style={{ fontSize: 12, color: "#666", marginBottom: 10 }}>Found <b>{rows.length}</b> rows · <b>{headers.length}</b> columns · deduped to <b>{validPreview.length}</b> client{validPreview.length === 1 ? "" : "s"} by name. Review the mapping below.</div>

              <div style={{ marginBottom: 14 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>Column Mapping</span>
              </div>
              {Object.keys(fieldLabels).map(field => (
                <div key={field} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <div style={{ width: 130, fontSize: 12, color: "#444" }}>{fieldLabels[field]}</div>
                  <select value={mapping[field] || ""} onChange={e => setMapping({ ...mapping, [field]: e.target.value })} style={{ ...S.input, flex: 1, fontSize: 13, padding: "8px 10px" }}>
                    <option value="">— skip —</option>
                    {headers.map(h => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
              ))}

              <div style={{ marginTop: 18, marginBottom: 8 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>Preview ({validPreview.length} valid)</span>
              </div>
              <div style={{ background: "#fafbfd", border: "1px solid #dde2ee", borderRadius: 8, padding: 8, maxHeight: 240, overflowY: "auto" }}>
                {validPreview.slice(0, 10).map((c, i) => {
                  const isDup = existingNames.has(c.name.trim().toLowerCase());
                  const a = c.addresses[0];
                  return (
                    <div key={i} style={{ padding: "8px 6px", borderBottom: i < Math.min(9, validPreview.length - 1) ? "1px solid #eef0f5" : "none", fontSize: 12 }}>
                      <div style={{ fontWeight: 700, color: isDup ? "#cc8844" : "#222" }}>
                        {c.name} {isDup && <span style={{ fontSize: 10, color: "#cc8844", fontWeight: 600 }}>(already exists)</span>}
                      </div>
                      {(c.email || c.phone) && <div style={{ color: "#666", marginTop: 1 }}>{[c.email, c.phone].filter(Boolean).join(" · ")}</div>}
                      {a && (a.line1 || a.line3) && <div style={{ color: "#888", marginTop: 1 }}>{[a.line1, a.line3].filter(Boolean).join(", ")}</div>}
                    </div>
                  );
                })}
                {validPreview.length === 0 && <div style={{ padding: 12, color: "#888", fontSize: 12, textAlign: "center" }}>No rows have a Name yet. Map the Name column above.</div>}
                {validPreview.length > 10 && <div style={{ padding: "6px 6px", color: "#888", fontSize: 11, fontStyle: "italic" }}>…and {validPreview.length - 10} more.</div>}
              </div>

              {(skippedNoName > 0 || duplicates.length > 0) && (
                <div style={{ marginTop: 10, fontSize: 12, color: "#888" }}>
                  {skippedNoName > 0 && <div>{skippedNoName} row{skippedNoName === 1 ? "" : "s"} skipped (no name).</div>}
                  {duplicates.length > 0 && <div>{duplicates.length} duplicate{duplicates.length === 1 ? "" : "s"} found.</div>}
                </div>
              )}
              {duplicates.length > 0 && (
                <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, fontSize: 13, color: "#444" }}>
                  <input type="checkbox" checked={skipDuplicates} onChange={e => setSkipDuplicates(e.target.checked)} />
                  Skip clients whose name already exists
                </label>
              )}

              <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
                <button onClick={() => { setStep("pick"); setHeaders([]); setRows([]); }} style={{ ...S.btn("ghost"), flex: 1, fontSize: 13 }}>Back</button>
                <button onClick={runImport} disabled={toImport.length === 0} style={{ ...S.btn("primary"), flex: 2, fontSize: 14, opacity: toImport.length === 0 ? 0.5 : 1 }}>
                  Import {toImport.length} client{toImport.length === 1 ? "" : "s"}
                </button>
              </div>
            </div>
          )}

          {step === "importing" && (
            <div style={{ padding: 20, textAlign: "center" }}>
              <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, marginBottom: 12 }}>Importing…</div>
              <div style={{ background: "#eef0f5", borderRadius: 8, height: 12, overflow: "hidden", marginBottom: 8 }}>
                <div style={{ background: ORANGE, height: "100%", width: progress.total ? `${Math.round((progress.done / progress.total) * 100)}%` : "0%", transition: "width 0.2s" }} />
              </div>
              <div style={{ fontSize: 13, color: "#666" }}>{progress.done} of {progress.total}</div>
            </div>
          )}

          {step === "done" && (
            <div style={{ padding: 14 }}>
              <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20, color: "#27ae60", marginBottom: 8 }}>Import complete</div>
              <div style={{ fontSize: 14, marginBottom: 12 }}>
                <b>{progress.done - progress.errors.length}</b> clients added.
                {progress.errors.length > 0 && <span style={{ color: "#cc4444" }}> {progress.errors.length} failed.</span>}
              </div>
              {progress.errors.length > 0 && (
                <div style={{ background: "#fdecec", border: "1px solid #f5c6cb", borderRadius: 8, padding: 10, fontSize: 12, color: "#7a2222", marginBottom: 12, maxHeight: 180, overflowY: "auto" }}>
                  {progress.errors.slice(0, 20).map((e, i) => (
                    <div key={i} style={{ marginBottom: 4 }}>{e.name}: {e.message}</div>
                  ))}
                </div>
              )}
              <button onClick={onClose} style={{ ...S.btn("primary"), width: "100%", padding: 12 }}>Done</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ClientsTab({ clients, invoices, onSave, onDelete, onImportClient, onSelectInvoice, openClientId, onOpenedClient, isAdmin, setSubHeader }) {
  // Three modes: "list" (default), "detail" (viewing one client),
  // "edit" (form). detailId / editId hold the client id (or "new" for edit).
  const [mode, setMode] = useState("list");
  const [detailId, setDetailId] = useState(null);
  const [detailTab, setDetailTab] = useState("overview");
  useEffect(() => { setDetailTab("overview"); }, [detailId]);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(emptyClient());
  const [search, setSearch] = useState("");
  const [showImport, setShowImport] = useState(false);

  const clientTabDraftKey = `higrade_client_edit_${editId || "none"}`;
  const clearClientTabDraft = useDraftPersistence(
    clientTabDraftKey,
    mode === "edit" ? form : null,
    setForm,
    null
  );

  const startEdit = (c) => {
    const eid = c?.id ?? "new";
    setEditId(eid);
    setForm(c ? {
      ...emptyClient(),
      ...c,
      // The edit form only shows one Phone box, but the number can live in
      // either `phone` or `mobile` (lead intake writes mobile; a manual
      // quick-add writes phone). Without this, a client whose only number
      // is in `mobile` shows a blank Phone box on edit, looking like the
      // number was lost even though it never moved.
      phone: c.phone || c.mobile || "",
      addresses: Array.isArray(c.addresses) ? c.addresses : [],
    } : emptyClient());
    setMode("edit");
  };
  const openDetail = (c) => {
    setDetailId(c.id);
    setMode("detail");
  };

  // Auto-open a client when navigated in via AI assistant or invoice client picker
  useEffect(() => {
    if (openClientId == null) return;
    const c = clients.find(cl => cl.id === openClientId);
    if (c) openDetail(c);
    onOpenedClient?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openClientId]);

  // Clients tab uses a floating pill at the bottom of the screen instead of
  // the App-level sub-header. Make sure the sub-header slot is empty so we
  // don't double up.
  useEffect(() => {
    setSubHeader?.("clients", null);
  }, [setSubHeader]);

  // Edge-swipe-from-left back gesture. Steps back through modes the same
  // way the in-screen back arrows do: edit → detail (or list for new),
  // detail → list. Stays out of the way when already on the list.
  useEffect(() => {
    const onSwipeBack = () => {
      if (mode === "edit") {
        clearClientTabDraft();
        setMode(detailId ? "detail" : "list");
        setEditId(null);
      } else if (mode === "detail") {
        setMode("list");
        setDetailId(null);
      }
    };
    window.addEventListener('app-back', onSwipeBack);
    return () => window.removeEventListener('app-back', onSwipeBack);
  }, [mode, detailId]);

  const save = () => {
    // First name is required going forward. Existing clients that predate
    // the first/last split (name only, no firstName) can still save edits
    // to other fields without being forced to backfill it right now.
    const grandfathered = editId !== "new" && form.name?.trim();
    if (!form.firstName?.trim() && !grandfathered) {
      alert("First name is required");
      return;
    }
    clearClientTabDraft();
    // Make sure each address has an id and a label so dropdowns work later.
    onSave(normalizeClientDraft(form), editId);
    // After save, slide back to detail (or list for new clients).
    if (editId === "new") { setMode("list"); setEditId(null); }
    else { setDetailId(editId); setMode("detail"); setEditId(null); }
  };
  const handleDelete = () => {
    if (!confirm(`Delete ${form.name}?`)) return;
    clearClientTabDraft();
    onDelete(editId);
    setMode("list"); setEditId(null); setDetailId(null);
  };

  // ─── Edit mode ──────────────────────────────────────────────────────────
  if (mode === "edit") {
    return (
      <div style={{ padding: 16, paddingBottom: 40 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
          <button onClick={() => { clearClientTabDraft(); setMode(detailId ? "detail" : "list"); setEditId(null); }} style={{ background: "none", border: "none", cursor: "pointer" }}><Icon name="back" size={22} /></button>
          <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20 }}>{editId === "new" ? "New Client" : "Edit Client"}</span>
        </div>
        <ClientEditFields value={form} onChange={setForm} isAdmin={isAdmin} />
        <button onClick={save} style={{ ...S.btn("primary"), width: "100%", marginTop: 12, fontSize: 16, padding: 14 }}>Save Client</button>
        <div style={{ display: "flex", gap: 10, marginTop: 10 }}>
          <button onClick={() => alert("Import from Contacts \u2014 coming soon")} style={{ ...S.btn("ghost"), flex: 1, fontSize: 13 }}>Import from Contacts</button>
          <button onClick={() => alert("Create Statement \u2014 coming soon")} style={{ ...S.btn("ghost"), flex: 1, fontSize: 13 }}>Create Statement</button>
        </div>
        {editId !== "new" && <button onClick={handleDelete} style={{ ...S.btn("ghost"), width: "100%", marginTop: 10, fontSize: 13, color: "#cc4444" }}>Delete Client</button>}
      </div>
    );
  }

  // ─── Detail mode ────────────────────────────────────────────────────────
  if (mode === "detail") {
    const c = clients.find(cl => cl.id === detailId);
    if (!c) {
      // Client was deleted while we were viewing it — fall back to list.
      setMode("list"); setDetailId(null);
      return null;
    }
    const docs = (invoices || []).filter(i => i.client === c.name);
    const realInvoices = docs.filter(d => d.type !== "estimate");
    const realEstimates = docs.filter(d => d.type === "estimate");
    const sortByDate = (a, b) => (a.date < b.date ? 1 : -1);
    realInvoices.sort(sortByDate);
    realEstimates.sort(sortByDate);
    const outstanding = realInvoices
      .filter(i => i.status === "outstanding" || i.status === "net30" || i.status === "partial")
      .reduce((s, i) => s + calcTotals(i).balance, 0);
    const totalBilled = realInvoices.reduce((s, i) => s + calcTotals(i).total, 0);
    const billing = c.billingAddress || {};

    return (
      <div style={{ paddingBottom: 40 }}>
        {/* Header bar */}
        <div style={{ background: NAVY2, padding: "14px 16px", display: "flex", alignItems: "center", gap: 10 }}>
          <button onClick={() => { setMode("list"); setDetailId(null); }} style={{ background: "none", border: "none", cursor: "pointer", padding: 4 }}><Icon name="back" size={22} color="#fff" /></button>
          {/* Header name/phone are not selectable for the same reason as the list
              card. The detail BODY below stays selectable on purpose — copying an
              address or a phone number out of it is genuinely useful on a job. */}
          <div style={{ flex: 1, minWidth: 0, userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}>
            <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{c.firstName ? [c.firstName, c.lastName].filter(Boolean).join(" ") : c.name}</div>
            {c.companyName && <div style={{ fontSize: 12, color: "#aab4cc" }}>{c.companyName}</div>}
            {c.phone && <div style={{ fontSize: 12, color: "#8899bb" }}>{c.phone}</div>}
          </div>
          <button onClick={() => startEdit(c)} style={{ ...S.btn("primary"), padding: "8px 14px", fontSize: 12 }}>Edit</button>
        </div>

        {c?.blacklisted && (
          <div style={{ background: "#c0392b", color: "#fff", padding: "10px 16px", fontSize: 13, fontWeight: 700 }}>Blacklisted{c.blacklistReason ? `: ${c.blacklistReason}` : ""}</div>
        )}
        {/* KPI strip */}
        <div style={{ background: NAVY2, padding: "0 16px 12px", display: "flex", justifyContent: "space-between", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
          <div><div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Outstanding</div><div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18 }}>{fmt(outstanding)}</div></div>
          <div style={{ textAlign: "right" }}><div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Total Billed</div><div style={{ color: "#4ecb71", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18 }}>{fmt(totalBilled)}</div></div>
        </div>

        {isAdmin && (
          <div style={{ display: "flex", background: NAVY2, borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
            {[["overview", "Overview"], ["comms", "Communications"]].map(([id, label]) => (
              <button key={id} onClick={() => setDetailTab(id)} style={{ flex: 1, background: "none", border: "none", borderBottom: detailTab === id ? `3px solid ${ORANGE}` : "3px solid transparent", color: detailTab === id ? "#fff" : "#8899bb", padding: "10px 0", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: 1, textTransform: "uppercase" }}>{label}</button>
            ))}
          </div>
        )}

        {isAdmin && detailTab === "comms" ? (
          <div style={{ padding: 12 }}><ClientCommunications client={c} /></div>
        ) : (
        <div style={{ padding: 12 }}>
          {/* Contact card */}
          {(c.email || c.email2 || c.phone) && (
            <div style={{ ...S.card, padding: "12px 14px", marginBottom: 12 }}>
              {c.email && <div style={{ fontSize: 13, color: "#444" }}>{c.email}</div>}
              {c.email2 && <div style={{ fontSize: 13, color: "#444" }}>{c.email2}</div>}
              {c.phone && <div style={{ fontSize: 13, color: "#444" }}>{c.phone}</div>}
            </div>
          )}

          {isAdmin && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", paddingBottom: 6 }}>Messages</div>
              <ClientThread client={c} canReply={isAdmin} height={360} />
            </div>
          )}

          {/* Job sites list */}
          {(c.addresses || []).length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", padding: "0 4px", marginBottom: 6 }}>Job Sites ({c.addresses.length})</div>
              {c.addresses.map(a => (
                <div key={a.id} style={{ ...S.card, padding: "10px 14px", marginBottom: 6 }}>
                  {a.label && <div style={{ fontWeight: 700, fontSize: 13, color: NAVY }}>{a.label}</div>}
                  {a.line1 && <div style={{ fontSize: 13, color: "#444" }}>{a.line1}</div>}
                  {a.line2 && <div style={{ fontSize: 13, color: "#444" }}>{a.line2}</div>}
                  {a.line3 && <div style={{ fontSize: 13, color: "#444" }}>{a.line3}</div>}
                </div>
              ))}
            </div>
          )}

          {/* Billing address */}
          {(billing.line1 || billing.line2 || billing.line3) && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", padding: "0 4px", marginBottom: 6 }}>Billing Address</div>
              <div style={{ ...S.card, padding: "10px 14px" }}>
                {billing.line1 && <div style={{ fontSize: 13, color: "#444" }}>{billing.line1}</div>}
                {billing.line2 && <div style={{ fontSize: 13, color: "#444" }}>{billing.line2}</div>}
                {billing.line3 && <div style={{ fontSize: 13, color: "#444" }}>{billing.line3}</div>}
              </div>
            </div>
          )}

          {/* Invoices */}
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", padding: "0 4px", marginBottom: 6 }}>Invoices ({realInvoices.length})</div>
            {realInvoices.length === 0 ? (
              <div style={{ background: "#f4f6fa", borderRadius: 8, padding: "14px 12px", fontSize: 13, color: "#888" }}>No invoices yet for this client.</div>
            ) : realInvoices.map(inv => {
              const t = calcTotals(inv);
              const { label: statusLabel, color: pillColor } = statusDisplay(inv);
              const lastMethod = inv.status === "paid" && (inv.payments || []).length > 0 ? inv.payments[inv.payments.length - 1].method : null;
              const amountColor = inv.status === "paid" ? "#4ecb71" : inv.status === "partial" ? "#f39c12" : ORANGE;
              // Include any accrued late fee in the amount owed shown on the card.
              const lateFeeInfo = calcLateFee(inv, t);
              const balanceWithFee = Math.max(0, t.balance + (lateFeeInfo.fee || 0));
              const displayAmt = inv.status !== "paid" && (t.paid > 0 || lateFeeInfo.fee > 0) ? fmt(balanceWithFee) : fmt(t.total);
              return (
                <InvoiceListCard key={inv.id} inv={inv} onSelect={onSelectInvoice} statusLabel={statusLabel} pillColor={pillColor} lastMethod={lastMethod} amountColor={amountColor} displayAmt={displayAmt} />
              );
            })}
          </div>

          {/* Estimates */}
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", padding: "0 4px", marginBottom: 6 }}>Estimates ({realEstimates.length})</div>
            {realEstimates.length === 0 ? (
              <div style={{ background: "#f4f6fa", borderRadius: 8, padding: "14px 12px", fontSize: 13, color: "#888" }}>No estimates yet for this client.</div>
            ) : realEstimates.map(inv => {
              const t = calcTotals(inv);
              const pill = estimateDisplay(inv);
              const pillLabel = pill.label;
              const pillColor = pill.color;
              return (
                <EstimateListCard key={inv.id} inv={inv} onSelect={onSelectInvoice} pillLabel={pillLabel} pillColor={pillColor} total={t.total} />
              );
            })}
          </div>
        </div>
        )}
      </div>
    );
  }

  // ─── List mode ──────────────────────────────────────────────────────────
  const filtered = clients.filter(c => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const hay = [c.name, c.email, c.email2, c.phone, ...(c.addresses || []).map(a => `${a.label} ${a.line1} ${a.line2} ${a.line3}`)].join(" ").toLowerCase();
    return hay.includes(q);
  });
  return (
    <div>
      {showImport && (
        <ImportClientsModal
          existingClients={clients}
          onClose={() => setShowImport(false)}
          onImport={(c) => onImportClient ? onImportClient(c) : onSave(c, "new")}
        />
      )}
      <div style={{ padding: "12px 12px 140px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, padding: "0 4px" }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>Clients ({filtered.length}{filtered.length !== clients.length ? ` of ${clients.length}` : ""})</span>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={() => setShowImport(true)} style={{ ...S.btn("ghost"), padding: "8px 12px", fontSize: 12 }}>Import</button>
            <button onClick={() => startEdit(null)} style={{ ...S.btn("primary"), padding: "8px 14px", fontSize: 13 }}>+ Add</button>
          </div>
        </div>
        {filtered.map(c => {
          const propCount = (c.addresses || []).length;
          return (
            // Not selectable: the whole card is a button that opens the client, so a
            // long-press here only ever produced an iOS selection and callout over a
            // name nobody wanted to copy. The invoice and estimate list cards have
            // carried the same three properties since bug #6; the client card was
            // missed, which is what Jake was still hitting on 2026-10-23.
            // Only the non-editable displays get this. ClientEditFields keeps its
            // inputs fully selectable, because you cannot edit a name you cannot
            // put a caret in.
            <div key={c.id} onClick={() => openDetail(c)} style={{ ...S.card, padding: "12px 14px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 2 }}>{c.name}</div>
                {c.companyName && <div style={{ fontSize: 13, color: "#666" }}>{c.companyName}</div>}
                {c.phone && <div style={{ fontSize: 13, color: "#666" }}>{c.phone}</div>}
                {c.email && <div style={{ fontSize: 13, color: "#666", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{c.email}</div>}
              </div>
              {propCount > 1 && (
                <span style={{ ...S.pill("#2980b9"), marginLeft: 10 }}>{propCount} sites</span>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && search && (
          <div style={{ padding: "32px 16px", textAlign: "center", color: "#888", fontSize: 13 }}>No clients match "{search}".</div>
        )}
      </div>
      <FloatingSearchPill value={search} onChange={setSearch} placeholder="Search clients" />
    </div>
  );
}

// Floating search "pill" with two visual states sharing one always-mounted
// input. The input lives just above where the iOS keyboard will sit (using
// a cached keyboard height, refined live via visualViewport), hidden behind
// a button styled like a pill at the bottom. Tapping the bottom button
// focuses the input synchronously (required to open iOS keyboard from a
// user gesture) and reveals it. Because the input is already positioned
// above the keyboard zone at focus time, iOS doesn't need to pan the
// layout — so the fixed bottom nav stays put.
const DEFAULT_KB_HEIGHT = 320;
function FloatingSearchPill({ value, onChange, placeholder }) {
  const [active, setActive] = useState(false);
  const [kbHeight, setKbHeight] = useState(DEFAULT_KB_HEIGHT);
  const inputRef = useRef(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      const h = window.innerHeight - vv.height - vv.offsetTop;
      // Only update when the keyboard is actually open so we keep the cached
      // height while it's closed (so the next focus already sees the input
      // above where the keyboard will land).
      if (h > 100) setKbHeight(h);
    };
    vv.addEventListener('resize', onResize);
    vv.addEventListener('scroll', onResize);
    onResize();
    return () => {
      vv.removeEventListener('resize', onResize);
      vv.removeEventListener('scroll', onResize);
    };
  }, []);
  const activate = () => {
    // Focus synchronously inside the click handler so iOS treats this as a
    // user-initiated focus and opens the keyboard.
    const el = inputRef.current;
    if (el) el.focus();
    setActive(true);
  };
  const deactivate = () => {
    const el = inputRef.current;
    if (el) el.blur();
    setActive(false);
  };

  return (
    <>
      {/* The real input, always mounted just above the keyboard zone. Hidden
          via opacity + pointer-events when inactive so it doesn't intercept
          anything. */}
      <div
        style={{
          position: "fixed",
          bottom: `${kbHeight + 8}px`,
          left: "50%",
          transform: "translateX(-50%)",
          width: "100%",
          maxWidth: 480,
          zIndex: 160,
          padding: "0 12px",
          opacity: active ? 1 : 0,
          pointerEvents: active ? "auto" : "none",
          transition: "opacity 0.15s ease, bottom 0.2s ease",
        }}
      >
        <div style={{ position: "relative" }}>
          <input
            ref={inputRef}
            type="search"
            value={value}
            onChange={e => onChange(e.target.value)}
            onBlur={() => setActive(false)}
            placeholder={placeholder || "Search"}
            style={{
              width: "100%",
              background: "#fff",
              border: "none",
              borderRadius: 999,
              padding: "13px 40px 13px 44px",
              fontSize: 16,
              outline: "none",
              boxSizing: "border-box",
              WebkitAppearance: "none",
              boxShadow: "0 6px 20px rgba(10,22,40,0.18)",
            }}
          />
          <span style={{ position: "absolute", left: 20, top: "50%", transform: "translateY(-50%)", color: "#8899bb", fontSize: 17, pointerEvents: "none" }}>⌕</span>
          {value && (
            <button
              onMouseDown={e => { e.preventDefault(); onChange(""); }}
              aria-label="Clear search"
              style={{ position: "absolute", right: 14, top: "50%", transform: "translateY(-50%)", background: "#dde2ee", border: "none", borderRadius: "50%", width: 22, height: 22, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: "#666", fontSize: 13, lineHeight: 1, padding: 0 }}
            >×</button>
          )}
        </div>
      </div>

      {/* Tap-anywhere backdrop to dismiss while active. */}
      {active && (
        <div
          onClick={deactivate}
          style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, zIndex: 155, background: "rgba(10,22,40,0.08)" }}
        />
      )}

      {/* Bottom pill button. Hidden when active so the input at top owns the
          screen. */}
      <div
        style={{
          position: "fixed",
          bottom: NAV_CLEARANCE,
          left: "50%",
          transform: "translateX(-50%)",
          width: "100%",
          maxWidth: 480,
          zIndex: 150,
          padding: "0 12px",
          pointerEvents: active ? "none" : "auto",
          opacity: active ? 0 : 1,
          transition: "opacity 0.15s ease",
        }}
      >
        <button
          type="button"
          onClick={activate}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            width: "100%",
            background: "#fff",
            border: "none",
            borderRadius: 999,
            padding: "13px 18px",
            fontSize: 16,
            cursor: "pointer",
            boxShadow: "0 6px 20px rgba(10,22,40,0.18)",
            color: value ? "#222" : "#8899bb",
            textAlign: "left",
          }}
        >
          <span style={{ fontSize: 17 }}>⌕</span>
          <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value || (placeholder || "Search")}</span>
          {value && (
            <span
              role="button"
              aria-label="Clear search"
              onClick={e => { e.stopPropagation(); onChange(""); }}
              style={{ background: "#dde2ee", borderRadius: "50%", width: 22, height: 22, display: "flex", alignItems: "center", justifyContent: "center", color: "#666", fontSize: 13, lineHeight: 1 }}
            >×</span>
          )}
        </button>
      </div>
    </>
  );
}

// ─── Items Tab ────────────────────────────────────────────────────────────────
// Since migration 043 the price book is shared: every plumber reads the admin's
// items, only the owner can change them. myId decides which rows get a delete
// button — an item you cannot delete is somebody else's, and saying so is
// kinder than a × that fails against RLS.
function ItemsTab({ savedItems, onDelete, myId }) {
  const categories = [...new Set(savedItems.map(i => i.category))];
  return (
    <div style={{ padding: 12 }}>
      <div style={{ padding: "0 4px", marginBottom: 12 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 2, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif" }}>Saved Items</span>
      </div>
      {categories.map(cat => (
        <div key={cat} style={{ marginBottom: 16 }}>
          <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: ORANGE, letterSpacing: 1.5, textTransform: "uppercase", padding: "0 4px", marginBottom: 6 }}>{cat}</div>
          {savedItems.filter(i => i.category === cat).map(item => (
            <div key={item.id} style={{ ...S.card, padding: "10px 14px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 14 }}>
                {item.name}
                {myId && item.ownerId && item.ownerId !== myId && (
                  <span style={{ fontSize: 10, color: "#8899bb", marginLeft: 6, letterSpacing: 0.5, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Shared</span>
                )}
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, color: ORANGE }}>{fmt(item.price)}</span>
                {onDelete && (!myId || !item.ownerId || item.ownerId === myId) && <button onClick={() => { if (confirm(`Remove "${item.name}"?`)) onDelete(item.id); }} style={{ background: "none", border: "none", cursor: "pointer", padding: "2px 4px", color: "#cc4444", fontSize: 16, lineHeight: 1 }}>×</button>}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

// ─── Payments Tab ─────────────────────────────────────────────────────────────
// ─── Notifications Bell ───────────────────────────────────────────────────────────
// Header bell + dropdown panel listing recent notifications. Subscribes
// to a Supabase realtime channel so the badge updates the moment a
// payment lands while the app is open. Tapping a notification marks it
// read and (if it has an invoice_id) navigates the app to that invoice.
function NotificationsBell({ onOpenInvoice, onOpenClient, onOpenMessages }) {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  // If the notifications table doesn't exist yet (migration 011 not applied),
  // we hide the bell entirely instead of spamming the console + showing a
  // useless empty bell. The first refresh detects this and flips the flag.
  const [available, setAvailable] = useState(true);
  const unread = items.filter(n => !n.read_at).length;

  const refresh = async () => {
    try { setItems(await db.listNotifications(50)); }
    catch (e) {
      // PGRST205 = table not in schema cache. Treat as "feature not yet enabled"
      // and silently disable the bell so it doesn't crash the rest of the UI.
      if (e?.code === 'PGRST205' || /notifications/i.test(e?.message || '')) {
        setAvailable(false);
      } else {
        console.error('listNotifications failed:', e);
      }
    }
  };

  useEffect(() => {
    refresh();
    let channel;
    try {
      channel = db.subscribeNotifications((row) => {
        setItems(prev => {
          if (prev.some(n => n.id === row.id)) return prev;
          return [row, ...prev].slice(0, 50);
        });
      });
    } catch {}
    const t = setInterval(refresh, 60000);
    return () => { try { db.unsubscribeChannel(channel); } catch {} clearInterval(t); };
  }, []);

  if (!available) return null;

  const handleClick = async (n) => {
    if (!n.read_at) {
      try { await db.markNotificationRead(n.id); } catch {}
      setItems(prev => prev.map(x => x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x));
    }
    setOpen(false);
    // Texts and Yelp go to the thread, then anything with an invoice, then a
    // client profile. No target: the panel just closes, as before.
    if (n.type === 'yelp' && n.data?.lead_id) onOpenMessages?.(n.data);
    else if (n.type === 'sms' && (n.data?.client_id || n.data?.phone)) onOpenMessages?.(n.data);
    else if (n.invoice_id) onOpenInvoice?.(n.invoice_id);
    else if (n.data?.client_id) onOpenClient?.(n.data.client_id);
  };

  const handleMarkAllRead = async () => {
    try { await db.markAllNotificationsRead(); } catch {}
    setItems(prev => prev.map(x => x.read_at ? x : { ...x, read_at: new Date().toISOString() }));
  };

  const fmtTime = (iso) => {
    const t = new Date(iso);
    const diff = (Date.now() - t.getTime()) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
    return t.toLocaleDateString();
  };

  const iconForType = (type) => {
    if (type === 'payment') return { name: 'payment', color: '#27ae60' };
    if (type === 'estimate_signed') return { name: 'pen', color: ORANGE };
    if (type === 'invoice_open') return { name: 'eye', color: '#2980b9' };
    return { name: 'bell', color: '#888' };
  };

  return (
    <>
      <button
        onClick={() => setOpen(o => !o)}
        aria-label="Notifications"
        style={{ position: 'relative', width: 36, height: 36, background: 'transparent', borderRadius: 8, border: `2px solid ${ORANGE}`, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}
      >
        <Icon name="bell" size={18} color={ORANGE} />
        {unread > 0 && (
          <span style={{ position: 'absolute', top: -4, right: -4, background: ORANGE, color: '#fff', fontSize: 10, fontWeight: 700, minWidth: 18, height: 18, borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px', border: `2px solid ${NAVY}` }}>
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && createPortal(
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, background: 'transparent', zIndex: 9000 }} />
          <div style={{ position: 'fixed', top: 56, right: 16, width: 'min(360px, calc(100vw - 32px))', maxHeight: 'min(70vh, 520px)', background: '#fff', borderRadius: 12, boxShadow: '0 8px 32px rgba(0,0,0,0.25)', zIndex: 9001, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '12px 14px', borderBottom: '1px solid #eaecf0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: '#f8f9fc' }}>
              <div style={{ fontWeight: 700, color: NAVY, fontSize: 14 }}>Notifications</div>
              {unread > 0 && (
                <button onClick={handleMarkAllRead} style={{ background: 'none', border: 'none', color: ORANGE, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0 }}>
                  Mark all read
                </button>
              )}
            </div>
            <div style={{ overflowY: 'auto', flex: 1 }}>
              {items.length === 0 ? (
                <div style={{ padding: '32px 16px', textAlign: 'center', color: '#888', fontSize: 13 }}>
                  No notifications yet.
                </div>
              ) : items.map(n => {
                const ic = iconForType(n.type);
                return (
                  <button
                    key={n.id}
                    onClick={() => handleClick(n)}
                    style={{ width: '100%', display: 'flex', gap: 10, padding: '12px 14px', background: n.read_at ? '#fff' : '#fff8f3', border: 'none', borderBottom: '1px solid #f0f2f6', cursor: 'pointer', textAlign: 'left' }}
                  >
                    <div style={{ width: 32, height: 32, borderRadius: 16, background: `${ic.color}22`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <Icon name={ic.name} size={16} color={ic.color} />
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: NAVY, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.title}</span>
                        <span style={{ fontSize: 11, color: '#888', fontWeight: 400, flexShrink: 0 }}>{fmtTime(n.created_at)}</span>
                      </div>
                      <div style={{ fontSize: 12, color: '#556', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.body}</div>
                    </div>
                    {!n.read_at && <div style={{ width: 8, height: 8, borderRadius: 4, background: ORANGE, alignSelf: 'center', flexShrink: 0 }} />}
                  </button>
                );
              })}
            </div>
          </div>
        </>,
        document.body
      )}
    </>
  );
}

function PaymentsTab({ invoices }) {

  const allPayments = [];
  invoices.forEach(inv => {
    // Skip estimates, same guard the Reports tab uses in sumPayments. A down
    // payment recorded on an estimate is copied onto the invoice it converts
    // into, so counting both sides double-counted the money: "Total Received"
    // read $613,050.40 against a true $594,390.72 (audit 2026-10-16).
    if (inv.type === "estimate") return;
    (inv.payments || []).forEach(p => allPayments.push({ ...p, invoiceId: inv.id, client: inv.client }));
  });
  allPayments.sort((a, b) => (a.date < b.date ? 1 : -1));

  const totalPaid = allPayments.reduce((s, p) => s + p.amount, 0);

  return (
    <div>
      <div style={{ background: NAVY2, padding: "12px 16px" }}>
        <div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Total Received</div>
        <div style={{ color: "#4ecb71", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20 }}>{fmt(totalPaid)}</div>
      </div>
      <div style={{ padding: "12px 12px 0" }}>
        {allPayments.length === 0 ? (
          <div style={{ padding: "48px 24px", textAlign: "center" }}>
            <Icon name="dollar" size={48} color="#dde2ee" />
            <div style={{ fontSize: 16, fontWeight: 600, color: "#888", marginTop: 16 }}>No Payments Yet</div>
            <div style={{ fontSize: 13, color: "#aaa", marginTop: 8 }}>Payments recorded on invoices will appear here</div>
          </div>
        ) : allPayments.map((p, i) => {
          const { glyph: char, color } = methodStyle(p.method);
          return (
            <div key={i} style={{ ...S.card, padding: "12px 14px", display: "flex", alignItems: "center", gap: 12 }}>
              <div style={{ width: 42, height: 42, borderRadius: "50%", background: color + "18", border: `2px solid ${color}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <span style={{ fontSize: 13, fontWeight: 800, color, fontFamily: "'Barlow Condensed', sans-serif" }}>{char}</span>
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: "#2980b9" }}>{fmt(p.amount)}</div>
                <div style={{ fontSize: 12, color: "#888", marginTop: 1 }}>{p.invoiceId} · {p.client}</div>
              </div>
              <div style={{ textAlign: "right", flexShrink: 0 }}>
                <div style={{ fontSize: 12, color: "#aaa" }}>{fmtDate(p.date)}</div>
                <div style={{ fontSize: 12, fontWeight: 600, color: "#666", marginTop: 2 }}>{canonicalMethod(p.method)}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Calendar Tab ─────────────────────────────────────────────────────────────
// ─── Calendar date helpers ────────────────────────────────────────────────────
const CAL_VIEWS = [
  // Agenda first: it is the one that answers "what is coming up" without
  // tapping a day, which is the question the grid views make you work for.
  { id: "agenda", label: "Agenda", days: 0 },
  { id: "day",   label: "Day",   days: 1 },
  { id: "3day",  label: "3 Day", days: 3 },
  { id: "week",  label: "Week",  days: 7 },
  { id: "month", label: "Month", days: 0 },
];
// How far forward the agenda looks. Two months is past the end of any job
// currently on the books and still one Google fetch.
const CAL_AGENDA_DAYS = 60;
const CAL_HOUR_PX = 52;
// Pinch range. Below ~0.6 the hour labels collide, above ~2.2 a week no longer
// fits across a phone.
const CAL_ZOOM_MIN = 0.6;
const CAL_ZOOM_MAX = 2.2;
const calClampZoom = (z) => Math.min(CAL_ZOOM_MAX, Math.max(CAL_ZOOM_MIN, z));

const calYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const calParseYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const calAddDays = (d, n) => { const c = new Date(d); c.setDate(c.getDate() + n); return c; };
const calStartOfWeek = (d) => calAddDays(d, -d.getDay());

// Google returns instants with an offset. Read them back in Hawaii time rather
// than the device's zone, so an event never lands on the wrong day or hour for
// someone whose phone is travelling.
function calZonedParts(iso) {
  const dt = new Date(iso);
  if (isNaN(dt)) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: GCal.TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(dt).reduce((a, p) => (p.type !== "literal" ? { ...a, [p.type]: p.value } : a), {});
  const hour = parseInt(parts.hour, 10) % 24; // hour12:false renders midnight as 24
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: hour * 60 + parseInt(parts.minute, 10) };
}

const calFmtTime = (mins) => {
  const h = Math.floor(mins / 60), m = mins % 60;
  const ampm = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12}${ampm}` : `${h12}:${String(m).padStart(2, "0")}${ampm}`;
};

// Side-by-side lanes for events that overlap in time.
//
// Width is decided per cluster of mutually overlapping events, not per day. A
// day with two events colliding at 9am and one on its own at 4pm should render
// the 4pm block full width — using the day's maximum lane count everywhere
// would squeeze it to half for no reason.
//
// Returns new objects; the source events live inside a useMemo and must not be
// mutated, or lane numbers from one view would leak into another.
function calAssignLanes(evs) {
  const sorted = [...evs].sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);
  const out = [];
  let cluster = [];
  let clusterEnd = -1;

  const flush = () => {
    if (!cluster.length) return;
    const laneEnds = [];
    const placed = cluster.map(ev => {
      let lane = laneEnds.findIndex(end => end <= ev.startMin);
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(0); }
      laneEnds[lane] = ev.endMin;
      return { ...ev, _lane: lane };
    });
    const lanes = Math.max(1, laneEnds.length);
    placed.forEach(ev => out.push({ ...ev, _lanes: lanes }));
    cluster = [];
    clusterEnd = -1;
  };

  sorted.forEach(ev => {
    if (cluster.length && ev.startMin >= clusterEnd) flush();
    cluster.push(ev);
    clusterEnd = Math.max(clusterEnd, ev.endMin);
  });
  flush();
  return out;
}

// ─── Time-slot grid (Day / 3 Day / Week) ──────────────────────────────────────
// Google-Calendar-style: hour rows down the side, one column per day, events
// drawn as blocks positioned and sized by their real start and end.
function CalendarTimeGrid({ days, eventsByDate, onSelectDay, selectedDay, onOpenInvoice, zoom = 1 }) {
  // Pinching scales the hour row rather than CSS-transforming the grid, so text
  // stays crisp and the scroll position keeps meaning the same time of day.
  const hourPx = Math.round(CAL_HOUR_PX * zoom);
  const scrollRef = useRef(null);
  const todayStr = today();

  const timed = days.flatMap(d => (eventsByDate[d] || []).filter(e => !e.allDay));
  // The full day, midnight to midnight. An earlier version cropped the grid to
  // fit the events on screen, which quietly hid any hour nothing was booked in
  // — you could not scroll to 5am to schedule something there, because 5am was
  // not drawn. Emergency call-outs do not keep office hours.
  const startHour = 0;
  const endHour = 24;
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i);
  const pxPerMin = hourPx / 60;
  const bodyHeight = (endHour - startHour) * hourPx;

  // Open on the working day rather than at midnight — but if something is
  // booked earlier than that, start there instead so it is not off-screen.
  const earliestMin = timed.length ? Math.min(...timed.map(e => e.startMin)) : 8 * 60;
  const openAtHour = Math.max(0, Math.min(8, Math.floor(earliestMin / 60) - 1));
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = Math.max(0, openAtHour * hourPx - 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAtHour, days[0], hourPx]);

  // Red "now" line, only when today is one of the visible columns.
  const [nowMin, setNowMin] = useState(() => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); });
  useEffect(() => {
    const t = setInterval(() => { const n = new Date(); setNowMin(n.getHours() * 60 + n.getMinutes()); }, 60000);
    return () => clearInterval(t);
  }, []);
  const showNow = days.includes(todayStr) && nowMin >= startHour * 60 && nowMin <= endHour * 60;

  const allDayRows = days.map(d => (eventsByDate[d] || []).filter(e => e.allDay));
  const hasAllDay = allDayRows.some(r => r.length);
  const GUTTER = 44;
  const DAYNAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  return (
    <div style={{ background: "#fff", borderRadius: 12, margin: "10px 10px 0", overflow: "hidden", boxShadow: "0 1px 4px rgba(0,0,0,0.06)" }}>
      {/* Day headers */}
      <div style={{ display: "flex", borderBottom: "1px solid #eef1f7" }}>
        <div style={{ width: GUTTER, flexShrink: 0 }} />
        {days.map(d => {
          const dt = calParseYmd(d);
          const isToday = d === todayStr;
          const isSel = d === selectedDay;
          return (
            <div key={d} onClick={() => onSelectDay?.(d)} style={{ flex: 1, minWidth: 0, textAlign: "center", padding: "7px 2px", cursor: "pointer", background: isSel ? "#fff6f2" : "transparent" }}>
              <div style={{ fontSize: 10, color: "#8899bb", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase" }}>{DAYNAMES[dt.getDay()]}</div>
              <div style={{ fontSize: 15, fontWeight: isToday ? 700 : 500, color: isToday ? "#fff" : "#333", background: isToday ? ORANGE : "transparent", borderRadius: "50%", width: 26, height: 26, lineHeight: "26px", margin: "2px auto 0" }}>{dt.getDate()}</div>
            </div>
          );
        })}
      </div>

      {/* All-day strip — follow-up reminders and Google all-day events */}
      {hasAllDay && (
        <div style={{ display: "flex", borderBottom: "1px solid #eef1f7", background: "#fafbfd" }}>
          <div style={{ width: GUTTER, flexShrink: 0, fontSize: 9, color: "#aab", textAlign: "right", paddingRight: 6, paddingTop: 6, fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: 0.5 }}>ALL DAY</div>
          {days.map((d, i) => (
            <div key={d} style={{ flex: 1, minWidth: 0, padding: "4px 2px", borderLeft: "1px solid #f2f4f9" }}>
              {allDayRows[i].map((ev, j) => (
                <div key={j} title={ev.label}
                  onClick={ev.invoiceId ? () => onOpenInvoice?.(ev.invoiceId) : undefined}
                  style={{ background: ev.color, color: "#fff", borderRadius: 4, fontSize: 10, padding: "2px 4px", marginBottom: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", cursor: ev.invoiceId ? "pointer" : "default" }}>{ev.label}</div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Hour grid */}
      {/* overscrollBehavior contain stops a flick that reaches the end of the
          grid from continuing into the page behind it. */}
      <div ref={scrollRef} style={{ maxHeight: Math.round(420 * Math.min(zoom, 1.35)), overflowY: "auto", WebkitOverflowScrolling: "touch", overscrollBehavior: "contain" }}>
        <div style={{ display: "flex", position: "relative", height: bodyHeight }}>
          {/* Hour labels */}
          <div style={{ width: GUTTER, flexShrink: 0, position: "relative" }}>
            {hours.map((h, i) => (
              <div key={h} style={{ position: "absolute", top: i * hourPx - 6, right: 6, fontSize: 10, color: "#aab" }}>{calFmtTime(h * 60)}</div>
            ))}
          </div>
          {/* Day columns */}
          {days.map(d => {
            const evs = calAssignLanes((eventsByDate[d] || []).filter(e => !e.allDay));
            return (
              <div key={d} style={{ flex: 1, minWidth: 0, position: "relative", borderLeft: "1px solid #f2f4f9" }}>
                {hours.map((h, i) => (
                  <div key={h} style={{ position: "absolute", top: i * hourPx, left: 0, right: 0, height: hourPx, borderTop: "1px solid #f2f4f9" }} />
                ))}
                {evs.map((ev, j) => {
                  const top = (ev.startMin - startHour * 60) * pxPerMin;
                  const height = Math.max(18, (ev.endMin - ev.startMin) * pxPerMin - 2);
                  const w = 100 / ev._lanes;
                  return (
                    <div key={j} title={`${calFmtTime(ev.startMin)} ${ev.label}`}
                      onClick={ev.invoiceId ? () => onOpenInvoice?.(ev.invoiceId) : undefined}
                      style={{
                      position: "absolute", top, height,
                      left: `calc(${ev._lane * w}% + 2px)`, width: `calc(${w}% - 4px)`,
                      background: ev.color, borderRadius: 5, padding: "2px 4px",
                      color: "#fff", overflow: "hidden", boxSizing: "border-box",
                      fontSize: 10, lineHeight: 1.25,
                      cursor: ev.invoiceId ? "pointer" : "default",
                    }}>
                      <div style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ev.label}</div>
                      {height > 30 && <div style={{ opacity: 0.85, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{calFmtTime(ev.startMin)}</div>}
                    </div>
                  );
                })}
                {showNow && d === todayStr && (
                  <div style={{ position: "absolute", top: (nowMin - startHour * 60) * pxPerMin, left: 0, right: 0, height: 2, background: "#e53935", zIndex: 3 }}>
                    <div style={{ position: "absolute", left: -3, top: -3, width: 8, height: 8, borderRadius: "50%", background: "#e53935" }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ─── Agenda (rolling list) ──────────────────────────────────────────────────
// Everything scheduled from the anchor date forward, in order, grouped by day.
// Days with nothing on them are skipped: this is a list of what is coming, not
// a calendar with holes in it. No grid above it, so the first job is the first
// thing on screen.
const AG_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const AG_MONS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function CalendarAgenda({ days, eventsByDate, onOpenInvoice, loading }) {
  const todayStr = today();
  const rows = days.filter(d => (eventsByDate[d] || []).length);

  if (!rows.length) {
    return (
      <div style={{ padding: "34px 16px", textAlign: "center", fontSize: 13, color: "#bbb" }}>
        {loading ? "Loading events…" : "Nothing scheduled in this window"}
      </div>
    );
  }

  return (
    <div style={{ padding: "4px 10px 0" }}>
      {rows.map(d => {
        const evs = [...(eventsByDate[d] || [])]
          .sort((a, b) => (a.allDay ? -1 : b.allDay ? 1 : a.startMin - b.startMin));
        const dt = calParseYmd(d);
        const isToday = d === todayStr;
        return (
          <div key={d} style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 7, padding: "0 4px 6px" }}>
              <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 15, letterSpacing: 0.5, textTransform: "uppercase", color: isToday ? ORANGE : NAVY }}>
                {isToday ? "Today" : AG_DAYS[dt.getDay()]}
              </span>
              <span style={{ fontSize: 12, color: "#99a" }}>{AG_MONS[dt.getMonth()]} {dt.getDate()}</span>
              <span style={{ flex: 1, height: 1, background: "#eef1f7" }} />
              <span style={{ fontSize: 11, color: "#bbc" }}>{evs.length}</span>
            </div>
            {evs.map((ev, i) => (
              <div key={i}
                onClick={ev.invoiceId ? () => onOpenInvoice?.(ev.invoiceId) : undefined}
                style={{ background: "#fff", borderRadius: 10, padding: "10px 13px", marginBottom: 6, display: "flex", alignItems: "center", gap: 10, boxShadow: "0 1px 4px rgba(0,0,0,0.06)", borderLeft: `4px solid ${ev.color}`, cursor: ev.invoiceId ? "pointer" : "default" }}>
                <div style={{ width: 50, flexShrink: 0, fontSize: 11, fontWeight: 700, color: "#667", fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: 0.3 }}>
                  {ev.allDay ? "ALL DAY" : calFmtTime(ev.startMin)}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: "#1a1a1a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ev.label}</div>
                  <div style={{ fontSize: 11, color: "#aaa", marginTop: 1 }}>
                    {!ev.allDay && <span>to {calFmtTime(ev.endMin)} · </span>}
                    {CAL_LEGEND.find(([k]) => k === ev.kind)?.[1]?.label || "Event"}
                    {ev.invoiceId && <span style={{ color: ORANGE, fontWeight: 600 }}> · {ev.invoiceId}</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function CalendarTab({ isAdmin, invoices, gcalAuthed, gcalMissing, onAuthChange, defaultJobMinutes, onOpenInvoice, focusDate, onFocusConsumed, onEventsFetched }) {
  const [view, setView] = useState(() => {
    try { return localStorage.getItem("higrade_cal_view") || "3day"; } catch { return "3day"; }
  });
  const setViewPersist = (v) => { setView(v); try { localStorage.setItem("higrade_cal_view", v); } catch {} };

  const [anchor, setAnchor] = useState(() => (focusDate ? calParseYmd(focusDate) : new Date()));
  const [selectedDay, setSelectedDay] = useState(focusDate || today());
  const [gcalEvents, setGcalEvents] = useState([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [authError, setAuthError] = useState("");

  // Pinch zoom. Persisted, because the size that reads well on the truck is not
  // the size that reads well at the shop and neither should be re-set daily.
  const [zoom, setZoom] = useState(() => {
    try { const z = parseFloat(localStorage.getItem("higrade_cal_zoom")); return isNaN(z) ? 1 : calClampZoom(z); }
    catch { return 1; }
  });

  // Which kinds the key is hiding. Also persisted: a filter set on site should
  // still be set when the app is reopened.
  const [hiddenKinds, setHiddenKinds] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem("higrade_cal_hidden") || "[]")); }
    catch { return new Set(); }
  });
  const toggleKind = (k) => setHiddenKinds(prev => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    try { localStorage.setItem("higrade_cal_hidden", JSON.stringify([...next])); } catch {}
    return next;
  });

  useEffect(() => {
    if (!focusDate) return;
    setAnchor(calParseYmd(focusDate));
    setSelectedDay(focusDate);
    onFocusConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusDate]);

  const year = anchor.getFullYear();
  const month = anchor.getMonth();

  // The dates this view covers. Empty for month, which uses its own grid.
  const viewDays = useMemo(() => {
    if (view === "month") return [];
    if (view === "agenda") {
      return Array.from({ length: CAL_AGENDA_DAYS }, (_, i) => calYmd(calAddDays(anchor, i)));
    }
    const n = view === "day" ? 1 : view === "3day" ? 3 : 7;
    const start = view === "week" ? calStartOfWeek(anchor) : anchor;
    return Array.from({ length: n }, (_, i) => calYmd(calAddDays(start, i)));
  }, [view, anchor]);

  // Fetch window follows the view rather than always pulling a whole month.
  const [rangeStart, rangeEnd] = useMemo(() => {
    if (view === "month" || !viewDays.length) {
      return [new Date(year, month, 1), new Date(year, month + 1, 0, 23, 59, 59)];
    }
    const s = calParseYmd(viewDays[0]);
    const e = calParseYmd(viewDays[viewDays.length - 1]);
    e.setHours(23, 59, 59);
    return [s, e];
  }, [view, viewDays, year, month]);

  useEffect(() => {
    if (!gcalAuthed || !GCal.isConfigured()) return;
    let cancelled = false;
    setLoadingEvents(true);
    GCal.listEvents(rangeStart, rangeEnd)
      .then(evs => {
        if (cancelled) return;
        setGcalEvents(evs);
        setLoadingEvents(false);
        // Same events, no extra call: bring stored visits back in step.
        onEventsFetched?.(evs);
      })
      .catch(() => { if (!cancelled) setLoadingEvents(false); });
    return () => { cancelled = true; };
  }, [gcalAuthed, rangeStart.getTime(), rangeEnd.getTime()]);

  const [connecting, setConnecting] = useState(false);
  const handleSignIn = async () => {
    setAuthError("");
    setConnecting(true);
    try {
      // Opens Google's consent screen in a popup and resolves once the server
      // has stored the refresh token. One time only — this is the last time
      // this button gets tapped unless the grant is revoked in Google.
      const ok = await GCal.connect();
      onAuthChange(ok);
      if (!ok) setAuthError("Connection was not completed. Try again.");
    }
    catch (e) { setAuthError(e.message || "Sign-in failed"); }
    finally { setConnecting(false); }
  };
  const handleSignOut = async () => {
    await GCal.disconnect();
    onAuthChange(false);
    setGcalEvents([]);
  };

  // ── One list of events, with the duplicate scheduled jobs merged ────────────
  // A job that synced to Google exists twice: once as invoice.gcalDate and
  // again as the Google event it created. As dots that was invisible; as blocks
  // it would draw two overlapping bars. Match them on gcalEventId, keep the
  // invoice's label, and take the real start and end from the Google copy —
  // which is also the only place a job's duration is recorded.
  const eventsByDate = useMemo(() => {
    const out = {};
    const push = (ev) => { (out[ev.date] = out[ev.date] || []).push(ev); };
    const gcalById = new Map();
    gcalEvents.forEach(ev => { if (ev.id) gcalById.set(ev.id, ev); });
    const merged = new Set();
    // Events some visit already points at, so the fallback match below never
    // folds one job's event into another.
    const claimed = calClaimedEventIds(invoices);
    // "DOCID|date|startMin" for every job block drawn, so a leftover duplicate
    // event for the same booking can be recognised below.
    const drawnJobs = new Set();

    // How long this job runs, best source first: what was saved on the invoice,
    // then the length of its Google event, then the shared default.
    const fallbackMins = defaultJobMinutes || DEFAULT_JOB_MINUTES;

    invoices.forEach(inv => {
      // A job can have several visits (migration 044). Fall back to the legacy
      // single-appointment fields for a row that predates it, so nothing
      // disappears from the calendar before the backfill runs.
      const visits = Array.isArray(inv.visits) && inv.visits.length
        ? inv.visits
        : (inv.gcalDate
            ? [{ start: inv.gcalDate.slice(0, 16), minutes: inv.gcalDurationMinutes, label: "", eventId: inv.gcalEventId }]
            : []);

      visits.forEach((visit, vi) => {
        if (!visit?.start) return;
        // A visit with no eventId may still have an event in Google, booked by
        // whoever wrote the visit. Fold it in here so it does not also draw as
        // a grey "Other" block; the sync stores the link on its next pass.
        let linked = visit.eventId ? gcalById.get(GCal.eventKey(visit.eventId)) : null;
        if (!visit.eventId) {
          linked = findUnlinkedEventForVisit(inv, visit, gcalEvents, claimed);
          if (linked) claimed.add(linked.id);
        }
        const s = linked?.start?.dateTime ? calZonedParts(linked.start.dateTime) : null;
        const e = linked?.end?.dateTime ? calZonedParts(linked.end.dateTime) : null;
        const stored = Number(visit.minutes) > 0 ? Number(visit.minutes) : null;
        let date, startMin, endMin;
        if (s) {
          merged.add(linked.id);
          date = s.date;
          startMin = s.minutes;
          const fromGoogle = e && e.date === s.date ? e.minutes - s.minutes : null;
          endMin = Math.min(24 * 60, s.minutes + (stored || fromGoogle || fallbackMins));
        } else {
          date = visit.start.slice(0, 10);
          startMin = (parseInt(visit.start.slice(11, 13), 10) || 0) * 60 + (parseInt(visit.start.slice(14, 16), 10) || 0);
          endMin = Math.min(24 * 60, startMin + (stored || fallbackMins));
        }
        // Read the same way as the event's Google title — work first, then who
        // — so the block on this grid and the block in Google Calendar are
        // recognisably the same appointment. The document number is left off
        // here because the row already prints it in its own colour.
        const who = inv.client || inv.id;
        const firstLine = (visit.label || "").trim().split("\n")[0].trim();
        // With no label of its own, every visit on a job would fall back to the
        // same first line item. Number them so three visits do not read as
        // three identical entries.
        const suffix = (!firstLine && visits.length > 1) ? ` · Visit ${vi + 1}` : "";
        const kind = visitKind(inv, visit);
        drawnJobs.add(`${String(inv.id).toUpperCase()}|${date}|${startMin}`);
        push({
          date, startMin, endMin,
          label: `${calJobWhat(inv, visit)} · ${who}${suffix}`,
          invoiceId: inv.id, color: JOB_KINDS[kind].hex, type: "job", kind,
        });
      });
      if (inv.followUpDate) {
        push({ date: inv.followUpDate, allDay: true, label: `Follow-up · ${inv.client || inv.id}`, invoiceId: inv.id, color: FOLLOWUP_KIND.hex, type: "followup", kind: "followup" });
      }
    });

    // Unlinked Google events are the whole shared calendar, not just this
    // person's jobs. RLS already limits `invoices`; this loop is the other
    // source, so only the admin gets it.
    if (isAdmin) gcalEvents.forEach(ev => {
      if (merged.has(ev.id)) return;
      if (ev.start?.date) { push({ date: ev.start.date, allDay: true, label: ev.summary || "Event", color: GCAL_OTHER.hex, type: "gcal", kind: "other" }); return; }
      const s = ev.start?.dateTime ? calZonedParts(ev.start.dateTime) : null;
      if (!s) return;
      // A second Google event for a booking already drawn as a job: the same
      // document number, starting at the same minute. Jobs synced before
      // v1.22.1 can carry one, made when the sync created a fresh event for a
      // visit whose original had lost its link. It stays in Google until
      // deleted there; it just stops drawing as a grey copy here.
      const ids = `${ev.summary || ""} ${ev.description || ""}`.match(/\b(?:EST|INV)\d{3,}\b/gi) || [];
      if (ids.some(id => drawnJobs.has(`${id.toUpperCase()}|${s.date}|${s.minutes}`))) return;
      const e = ev.end?.dateTime ? calZonedParts(ev.end.dateTime) : null;
      push({
        date: s.date, startMin: s.minutes,
        endMin: e && e.date === s.date ? Math.max(e.minutes, s.minutes + 15) : Math.min(24 * 60, s.minutes + 60),
        label: ev.summary || "Event", color: GCAL_OTHER.hex, type: "gcal", kind: "other",
      });
    });
    return out;
  }, [invoices, gcalEvents, defaultJobMinutes, isAdmin]);

  // Counted before filtering, so a chip can say how much it is hiding.
  const kindCounts = useMemo(() => {
    const c = {};
    Object.values(eventsByDate).forEach(list => list.forEach(ev => { c[ev.kind] = (c[ev.kind] || 0) + 1; }));
    return c;
  }, [eventsByDate]);

  // What the grids and lists actually draw. Filtering here rather than inside
  // eventsByDate keeps the counts above honest.
  const visibleByDate = useMemo(() => {
    if (!hiddenKinds.size) return eventsByDate;
    const out = {};
    Object.entries(eventsByDate).forEach(([d, list]) => {
      const keep = list.filter(ev => !hiddenKinds.has(ev.kind));
      if (keep.length) out[d] = keep;
    });
    return out;
  }, [eventsByDate, hiddenKinds]);

  // ── Navigation ─────────────────────────────────────────────────────────────
  const step = (dir) => setAnchor(a => {
    if (view === "month") { const n = new Date(a); n.setMonth(a.getMonth() + dir); return n; }
    // The agenda already runs two months forward, so stepping it moves by a
    // fortnight rather than by one screen.
    if (view === "agenda") return calAddDays(a, dir * 14);
    return calAddDays(a, dir * (view === "day" ? 1 : view === "3day" ? 3 : 7));
  });

  // ── Swipe to change period, pinch to resize the grid ───────────────────────
  // One pair of handlers on the wrapper around whichever grid is showing. A
  // swipe has to be decisive and mostly horizontal, or a flick down the hour
  // grid would jump the week every time.
  const swipe = useRef(null);
  const pinch = useRef(null);
  const onCalTouchStart = (e) => {
    if (e.touches.length === 2) {
      const [a, b] = e.touches;
      pinch.current = { d: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY), z: zoom };
      swipe.current = null;
    } else if (e.touches.length === 1) {
      swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    }
  };
  const onCalTouchMove = (e) => {
    if (e.touches.length !== 2 || !pinch.current) return;
    const [a, b] = e.touches;
    const d = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
    if (pinch.current.d <= 0) return;
    const next = calClampZoom(pinch.current.z * (d / pinch.current.d));
    // Kept on the ref as well as in state. touchend can arrive before React has
    // re-rendered with the new zoom, and reading the state variable there would
    // then persist the value from before the pinch.
    pinch.current.last = next;
    setZoom(next);
  };
  const onCalTouchEnd = (e) => {
    if (pinch.current) {
      // Only persist once the fingers are off, not on every move frame.
      if (e.touches.length === 0) {
        const z = pinch.current.last ?? pinch.current.z;
        try { localStorage.setItem("higrade_cal_zoom", String(z)); } catch {}
        pinch.current = null;
      }
      return;
    }
    const st = swipe.current;
    swipe.current = null;
    // The agenda is one continuous list; swiping it would fight the scroll.
    if (!st || view === "agenda" || !e.changedTouches?.length) return;
    const dx = e.changedTouches[0].clientX - st.x;
    const dy = e.changedTouches[0].clientY - st.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6 && Date.now() - st.t < 600) {
      step(dx < 0 ? 1 : -1);
    }
  };
  const goToday = () => { const n = new Date(); setAnchor(n); setSelectedDay(today()); };

  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  const MON_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const rangeLabel = (() => {
    if (view === "month") return `${MONTHS[month]} ${year}`;
    if (view === "agenda") {
      const a = calParseYmd(viewDays[0]);
      return `${MON_SHORT[a.getMonth()]} ${a.getDate()} onward`;
    }
    const a = calParseYmd(viewDays[0]);
    const b = calParseYmd(viewDays[viewDays.length - 1]);
    if (view === "day") return `${["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][a.getDay()]}, ${MON_SHORT[a.getMonth()]} ${a.getDate()}`;
    return a.getMonth() === b.getMonth()
      ? `${MON_SHORT[a.getMonth()]} ${a.getDate()} – ${b.getDate()}`
      : `${MON_SHORT[a.getMonth()]} ${a.getDate()} – ${MON_SHORT[b.getMonth()]} ${b.getDate()}`;
  })();

  // ── Month grid ─────────────────────────────────────────────────────────────
  const DAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
  const firstDayOfMonth = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < firstDayOfMonth; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  const selectedEvents = (visibleByDate[selectedDay] || [])
    .slice()
    .sort((a, b) => (a.allDay ? -1 : b.allDay ? 1 : a.startMin - b.startMin));

  return (
    <div style={{ paddingBottom: 20 }}>
      <div style={{ background: NAVY2, padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div>
          <div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Calendar</div>
          <div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20 }}>{rangeLabel}</div>
        </div>
        {GCal.isConfigured() && (gcalAuthed ? (
          <button onClick={handleSignOut} style={{ ...S.btn("ghost"), fontSize: 11, padding: "6px 10px" }}>Disconnect</button>
        ) : (
          <button onClick={handleSignIn} disabled={connecting} style={{ background: "#4285f4", color: "#fff", border: "none", borderRadius: 8, padding: "8px 12px", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 12, cursor: connecting ? "default" : "pointer", opacity: connecting ? 0.6 : 1, letterSpacing: 0.5 }}>{connecting ? "Connecting…" : "+ Google Calendar"}</button>
        ))}
      </div>
      {authError && <div style={{ background: "#fff0ee", padding: "8px 16px", fontSize: 12, color: "#cc4444" }}>{authError}</div>}

      {/* View switcher */}
      <div style={{ display: "flex", gap: 4, padding: "10px 12px 2px" }}>
        {CAL_VIEWS.map(v => (
          <button key={v.id} onClick={() => setViewPersist(v.id)} style={{
            flex: 1, padding: "7px 0", borderRadius: 8, border: "none", cursor: "pointer",
            fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, letterSpacing: 0.5,
            background: view === v.id ? NAVY : "#eef1f7", color: view === v.id ? "#fff" : "#667",
          }}>{v.label}</button>
        ))}
      </div>

      {/* The key. Every colour this tab can draw, with a count, and a tap hides
          that kind everywhere including the month dots. */}
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", padding: "8px 10px 0" }}>
        {CAL_LEGEND.map(([k, meta]) => {
          const off = hiddenKinds.has(k);
          return (
            <button key={k} onClick={() => toggleKind(k)} title={`${off ? "Show" : "Hide"} ${meta.label}`} style={{
              display: "flex", alignItems: "center", gap: 4, padding: "3px 7px",
              borderRadius: 20, cursor: "pointer", border: "1px solid #e2e7f0",
              background: off ? "#f5f6fa" : "#fff", opacity: off ? 0.55 : 1,
              fontSize: 10, fontWeight: 600, color: "#556", whiteSpace: "nowrap",
            }}>
              <span style={{
                width: 8, height: 8, borderRadius: "50%", flexShrink: 0, boxSizing: "border-box",
                background: off ? "transparent" : meta.hex,
                border: off ? `1.5px solid ${meta.hex}` : "none",
              }} />
              {meta.label}
              {kindCounts[k] > 0 && <span style={{ color: "#aab", fontWeight: 500 }}>{kindCounts[k]}</span>}
            </button>
          );
        })}
      </div>

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 16px 0" }}>
        <button onClick={() => step(-1)} style={{ background: "none", border: "none", cursor: "pointer", padding: 6 }}><Icon name="back" size={18} /></button>
        <button onClick={goToday} style={{ ...S.btn("ghost"), fontSize: 12, padding: "5px 14px" }}>Today</button>
        <button onClick={() => step(1)} style={{ background: "none", border: "none", cursor: "pointer", padding: 6, transform: "rotate(180deg)" }}><Icon name="back" size={18} /></button>
      </div>

      {/* touchAction pan-y leaves vertical scrolling to the browser and keeps
          horizontal drags and two-finger pinches for us. */}
      <div onTouchStart={onCalTouchStart} onTouchMove={onCalTouchMove} onTouchEnd={onCalTouchEnd} style={{ touchAction: "pan-y" }}>
      {view === "agenda" ? (
        <CalendarAgenda days={viewDays} eventsByDate={visibleByDate} onOpenInvoice={onOpenInvoice} loading={loadingEvents} />
      ) : view !== "month" ? (
        <CalendarTimeGrid days={viewDays} eventsByDate={visibleByDate} selectedDay={selectedDay} onSelectDay={setSelectedDay} onOpenInvoice={onOpenInvoice} zoom={zoom} />
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", padding: "6px 8px 0" }}>
            {DAYS.map(d => <div key={d} style={{ textAlign: "center", fontSize: 10, fontWeight: 700, color: "#8899bb", letterSpacing: 0.5, fontFamily: "'Barlow Condensed', sans-serif", padding: "4px 0", textTransform: "uppercase" }}>{d}</div>)}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2, padding: "0 8px" }}>
            {cells.map((day, i) => {
              if (!day) return <div key={i} />;
              const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
              const evs = visibleByDate[dateStr] || [];
              const isToday = dateStr === today();
              const isSel = dateStr === selectedDay;
              return (
                <div key={i} onClick={() => setSelectedDay(dateStr)} style={{ background: isSel ? NAVY : isToday ? "#fff3ee" : "#fff", borderRadius: 8, padding: "4px 3px", minHeight: Math.round(36 * zoom), cursor: "pointer", border: isToday && !isSel ? `1.5px solid ${ORANGE}` : "1.5px solid transparent", display: "flex", flexDirection: "column", alignItems: "center" }}>
                  <div style={{ fontSize: 13, fontWeight: isToday ? 700 : 400, color: isSel ? "#fff" : isToday ? ORANGE : "#333", marginBottom: 2 }}>{day}</div>
                  <div style={{ display: "flex", gap: 2, flexWrap: "wrap", justifyContent: "center" }}>
                    {evs.slice(0, zoom > 1.4 ? 6 : 3).map((ev, j) => <div key={j} style={{ width: 5, height: 5, borderRadius: "50%", background: isSel ? "#fff" : ev.color }} />)}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
      </div>

      {/* Agenda for the selected day — kept in every view but the agenda, which
          is already a list of exactly this. */}
      <div style={{ margin: "12px 12px 0" }}>
        {view !== "agenda" && <>
        <div style={{ fontSize: 11, fontWeight: 700, color: "#6677aa", letterSpacing: 1, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 8, padding: "0 4px" }}>{fmtDate(selectedDay)}</div>
        {selectedEvents.length === 0 ? (
          <div style={{ padding: "20px 16px", textAlign: "center" }}>
            {loadingEvents ? <div style={{ fontSize: 12, color: "#aaa" }}>Loading events…</div> : <div style={{ fontSize: 13, color: "#bbb" }}>No events</div>}
          </div>
        ) : selectedEvents.map((ev, i) => (
          <div key={i}
            onClick={ev.invoiceId ? () => onOpenInvoice?.(ev.invoiceId) : undefined}
            style={{ background: "#fff", borderRadius: 10, padding: "10px 14px", marginBottom: 8, display: "flex", alignItems: "center", gap: 10, boxShadow: "0 1px 4px rgba(0,0,0,0.06)", borderLeft: `3px solid ${ev.color}`, cursor: ev.invoiceId ? "pointer" : "default" }}>
            <Icon name={ev.type === "job" ? "calendar" : ev.type === "followup" ? "bell" : "clock"} size={15} color={ev.color} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: "#1a1a1a" }}>{ev.label}</div>
              <div style={{ fontSize: 11, color: "#aaa", marginTop: 1 }}>
                {!ev.allDay && <span>{calFmtTime(ev.startMin)}–{calFmtTime(ev.endMin)} · </span>}
                {CAL_LEGEND.find(([k]) => k === ev.kind)?.[1]?.label || "Event"}
                {ev.invoiceId && <span style={{ color: ORANGE, fontWeight: 600 }}> · {ev.invoiceId}</span>}
              </div>
            </div>
          </div>
        ))}
        </>}
        {gcalMissing.length > 0 && (
          <div style={{ background: "#fff8f0", borderRadius: 10, padding: "14px 16px", marginTop: 8, fontSize: 12, color: "#885522", textAlign: "center" }}>
            Calendar sync is not set up on the server. Missing in Vercel:{" "}
            <strong>{gcalMissing.join(", ")}</strong>
          </div>
        )}
        {gcalMissing.length === 0 && !gcalAuthed && (
          <div style={{ background: "#f0f7ff", borderRadius: 10, padding: "14px 16px", marginTop: 8, textAlign: "center" }}>
            <div style={{ fontSize: 13, color: "#555", marginBottom: 10 }}>Connect Google Calendar to see all your events and sync scheduled jobs</div>
            <button onClick={handleSignIn} disabled={connecting} style={{ background: "#4285f4", color: "#fff", border: "none", borderRadius: 8, padding: "9px 22px", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, cursor: connecting ? "default" : "pointer", opacity: connecting ? 0.6 : 1 }}>{connecting ? "Waiting for Google…" : "Connect Google Calendar"}</button>
            <div style={{ fontSize: 11, color: "#8899bb", marginTop: 8 }}>One time only. This stays connected on every device.</div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── In-Person Signature Modal ────────────────────────────────────────────────
// v1.60.2: also signs a change order in person (`co`: { label, seq, lines,
// total }); then it asks for the signer's printed name and onSave gets it.
function InPersonSignatureModal({ estimate, onClose, onSave, co }) {
  const canvasRef = useRef(null);
  const [drawing, setDrawing] = useState(false);
  const [isEmpty, setIsEmpty] = useState(true);
  const [signer, setSigner] = useState(co ? (estimate.client || "") : "");
  const t = calcTotals(estimate);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#0a1628";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, []);

  const getPos = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const src = e.touches?.[0] || e;
    return {
      x: (src.clientX - rect.left) * (canvas.width / rect.width),
      y: (src.clientY - rect.top) * (canvas.height / rect.height),
    };
  };

  const startDraw = (e) => { e.preventDefault(); const ctx = canvasRef.current.getContext("2d"); const p = getPos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); setDrawing(true); setIsEmpty(false); };
  const draw = (e) => { if (!drawing) return; e.preventDefault(); const ctx = canvasRef.current.getContext("2d"); const p = getPos(e); ctx.lineTo(p.x, p.y); ctx.stroke(); };
  const endDraw = (e) => { e.preventDefault(); setDrawing(false); };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setIsEmpty(true);
  };

  return (
    <div data-sig-modal data-no-swipe="true" style={{ position: "fixed", inset: 0, background: "#fff", zIndex: 9999, display: "flex", flexDirection: "column", fontFamily: "'Barlow', sans-serif" }}>
      <div style={{ background: NAVY, padding: "16px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
        <div>
          <div style={{ color: "#fff", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 17 }}>{estimate.client || "Client"}</div>
          <div style={{ color: ORANGE, fontSize: 12 }}>{co ? `${co.label} · ${fmt(co.total)}` : `${estimate.id || "Estimate"} · ${fmt(t.total)}`}</div>
        </div>
        <button onClick={onClose} style={{ background: "none", border: "none", color: "#8899bb", cursor: "pointer", fontSize: 26, lineHeight: 1 }}>✕</button>
      </div>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: 20, gap: 12, overflow: "hidden" }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: "#333" }}>{co ? `Sign to approve change order ${co.seq}` : "Sign to Approve Estimate"}</div>
          <div style={{ fontSize: 12, color: "#888", marginTop: 3 }}>Draw your signature in the box below</div>
        </div>
        {co && (
          <div data-co-sign-lines style={{ background: "#f8f9fc", borderRadius: 8, padding: "8px 12px", fontSize: 13, color: "#333", maxHeight: 150, overflowY: "auto" }}>
            {co.lines.map((l, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "2px 0" }}><span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{l.name}{Number(l.qty ?? 1) !== 1 ? ` x ${l.qty}` : ""}</span><span>{fmt(Number(l.qty ?? 1) * Number(l.price ?? 0))}</span></div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, borderTop: "1px solid #dde2ee", marginTop: 4, paddingTop: 4 }}><span>Total with tax</span><span>{fmt(co.total)}</span></div>
          </div>
        )}
        {co && <input aria-label="Signer name" value={signer} onChange={e => setSigner(e.target.value)} placeholder="Printed name" style={{ ...S.input, fontSize: 16 }} />}
        <canvas
          ref={canvasRef}
          width={600}
          height={240}
          style={{ width: "100%", flex: 1, border: "2px solid #dde2ee", borderRadius: 10, touchAction: "none", background: "#fff", cursor: "crosshair", maxHeight: 300 }}
          onMouseDown={startDraw}
          onMouseMove={draw}
          onMouseUp={endDraw}
          onMouseLeave={endDraw}
          onTouchStart={startDraw}
          onTouchMove={draw}
          onTouchEnd={endDraw}
        />
        <div style={{ textAlign: "center", color: "#bbb", fontSize: 12, marginTop: -6 }}>× Sign above the line</div>
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={clear} style={{ ...S.btn("ghost"), flex: 1, fontSize: 14 }}>Clear</button>
          <button onClick={() => onSave(canvasRef.current.toDataURL("image/png"), signer.trim())} disabled={isEmpty || (co && !signer.trim())} style={{ ...S.btn(isEmpty || (co && !signer.trim()) ? "ghost" : "primary"), flex: 2, fontSize: 15, opacity: isEmpty || (co && !signer.trim()) ? 0.5 : 1 }}>
            {co ? "✓ Approve change order" : "✓ Approve Estimate"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── PayPal Smart Buttons ─────────────────────────────────────────────────────
// Renders the official PayPal Smart Buttons inline. Server-driven flow:
// createOrder hits /api/paypal-create-order which derives the balance +
// surcharge from Supabase (so the customer can't tamper with the amount),
// then onApprove hits /api/paypal-capture-order which captures the payment
// and inserts a `payments` row. We invalidate the parent's data on success
// so the page flips to "Paid in full" without a manual refresh.
//
// The PayPal SDK is pulled from the CDN once per page mount; if it fails
// to load (offline, ad-blocker), we render a graceful fallback that links
// to the legacy _xclick checkout so the customer can still pay.
function PayPalCheckout({ token, invoiceId, balance, onPaid, clientId }) {
  const containerRef = useRef(null);
  const [status, setStatus] = useState('idle'); // idle | loading | ready | paid | error | unconfigured
  const [errorMsg, setErrorMsg] = useState('');
  const renderedRef = useRef(false);

  useEffect(() => {
    if (!clientId) { setStatus('unconfigured'); return; }
    if (renderedRef.current) return;
    renderedRef.current = true;
    setStatus('loading');

    // Reuse an existing SDK script tag if a prior mount already loaded it.
    const existing = document.querySelector('script[data-paypal-sdk="1"]');
    const onReady = () => {
      if (!window.paypal || !containerRef.current) {
        setStatus('error');
        setErrorMsg('PayPal failed to load. Please try again or pay by another method below.');
        return;
      }
      try {
        window.paypal.Buttons({
          style: { layout: 'vertical', color: 'gold', shape: 'rect', label: 'pay', height: 48 },

          createOrder: async () => {
            const res = await fetch('/api/paypal-create-order', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ token }),
            });
            const data = await res.json();
            if (!res.ok || !data.id) throw new Error(data.error || 'create_order_failed');
            return data.id;
          },

          onApprove: async (data) => {
            try {
              const res = await fetch('/api/paypal-capture-order', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ orderID: data.orderID }),
              });
              const out = await res.json();
              if (!res.ok || !out.ok) throw new Error(out.error || 'capture_failed');
              setStatus('paid');
              if (onPaid) onPaid(out);
            } catch (e) {
              setStatus('error');
              setErrorMsg('Payment captured but the receipt could not be saved. Please contact us at 808-444-5450 with your PayPal receipt.');
            }
          },

          onError: (err) => {
            console.error('[PayPal] error', err);
            setStatus('error');
            setErrorMsg('Something went wrong with PayPal. Please try again.');
          },
        }).render(containerRef.current).then(() => {
          if (status !== 'paid') setStatus('ready');
        });
      } catch (e) {
        console.error('[PayPal] render failed', e);
        setStatus('error');
        setErrorMsg(String(e?.message || e));
      }
    };

    if (existing && window.paypal) { onReady(); return; }
    if (existing) { existing.addEventListener('load', onReady); return; }

    const s = document.createElement('script');
    s.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}&currency=USD&intent=capture&enable-funding=venmo&disable-funding=credit,paylater`;
    s.async = true;
    s.dataset.paypalSdk = '1';
    s.onload = onReady;
    s.onerror = () => { setStatus('error'); setErrorMsg('PayPal could not be loaded.'); };
    document.head.appendChild(s);
  // We intentionally only run this once per mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === 'unconfigured') {
    // Fall back to legacy redirect link so the page stays usable until the
    // PayPal client ID is set in Vercel env.
    return (
      <a
        href={`https://www.paypal.com/cgi-bin/webscr?cmd=_xclick&business=higradeplumbing%40gmail.com&amount=${balance.toFixed(2)}&currency_code=USD&item_name=Invoice%20${encodeURIComponent(invoiceId)}&no_note=1&no_shipping=1`}
        target="_blank" rel="noopener noreferrer"
        style={{ display: 'inline-block', background: '#0070ba', color: '#fff', textDecoration: 'none', fontSize: 16, fontWeight: 700, padding: '12px 24px', borderRadius: 8, whiteSpace: 'nowrap' }}
      >Pay ${balance.toFixed(2)} with PayPal</a>
    );
  }

  if (status === 'paid') {
    return (
      <div style={{ background: '#e8f8ef', color: '#1f7a3a', borderRadius: 8, padding: '14px 18px', fontSize: 14, fontWeight: 600, textAlign: 'center' }}>
        ✓ Payment received — mahalo!
      </div>
    );
  }

  return (
    <div>
      <div ref={containerRef} style={{ minHeight: status === 'loading' ? 56 : 0 }} />
      {status === 'loading' && (
        <div style={{ color: '#888', fontSize: 13, textAlign: 'center', padding: '8px 0' }}>Loading PayPal…</div>
      )}
      {status === 'error' && (
        <div style={{ color: '#a3231b', background: '#fdecec', borderRadius: 8, padding: 10, fontSize: 13, marginTop: 6 }}>{errorMsg}</div>
      )}
    </div>
  );
}

// ─── Public Viewer (trackable invoice/estimate link) ─────────────────────────
// Customers receive an email containing a link like /v/<token>. This page
// loads the invoice from /api/public-invoice (which runs server-side with
// the service-role key and is scoped to view_token only). The serverless
// route is required because RLS now blocks anon reads on the invoices
// table — we don't want random visitors fishing in our data.
//
// /api/track-open is also pinged once per mount so the activity log gets
// an "opened" entry.
function PublicViewerPage({ token }) {
  const [state, setState] = useState({ loading: true, error: null, invoice: null, items: [], payments: [], photos: [], company: null });
  const trackedRef = useRef(false);

  // Reactive viewport-width detection so the page switches between the
  // mobile-optimized layout and a desktop "paper" layout (modeled after the
  // printable PDF) whenever the window is resized or the device rotates.
  // IMPORTANT: this hook must live above any early returns so the hook count
  // stays stable between the initial "loading" render and the data render.
  // Otherwise React throws #310 ("rendered more hooks than during the
  // previous render") and the page goes blank.
  const [vw, setVw] = useState(typeof window !== 'undefined' ? window.innerWidth : 1024);
  useEffect(() => {
    const onResize = () => setVw(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(api(`/api/public-invoice?token=${encodeURIComponent(token)}`));
        if (r.status === 404) {
          if (!cancelled) setState(s => ({ ...s, loading: false, error: 'Link not found' }));
          return;
        }
        if (!r.ok) throw new Error(`Server returned ${r.status}`);
        const { invoice, items, payments, photos, dates, changeOrders, coJobId } = await r.json();
        if (cancelled) return;
        setState({ loading: false, error: null, invoice, items: items || [], payments: payments || [], photos: photos || [], dates: dates || null, changeOrders: changeOrders || [], coJobId: coJobId || null });
        // Fire-and-forget open tracker. Guarded so React StrictMode double
        // mount doesn't double-log; the server also de-dupes by IP/hour.
        if (!trackedRef.current) {
          trackedRef.current = true;
          fetch(api(`/api/track-open?token=${encodeURIComponent(token)}`), { method: 'POST' }).catch(() => {});
        }
      } catch (e) {
        if (!cancelled) setState({ loading: false, error: e.message || 'Error loading', invoice: null, items: [], payments: [], photos: [] });
      }
    })();
    return () => { cancelled = true; };
  }, [token]);

  if (state.loading) return (
    <div style={{ fontFamily: "'Barlow', sans-serif", display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', background: LIGHT, color: '#888' }}>Loading…</div>
  );
  if (state.error || !state.invoice) return (
    <div style={{ fontFamily: "'Barlow', sans-serif", display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', background: LIGHT, padding: 24, textAlign: 'center' }}>
      <div style={{ width: 64, height: 64, borderRadius: '50%', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12, boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}>
        <Icon name="invoice" size={28} color="#aaa" />
      </div>
      <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 22, color: NAVY, marginBottom: 6 }}>Link not available</div>
      <div style={{ color: '#888', fontSize: 14, maxWidth: 320 }}>This invoice link is no longer valid. Please contact HI Grade Plumbing for a fresh copy.</div>
      <div style={{ color: '#aaa', fontSize: 12, marginTop: 16 }}>808-444-5450 · higradeplumbing@gmail.com</div>
    </div>
  );

  // Adapt the row + child rows back to the in-app shape so we can reuse PDFPreview.
  const invForm = {
    id: state.invoice.id,
    type: state.invoice.type,
    client: state.invoice.client_name || '',
    date: state.invoice.date,
    dueDate: state.invoice.due_date,
    status: state.invoice.status,
    tax: parseFloat(state.invoice.tax ?? 4.712),
    discount: parseFloat(state.invoice.discount ?? 0),
    discountType: state.invoice.discount_type || '$',
    notes: state.invoice.notes || '',
    clientInfo: state.invoice.client_info || null,
    billingAddress: state.invoice.billing_address || null,
    jobAddress: state.invoice.job_address || null,
    showBillingAddress: state.invoice.show_billing_address ?? true,
    sentAt: state.dates?.sentAt || null,
    signedAt: state.dates?.signedAt || null,
    jobStartedOn: state.dates?.jobStartedOn || null,
    jobCompletedOn: state.dates?.jobCompletedOn || null,
    items: (state.items || []).sort((a, b) => a.sort_order - b.sort_order).map(it => ({
      name: it.name || '',
      desc: it.description ?? it.desc ?? '',
      qty: parseFloat(it.qty ?? 1),
      price: parseFloat(it.price ?? 0),
      unit: it.unit || 'ea',
      discount: parseFloat(it.discount ?? 0),
      discountType: it.discount_type || '%',
      taxable: it.taxable !== false,
    })),
    payments: (state.payments || []).map(p => ({
      id: p.id, amount: parseFloat(p.amount), method: canonicalMethod(p.method), date: p.date, note: p.note || '',
      surcharge: parseFloat(p.surcharge || 0),
    })),
  };
  const totals = calcTotals(invForm);
  const isEstimate = invForm.type === 'estimate';
  const lateFeeInfo = calcLateFee(invForm, totals);
  // Estimates with a down-payment % are payable on the public viewer:
  // the customer pays total * (pct/100) and the estimate auto-converts to
  // an INV#### (server-side). Estimates with pct === 0 stay non-payable.
  const downPaymentPct = Math.max(0, Math.min(100, parseInt(state.invoice.down_payment_pct, 10) || 0));
  const isPayableEstimate = isEstimate && downPaymentPct > 0 && !state.invoice.converted_to_id;
  const downPaymentAmount = isPayableEstimate ? +(totals.total * (downPaymentPct / 100)).toFixed(2) : 0;
  const balance = isEstimate
    ? (isPayableEstimate ? downPaymentAmount : 0)
    : Math.max(0, totals.balance + (lateFeeInfo.fee || 0));
  const paymentInstructionsText = resolvePaymentInstructions();
  const showPay = (!isEstimate && balance > 0) || isPayableEstimate;
  // True when the invoice has fully been paid — used to swap the viewer
  // into receipt mode (green banner up top, payment-history block, no pay
  // card). Estimates and unpaid invoices are unaffected.
  const totalPaid = (invForm.payments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const isPaidInFull = !isEstimate && totalPaid > 0 && balance <= 0.01;
  // Friendlier date formatter for receipt rows ("May 4, 2026").
  const fmtPaidDate = (s) => {
    if (!s) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
    if (!m) return s;
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${months[parseInt(m[2],10)-1]} ${parseInt(m[3],10)}, ${m[1]}`;
  };
  const surcharge = showPay ? calcSurcharge(balance) : { enabled: false, fee: 0, total: balance, pct: 0, flat: 0 };
  const paypalClientId = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_PAYPAL_CLIENT_ID) || '';

  // After a successful PayPal capture, refresh the invoice + payments
  // from /api/public-invoice so the page flips to "Paid in full" (or
  // redirects to the freshly-created INV#### viewer when the capture
  // converted an estimate). The capture endpoint has already inserted
  // the row; we just re-read.
  const refreshAfterPayment = async (captureResult) => {
    // If the capture converted this estimate into an INV####, take the
    // customer to the new invoice's public viewer so they see their
    // receipt + remaining balance for the rest of the job.
    const newToken = captureResult?.convertedViewToken;
    if (newToken && newToken !== token) {
      window.location.assign(`/v/${newToken}`);
      return;
    }
    try {
      const r = await fetch(api(`/api/public-invoice?token=${encodeURIComponent(token)}`));
      if (!r.ok) return;
      const { invoice, items, payments } = await r.json();
      if (!invoice) return;
      setState(s => ({ ...s, invoice, items: items || [], payments: payments || [] }));
    } catch (e) { console.error('refresh after payment failed', e); }
  };

  const isDesktop = vw >= 900;

  const handlePrintPdf = async () => {
    try {
      const mod = await import('./printablePdf.js');
      const photos = (state.photos && state.photos.length) ? state.photos : (invForm.id ? await fetchInvoicePhotos(invForm.id) : []);
      const blob = await mod.buildPrintablePdf(invForm, {
        lateFee: lateFeeInfo,
        paymentInstructions: paymentInstructionsText,
        photos,
        changeOrders: state.changeOrders || [],
        coJobId: state.coJobId || null,
      });
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      console.error('PDF generation failed', err);
      alert('Could not generate the PDF. Please try again.');
    }
  };

  if (isDesktop) {
    // ---------- DESKTOP LAYOUT ----------
    // Mirrors the printable PDF: full-bleed navy header, a centered
    // letter-sized white "paper" sheet with orange invoice banner, items
    // table, totals stack, notes, and a navy Mahalo footer. Typography is
    // tuned for big screens (15-16px base, larger headings) so it stays
    // easy to read.
    const payStatus = isEstimate ? estimateDisplay(invForm).label.replace(/^\u2713 /, '').toUpperCase() : (balance > 0 ? 'OUTSTANDING' : 'PAID IN FULL');
    const statusColor = isEstimate ? estimateDisplay(invForm).color : (balance > 0 ? ORANGE : '#2ea66a');
    const ci = invForm.clientInfo || {};
    // Single address on the invoice — job site wins if it has lines, else
    // fall back to the billing snapshot, then to clientInfo's flat lines.
    const linesOf = (src) => src ? [src.line1, src.line2, src.line3].filter(Boolean) : [];
    const addrLines =
      (linesOf(invForm.jobAddress).length && linesOf(invForm.jobAddress))
      || (linesOf(invForm.billingAddress).length && linesOf(invForm.billingAddress))
      || [ci.address1, ci.address2, ci.address3].filter(Boolean);
    const jobLabel = invForm.jobAddress?.label || null;
    const fmtDate = (s) => {
      if (!s) return '';
      const d = new Date(s);
      if (isNaN(d)) return s;
      return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
    };
    return (
      <div style={{ fontFamily: "'Barlow', sans-serif", background: LIGHT, minHeight: '100vh', paddingBottom: 40 }}>
        {/* Top navy bar */}
        <div style={{ background: NAVY, padding: '22px 32px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 24, letterSpacing: 2.5 }}>HI GRADE PLUMBING LLC</div>
            <div style={{ color: '#8899bb', fontSize: 12, letterSpacing: 1.5, marginTop: 3 }}>HONOLULU, HAWAII · LIC PJ-13579 · {isGeHalfTax(invForm) ? `TAX ID ${GE_LICENSE} · GET 0.5%` : `GET ${TAX_RATE}%`}</div>
          </div>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            {isEstimate && (
              <a
                href={`/sign?id=${encodeURIComponent(invForm.id)}&client=${encodeURIComponent(invForm.client)}&total=${totals.total.toFixed(2)}&job=${encodeURIComponent(invForm.items[0]?.name || 'Plumbing Work')}`}
                style={{ background: ORANGE, color: '#fff', textDecoration: 'none', fontSize: 16, fontWeight: 700, padding: '12px 24px', borderRadius: 8, whiteSpace: 'nowrap' }}
              >Review &amp; Sign</a>
            )}
            <button
              type="button"
              onClick={handlePrintPdf}
              style={{ background: 'transparent', color: '#fff', border: '1.5px solid #fff', fontSize: 15, fontWeight: 700, padding: '11px 22px', borderRadius: 8, cursor: 'pointer', fontFamily: "'Barlow', sans-serif", whiteSpace: 'nowrap' }}
            >🖨 Print / Save PDF</button>
          </div>
        </div>

        {/* Paid-in-full banner (desktop) — green stripe between the navy
            top bar and the paper sheet, only when the invoice has been paid
            fully. Replaces the pay card visually. */}
        {isPaidInFull && (
          <div style={{ maxWidth: 850, margin: '24px auto 0', background: '#4ecb71', borderRadius: 6, padding: '18px 28px', display: 'flex', alignItems: 'center', gap: 16, boxShadow: '0 4px 24px rgba(0,0,0,0.10)' }}>
            <div style={{ background: 'rgba(255,255,255,0.22)', width: 42, height: 42, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 24, fontWeight: 700, flexShrink: 0 }}>✓</div>
            <div style={{ color: '#fff' }}>
              <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: 0.5 }}>PAID IN FULL</div>
              <div style={{ fontSize: 13, opacity: 0.92, marginTop: 2 }}>Mahalo{invForm.client ? `, ${invForm.client}` : ''} — thank you for your payment</div>
            </div>
          </div>
        )}

        {/* Pay-online card (desktop) — prominent above the paper sheet so the
            customer's first scroll lands on a clear pay action. Hidden on
            estimates with no down-payment % and on already-paid invoices.
            For estimates with a down-payment, this charges the down-payment
            amount and triggers server-side conversion to an INV####. */}
        {showPay && (
          <div style={{ maxWidth: 850, margin: '24px auto 0', background: '#fff', borderRadius: 6, padding: '20px 28px', boxShadow: '0 4px 24px rgba(0,0,0,0.10)' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 24, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 260px' }}>
                <div style={{ color: NAVY, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, letterSpacing: 1.5 }}>{isPayableEstimate ? `PAY ${downPaymentPct}% DOWN PAYMENT` : 'PAY ONLINE'}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10, fontSize: 14, color: '#555' }}>
                  <span>{isPayableEstimate ? `Down payment (${downPaymentPct}% of $${totals.total.toFixed(2)})` : 'Balance due'}</span><span>${balance.toFixed(2)}</span>
                </div>
                {surcharge.enabled && surcharge.fee > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 13, color: '#888' }}>
                    <span>Online payment fee ({surcharge.pct}% + ${surcharge.flat.toFixed(2)})</span>
                    <span>+${surcharge.fee.toFixed(2)}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, paddingTop: 8, borderTop: '1px solid #eef0f5', fontSize: 16, fontWeight: 700, color: NAVY }}>
                  <span>Pay total</span><span style={{ color: ORANGE }}>${surcharge.total.toFixed(2)}</span>
                </div>
                {surcharge.enabled && surcharge.fee > 0 && (
                  <div style={{ fontSize: 12, color: '#888', marginTop: 8, lineHeight: 1.5 }}>
                    A {surcharge.pct}% + ${surcharge.flat.toFixed(2)} processing fee is added to online payments (PayPal, card, or Venmo). Pay by check, cash, or Zelle to avoid this fee.
                  </div>
                )}
              </div>
              <div style={{ flex: '1 1 240px', minWidth: 240, maxWidth: 320 }}>
                <PayPalCheckout
                  token={token}
                  invoiceId={invForm.id}
                  balance={surcharge.total}
                  clientId={paypalClientId}
                  onPaid={refreshAfterPayment}
                />
              </div>
            </div>
          </div>
        )}

        {/* Letter-sized paper sheet */}
        <div style={{ maxWidth: 850, margin: '32px auto', background: '#fff', boxShadow: '0 4px 24px rgba(0,0,0,0.10)', borderRadius: 6, overflow: 'hidden' }}>
          {/* Orange/navy invoice banner */}
          <div style={{ background: NAVY, padding: '28px 40px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <div style={{ color: '#fff', fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 30, letterSpacing: 2 }}>HI GRADE PLUMBING</div>
              <div style={{ color: ORANGE, fontSize: 12, letterSpacing: 2, marginTop: 4, fontWeight: 600 }}>LLC · HONOLULU, HI</div>
              <div style={{ color: '#8899bb', fontSize: 12, marginTop: 6 }}>License #PJ-13579</div>
              {isGeHalfTax(invForm) && <div style={{ color: '#8899bb', fontSize: 12, marginTop: 2 }}>Tax ID {GE_LICENSE}</div>}
            </div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 38, letterSpacing: 3 }}>{isEstimate ? 'ESTIMATE' : 'INVOICE'}</div>
              <div style={{ color: '#fff', fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20, letterSpacing: 1.5, marginTop: 2 }}>{invForm.id}</div>
            </div>
          </div>

          {/* Date / Due / Status sub-strip */}
          <div style={{ background: '#0e2238', padding: '14px 40px', display: 'flex', gap: 40, alignItems: 'center' }}>
            <div>
              <div style={{ color: '#8899bb', fontSize: 10, letterSpacing: 1.5, fontWeight: 700 }}>DATE</div>
              <div style={{ color: '#fff', fontSize: 15, fontWeight: 600, marginTop: 2 }}>{fmtDate(invForm.date)}</div>
            </div>
            {invForm.dueDate && !isEstimate && (
              <div>
                <div style={{ color: '#8899bb', fontSize: 10, letterSpacing: 1.5, fontWeight: 700 }}>DUE</div>
                <div style={{ color: '#fff', fontSize: 15, fontWeight: 600, marginTop: 2 }}>{fmtDate(invForm.dueDate)}</div>
              </div>
            )}
            <div style={{ marginLeft: 'auto', background: statusColor, color: '#fff', fontSize: 11, fontWeight: 700, letterSpacing: 1.5, padding: '6px 14px', borderRadius: 20 }}>{payStatus}</div>
          </div>

          {/* Bill To */}
          <div style={{ padding: '24px 40px 8px', display: 'flex', gap: 40, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 240px' }}>
              <div style={{ color: '#888', fontSize: 11, letterSpacing: 2, fontWeight: 700 }}>BILL TO</div>
              <div style={{ color: NAVY, fontSize: 18, fontWeight: 700, marginTop: 4 }}>{invForm.client || '—'}</div>
              {(ci.phone || ci.email) && (
                <div style={{ color: '#777', fontSize: 13, marginTop: 3 }}>
                  {[ci.phone, ci.email].filter(Boolean).join('  ·  ')}
                </div>
              )}
              {(addrLines.length > 0 || jobLabel) && (
                <div style={{ color: '#555', fontSize: 14, marginTop: 4, lineHeight: 1.5 }}>
                  {jobLabel && <div style={{ fontWeight: 700, color: '#333', fontSize: 15 }}>{jobLabel}</div>}
                  {addrLines.map((l, i) => <div key={i}>{l}</div>)}
                </div>
              )}
            </div>
          </div>

          {/* Items table */}
          <div style={{ padding: '16px 40px 8px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px 120px', padding: '10px 0', borderBottom: `2px solid ${NAVY}`, color: '#888', fontSize: 11, letterSpacing: 1.5, fontWeight: 700 }}>
              <div>DESCRIPTION</div>
              <div style={{ textAlign: 'center' }}>QTY</div>
              <div style={{ textAlign: 'right' }}>AMOUNT</div>
            </div>
            {invForm.items.map((it, idx) => {
              const lineSubtotal = (parseFloat(it.qty) || 0) * (parseFloat(it.price) || 0);
              const disc = parseFloat(it.discount) || 0;
              const lineDisc = it.discountType === '%' ? lineSubtotal * (disc / 100) : disc;
              const lineTotal = Math.max(0, lineSubtotal - lineDisc);
              return (
                <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 80px 120px', padding: '14px 0', borderBottom: '1px solid #eef0f5', background: idx % 2 ? '#fafbfd' : '#fff' }}>
                  <div>
                    <div style={{ color: NAVY, fontSize: 15, fontWeight: 700 }}>{it.name || '—'}</div>
                    {it.desc && (
                      <div style={{ color: '#888', fontSize: 13, marginTop: 4, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{it.desc}</div>
                    )}
                  </div>
                  <div style={{ textAlign: 'center', color: '#555', fontSize: 14, fontWeight: 600 }}>{it.qty}</div>
                  <div style={{ textAlign: 'right', color: NAVY, fontSize: 15, fontWeight: 700 }}>${lineTotal.toFixed(2)}</div>
                </div>
              );
            })}
          </div>

          {/* Totals stack */}
          <div style={{ padding: '16px 40px 24px', display: 'flex', justifyContent: 'flex-end' }}>
            <div style={{ minWidth: 280 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', color: '#555', fontSize: 14 }}>
                <span>Subtotal</span>
                <span>${totals.sub.toFixed(2)}</span>
              </div>
              {totals.disc > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', color: '#555', fontSize: 14 }}>
                  <span>Discount</span>
                  <span>-${totals.disc.toFixed(2)}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', color: '#555', fontSize: 14 }}>
                <span>GET ({(invForm.tax || 0).toFixed(3)}%)</span>
                <span>${totals.taxAmt.toFixed(2)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0', borderTop: `2px solid ${NAVY}`, marginTop: 6, color: NAVY, fontSize: 18, fontWeight: 700, fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: 1 }}>
                <span>TOTAL</span>
                <span>${totals.total.toFixed(2)}</span>
              </div>
              {!isEstimate && (() => {
                const surchargeSum = (invForm.payments || []).reduce((s, p) => s + (parseFloat(p.surcharge) || 0), 0);
                return (
                  <>
                    {surchargeSum > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', color: '#666', fontSize: 14 }}>
                        <span>Processing fee</span>
                        <span>+${surchargeSum.toFixed(2)}</span>
                      </div>
                    )}
                    {totals.paid > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', color: '#2ea66a', fontSize: 14, fontWeight: 600 }}>
                        <span>Paid</span>
                        <span>-${(totals.paid + surchargeSum).toFixed(2)}</span>
                      </div>
                    )}
                  </>
                );
              })()}
              {!isEstimate && lateFeeInfo.fee > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', color: ORANGE, fontSize: 14, fontWeight: 600 }}>
                  <span>Late fee ({lateFeeInfo.months}× {lateFeeInfo.rate}%)</span>
                  <span>+${lateFeeInfo.fee.toFixed(2)}</span>
                </div>
              )}
              {!isEstimate && (totals.paid > 0 || lateFeeInfo.fee > 0) && (
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderTop: '1px solid #eef0f5', color: balance > 0 ? ORANGE : '#2ea66a', fontSize: 17, fontWeight: 700, fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: 1 }}>
                  <span>{balance > 0 ? 'BALANCE DUE' : 'PAID IN FULL'}</span>
                  <span>${balance.toFixed(2)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Notes */}
          {invForm.notes && (
            <div style={{ padding: '8px 40px 16px' }}>
              <div style={{ color: '#888', fontSize: 11, letterSpacing: 2, fontWeight: 700, marginBottom: 6 }}>NOTES</div>
              <div style={{ color: '#555', fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{invForm.notes}</div>
            </div>
          )}

          {/* Job Photos (desktop) — the mobile layout gets these through
              PDFPreview; this branch builds its own sheet, so it needs its
              own copy. Anything not typed before/after lands under
              Additional Photos rather than being dropped. */}
          {(() => {
            const photos = state.photos || [];
            if (!photos.length) return null;
            const beforePhotos = photos.filter(p => p.type === 'before');
            const afterPhotos  = photos.filter(p => p.type === 'after');
            const otherPhotos  = photos.filter(p => p.type !== 'before' && p.type !== 'after');
            const subHead = { color: NAVY, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, letterSpacing: 1.2, textTransform: 'uppercase', marginBottom: 8 };
            const photo = (p, alt) => (
              <div key={p.id} style={{ marginBottom: 12 }}>
                <img src={p.url} alt={p.caption || alt} style={{ maxWidth: '100%', borderRadius: 6, display: 'block' }} />
                {p.caption && <div style={{ fontSize: 12, color: '#888', marginTop: 4 }}>{p.caption}</div>}
              </div>
            );
            return (
              <div style={{ padding: '8px 40px 24px', borderTop: '1px solid #eef0f5', marginTop: 8 }}>
                <div style={{ color: NAVY, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, letterSpacing: 1.5, marginBottom: 12, marginTop: 12 }}>JOB PHOTOS</div>
                {(beforePhotos.length > 0 || afterPhotos.length > 0) && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 12 }}>
                    <div>
                      <div style={subHead}>Before</div>
                      {beforePhotos.map(p => photo(p, 'before'))}
                    </div>
                    <div>
                      <div style={subHead}>After</div>
                      {afterPhotos.map(p => photo(p, 'after'))}
                    </div>
                  </div>
                )}
                {otherPhotos.length > 0 && (
                  <div>
                    <div style={subHead}>Additional Photos</div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                      {otherPhotos.map(p => photo(p, 'photo'))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Payment History (desktop) — only on fully-paid invoices.
              Renders one row per recorded payment with method, date, and
              amount so the customer has a clear receipt. */}
          {isPaidInFull && (invForm.payments || []).length > 0 && (
            <div style={{ padding: '8px 40px 24px', borderTop: '1px solid #eef0f5', marginTop: 8 }}>
              <div style={{ color: NAVY, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, letterSpacing: 1.5, marginBottom: 10, marginTop: 12 }}>PAYMENT HISTORY</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(invForm.payments || []).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))).map((p, i) => (
                  <div key={p.id || i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', background: '#f4f9f5', border: '1px solid #d8ebde', borderRadius: 6, fontSize: 14 }}>
                    <div style={{ color: NAVY, fontWeight: 600 }}>
                      {(p.method || 'Payment')}
                      <span style={{ color: '#888', fontWeight: 500, marginLeft: 8 }}>{fmtPaidDate(p.date)}</span>
                    </div>
                    <div style={{ color: '#2ea66a', fontWeight: 700 }}>${(Number(p.amount) || 0).toFixed(2)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Payment Instructions — hidden on fully-paid invoices since
              there's no balance left to collect. */}
          {!isPaidInFull && paymentInstructionsText && (
            <div style={{ padding: '8px 40px 24px', borderTop: '1px solid #eef0f5', marginTop: 8 }}>
              <div style={{ color: NAVY, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, letterSpacing: 1.5, marginBottom: 8, marginTop: 12 }}>PAYMENT INSTRUCTIONS</div>
              <div style={{ color: '#555', fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{paymentInstructionsText}</div>
            </div>
          )}

          {/* Navy Mahalo footer */}
          <div style={{ background: NAVY, padding: '24px 40px', textAlign: 'center' }}>
            <div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 20, letterSpacing: 2 }}>MAHALO FOR YOUR BUSINESS</div>
            <div style={{ color: '#8899bb', fontSize: 13, marginTop: 8, lineHeight: 1.6 }}>
              {isEstimate
                ? 'Click Review & Sign above to approve this estimate.'
                : (balance > 0 ? 'Pay online with the button above, or by check, Venmo, or Zelle.' : 'This invoice has been paid in full. Mahalo!')}
            </div>
            <div style={{ color: '#fff', fontSize: 13, marginTop: 12 }}>808-444-5450 · higradeplumbing@gmail.com</div>
          </div>
        </div>
      </div>
    );
  }

  // ---------- MOBILE LAYOUT (unchanged) ----------
  return (
    <div style={{ fontFamily: "'Barlow', sans-serif", background: LIGHT, minHeight: '100vh' }}>
      <div style={{ background: NAVY, padding: '18px 20px', textAlign: 'center' }}>
        <div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 19, letterSpacing: 2 }}>HI GRADE PLUMBING LLC</div>
        <div style={{ color: '#8899bb', fontSize: 11, letterSpacing: 1, marginTop: 2 }}>HONOLULU, HAWAII · LIC PJ-13579</div>
      </div>
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '20px 0 24px' }}>
        {/* Paid-in-full banner (mobile) — mirrors the desktop green stripe.
            Sits above the top summary card so the receipt state is the
            first thing the customer sees on their phone. */}
        {isPaidInFull && (
          <div style={{ margin: '0 12px 16px', background: '#4ecb71', borderRadius: 10, padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12, boxShadow: '0 2px 12px rgba(0,0,0,0.08)' }}>
            <div style={{ background: 'rgba(255,255,255,0.22)', width: 36, height: 36, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 20, fontWeight: 700, flexShrink: 0 }}>✓</div>
            <div style={{ color: '#fff' }}>
              <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: 0.5 }}>PAID IN FULL</div>
              <div style={{ fontSize: 12, opacity: 0.92, marginTop: 1 }}>Mahalo{invForm.client ? `, ${invForm.client}` : ''} — thank you</div>
            </div>
          </div>
        )}
        {/* Top summary card */}
        <div style={{ background: '#fff', margin: '0 12px 16px', borderRadius: 12, padding: '20px 18px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', textAlign: 'center' }}>
          <div style={{ color: '#888', fontSize: 11, letterSpacing: 1.5, fontWeight: 700, textTransform: 'uppercase', fontFamily: "'Barlow Condensed', sans-serif" }}>{isEstimate ? `Estimate ${invForm.id}` : `Invoice ${invForm.id}`}</div>
          <div style={{ color: NAVY, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 38, letterSpacing: 1, lineHeight: 1.1, marginTop: 8 }}>${(isPayableEstimate ? downPaymentAmount : balance).toFixed(2)}</div>
          <div style={{ color: '#888', fontSize: 12, marginTop: 4 }}>{isPayableEstimate ? `${downPaymentPct}% down payment due` : (isEstimate ? 'Estimate total' : (balance > 0 ? 'Balance due' : 'Paid in full'))}</div>
          {!isEstimate && lateFeeInfo.fee > 0 && (
            <div style={{ color: ORANGE, fontSize: 12, marginTop: 4, fontWeight: 600 }}>Includes ${lateFeeInfo.fee.toFixed(2)} late fee ({lateFeeInfo.months}× {lateFeeInfo.rate}%)</div>
          )}
          {isPayableEstimate && (
            <div style={{ color: '#666', fontSize: 12, marginTop: 6 }}>Estimate total: ${balance.toFixed(2)}</div>
          )}
          {showPay && (
            <div style={{ marginTop: 16, textAlign: 'left' }}>
              {isPayableEstimate && (
                <div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 15, letterSpacing: 1.5, textAlign: 'center', marginBottom: 10, textTransform: 'uppercase' }}>
                  Pay {downPaymentPct}% Down Payment
                </div>
              )}
              {surcharge.enabled && surcharge.fee > 0 && (
                <div style={{ background: '#f4f6fa', borderRadius: 8, padding: '10px 12px', marginBottom: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#555' }}>
                    <span>{isPayableEstimate ? 'Down payment due' : 'Balance due'}</span><span>${(isPayableEstimate ? downPaymentAmount : balance).toFixed(2)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 3, fontSize: 12, color: '#888' }}>
                    <span>Online fee ({surcharge.pct}% + ${surcharge.flat.toFixed(2)})</span><span>+${surcharge.fee.toFixed(2)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, paddingTop: 6, borderTop: '1px solid #dde2ee', fontSize: 14, fontWeight: 700, color: NAVY }}>
                    <span>Pay total</span><span style={{ color: ORANGE }}>${surcharge.total.toFixed(2)}</span>
                  </div>
                </div>
              )}
              <PayPalCheckout
                token={token}
                invoiceId={invForm.id}
                balance={surcharge.total}
                clientId={paypalClientId}
                onPaid={refreshAfterPayment}
              />
              {surcharge.enabled && surcharge.fee > 0 && (
                <div style={{ fontSize: 11, color: '#888', textAlign: 'center', marginTop: 8, lineHeight: 1.5 }}>
                  Pay by check, cash, or Zelle to avoid the {surcharge.pct}% + ${surcharge.flat.toFixed(2)} online processing fee.
                </div>
              )}
            </div>
          )}
          {isEstimate && !isPayableEstimate && (
            <a href={`/sign?id=${encodeURIComponent(invForm.id)}&client=${encodeURIComponent(invForm.client)}&total=${totals.total.toFixed(2)}&job=${encodeURIComponent(invForm.items[0]?.name || 'Plumbing Work')}`} style={{ display: 'inline-block', marginTop: 16, background: ORANGE, color: '#fff', textDecoration: 'none', fontSize: 15, fontWeight: 700, padding: '13px 30px', borderRadius: 8 }}>
              Review &amp; Sign
            </a>
          )}
          {/* Print / Save PDF — lazy-loads jsPDF and opens the printable letter-sized PDF in a new tab */}
          <div style={{ marginTop: 14 }}>
            <button
              type="button"
              onClick={handlePrintPdf}
              style={{ display: 'inline-block', background: '#fff', color: NAVY, border: `1.5px solid ${NAVY}`, fontSize: 14, fontWeight: 700, padding: '10px 22px', borderRadius: 8, cursor: 'pointer', fontFamily: "'Barlow', sans-serif" }}
            >
              🖨 Print / Save PDF
            </button>
          </div>
        </div>
        {/* Payment History (mobile) — only on fully-paid invoices. */}
        {isPaidInFull && (invForm.payments || []).length > 0 && (
          <div style={{ background: '#fff', margin: '0 12px 16px', borderRadius: 12, padding: '16px 16px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)' }}>
            <div style={{ color: NAVY, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, letterSpacing: 1.5, marginBottom: 10 }}>PAYMENT HISTORY</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(invForm.payments || []).slice().sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))).map((p, i) => (
                <div key={p.id || i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', background: '#f4f9f5', border: '1px solid #d8ebde', borderRadius: 6, fontSize: 13 }}>
                  <div style={{ color: NAVY, fontWeight: 600, minWidth: 0, flex: 1 }}>
                    <div>{p.method || 'Payment'}</div>
                    <div style={{ color: '#888', fontWeight: 500, fontSize: 12, marginTop: 2 }}>{fmtPaidDate(p.date)}</div>
                  </div>
                  <div style={{ color: '#2ea66a', fontWeight: 700, marginLeft: 12 }}>${(Number(p.amount) || 0).toFixed(2)}</div>
                </div>
              ))}
            </div>
          </div>
        )}
        {/* Reuse the in-app PDF preview for full details */}
        <PDFPreview form={invForm} clients={[]} photos={state.photos || []} changeOrders={state.changeOrders || null} coJobId={state.coJobId || null} />
        {/* Footer */}
        <div style={{ textAlign: 'center', color: '#aaa', fontSize: 12, padding: '20px 16px 0' }}>
          Questions? Call or text 808-444-5450<br />higradeplumbing@gmail.com
        </div>
      </div>
    </div>
  );
}

// ─── Sign Page (remote signing) ───────────────────────────────────────────────
function SignaturePage() {
  const params = new URLSearchParams(window.location.search);
  const estimateId = params.get("id") || "EST";
  const clientName = params.get("client") || "Client";
  const total = params.get("total") || "0.00";
  const job = params.get("job") || "Plumbing Work";

  const canvasRef = useRef(null);
  const [drawing, setDrawing] = useState(false);
  const [isEmpty, setIsEmpty] = useState(true);
  const [status, setStatus] = useState("idle");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#0a1628";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, []);

  const getPos = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const src = e.touches?.[0] || e;
    return { x: (src.clientX - rect.left) * (canvas.width / rect.width), y: (src.clientY - rect.top) * (canvas.height / rect.height) };
  };

  const startDraw = (e) => { e.preventDefault(); const ctx = canvasRef.current.getContext("2d"); const p = getPos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y); setDrawing(true); setIsEmpty(false); };
  const draw = (e) => { if (!drawing) return; e.preventDefault(); const ctx = canvasRef.current.getContext("2d"); const p = getPos(e); ctx.lineTo(p.x, p.y); ctx.stroke(); };
  const endDraw = (e) => { e.preventDefault(); setDrawing(false); };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setIsEmpty(true);
  };

  const submit = async () => {
    if (isEmpty) return;
    setStatus("submitting");
    try {
      const sig = canvasRef.current.toDataURL("image/png");
      const res = await fetch(api("/api/submit-signature"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estimateId, clientName, total, job, signatureData: sig, signedAt: new Date().toISOString() }),
      });
      const d = await res.json();
      if (d.ok) setStatus("done");
      else throw new Error("server error");
    } catch { setStatus("error"); }
  };

  if (status === "done") return (
    <div style={{ fontFamily: "'Barlow', sans-serif", display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh", background: LIGHT, textAlign: "center", padding: 24 }}>
      <div>
        <div style={{ width: 72, height: 72, background: "#e8f8ef", borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 16px", fontSize: 32 }}>✓</div>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 26, color: NAVY, marginBottom: 8 }}>Estimate Approved!</div>
        <div style={{ color: "#888", fontSize: 14 }}>Thank you, {clientName}. Jake will be in touch to schedule your job.</div>
      </div>
    </div>
  );

  return (
    <div style={{ fontFamily: "'Barlow', sans-serif", background: "#fff", minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <div style={{ background: NAVY, padding: "16px 20px" }}>
        <div style={{ color: "#fff", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, letterSpacing: 1.5 }}>HI GRADE PLUMBING LLC</div>
        <div style={{ color: ORANGE, fontSize: 10, letterSpacing: 3, fontWeight: 600, textTransform: "uppercase" }}>Estimate Approval</div>
      </div>
      <div style={{ padding: 20, flex: 1, display: "flex", flexDirection: "column", gap: 16, maxWidth: 480, margin: "0 auto", width: "100%" }}>
        <div style={{ background: LIGHT, borderRadius: 10, padding: 16 }}>
          <div style={{ fontSize: 11, color: "#8899bb", textTransform: "uppercase", letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 6 }}>Estimate Details</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            {[["Estimate #", estimateId], ["Client", clientName], ["Job", job], ["Total", "$" + total]].map(([l, v]) => (
              <div key={l}>
                <div style={{ fontSize: 10, color: "#aaa", textTransform: "uppercase", letterSpacing: 0.5 }}>{l}</div>
                <div style={{ fontSize: 14, fontWeight: 600, color: l === "Total" ? ORANGE : "#222" }}>{v}</div>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: "#333", marginBottom: 8 }}>Your Signature</div>
          <canvas
            ref={canvasRef}
            width={600}
            height={200}
            style={{ width: "100%", height: 180, border: "2px solid #dde2ee", borderRadius: 10, touchAction: "none", background: "#fff", cursor: "crosshair", display: "block" }}
            onMouseDown={startDraw}
            onMouseMove={draw}
            onMouseUp={endDraw}
            onMouseLeave={endDraw}
            onTouchStart={startDraw}
            onTouchMove={draw}
            onTouchEnd={endDraw}
          />
          <div style={{ textAlign: "center", color: "#bbb", fontSize: 11, marginTop: 4 }}>× Sign above</div>
        </div>
        {status === "error" && <div style={{ background: "#fff0f0", color: "#cc4444", padding: 10, borderRadius: 8, fontSize: 13, textAlign: "center" }}>Something went wrong. Please try again.</div>}
        <div style={{ display: "flex", gap: 10 }}>
          <button onClick={clear} style={{ ...S.btn("ghost"), flex: 1 }}>Clear</button>
          <button onClick={submit} disabled={isEmpty || status === "submitting"} style={{ ...S.btn(isEmpty || status === "submitting" ? "ghost" : "primary"), flex: 2, opacity: isEmpty ? 0.5 : 1 }}>
            {status === "submitting" ? "Submitting…" : "Approve Estimate"}
          </button>
        </div>
        <div style={{ fontSize: 11, color: "#bbb", textAlign: "center" }}>By approving, you agree to the scope of work described in estimate {estimateId}.</div>
      </div>
    </div>
  );
}

// ─── Expense Modal ────────────────────────────────────────────────────────────
function ExpenseModal({ expense, onClose, onSave }) {
  const [form, setForm] = useState(expense || { date: today(), merchant: "", amount: "", category: "Supplies & Materials", description: "", receiptData: null });
  const [scanning, setScanning] = useState(false);
  const fileRef = useRef(null);

  const handleFile = (file) => {
    if (!file) return;
    setScanning(true);
    const reader = new FileReader();
    reader.onload = async (e) => {
      const base64 = e.target.result.split(",")[1];
      try {
        const res = await fetch(api("/api/extract-receipt"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imageData: base64, mediaType: file.type || "image/jpeg" }),
        });
        const data = await res.json();
        setForm(f => ({
          ...f,
          merchant: data.merchant || f.merchant,
          date: data.date || f.date,
          amount: data.total != null ? String(data.total) : f.amount,
          category: data.category || f.category,
          description: data.description || f.description,
          receiptData: e.target.result,
        }));
      } catch {}
      setScanning(false);
    };
    reader.readAsDataURL(file);
  };

  const save = () => {
    if (!form.amount || !form.merchant) { alert("Enter merchant and amount."); return; }
    onSave({ ...form, amount: parseFloat(form.amount) || 0, id: form.id || Date.now() });
  };

  const isHalf = form.category === "Meals & Entertainment";

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 9000, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ background: "#fff", borderRadius: "16px 16px 0 0", width: "100%", maxWidth: 480, maxHeight: "90vh", overflowY: "auto", paddingBottom: 40 }}>
        <div style={{ background: NAVY, padding: "14px 16px", borderRadius: "16px 16px 0 0", display: "flex", alignItems: "center", justifyContent: "space-between", position: "sticky", top: 0 }}>
          <span style={{ color: "#fff", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16 }}>{expense ? "Edit Expense" : "New Expense"}</span>
          <button onClick={onClose} style={{ background: "none", border: "none", color: "#8899bb", cursor: "pointer", fontSize: 22, lineHeight: 1 }}>✕</button>
        </div>
        <div style={{ padding: 16 }}>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={e => handleFile(e.target.files[0])} />
          <div style={{ display: "flex", gap: 10, marginBottom: 16, alignItems: "center" }}>
            <button onClick={() => fileRef.current?.click()} disabled={scanning} style={{ ...S.btn("navy"), flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 7 }}>
              <Icon name="camera" size={16} color="#fff" />{scanning ? "Scanning AI…" : "Scan Receipt"}
            </button>
            {form.receiptData && <img src={form.receiptData} style={{ width: 52, height: 52, objectFit: "cover", borderRadius: 8, border: "1px solid #eee", flexShrink: 0 }} alt="Receipt" />}
          </div>
          <div style={{ marginBottom: 12 }}>
            <label style={S.label}>Merchant / Store</label>
            <input style={S.input} value={form.merchant} onChange={e => setForm(f => ({ ...f, merchant: e.target.value }))} placeholder="Store or vendor name" />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
            <div><label style={S.label}>Date</label><input type="date" style={S.input} value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} /></div>
            <div><label style={S.label}>Amount $</label><input type="number" style={S.input} value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} onFocus={selectOnFocus} step="0.01" min="0" placeholder="0.00" /></div>
          </div>
          <div style={{ marginBottom: 12 }}>
            <label style={S.label}>Category</label>
            <select style={S.input} value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}>
              {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{c}{c === "Meals & Entertainment" ? " (50% deductible)" : ""}</option>)}
            </select>
            {isHalf && <div style={{ fontSize: 11, color: "#f39c12", marginTop: 4 }}>⚠ Meals & Entertainment: only 50% is tax deductible</div>}
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={S.label}>Description</label>
            <input style={S.input} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder="What was this for?" />
          </div>
          <button onClick={save} style={{ ...S.btn("primary"), width: "100%", fontSize: 16, padding: 14 }}>Save Expense</button>
        </div>
      </div>
    </div>
  );
}

// ─── Expenses Tab ─────────────────────────────────────────────────────────────
function ExpensesTab({ expenses, onSave, onDelete, newToken }) {
  const [showModal, setShowModal] = useState(false);
  const [editExp, setEditExp] = useState(null);
  // Header "+" button bumps newToken, which we treat as a request to open
  // the expense entry modal. We skip the initial mount value so the modal
  // doesn't auto-open on first render.
  const firstRunRef = useRef(true);
  useEffect(() => {
    if (firstRunRef.current) { firstRunRef.current = false; return; }
    setEditExp(null);
    setShowModal(true);
  }, [newToken]);

  const sorted = [...expenses].sort((a, b) => (b.date > a.date ? 1 : -1));
  const total = expenses.reduce((s, e) => s + (e.amount || 0), 0);
  const deductible = expenses.reduce((s, e) => s + (e.category === "Meals & Entertainment" ? (e.amount || 0) * 0.5 : (e.amount || 0)), 0);

  const exportCSV = () => {
    const rows = [["Date", "Merchant", "Amount", "Category", "Description", "Deductible"]];
    expenses.forEach(e => {
      const ded = e.category === "Meals & Entertainment" ? (e.amount * 0.5).toFixed(2) : (e.amount || 0).toFixed(2);
      rows.push([e.date, e.merchant, (e.amount || 0).toFixed(2), e.category, e.description || "", ded]);
    });
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "higrade-expenses.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      {showModal && (
        <ExpenseModal
          expense={editExp}
          onClose={() => { setShowModal(false); setEditExp(null); }}
          onSave={exp => { onSave(exp); setShowModal(false); setEditExp(null); }}
        />
      )}
      <div style={{ background: NAVY2, padding: "12px 16px" }}>
        <div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Business Expenses</div>
        <div style={{ color: "#cc4444", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 24 }}>{fmt(total)}</div>
        <div style={{ color: "#8899bb", fontSize: 11, marginTop: 1 }}>{fmt(deductible)} deductible · {expenses.length} receipt{expenses.length !== 1 ? "s" : ""}</div>
      </div>
      {expenses.length > 0 && (
        <div style={{ padding: "10px 12px 0", display: "flex", justifyContent: "flex-end" }}>
          <button onClick={exportCSV} style={{ ...S.btn("ghost"), fontSize: 12, padding: "7px 14px", display: "flex", alignItems: "center", gap: 5 }}>
            <Icon name="arrowDown" size={13} color="#444" /> Export CSV
          </button>
        </div>
      )}
      <div style={{ padding: "8px 12px 0" }}>
        {sorted.length === 0 ? (
          <div style={{ padding: "48px 24px", textAlign: "center" }}>
            <Icon name="receipt" size={48} color="#dde2ee" />
            <div style={{ fontSize: 16, fontWeight: 600, color: "#888", marginTop: 16, marginBottom: 8 }}>No Expenses Yet</div>
            <div style={{ fontSize: 13, color: "#aaa", marginBottom: 24 }}>Tap + to add or scan a receipt with AI</div>
          </div>
        ) : sorted.map(exp => {
          const isHalf = exp.category === "Meals & Entertainment";
          return (
            <div key={exp.id} onClick={() => { setEditExp(exp); setShowModal(true); }} style={{ ...S.card, padding: "12px 14px", cursor: "pointer", display: "flex", alignItems: "center", gap: 12 }}>
              {exp.receiptData
                ? <img src={exp.receiptData} style={{ width: 42, height: 42, objectFit: "cover", borderRadius: 8, border: "1px solid #eee", flexShrink: 0 }} alt="" />
                : <div style={{ width: 42, height: 42, borderRadius: 8, background: "#f4f6fa", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Icon name="receipt" size={18} color="#ccc" /></div>}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{exp.merchant || "Unknown"}</div>
                <div style={{ fontSize: 11, color: "#888", marginTop: 1 }}>{exp.date} · {exp.category}</div>
                {isHalf && <div style={{ fontSize: 10, color: "#f39c12", marginTop: 1 }}>50% deductible</div>}
              </div>
              <div style={{ textAlign: "right", flexShrink: 0 }}>
                <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, color: "#cc4444" }}>{fmt(exp.amount || 0)}</div>
                <button onClick={e => { e.stopPropagation(); if (confirm("Delete this expense?")) onDelete(exp.id); }} style={{ background: "none", border: "none", cursor: "pointer", padding: "3px 0", marginTop: 2 }}>
                  <Icon name="trash" size={13} color="#cc4444" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Apprentice Competency Tracker ────────────────────────────────────────
// An apprentice controls none of billed, avg ticket or close rate, so the
// revenue scorecard scores them at zero on work they cannot yet do. They get
// measured on the only thing they do control: how fast they are learning the
// trade. Tier flips them onto the revenue board at graduation.

function CompetencyModal({ tech, levels, selfLevels, canEdit, canRateSelf, onSet, onSetSelf, onClose }) {
  const [open, setOpen] = useState(() => new Set([COMP.DOMAINS[0].key]));
  const [saving, setSaving] = useState(null);
  const [savingSelf, setSavingSelf] = useState(null);
  const prog = COMP.progressFor(levels);
  const selfProg = COMP.progressFor(selfLevels || {});
  // How many skills he has rated at all. A sheet he has never filled in reads
  // identically to one he rated all zeros unless this is counted separately.
  const ratedCount = COMP.ALL_SKILLS.filter(
    sk => (selfLevels || {})[sk.key] !== undefined
  ).length;

  const toggle = (k) => setOpen(s => {
    const n = new Set(s);
    if (n.has(k)) n.delete(k); else n.add(k);
    return n;
  });

  const pick = async (skillKey, level) => {
    if (!canEdit) return;
    setSaving(skillKey);
    try { await onSet(skillKey, level); } finally { setSaving(null); }
  };

  const pickSelf = async (skillKey, level) => {
    if (!canRateSelf) return;
    setSavingSelf(skillKey);
    try { await onSetSelf(skillKey, level); } finally { setSavingSelf(null); }
  };

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(10,22,40,0.55)", zIndex: 2000, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div onClick={e => e.stopPropagation()} style={{ background: "#f5f7fb", width: "100%", maxWidth: 520, borderRadius: "16px 16px 0 0", maxHeight: "92vh", display: "flex", flexDirection: "column", boxSizing: "border-box" }}>
        <div style={{ background: NAVY, padding: "14px 16px", borderRadius: "16px 16px 0 0", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ color: "#fff", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 19, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tech.name}</div>
              <div style={{ color: "#8899bb", fontSize: 11 }}>
                Apprentice · {Math.round(prog.overallPct * 100)}% signed off
                {canRateSelf
                  ? ` · you have rated ${ratedCount}/${COMP.SKILL_COUNT}`
                  : ratedCount > 0
                    ? ` · he rates himself ${Math.round(selfProg.overallPct * 100)}% (${ratedCount}/${COMP.SKILL_COUNT} rated)`
                    : " · he has not rated himself yet"}
              </div>
            </div>
            <button onClick={onClose} style={{ background: "rgba(255,255,255,0.12)", border: "none", color: "#fff", borderRadius: 8, padding: "7px 13px", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, cursor: "pointer", flexShrink: 0 }}>Done</button>
          </div>
        </div>

        <div style={{ flex: 1, overflowY: "auto", WebkitOverflowScrolling: "touch", padding: "12px 12px 24px" }}>
          <GraduationCard prog={prog} />

          {COMP.DOMAINS.map(d => {
            const dp = COMP.domainProgress(d, levels);
            const isOpen = open.has(d.key);
            return (
              <div key={d.key} style={{ background: "#fff", borderRadius: 12, marginBottom: 8, boxShadow: "0 1px 4px rgba(0,0,0,0.06)", overflow: "hidden" }}>
                <button onClick={() => toggle(d.key)} style={{ width: "100%", background: "none", border: "none", padding: "12px 14px", display: "flex", alignItems: "center", gap: 10, cursor: "pointer", textAlign: "left" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, color: NAVY, letterSpacing: 0.5, textTransform: "uppercase" }}>{d.name}</div>
                    <div style={{ height: 5, background: "#f0f2f8", borderRadius: 3, marginTop: 5 }}>
                      <div style={{ height: 5, width: `${Math.max(dp * 100, dp > 0 ? 2 : 0)}%`, background: dp >= 1 ? "#16a085" : ORANGE, borderRadius: 3 }} />
                    </div>
                  </div>
                  <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, color: dp >= 1 ? "#16a085" : "#8899bb", flexShrink: 0 }}>{Math.round(dp * 100)}%</span>
                  <span style={{ color: "#c3ccdd", fontSize: 12, flexShrink: 0 }}>{isOpen ? "▲" : "▼"}</span>
                </button>

                {isOpen && (
                  <div style={{ padding: "0 14px 12px" }}>
                    {d.skills.map(sk => {
                      const lv = Math.max(0, Math.min(COMP.MAX_LEVEL, levels[sk.key] ?? 0));
                      const claim = (selfLevels || {})[sk.key];
                      const hasClaim = claim !== undefined;
                      // Only flag a claim that runs AHEAD of the sign-off.
                      // Behind is normal and means nothing; ahead is the one
                      // that says "check me on this".
                      const claimsMore = hasClaim && claim > lv;
                      return (
                        <div key={sk.key} style={{ padding: "9px 0", borderTop: "1px solid #f4f6fa" }}>
                          <div style={{ display: "flex", alignItems: "flex-start", gap: 6, marginBottom: 6 }}>
                            <span style={{ fontSize: 12.5, color: "#333", lineHeight: 1.35, flex: 1 }}>{sk.label}</span>
                            {sk.gate && (
                              <span title="Must be Solo before running a van" style={{ flexShrink: 0, background: "#fff1ec", color: ORANGE, fontSize: 8, fontWeight: 700, letterSpacing: 0.6, padding: "2px 5px", borderRadius: 3, textTransform: "uppercase" }}>Gate</span>
                            )}
                          </div>
                          {/* The owner's sign-off. The only number the
                              graduation gate reads. */}
                          {canRateSelf && (
                            <div style={{ fontSize: 8.5, color: "#aab4c8", fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", marginBottom: 3 }}>
                              Signed off by Jake
                            </div>
                          )}
                          <div style={{ display: "flex", gap: 3, opacity: saving === sk.key ? 0.45 : 1 }}>
                            {COMP.LEVELS.map(L => {
                              const on = lv === L.v;
                              return (
                                <button
                                  key={L.v}
                                  onClick={() => pick(sk.key, L.v)}
                                  disabled={!canEdit}
                                  title={L.label}
                                  style={{
                                    flex: 1, padding: "6px 2px", borderRadius: 6, cursor: canEdit ? "pointer" : "default",
                                    border: on ? `2px solid ${L.v === 0 ? "#8899bb" : L.color}` : "1px solid #e4e8f2",
                                    background: on ? (L.v === 0 ? "#eef1f7" : L.color) : "#fff",
                                    color: on ? (L.v === 0 ? "#556" : L.ink) : "#aab",
                                    fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 10,
                                    letterSpacing: 0.3, textTransform: "uppercase", lineHeight: 1.2,
                                  }}
                                >
                                  {L.label}
                                </button>
                              );
                            })}
                          </div>

                          {/* His own call. A second, separate number — the
                              database refuses to let him move the one above
                              (migration 071), so this is not a shortcut to
                              graduating, it is him telling Jake where he
                              thinks he is. */}
                          {canRateSelf && (
                            <>
                              <div style={{ fontSize: 8.5, color: claimsMore ? ORANGE : "#aab4c8", fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", margin: "7px 0 3px" }}>
                                {hasClaim ? "Your call" : "Your call — not rated yet"}
                              </div>
                              <div style={{ display: "flex", gap: 3, opacity: savingSelf === sk.key ? 0.45 : 1 }}>
                                {COMP.LEVELS.map(L => {
                                  const on = hasClaim && claim === L.v;
                                  return (
                                    <button
                                      key={L.v}
                                      onClick={() => pickSelf(sk.key, L.v)}
                                      title={L.label}
                                      style={{
                                        flex: 1, padding: "5px 2px", borderRadius: 6, cursor: "pointer",
                                        border: on ? `2px solid ${NAVY}` : "1px dashed #dde2ee",
                                        background: on ? "#eef1f7" : "#fff",
                                        color: on ? NAVY : "#bbc3d4",
                                        fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 9.5,
                                        letterSpacing: 0.3, textTransform: "uppercase", lineHeight: 1.2,
                                      }}
                                    >
                                      {L.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </>
                          )}

                          {/* Owner's view: his claim, flagged only when it
                              runs ahead of the sign-off. */}
                          {!canRateSelf && hasClaim && (
                            <div style={{ marginTop: 5, fontSize: 10.5, color: claimsMore ? ORANGE : "#99a3b8", display: "flex", alignItems: "center", gap: 5 }}>
                              <span style={{ fontWeight: 700, letterSpacing: 0.4, textTransform: "uppercase", fontSize: 8.5 }}>He says</span>
                              <span style={{ fontWeight: 600 }}>{COMP.LEVELS[claim]?.label || claim}</span>
                              {claimsMore && <span style={{ fontSize: 9.5 }}>· ahead of your sign-off</span>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {!canEdit && (
            <div style={{ fontSize: 11, color: "#aaa", textAlign: "center", padding: "6px 10px", lineHeight: 1.5 }}>
              {canRateSelf
                ? "Rate yourself on every skill — that is your half of this. Only Jake can sign one off, and the sign-off is what counts toward Service Technician."
                : "Read only. Only the owner can sign a skill off."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function GraduationCard({ prog }) {
  const pctTech = Math.round(prog.technicalPct * 100);
  const need = Math.round(COMP.TECHNICAL_THRESHOLD * 100);
  return (
    <div style={{ background: prog.ready ? "#eaf7ef" : "#fff", border: prog.ready ? "1px solid #b8e3cd" : "none", borderRadius: 12, padding: "13px 14px", marginBottom: 10, boxShadow: prog.ready ? "none" : "0 1px 4px rgba(0,0,0,0.06)" }}>
      <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: prog.ready ? "#16a085" : NAVY, letterSpacing: 1, textTransform: "uppercase", marginBottom: 8 }}>
        {prog.ready ? "Ready for Service Technician" : "Path to Service Technician"}
      </div>
      <div style={{ display: "flex", gap: 10, marginBottom: 9 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 9, color: "#8899bb", textTransform: "uppercase", letterSpacing: 0.6, fontWeight: 700 }}>Gate skills solo</div>
          <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 19, color: prog.gateDone === prog.gateTotal ? "#16a085" : ORANGE }}>
            {prog.gateDone}<span style={{ fontSize: 13, color: "#aab" }}>/{prog.gateTotal}</span>
          </div>
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 9, color: "#8899bb", textTransform: "uppercase", letterSpacing: 0.6, fontWeight: 700 }}>Supervised+</div>
          <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 19, color: pctTech >= need ? "#16a085" : ORANGE }}>
            {pctTech}%<span style={{ fontSize: 12, color: "#aab" }}> / {need}%</span>
          </div>
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 9, color: "#8899bb", textTransform: "uppercase", letterSpacing: 0.6, fontWeight: 700 }}>Solo skills</div>
          <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 19, color: NAVY }}>
            {prog.soloCount}<span style={{ fontSize: 13, color: "#aab" }}>/{COMP.SKILL_COUNT}</span>
          </div>
        </div>
      </div>
      {prog.ready ? (
        <div style={{ fontSize: 11, color: "#1f6f3a", lineHeight: 1.5 }}>
          Both bars are met. Switch their tier to Technician in Settings to move
          them onto the revenue scorecard.
        </div>
      ) : (
        <div style={{ fontSize: 11, color: "#889", lineHeight: 1.5 }}>
          Needs every gate skill at Solo and {need}% of all {COMP.SKILL_COUNT} skills at
          Supervised or better.
          {prog.gateRemaining.length > 0 && prog.gateRemaining.length <= 4 && (
            <> Still open: {prog.gateRemaining.map(s => s.label).join("; ")}.</>
          )}
        </div>
      )}
    </div>
  );
}

function ApprenticeScorecard({ techs, competencies, selfLevels, canEdit, myId, onSet, onSetSelf }) {
  const [openTech, setOpenTech] = useState(null);
  if (!techs.length) return null;

  return (
    <div style={{ margin: "12px 12px 0", background: "#fff", borderRadius: 12, padding: "16px 14px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)" }}>
      <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: NAVY, letterSpacing: 1, textTransform: "uppercase", marginBottom: 4 }}>
        Apprentice Progress
      </div>
      <div style={{ fontSize: 10.5, color: "#aaa", marginBottom: 12, lineHeight: 1.45 }}>
        Measured on learning, not revenue. Commission on a job is a separate
        test — solo, sold it, collected it.
      </div>

      {techs.map((t, i) => {
        const levels = competencies[t.id] || {};
        const prog = COMP.progressFor(levels);
        const pct = Math.round(prog.overallPct * 100);
        return (
          <button
            key={t.id}
            onClick={() => setOpenTech(t)}
            style={{ width: "100%", textAlign: "left", background: "none", border: "none", borderTop: i > 0 ? "1px solid #f4f6fa" : "none", padding: "11px 0", cursor: "pointer" }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 7 }}>
              <span style={{ width: 10, height: 10, borderRadius: "50%", background: t.color, flexShrink: 0 }} />
              <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, color: "#1a1a1a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.name}</span>
              {prog.ready && (
                <span style={{ flexShrink: 0, background: "#eaf7ef", color: "#16a085", fontSize: 9, fontWeight: 700, letterSpacing: 0.6, padding: "3px 7px", borderRadius: 4, textTransform: "uppercase" }}>Ready</span>
              )}
              <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 17, color: ORANGE, flexShrink: 0 }}>{pct}%</span>
            </div>
            <div style={{ height: 9, background: "#f0f2f8", borderRadius: 4, marginBottom: 6 }}>
              <div style={{ height: 9, width: `${Math.max(pct, pct > 0 ? 1.5 : 0)}%`, background: prog.ready ? "#16a085" : t.color, borderRadius: 4 }} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#8899bb" }}>
              <span>Gate {prog.gateDone}/{prog.gateTotal} solo · {prog.soloCount}/{COMP.SKILL_COUNT} skills solo</span>
              <span style={{ color: ORANGE, fontWeight: 600 }}>Open</span>
            </div>
          </button>
        );
      })}

      {openTech && (
        <CompetencyModal
          selfLevels={(selfLevels || {})[openTech.id] || {}}
          canRateSelf={!canEdit && openTech.id === myId}
          onSetSelf={onSetSelf}
          tech={openTech}
          levels={competencies[openTech.id] || {}}
          canEdit={canEdit}
          onSet={(skillKey, level) => onSet(openTech.id, skillKey, level)}
          onClose={() => setOpenTech(null)}
        />
      )}
    </div>
  );
}

// ─── Per-Tech KPI Scorecard ───────────────────────────────────────────────
// Attribution runs on `assignedTechId` (migration 053), never `ownerId`.
// ownerId only records who created the row, and save_invoice_with_items
// restamps it to whoever saved last — so an admin editing a plumber's
// invoice quietly takes ownership of it. Paying a bonus off that number
// would credit the wrong person.
//
// Colors key to a tech's position in a STABLE roster (profile creation
// order), never to their rank on the board. A tech who climbs the
// leaderboard keeps their own color instead of inheriting the leader's.
const TECH_COLORS = ["#E8622A", "#3D95CE", "#6B39A8", "#16a085"];
const UNASSIGNED_ID = "__unassigned__";

// What the bonus rewards. Weights sum to 1. Change these and the scorecard
// changes with them — this is the one place the incentive is defined.
const SCORE_WEIGHTS = { billed: 0.40, avgTicket: 0.20, jobs: 0.20, paidRate: 0.20 };

function TechScorecard({ invoices, users, isAdmin, myId, myName, selYear }) {
  const [period, setPeriod] = useState("ytd");
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const todayStr = today();
  const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const pad2 = (n) => String(n).padStart(2, "0");

  // Window bounds. A past year is shown whole; the current year stops today
  // so an in-progress month is not compared against a full one.
  const isCurYear = selYear === currentYear;
  const lastDay = new Date(selYear, currentMonth + 1, 0).getDate();
  const start = period === "mtd" ? `${selYear}-${pad2(currentMonth + 1)}-01` : `${selYear}-01-01`;
  const end = period === "mtd"
    ? (isCurYear ? todayStr : `${selYear}-${pad2(currentMonth + 1)}-${pad2(lastDay)}`)
    : (isCurYear ? todayStr : `${selYear}-12-31`);
  const periodLabel = period === "mtd" ? `${MONTHS_SHORT[currentMonth]} ${selYear}` : String(selYear);

  // Roster. Admins see every tech; a plumber sees only their own card, which
  // is also all RLS will hand them.
  const roster = useMemo(() => {
    const src = (users || []).slice().sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    if (!isAdmin) {
      const me = src.find(u => u.id === myId);
      return myId ? [{ id: myId, name: me?.displayName || myName || "You", role: me?.role || "plumber", color: TECH_COLORS[0] }] : [];
    }
    // Color index comes from the FULL roster, so a tech keeps their color
    // whether or not an apprentice sits above them in the list.
    return src
      .map((u, i) => ({
        id: u.id,
        name: u.displayName || "Unnamed",
        role: u.role || "plumber",
        tier: u.tier || "service_tech",
        color: TECH_COLORS[i % TECH_COLORS.length],
      }))
      // An apprentice generates no attributable revenue, so listing them here
      // would score them at zero against the owner. They have their own card.
      // Except one who runs jobs solo (v1.88.0, "Service Tech" on the job):
      // those jobs are his, so he is scored on them.
      .filter(u => u.tier !== "apprentice" || (invoices || []).some(inv => inv.assignedTechId === u.id && !inv.deletedAt));
  }, [users, isAdmin, myId, myName, invoices]);

  const statsFor = (techId) => {
    const mine = (invoices || []).filter(i => {
      if (i.deletedAt) return false;
      const t = i.assignedTechId || UNASSIGNED_ID;
      return t === techId;
    });
    const jobs = mine.filter(i => i.type !== "estimate" && i.date >= start && i.date <= end);
    let billed = 0, paidOnCohort = 0;
    jobs.forEach(i => {
      const t = calcTotals(i);
      billed += t.total;
      // Clamp: an overpayment must not push paid rate past 100%.
      paidOnCohort += Math.min(t.paid, t.total);
    });
    // Cash actually received inside the window, on any of their invoices,
    // whenever those invoices were written. Deliberately a different cohort
    // from `billed` — one is production, the other is collections.
    const collected = mine.reduce((s, i) => i.type === "estimate" ? s
      : s + (i.payments || []).filter(p => p.date >= start && p.date <= end).reduce((x, p) => x + p.amount, 0), 0);
    const ests = mine.filter(i => i.type === "estimate" && i.date >= start && i.date <= end);
    const won = ests.filter(e => e.convertedToId).length;
    return {
      jobs: jobs.length,
      billed,
      collected,
      avgTicket: jobs.length ? billed / jobs.length : 0,
      paidRate: billed > 0 ? paidOnCohort / billed : null,
      ests: ests.length,
      won,
      closeRate: ests.length ? won / ests.length : null,
    };
  };

  const rows = useMemo(() => {
    const base = roster.map(t => ({ ...t, ...statsFor(t.id) }));
    if (isAdmin) {
      const un = statsFor(UNASSIGNED_ID);
      if (un.jobs > 0 || un.ests > 0) {
        base.push({ id: UNASSIGNED_ID, name: "Unassigned", role: "", color: "#8899bb", unassigned: true, ...un });
      }
    }
    return base;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster, invoices, start, end, isAdmin]);

  // Score is relative on purpose: 100 means "exactly the team average".
  // Fixed dollar targets would go stale the first time pricing moves, and
  // there is no defensible target for a tech who has not started yet.
  const scored = useMemo(() => {
    const active = rows.filter(r => !r.unassigned && r.jobs > 0);
    if (active.length < 2) return rows.map(r => ({ ...r, score: null }));
    const avg = (fn) => active.reduce((s, r) => s + fn(r), 0) / active.length;
    const aBilled = avg(r => r.billed), aTicket = avg(r => r.avgTicket);
    const aJobs = avg(r => r.jobs), aPaid = avg(r => r.paidRate ?? 0);
    const ratio = (v, a) => (a > 0 ? v / a : 0);
    return rows.map(r => {
      if (r.unassigned || r.jobs === 0) return { ...r, score: null };
      const s = SCORE_WEIGHTS.billed * ratio(r.billed, aBilled)
              + SCORE_WEIGHTS.avgTicket * ratio(r.avgTicket, aTicket)
              + SCORE_WEIGHTS.jobs * ratio(r.jobs, aJobs)
              + SCORE_WEIGHTS.paidRate * ratio(r.paidRate ?? 0, aPaid);
      return { ...r, score: Math.round(s * 100) };
    });
  }, [rows]);

  const board = useMemo(() => scored.slice().sort((a, b) => {
    if (a.unassigned) return 1;
    if (b.unassigned) return -1;
    return b.billed - a.billed;
  }), [scored]);

  // One shared scale so bars are comparable across cards, not per-card.
  const maxBilled = Math.max(...board.map(r => Math.max(r.billed, r.collected)), 1);
  const teamBilled = board.reduce((s, r) => s + r.billed, 0);
  const teamCollected = board.reduce((s, r) => s + r.collected, 0);
  const anyData = board.some(r => r.jobs > 0 || r.ests > 0);

  const pct = (v) => v == null ? "—" : `${Math.round(v * 100)}%`;
  const compact = (n) => n >= 1000 ? `$${(n / 1000).toFixed(1)}k` : `$${Math.round(n)}`;

  const tile = (label, value, color, note) => (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontSize: 8, fontWeight: 700, color: "#8899bb", letterSpacing: 0.7, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 2, lineHeight: 1.2 }}>{label}</div>
      <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, color, lineHeight: 1 }}>{value}</div>
      {note && <div style={{ fontSize: 8, color: "#aaa", marginTop: 2, lineHeight: 1.2 }}>{note}</div>}
    </div>
  );

  return (
    <div style={{ margin: "12px 12px 0", background: "#fff", borderRadius: 12, padding: "16px 14px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: NAVY, letterSpacing: 1, textTransform: "uppercase" }}>
          {isAdmin ? "Tech Scorecard" : "My Scorecard"} — {periodLabel}
        </div>
        <div style={{ display: "flex", background: "#f0f2f8", borderRadius: 7, overflow: "hidden", flexShrink: 0 }}>
          {[["mtd", "MTD"], ["ytd", "YTD"]].map(([k, lbl]) => (
            <button key={k} onClick={() => setPeriod(k)} style={{ padding: "5px 12px", background: period === k ? NAVY : "transparent", color: period === k ? "#fff" : "#8899bb", border: "none", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 12, letterSpacing: 0.8, cursor: "pointer" }}>{lbl}</button>
          ))}
        </div>
      </div>

      {/* Legend. Two measures share one dollar axis, so they are labelled
          rather than left to color alone. */}
      <div style={{ display: "flex", gap: 14, marginBottom: 12 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 10, color: "#8899bb", fontWeight: 600 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: NAVY, display: "inline-block" }} />Billed
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 10, color: "#8899bb", fontWeight: 600 }}>
          <span style={{ width: 10, height: 10, borderRadius: 2, background: NAVY, opacity: 0.4, display: "inline-block" }} />Collected
        </span>
      </div>

      {!anyData ? (
        <div style={{ fontSize: 13, color: "#bbb", textAlign: "center", padding: "18px 0" }}>
          No jobs assigned to a tech in {periodLabel}.
        </div>
      ) : board.map((r, idx) => (
        <div key={r.id} style={{ padding: "10px 0", borderTop: idx > 0 ? "1px solid #f4f6fa" : "none" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
            <span style={{ width: 10, height: 10, borderRadius: "50%", background: r.color, flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: r.unassigned ? "#8899bb" : "#1a1a1a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}</div>
              {r.role === "admin" && <div style={{ fontSize: 9, color: "#aaa", letterSpacing: 0.5, textTransform: "uppercase" }}>Owner</div>}
            </div>
            {r.score != null && (
              <div title="100 = team average" style={{ flexShrink: 0, background: r.score >= 100 ? "#eaf7ef" : "#fdf0ec", color: r.score >= 100 ? "#16a085" : "#cc4444", borderRadius: 6, padding: "3px 8px", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14 }}>
                {r.score}
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 6, marginBottom: 9 }}>
            {tile("Billed", compact(r.billed), r.color, `${r.jobs} job${r.jobs !== 1 ? "s" : ""}`)}
            {tile("Collected", compact(r.collected), "#4ecb71", "received")}
            {tile("Avg Ticket", compact(r.avgTicket), "#2980b9", "per job")}
            {tile("Paid Rate", pct(r.paidRate), r.paidRate != null && r.paidRate >= 0.9 ? "#16a085" : "#e67e22", "of billed")}
            {tile("Close", pct(r.closeRate), "#6B39A8", `${r.won}/${r.ests} est`)}
          </div>

          {/* Billed over Collected, on one shared scale across every tech.
              4px rounded ends, 2px gap between the pair. */}
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            {[["Billed", r.billed, 1], ["Collected", r.collected, 0.4]].map(([lbl, val, op]) => (
              <div key={lbl} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 8, color: "#aaa", width: 46, flexShrink: 0, textTransform: "uppercase", letterSpacing: 0.5 }}>{lbl}</span>
                <div style={{ flex: 1, height: 9, background: "#f0f2f8", borderRadius: 4, overflow: "hidden" }}>
                  <div style={{ height: 9, width: `${Math.max((val / maxBilled) * 100, val > 0 ? 1.5 : 0)}%`, background: r.color, opacity: op, borderRadius: 4 }} />
                </div>
                <span style={{ fontSize: 10, color: "#666", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, width: 50, textAlign: "right", flexShrink: 0 }}>{compact(val)}</span>
              </div>
            ))}
          </div>
        </div>
      ))}

      {isAdmin && board.filter(r => !r.unassigned && r.jobs > 0).length >= 2 && (
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid #f4f6fa", display: "flex", justifyContent: "space-between", fontSize: 11, color: "#8899bb" }}>
          <span>Team total</span>
          <span><b style={{ color: NAVY }}>{fmt(teamBilled)}</b> billed · <b style={{ color: "#4ecb71" }}>{fmt(teamCollected)}</b> collected</span>
        </div>
      )}

      {isAdmin && board.filter(r => !r.unassigned && r.jobs > 0).length < 2 && anyData && (
        <div style={{ marginTop: 10, paddingTop: 9, borderTop: "1px solid #f4f6fa", fontSize: 10, color: "#aaa", lineHeight: 1.45 }}>
          Score compares a tech against the team average, so it needs two techs with
          jobs before it means anything. Assign jobs to your apprentice and it starts
          scoring. Weights: billed 40%, avg ticket 20%, jobs 20%, paid rate 20%.
        </div>
      )}
    </div>
  );
}

// ─── Reports Tab ──────────────────────────────────────────────────────────────
// ─── Payroll ──────────────────────────────────────────────────────────────
// What to pay each tech for a period: hourly from the time clock, commission
// from jobs Jake flagged (migration 075). Admin sees every row; a tech sees
// only his own, which is also all the database will hand back —
// tech_pay and time_entries are both self-or-admin by RLS.
//
// Deliberately does not touch calcTotals' internals: it is called once per
// invoice with the SAME function ReportsTab already uses everywhere else, so
// a change to tax or discount math stays in the one place that defines it.
function PayrollCard({ invoices, users, isAdmin, myId, myName, mtdStart, mtdEnd, yearStart, yearEnd }) {
  const [period, setPeriod] = useState("mtd");
  const todayStr = today();
  const start = period === "week" ? weekStartOf(todayStr) : period === "mtd" ? mtdStart : yearStart;
  const end = period === "week" ? weekEndOf(todayStr) : period === "mtd" ? mtdEnd : yearEnd;
  const [techPay, setTechPay] = useState({});
  const [tiers, setTiers] = useState({});
  const [entries, setEntries] = useState([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([db.loadTechPay(), db.loadTimeEntries({ from: start, to: end + 'T23:59:59' }), db.loadCommissionTiers()])
      .then(([pay, ents, tr]) => { if (!cancelled) { setTechPay(pay); setEntries(ents); setTiers(tr); setLoaded(true); } })
      .catch(e => console.warn('PayrollCard load failed:', e));
    return () => { cancelled = true; };
  }, [start, end]);

  // `users` (allUsers in the shell) is an admin-only directory — refreshUsers
  // never populates it for anyone else, so filtering it for "me" would find
  // nothing. A non-admin gets a roster of exactly himself, built from his own
  // session instead. Same workaround TechScorecard already needed.
  const roster = useMemo(() => {
    if (!isAdmin) {
      return myId ? [{ id: myId, name: myName || 'You', color: TECH_COLORS[0] }] : [];
    }
    const src = (users || []).slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    return src.map((u, i) => ({ id: u.id, name: u.displayName || 'Unnamed', color: TECH_COLORS[i % TECH_COLORS.length] }));
  }, [users, isAdmin, myId, myName]);

  // Commission date is when the money actually landed — the latest payment
  // on the invoice — not the invoice date. A job billed in September and
  // paid in October owes October's payroll, not September's.
  const latestPaymentDate = (inv) => (inv.payments || []).reduce(
    (max, p) => (p.date && p.date > max ? p.date : max), ''
  );

  const rows = useMemo(() => {
    if (!loaded) return [];
    return roster.map(t => {
      // Day clock covers its jobs; TC.paidMinutes counts each date once.
      const mins = TC.paidMinutes(entries.filter(e => e.techId === t.id && e.clockOutAt));
      const openCount = entries.filter(e => e.techId === t.id && !e.clockOutAt && e.kind !== 'day').length;
      const rate = techPay[t.id]?.hourlyRate;
      const hourlyPay = rate ? (mins / 60) * rate : null;

      const commJobs = (invoices || []).filter(i =>
        !i.deletedAt && i.type !== 'estimate' && i.status === 'paid'
        && i.commissionTechId === t.id
        && latestPaymentDate(i) >= start && latestPaymentDate(i) <= end
      );
      const pct = techPay[t.id]?.commissionPct;
      const techTiers = tiers[t.id] || [];
      // Bucket by Monday-Sunday week of each payment, because tier thresholds
      // are weekly. Materials come off the week the job finished paying.
      // Commission base = collected minus parts cost; the TIER is chosen by
      // collected. No tier rows: flat tech_pay.commission_pct on the base.
      const weeks = {};
      const wk = (d) => (weeks[weekStartOf(d)] = weeks[weekStartOf(d)] || { collected: 0, materials: 0 });
      for (const i of commJobs) {
        for (const p of (i.payments || [])) {
          if (p.date && p.date >= start && p.date <= end) wk(p.date).collected += p.amount || 0;
        }
        wk(latestPaymentDate(i)).materials += i.materialCost || 0;
      }
      const weekRows = Object.entries(weeks).sort(([a], [b]) => a.localeCompare(b)).map(([ws, w]) => {
        const tier = tierFor(techTiers, w.collected);
        const rate = techTiers.length ? (tier ? tier.ratePct : 0) : (pct || 0);
        const base = Math.max(0, w.collected - w.materials);
        return { weekStart: ws, collected: w.collected, tier, rate, commission: base * (rate / 100) };
      });
      const collected = weekRows.reduce((x, w) => x + w.collected, 0);
      const commission = weekRows.reduce((x, w) => x + w.commission, 0);
      const tiered = techTiers.length > 0;

      return { ...t, mins, openCount, rate, hourlyPay, commJobs: commJobs.length, pct, commission, collected, weekRows, tiered };
    });
  }, [roster, entries, techPay, tiers, invoices, start, end, loaded]);

  if (!rows.length) return null;
  const anyRateSet = rows.some(r => r.rate || r.pct || r.tiered);

  return (
    <div style={{ margin: '12px 12px 0', background: '#fff', borderRadius: 12, padding: '16px 14px', boxShadow: '0 1px 6px rgba(0,0,0,0.07)' }}>
      <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: NAVY, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 4 }}>
        {isAdmin ? 'Payroll' : 'My Pay'}
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        {[["week", "This Week"], ["mtd", "This Month"], ["ytd", "This Year"]].map(([val, lbl]) => (
          <button
            key={val}
            onClick={() => setPeriod(val)}
            style={{
              flex: 1, padding: '6px 4px', borderRadius: 6, cursor: 'pointer',
              border: period === val ? `1.5px solid ${ORANGE}` : '1px solid #e4e8f2',
              background: period === val ? ORANGE : '#fff', color: period === val ? '#fff' : '#8899bb',
              fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 11, letterSpacing: 0.4, textTransform: 'uppercase',
            }}
          >{lbl}</button>
        ))}
      </div>
      <div style={{ fontSize: 10.5, color: '#aaa', marginBottom: 12, lineHeight: 1.45 }}>
        Hourly from the time clock. Commission from jobs flagged on the invoice, counted when paid; tiers apply per Monday-Sunday week.
      </div>
      {rows.map((r, i) => (
        <div key={r.id} style={{ borderTop: i > 0 ? '1px solid #f4f6fa' : 'none', padding: '10px 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <span style={{ width: 10, height: 10, borderRadius: '50%', background: r.color, flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, color: '#1a1a1a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
            <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 17, color: ORANGE, flexShrink: 0 }}>
              {fmt((r.hourlyPay || 0) + (r.commission || 0))}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: '#8899bb' }}>
            <span>
              {TC.fmtMinutes(r.mins)} hourly
              {r.rate ? ` @ ${fmt(r.rate)}/hr` : ' — no rate set'}
              {r.openCount ? ` · ${r.openCount} open` : ''}
            </span>
            <span>
              {r.commJobs} job{r.commJobs === 1 ? '' : 's'} commission
              {!r.tiered && (r.pct ? ` @ ${r.pct}%` : r.commJobs ? ' — no % set' : '')}
            </span>
          </div>
          {(r.tiered || r.commJobs > 0) && (
            <div style={{ marginTop: 6, fontSize: 10.5, color: '#556', lineHeight: 1.6 }}>
              <div>Collected {fmt(r.collected)} · Hourly {fmt(r.hourlyPay || 0)} · Commission {fmt(r.commission)}</div>
              {r.weekRows.map(w => (
                <div key={w.weekStart} style={{ color: '#8899bb' }}>
                  {period === 'week' ? 'Tier' : `Wk of ${w.weekStart.slice(5)}`}: {fmt(w.collected)} collected
                  {r.tiered ? ` -> ${w.tier ? `${w.rate}% (from ${fmt(w.tier.thresholdCents / 100)})` : 'no tier'}` : ''}
                  {` = ${fmt(w.commission)}`}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      {isAdmin && !anyRateSet && (
        <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #f4f6fa', fontSize: 10.5, color: '#aaa', lineHeight: 1.45 }}>
          No pay rates set yet. Set an hourly rate and commission % per person in Settings.
        </div>
      )}
    </div>
  );
}

function ReportsTab({ invoices, expenses, allInvoices, users, isAdmin, myId, myName, competencies, selfLevels, onSetCompetency, onSetSelfLevel }) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const [selYear, setSelYear] = useState(currentYear);
  const todayStr = today();
  const YEARS = [2024, 2025, 2026, 2027];
  const MONTHS_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

  const yearStart = `${selYear}-01-01`;
  const yearEnd = selYear === currentYear ? todayStr : `${selYear}-12-31`;
  const mtdStart = `${selYear}-${String(currentMonth+1).padStart(2,"0")}-01`;
  const mtdEnd = selYear === currentYear ? todayStr : `${selYear}-${String(currentMonth+1).padStart(2,"0")}-${String(new Date(selYear, currentMonth+1, 0).getDate()).padStart(2,"0")}`;

  const sumPayments = (filterFn) => invoices.reduce((s, inv) => {
    if (inv.type === "estimate") return s;
    return s + (inv.payments||[]).filter(filterFn).reduce((x, p) => x + p.amount, 0);
  }, 0);

  const mtdCollected = sumPayments(p => p.date >= mtdStart && p.date <= mtdEnd);
  const ytdCollected = sumPayments(p => p.date >= yearStart && p.date <= yearEnd);

  const outstanding = invoices.filter(i => i.type !== "estimate" && (i.status === "outstanding" || i.status === "partial"))
    .reduce((s, i) => s + Math.max(0, calcTotals(i).balance), 0);
  const overdue = invoices.filter(i => i.type !== "estimate" && (i.status === "outstanding" || i.status === "partial") && i.dueDate < todayStr)
    .reduce((s, i) => s + Math.max(0, calcTotals(i).balance), 0);

  const paidInYear = invoices.filter(i => i.type !== "estimate" && i.status === "paid" && i.date >= yearStart && i.date <= yearEnd);
  const avgJobValue = paidInYear.length > 0 ? paidInYear.reduce((s, i) => s + calcTotals(i).total, 0) / paidInYear.length : 0;

  const monthInvoiceCount = invoices.filter(i => i.type !== "estimate" && i.date >= mtdStart && i.date <= mtdEnd).length;

  const qStartMonth = Math.floor(currentMonth / 3) * 3;
  const currentQuarter = Math.floor(currentMonth / 3) + 1;
  const qStart = `${selYear}-${String(qStartMonth+1).padStart(2,"0")}-01`;
  const qEnd = selYear === currentYear ? todayStr : `${selYear}-${String(qStartMonth+3).padStart(2,"0")}-${String(new Date(selYear, qStartMonth+3, 0).getDate()).padStart(2,"0")}`;
  const getOwed = invoices.filter(i => i.type !== "estimate" && i.status === "paid" && i.date >= qStart && i.date <= qEnd)
    .reduce((s, i) => s + calcTotals(i).taxAmt, 0);

  const monthlyRevenue = Array(12).fill(0);
  invoices.forEach(inv => {
    if (inv.type === "estimate") return;
    (inv.payments||[]).forEach(p => {
      if (p.date?.startsWith(String(selYear))) {
        const m = parseInt(p.date.slice(5,7)) - 1;
        if (m >= 0 && m < 12) monthlyRevenue[m] += p.amount;
      }
    });
  });
  const maxMonthly = Math.max(...monthlyRevenue, 1);

  const clientData = {};
  invoices.forEach(inv => {
    if (inv.type === "estimate") return;
    (inv.payments||[]).forEach(p => {
      if (p.date >= yearStart && p.date <= yearEnd) {
        const c = inv.client || "Unknown";
        if (!clientData[c]) clientData[c] = { jobs: new Set(), total: 0 };
        clientData[c].jobs.add(inv.id);
        clientData[c].total += p.amount;
      }
    });
  });
  const topClients = Object.entries(clientData).map(([n,d]) => ({ name: n, jobs: d.jobs.size, total: d.total })).sort((a,b) => b.total-a.total).slice(0, 5);

  const methodTotals = {};
  invoices.forEach(inv => {
    if (inv.type === "estimate") return;
    (inv.payments||[]).forEach(p => {
      // Key on the canonical spelling: keying on the raw string split one
      // method across several rows, each with an understated total and percentage.
      if (p.date >= yearStart && p.date <= yearEnd) { const m = canonicalMethod(p.method) || "Other"; methodTotals[m] = (methodTotals[m]||0) + p.amount; }
    });
  });
  const methodEntries = Object.entries(methodTotals).sort((a,b) => b[1]-a[1]);

  // Apprentices, in the same stable roster order (and therefore the same
  // colors) the revenue scorecard uses. A plumber sees only their own card.
  const apprentices = useMemo(() => {
    const src = (users || []).slice().sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    return src
      .map((u, i) => ({ id: u.id, name: u.displayName || "Unnamed", tier: u.tier || "service_tech", color: TECH_COLORS[i % TECH_COLORS.length] }))
      .filter(u => u.tier === "apprentice")
      .filter(u => isAdmin || u.id === myId);
  }, [users, isAdmin, myId]);

  const yearExpenses = (expenses||[]).filter(e => e.date >= yearStart && e.date <= yearEnd);
  const totalExpenses = yearExpenses.reduce((s, e) => s + (e.amount||0), 0);
  const totalDeductible = yearExpenses.reduce((s, e) => s + (e.category === "Meals & Entertainment" ? (e.amount||0)*0.5 : (e.amount||0)), 0);
  const expByCategory = {};
  yearExpenses.forEach(e => {
    const cat = e.category || "Other";
    if (!expByCategory[cat]) expByCategory[cat] = { total: 0, deductible: 0 };
    expByCategory[cat].total += e.amount || 0;
    expByCategory[cat].deductible += cat === "Meals & Entertainment" ? (e.amount||0)*0.5 : (e.amount||0);
  });

  const kpi = (label, value, color = ORANGE, note = null) => (
    <div style={{ background: "#fff", borderRadius: 12, padding: "10px 8px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)", flex: 1, minWidth: 0 }}>
      <div style={{ fontSize: 8, fontWeight: 700, color: "#8899bb", letterSpacing: 0.7, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 3, lineHeight: 1.2 }}>{label}</div>
      <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, color, lineHeight: 1 }}>{value}</div>
      {note && <div style={{ fontSize: 8, color: "#aaa", marginTop: 2, lineHeight: 1.2 }}>{note}</div>}
    </div>
  );

  return (
    <div style={{ paddingBottom: 20 }}>
      <div style={{ background: NAVY2, padding: "12px 16px" }}>
        <div style={{ color: "#8899bb", fontSize: 11, letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", textTransform: "uppercase" }}>Financial Reports</div>
        <div style={{ color: "#4ecb71", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 24 }}>{fmt(ytdCollected)}</div>
        <div style={{ color: "#8899bb", fontSize: 11, marginTop: 1 }}>collected YTD · {selYear}</div>
      </div>
      <div style={{ padding: "12px 12px 0" }}>
        <div style={{ display: "flex", background: "#fff", borderRadius: 10, overflow: "hidden", boxShadow: "0 1px 4px rgba(0,0,0,0.07)" }}>
          {YEARS.map(yr => (
            <button key={yr} onClick={() => setSelYear(yr)} style={{ flex: 1, padding: "11px 0", background: selYear === yr ? NAVY : "transparent", color: selYear === yr ? "#fff" : "#888", border: "none", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, cursor: "pointer", transition: "background 0.15s" }}>{yr}</button>
          ))}
        </div>
      </div>
      <div style={{ padding: "12px 12px 0", display: "flex", gap: 6 }}>
        {kpi("MTD", fmt(mtdCollected), "#4ecb71", MONTHS_SHORT[currentMonth])}
        {kpi("YTD", fmt(ytdCollected), ORANGE, String(selYear))}
        {kpi("Outstanding", fmt(outstanding), "#e67e22", "unpaid")}
        {kpi("Overdue", fmt(overdue), "#cc4444", "past due")}
      </div>
      <div style={{ padding: "6px 12px 0", display: "flex", gap: 6 }}>
        {kpi("Avg Job", fmt(avgJobValue), "#2980b9", `${paidInYear.length} paid`)}
        {kpi(`Inv ${MONTHS_SHORT[currentMonth]}`, String(monthInvoiceCount), NAVY, "this month")}
        {kpi(`GET Q${currentQuarter}`, fmt(getOwed), "#6B39A8", "owed")}
      </div>
      {/* Apprentices first: they are the ones being actively developed, and
          their card is the one Jake acts on week to week. */}
      <ApprenticeScorecard
        techs={apprentices}
        competencies={competencies || {}}
        selfLevels={selfLevels || {}}
        myId={myId}
        onSetSelf={onSetSelfLevel}
        canEdit={isAdmin}
        onSet={onSetCompetency}
      />
      {/* Per-tech scorecard. Runs on `allInvoices`, NOT the View-as-filtered
          set — narrowing to one user would collapse the board to one row and
          silently make every comparison meaningless. */}
      <TechScorecard
        invoices={allInvoices || invoices}
        users={users}
        isAdmin={isAdmin}
        myId={myId}
        myName={myName}
        selYear={selYear}
      />
      <PayrollCard
        invoices={allInvoices || invoices}
        users={users}
        isAdmin={isAdmin}
        myId={myId}
        myName={myName}
        mtdStart={mtdStart}
        mtdEnd={mtdEnd}
        yearStart={yearStart}
        yearEnd={yearEnd}
      />
      {isAdmin && <ActivityBoard users={users} />}
      {isAdmin && <TeamMap users={users} invoices={allInvoices || invoices} />}
      {isAdmin && <HoursTracker users={users} />}
      <div style={{ margin: "12px 12px 0", background: "#fff", borderRadius: 12, padding: "16px 14px 10px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)" }}>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: NAVY, letterSpacing: 1, textTransform: "uppercase", marginBottom: 10 }}>Monthly Revenue — {selYear}</div>
        <svg viewBox="0 0 340 115" style={{ width: "100%", height: 115, display: "block" }}>
          {monthlyRevenue.map((val, i) => {
            const bw = 20, gap = 8.5, x = i * (bw + gap) + 2, maxH = 76, baseY = 88;
            const bh = val > 0 ? Math.max(5, (val / maxMonthly) * maxH) : 0;
            const y = baseY - bh;
            const isCurrent = i === currentMonth && selYear === currentYear;
            return (
              <g key={i}>
                {bh > 0 ? <rect x={x} y={y} width={bw} height={bh} rx={2} fill={isCurrent ? ORANGE : "#3D95CE"} />
                         : <rect x={x} y={baseY-2} width={bw} height={2} rx={1} fill="#f0f2f8" />}
                <text x={x+bw/2} y={102} textAnchor="middle" fontSize="7" fill={isCurrent ? ORANGE : "#8899bb"} fontFamily="Barlow Condensed,sans-serif" fontWeight={isCurrent ? "bold" : "normal"}>{MONTHS_SHORT[i]}</text>
                {val > 0 && bh > 12 && <text x={x+bw/2} y={y+10} textAnchor="middle" fontSize="6" fill="#fff" fontFamily="Barlow Condensed,sans-serif" fontWeight="bold">{val>=1000?`$${(val/1000).toFixed(1)}k`:`$${Math.round(val)}`}</text>}
              </g>
            );
          })}
        </svg>
      </div>
      <div style={{ margin: "12px 12px 0", background: "#fff", borderRadius: 12, padding: "16px 14px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)" }}>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: NAVY, letterSpacing: 1, textTransform: "uppercase", marginBottom: 10 }}>Top Clients — {selYear}</div>
        {topClients.length === 0 ? <div style={{ fontSize: 13, color: "#bbb", textAlign: "center", padding: "14px 0" }}>No data for {selYear}</div>
          : topClients.map((c, i) => (
            <div key={c.name} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderBottom: i < topClients.length-1 ? "1px solid #f4f6fa" : "none" }}>
              <div style={{ width: 22, height: 22, borderRadius: "50%", background: i === 0 ? ORANGE : NAVY, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <span style={{ color: "#fff", fontSize: 10, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700 }}>{i+1}</span>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: "#1a1a1a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name}</div>
                <div style={{ fontSize: 11, color: "#aaa" }}>{c.jobs} job{c.jobs !== 1 ? "s" : ""}</div>
              </div>
              <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 15, color: ORANGE, flexShrink: 0 }}>{fmt(c.total)}</div>
            </div>
          ))}
      </div>
      <div style={{ margin: "12px 12px 0", background: "#fff", borderRadius: 12, padding: "16px 14px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)" }}>
        <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: NAVY, letterSpacing: 1, textTransform: "uppercase", marginBottom: 10 }}>Revenue by Method — {selYear}</div>
        {methodEntries.length === 0 ? <div style={{ fontSize: 13, color: "#bbb", textAlign: "center", padding: "14px 0" }}>No payments for {selYear}</div>
          : methodEntries.map(([method, amount]) => {
            const pct = ytdCollected > 0 ? amount / ytdCollected * 100 : 0;
            const color = methodStyle(method).color;
            return (
              <div key={method} style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: "#333" }}>{method}</span>
                  <div>
                    <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, color }}>{fmt(amount)}</span>
                    <span style={{ fontSize: 11, color: "#aaa", marginLeft: 5 }}>{pct.toFixed(0)}%</span>
                  </div>
                </div>
                <div style={{ height: 7, background: "#f0f2f8", borderRadius: 4 }}>
                  <div style={{ height: 7, background: color, borderRadius: 4, width: `${Math.max(pct,1)}%` }} />
                </div>
              </div>
            );
          })}
      </div>
      {yearExpenses.length > 0 && (
        <div style={{ margin: "12px 12px 0", background: "#fff", borderRadius: 12, padding: "16px 14px", boxShadow: "0 1px 6px rgba(0,0,0,0.07)" }}>
          <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: NAVY, letterSpacing: 1, textTransform: "uppercase", marginBottom: 10 }}>Expenses — {selYear}</div>
          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            <div style={{ flex: 1, background: "#fff0f0", borderRadius: 8, padding: "8px 10px", border: "1px solid #fdd" }}>
              <div style={{ fontSize: 9, color: "#cc4444", textTransform: "uppercase", letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 2 }}>Total</div>
              <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, color: "#cc4444" }}>{fmt(totalExpenses)}</div>
            </div>
            <div style={{ flex: 1, background: "#f0f8f4", borderRadius: 8, padding: "8px 10px", border: "1px solid #c8e8d8" }}>
              <div style={{ fontSize: 9, color: "#27ae60", textTransform: "uppercase", letterSpacing: 1, fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 2 }}>Deductible</div>
              <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 16, color: "#27ae60" }}>{fmt(totalDeductible)}</div>
            </div>
          </div>
          {Object.entries(expByCategory).sort((a,b) => b[1].total-a[1].total).map(([cat, d]) => (
            <div key={cat} style={{ padding: "7px 0", borderBottom: "1px solid #f4f6fa" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: "#333" }}>{cat}</span>
                <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, color: "#cc4444" }}>{fmt(d.total)}</span>
              </div>
              {cat === "Meals & Entertainment" && <div style={{ fontSize: 10, color: "#f39c12", marginTop: 2 }}>50% deductible: {fmt(d.deductible)}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Settings Tab (Backup / Restore) ───────────────────────────────────────────
// Payment Instructions card — controls the boilerplate payment terms that
// print on every invoice and the monthly finance-charge rate that kicks in
// 30 days after the due date. The {rate} and {rateAnnual} variables in the
// instructions text are swapped out at render time using the saved rate, so
// editing the rate updates the wording everywhere automatically.
function PaymentInstructionsCard() {
  const [text, setText] = useState(messageTemplates.payment_instructions || DEFAULT_PAYMENT_INSTRUCTIONS);
  const [rate, setRate] = useState(
    messageTemplates.late_fee_rate != null ? String(messageTemplates.late_fee_rate) : String(DEFAULT_LATE_FEE_RATE)
  );
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);
  const taRef = useRef(null);

  const variables = [
    { token: "{rate}",       hint: "Monthly rate (e.g., 1.5)" },
    { token: "{rateAnnual}", hint: "Annual rate (rate × 12)" },
  ];

  const insertVar = (token) => {
    const ta = taRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? text.length;
    const end = ta.selectionEnd ?? start;
    const next = text.slice(0, start) + token + text.slice(end);
    setText(next);
    setTimeout(() => {
      ta.focus();
      ta.setSelectionRange(start + token.length, start + token.length);
    }, 0);
  };

  const resetToDefault = () => { setText(DEFAULT_PAYMENT_INSTRUCTIONS); setRate(String(DEFAULT_LATE_FEE_RATE)); setStatus(null); };

  const save = async () => {
    setSaving(true); setStatus(null);
    try {
      const isUnchangedText = text.trim() === DEFAULT_PAYMENT_INSTRUCTIONS.trim();
      const parsedRate = Number(rate);
      if (isNaN(parsedRate) || parsedRate < 0) throw new Error("Rate must be a positive number");
      const isDefaultRate = parsedRate === DEFAULT_LATE_FEE_RATE;
      await db.setSetting("payment_instructions_template", isUnchangedText ? null : text);
      await db.setSetting("late_fee_rate", isDefaultRate ? null : String(parsedRate));
      messageTemplates.payment_instructions = isUnchangedText ? null : text;
      messageTemplates.late_fee_rate = isDefaultRate ? null : parsedRate;
      setStatus({ kind: "ok", text: "Saved. New invoices will use these instructions." });
    } catch (e) {
      setStatus({ kind: "err", text: "Save failed: " + (e.message || e) });
    }
    setSaving(false);
  };

  const card = { background: "#fff", borderRadius: 12, padding: 16, marginBottom: 12, boxShadow: "0 1px 3px rgba(10,22,40,0.06)" };
  const heading = { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, letterSpacing: 1, color: "#8899bb", textTransform: "uppercase", marginBottom: 8 };
  const body = { fontSize: 13, color: "#445", lineHeight: 1.5, marginBottom: 12 };

  return (
    <div style={card}>
      <div style={heading}>Payment instructions</div>
      <div style={body}>
        Boilerplate terms that print at the bottom of every invoice. Includes the monthly finance charge that auto-applies 30 days after the due date — the rate below flows into the {"{rate}"} and {"{rateAnnual}"} placeholders in the text.
      </div>

      {/* Late-fee rate */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
        <label style={{ fontSize: 13, color: "#445", fontWeight: 600 }}>Late fee rate</label>
        <input
          type="number"
          step="0.1"
          min="0"
          value={rate}
          onChange={e => { setRate(e.target.value); setStatus(null); }}
          style={{ ...S.input, width: 90, textAlign: "right" }}
        />
        <span style={{ fontSize: 13, color: "#666" }}>% per month</span>
        <span style={{ fontSize: 12, color: "#999", marginLeft: "auto" }}>{rate ? `${(Number(rate) * 12).toFixed(1)}% annually` : ""}</span>
      </div>

      {/* Variable chips */}
      <div style={{ fontSize: 11, color: "#888", letterSpacing: 1, fontWeight: 700, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 6 }}>Tap to insert</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
        {variables.map(v => (
          <button
            key={v.token}
            type="button"
            onClick={() => insertVar(v.token)}
            title={v.hint}
            style={{ background: LIGHT, border: "1px solid #dde2ee", borderRadius: 14, padding: "4px 10px", fontSize: 12, color: NAVY, fontFamily: "'Barlow', sans-serif", cursor: "pointer", fontWeight: 600 }}
          >{v.token} <span style={{ color: "#888", fontWeight: 400, marginLeft: 4 }}>· {v.hint}</span></button>
        ))}
      </div>

      <textarea
        ref={taRef}
        value={text}
        onChange={e => { setText(e.target.value); setStatus(null); }}
        rows={12}
        style={{ ...S.input, resize: "vertical", minHeight: 220, fontFamily: "'Barlow', sans-serif", lineHeight: 1.5, fontSize: 14, whiteSpace: "pre-wrap" }}
      />

      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button onClick={resetToDefault} disabled={saving} style={{ ...S.btn("ghost"), flex: 1 }}>Reset to default</button>
        <button onClick={save} disabled={saving} style={{ ...S.btn("primary"), flex: 2, opacity: saving ? 0.5 : 1 }}>
          {saving ? "Saving…" : "Save instructions"}
        </button>
      </div>

      {status && (
        <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: status.kind === "ok" ? "#eaf7ee" : "#fdecec", color: status.kind === "ok" ? "#1f7a3a" : "#a3231b", fontSize: 13 }}>{status.text}</div>
      )}
    </div>
  );
}

// Online payment surcharge card. Lets the user toggle the fee on/off and
// tune both the percent and the flat dollar amount so the customer-facing
// surcharge always matches the merchant's actual cost of accepting a card
// payment (Hawaii's surcharge law caps the fee at acceptance cost).
function OnlinePaymentFeeCard() {
  const initialCfg = resolveSurchargeConfig();
  const [enabled, setEnabled] = useState(initialCfg.enabled);
  const [pct, setPct]   = useState(String(initialCfg.pct));
  const [flat, setFlat] = useState(String(initialCfg.flat));
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);

  // Live preview using a $500 example invoice so the user can see the
  // dollar impact of the rate they're typing without having to math it.
  const sampleBase = 500;
  const sampleFee = enabled ? +(sampleBase * (Number(pct || 0) / 100) + Number(flat || 0)).toFixed(2) : 0;
  const sampleTotal = +(sampleBase + sampleFee).toFixed(2);

  const resetToDefault = () => {
    setEnabled(DEFAULT_SURCHARGE_ENABLED);
    setPct(String(DEFAULT_SURCHARGE_PCT));
    setFlat(String(DEFAULT_SURCHARGE_FLAT));
    setStatus(null);
  };

  const save = async () => {
    setSaving(true); setStatus(null);
    try {
      const parsedPct  = Number(pct);
      const parsedFlat = Number(flat);
      if (isNaN(parsedPct)  || parsedPct  < 0) throw new Error("Percent rate must be a positive number");
      if (isNaN(parsedFlat) || parsedFlat < 0) throw new Error("Flat fee must be a positive number");
      const isDefaultEnabled = enabled === DEFAULT_SURCHARGE_ENABLED;
      const isDefaultPct  = parsedPct  === DEFAULT_SURCHARGE_PCT;
      const isDefaultFlat = parsedFlat === DEFAULT_SURCHARGE_FLAT;
      // Persist nulls when the value matches the built-in default so the
      // settings table stays clean and future default changes flow through.
      await db.setSetting("surcharge_enabled", isDefaultEnabled ? null : (enabled ? "true" : "false"));
      await db.setSetting("surcharge_pct",  isDefaultPct  ? null : String(parsedPct));
      await db.setSetting("surcharge_flat", isDefaultFlat ? null : String(parsedFlat));
      messageTemplates.surcharge_enabled = isDefaultEnabled ? null : enabled;
      messageTemplates.surcharge_pct  = isDefaultPct  ? null : parsedPct;
      messageTemplates.surcharge_flat = isDefaultFlat ? null : parsedFlat;
      setStatus({ kind: "ok", text: "Saved. New invoices will show this online payment fee." });
    } catch (e) {
      setStatus({ kind: "err", text: "Save failed: " + (e.message || e) });
    }
    setSaving(false);
  };

  const card = { background: "#fff", borderRadius: 12, padding: 16, marginBottom: 12, boxShadow: "0 1px 3px rgba(10,22,40,0.06)" };
  const heading = { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, letterSpacing: 1, color: "#8899bb", textTransform: "uppercase", marginBottom: 8 };
  const body = { fontSize: 13, color: "#445", lineHeight: 1.5, marginBottom: 12 };

  return (
    <div style={card}>
      <div style={heading}>Online payment fee</div>
      <div style={body}>
        Pass the PayPal processing fee on to customers who pay online (PayPal, card, or Venmo through the button). Defaults to PayPal’s standard {DEFAULT_SURCHARGE_PCT}% + ${DEFAULT_SURCHARGE_FLAT.toFixed(2)} so the deposit you receive matches the invoice total. Cash, check, and Zelle never see this fee.
      </div>

      {/* Enable / disable toggle */}
      <label style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14, cursor: "pointer" }}>
        <input
          type="checkbox"
          checked={enabled}
          onChange={e => { setEnabled(e.target.checked); setStatus(null); }}
          style={{ width: 18, height: 18, cursor: "pointer" }}
        />
        <span style={{ fontSize: 14, color: NAVY, fontWeight: 600 }}>Charge customers an online payment fee</span>
      </label>

      {/* Percent + flat fields */}
      <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <label style={{ fontSize: 13, color: "#445", fontWeight: 600 }}>Percent</label>
          <input
            type="number"
            step="0.01"
            min="0"
            disabled={!enabled}
            value={pct}
            onChange={e => { setPct(e.target.value); setStatus(null); }}
            style={{ ...S.input, width: 90, textAlign: "right", opacity: enabled ? 1 : 0.5 }}
          />
          <span style={{ fontSize: 13, color: "#666" }}>%</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <label style={{ fontSize: 13, color: "#445", fontWeight: 600 }}>+ Flat</label>
          <span style={{ fontSize: 13, color: "#666" }}>$</span>
          <input
            type="number"
            step="0.01"
            min="0"
            disabled={!enabled}
            value={flat}
            onChange={e => { setFlat(e.target.value); setStatus(null); }}
            style={{ ...S.input, width: 90, textAlign: "right", opacity: enabled ? 1 : 0.5 }}
          />
        </div>
      </div>

      {/* Live preview */}
      <div style={{ background: LIGHT, borderRadius: 8, padding: "10px 12px", marginBottom: 12, fontSize: 13 }}>
        <div style={{ color: "#888", fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 6 }}>Preview — $500 invoice</div>
        <div style={{ display: "flex", justifyContent: "space-between", color: "#555" }}>
          <span>Balance</span><span>${sampleBase.toFixed(2)}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", color: "#888", marginTop: 2 }}>
          <span>Online fee</span><span>+${sampleFee.toFixed(2)}</span>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, paddingTop: 6, borderTop: "1px solid #dde2ee", fontWeight: 700, color: NAVY }}>
          <span>Customer pays</span><span style={{ color: ORANGE }}>${sampleTotal.toFixed(2)}</span>
        </div>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={resetToDefault} disabled={saving} style={{ ...S.btn("ghost"), flex: 1 }}>Reset to default</button>
        <button onClick={save} disabled={saving} style={{ ...S.btn("primary"), flex: 2, opacity: saving ? 0.5 : 1 }}>
          {saving ? "Saving…" : "Save fee"}
        </button>
      </div>

      {status && (
        <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: status.kind === "ok" ? "#eaf7ee" : "#fdecec", color: status.kind === "ok" ? "#1f7a3a" : "#a3231b", fontSize: 13 }}>{status.text}</div>
      )}
    </div>
  );
}

// Review request settings card. Per-platform toggle so Jake can switch on
// Yelp now and Google later (after his business is verified there).
// When enabled, the matching platform gets a button at the bottom of
// invoice emails — estimates never include the footer.
function ReviewRequestCard() {
  // Pull current values out of the in-memory settings cache so the card
  // reflects whatever was last saved.
  const yEnInit = messageTemplates.review_yelp_enabled;
  const yUrlInit = messageTemplates.review_yelp_url;
  const gEnInit = messageTemplates.review_google_enabled;
  const gUrlInit = messageTemplates.review_google_url;

  const [yelpEnabled, setYelpEnabled] = useState(yEnInit == null ? DEFAULT_REVIEW_YELP_ENABLED : !!yEnInit);
  const [yelpUrl, setYelpUrl] = useState(yUrlInit == null ? DEFAULT_REVIEW_YELP_URL : yUrlInit);
  const [googleEnabled, setGoogleEnabled] = useState(gEnInit == null ? DEFAULT_REVIEW_GOOGLE_ENABLED : !!gEnInit);
  const [googleUrl, setGoogleUrl] = useState(gUrlInit == null ? DEFAULT_REVIEW_GOOGLE_URL : gUrlInit);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState(null);

  const resetToDefault = () => {
    setYelpEnabled(DEFAULT_REVIEW_YELP_ENABLED);
    setYelpUrl(DEFAULT_REVIEW_YELP_URL);
    setGoogleEnabled(DEFAULT_REVIEW_GOOGLE_ENABLED);
    setGoogleUrl(DEFAULT_REVIEW_GOOGLE_URL);
    setStatus(null);
  };

  const save = async () => {
    setSaving(true); setStatus(null);
    try {
      const yUrlTrim = (yelpUrl || "").trim();
      const gUrlTrim = (googleUrl || "").trim();
      // Light sanity check — don't let a typo silently disable the link.
      if (yelpEnabled && yUrlTrim && !/^https?:\/\//i.test(yUrlTrim)) {
        throw new Error("Yelp URL should start with https://");
      }
      if (googleEnabled && !gUrlTrim) {
        throw new Error("Add a Google review URL before enabling Google reviews");
      }
      if (googleEnabled && gUrlTrim && !/^https?:\/\//i.test(gUrlTrim)) {
        throw new Error("Google URL should start with https://");
      }

      // Persist nulls when the value matches the built-in default so the
      // settings table stays clean (mirrors the surcharge/late-fee pattern).
      const isDefaultYEn  = yelpEnabled === DEFAULT_REVIEW_YELP_ENABLED;
      const isDefaultYUrl = yUrlTrim === DEFAULT_REVIEW_YELP_URL;
      const isDefaultGEn  = googleEnabled === DEFAULT_REVIEW_GOOGLE_ENABLED;
      const isDefaultGUrl = gUrlTrim === DEFAULT_REVIEW_GOOGLE_URL;

      await db.setSetting("review_yelp_enabled",  isDefaultYEn  ? null : (yelpEnabled ? "true" : "false"));
      await db.setSetting("review_yelp_url",      isDefaultYUrl ? null : yUrlTrim);
      await db.setSetting("review_google_enabled",isDefaultGEn  ? null : (googleEnabled ? "true" : "false"));
      await db.setSetting("review_google_url",    isDefaultGUrl ? null : gUrlTrim);

      messageTemplates.review_yelp_enabled   = isDefaultYEn  ? null : yelpEnabled;
      messageTemplates.review_yelp_url       = isDefaultYUrl ? null : yUrlTrim;
      messageTemplates.review_google_enabled = isDefaultGEn  ? null : googleEnabled;
      messageTemplates.review_google_url     = isDefaultGUrl ? null : gUrlTrim;

      const enabledCount = (yelpEnabled && yUrlTrim ? 1 : 0) + (googleEnabled && gUrlTrim ? 1 : 0);
      setStatus({
        kind: "ok",
        text: enabledCount === 0
          ? "Saved. Review requests are off \u2014 invoice emails will not ask for a review."
          : `Saved. New invoice emails will ask customers to leave a review on ${enabledCount === 2 ? "Yelp and Google" : (yelpEnabled ? "Yelp" : "Google")}.`,
      });
    } catch (e) {
      setStatus({ kind: "err", text: "Save failed: " + (e.message || e) });
    }
    setSaving(false);
  };

  const card = { background: "#fff", borderRadius: 12, padding: 16, marginBottom: 12, boxShadow: "0 1px 3px rgba(10,22,40,0.06)" };
  const heading = { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, letterSpacing: 1, color: "#8899bb", textTransform: "uppercase", marginBottom: 8 };
  const body = { fontSize: 13, color: "#445", lineHeight: 1.5, marginBottom: 12 };
  const platformBlock = { border: "1px solid #e8ecf4", borderRadius: 8, padding: 12, marginBottom: 10 };
  const platformLabel = { fontSize: 14, color: NAVY, fontWeight: 700 };
  const subLabel = { fontSize: 12, color: "#888", marginTop: 2 };

  return (
    <div style={card}>
      <div style={heading}>Request reviews</div>
      <div style={body}>
        Add a friendly review request to the bottom of invoice emails. Estimates never include the request — it only fires once the job’s done and the invoice goes out.
      </div>

      {/* Yelp */}
      <div style={platformBlock}>
        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={yelpEnabled}
            onChange={e => { setYelpEnabled(e.target.checked); setStatus(null); }}
            style={{ width: 18, height: 18, cursor: "pointer" }}
          />
          <div>
            <div style={platformLabel}>Yelp</div>
            <div style={subLabel}>Ask customers to review HI Grade Plumbing on Yelp</div>
          </div>
        </label>
        <div style={{ marginTop: 10 }}>
          <label style={{ fontSize: 12, color: "#666", fontWeight: 600 }}>Yelp page URL</label>
          <input
            type="url"
            value={yelpUrl}
            disabled={!yelpEnabled}
            onChange={e => { setYelpUrl(e.target.value); setStatus(null); }}
            placeholder="https://www.yelp.com/biz/..."
            style={{ ...S.input, width: "100%", marginTop: 4, opacity: yelpEnabled ? 1 : 0.5 }}
          />
        </div>
      </div>

      {/* Google */}
      <div style={platformBlock}>
        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={googleEnabled}
            onChange={e => { setGoogleEnabled(e.target.checked); setStatus(null); }}
            style={{ width: 18, height: 18, cursor: "pointer" }}
          />
          <div>
            <div style={platformLabel}>Google</div>
            <div style={subLabel}>Verify your business on Google, then paste your review link below</div>
          </div>
        </label>
        <div style={{ marginTop: 10 }}>
          <label style={{ fontSize: 12, color: "#666", fontWeight: 600 }}>Google review URL</label>
          <input
            type="url"
            value={googleUrl}
            disabled={!googleEnabled}
            onChange={e => { setGoogleUrl(e.target.value); setStatus(null); }}
            placeholder="https://g.page/r/..."
            style={{ ...S.input, width: "100%", marginTop: 4, opacity: googleEnabled ? 1 : 0.5 }}
          />
        </div>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={resetToDefault} disabled={saving} style={{ ...S.btn("ghost"), flex: 1 }}>Reset to default</button>
        <button onClick={save} disabled={saving} style={{ ...S.btn("primary"), flex: 2, opacity: saving ? 0.5 : 1 }}>
          {saving ? "Saving\u2026" : "Save review settings"}
        </button>
      </div>

      {status && (
        <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: status.kind === "ok" ? "#eaf7ee" : "#fdecec", color: status.kind === "ok" ? "#1f7a3a" : "#a3231b", fontSize: 13 }}>{status.text}</div>
      )}
    </div>
  );
}

// Settings card: lets the user customize the email & text message templates
// that pre-fill the Send modal and the Text Message handoff. Variables in
// curly braces ({name}, {id}, {total}, {link}) are substituted at send time
// so each customer gets a personalized message.
function MessageTemplatesCard() {
  const [emailInvoice,  setEmailInvoice]  = useState(messageTemplates.email_invoice  || DEFAULT_INVOICE_MESSAGE);
  const [emailEstimate, setEmailEstimate] = useState(messageTemplates.email_estimate || DEFAULT_ESTIMATE_MESSAGE);
  const [textInvoice,   setTextInvoice]   = useState(messageTemplates.text_invoice   || DEFAULT_INVOICE_TEXT);
  const [textEstimate,  setTextEstimate]  = useState(messageTemplates.text_estimate  || DEFAULT_ESTIMATE_TEXT);
  const [activeKind, setActiveKind] = useState("email_invoice"); // tab
  const [savingKey, setSavingKey] = useState(null);
  const [status, setStatus] = useState(null); // {kind:'ok'|'err', text}

  const tabs = [
    { id: "email_invoice",  label: "Email · Invoice"  },
    { id: "email_estimate", label: "Email · Estimate" },
    { id: "text_invoice",   label: "Text · Invoice"   },
    { id: "text_estimate",  label: "Text · Estimate"  },
  ];

  const valueFor = (k) => k === "email_invoice" ? emailInvoice : k === "email_estimate" ? emailEstimate : k === "text_invoice" ? textInvoice : textEstimate;
  const setValueFor = (k, v) => {
    if (k === "email_invoice")  setEmailInvoice(v);
    if (k === "email_estimate") setEmailEstimate(v);
    if (k === "text_invoice")   setTextInvoice(v);
    if (k === "text_estimate")  setTextEstimate(v);
  };
  const defaultFor = (k) => ({
    email_invoice:  DEFAULT_INVOICE_MESSAGE,
    email_estimate: DEFAULT_ESTIMATE_MESSAGE,
    text_invoice:   DEFAULT_INVOICE_TEXT,
    text_estimate:  DEFAULT_ESTIMATE_TEXT,
  })[k];
  const settingKeyFor = (k) => `${k}_template`; // e.g. email_invoice_template

  const save = async () => {
    const k = activeKind;
    const value = valueFor(k);
    const isUnchangedFromDefault = value.trim() === defaultFor(k).trim();
    setSavingKey(k); setStatus(null);
    try {
      // Saving the unmodified default just clears the override so we keep
      // the table tidy and future tweaks to defaults flow through.
      await db.setSetting(settingKeyFor(k), isUnchangedFromDefault ? null : value);
      const cacheKey = k; // matches messageTemplates property name
      messageTemplates[cacheKey] = isUnchangedFromDefault ? null : value;
      setStatus({ kind: "ok", text: isUnchangedFromDefault ? "Reset to default." : "Saved. New messages will use this template." });
    } catch (e) {
      setStatus({ kind: "err", text: "Save failed: " + (e.message || e) });
    }
    setSavingKey(null);
  };

  const resetToDefault = () => setValueFor(activeKind, defaultFor(activeKind));

  // Insert a {variable} at the current caret position. Makes the chips below
  // the textarea feel like a friendly cheat sheet instead of just a legend.
  const taRef = useRef(null);
  const insertVar = (token) => {
    const ta = taRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? valueFor(activeKind).length;
    const end = ta.selectionEnd ?? start;
    const cur = valueFor(activeKind);
    const next = cur.slice(0, start) + token + cur.slice(end);
    setValueFor(activeKind, next);
    setTimeout(() => {
      ta.focus();
      ta.setSelectionRange(start + token.length, start + token.length);
    }, 0);
  };

  const card = { background: "#fff", borderRadius: 12, padding: 16, marginBottom: 12, boxShadow: "0 1px 3px rgba(10,22,40,0.06)" };
  const heading = { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, letterSpacing: 1, color: "#8899bb", textTransform: "uppercase", marginBottom: 8 };
  const body = { fontSize: 13, color: "#445", lineHeight: 1.5, marginBottom: 12 };

  const variables = [
    { token: "{name}",  hint: "Customer's name" },
    { token: "{id}",    hint: "INV0756 / EST0712" },
    { token: "{total}", hint: "$1,234.56" },
    { token: "{link}",  hint: "Trackable view link" },
    { token: "{type}",  hint: "\"invoice\" or \"estimate\"" },
  ];

  return (
    <div style={card}>
      <div style={heading}>Message templates</div>
      <div style={body}>
        Customize the default message that pre-fills when you send an invoice or estimate by email or text. Drop in a curly-brace variable and we’ll swap in the real value at send time — so every message reads like you wrote it for that customer.
      </div>

      {/* Kind tabs */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
        {tabs.map(t => (
          <button
            key={t.id}
            onClick={() => { setActiveKind(t.id); setStatus(null); }}
            style={{
              flex: "1 1 calc(50% - 3px)", padding: "9px 8px", borderRadius: 8, cursor: "pointer",
              border: activeKind === t.id ? `2px solid ${ORANGE}` : "1.5px solid #dde2ee",
              background: activeKind === t.id ? "#fff5ef" : "#fff",
              color: activeKind === t.id ? ORANGE : "#445",
              fontWeight: 700, fontFamily: "'Barlow Condensed', sans-serif",
              letterSpacing: 1, textTransform: "uppercase", fontSize: 12,
            }}
          >{t.label}</button>
        ))}
      </div>

      {/* Variable chips — tap to insert at the caret */}
      <div style={{ fontSize: 11, color: "#888", letterSpacing: 1, fontWeight: 700, textTransform: "uppercase", fontFamily: "'Barlow Condensed', sans-serif", marginBottom: 6 }}>Tap to insert</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
        {variables.map(v => (
          <button
            key={v.token}
            type="button"
            onClick={() => insertVar(v.token)}
            title={v.hint}
            style={{ background: LIGHT, border: "1px solid #dde2ee", borderRadius: 14, padding: "4px 10px", fontSize: 12, color: NAVY, fontFamily: "'Barlow', sans-serif", cursor: "pointer", fontWeight: 600 }}
          >{v.token} <span style={{ color: "#888", fontWeight: 400, marginLeft: 4 }}>· {v.hint}</span></button>
        ))}
      </div>

      <textarea
        ref={taRef}
        value={valueFor(activeKind)}
        onChange={e => { setValueFor(activeKind, e.target.value); setStatus(null); }}
        rows={9}
        style={{ ...S.input, resize: "vertical", minHeight: 180, fontFamily: "'Barlow', sans-serif", lineHeight: 1.5, fontSize: 14, whiteSpace: "pre-wrap" }}
      />

      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button onClick={resetToDefault} disabled={savingKey === activeKind} style={{ ...S.btn("ghost"), flex: 1 }}>Reset to default</button>
        <button onClick={save} disabled={savingKey === activeKind} style={{ ...S.btn("primary"), flex: 2, opacity: savingKey === activeKind ? 0.5 : 1 }}>
          {savingKey === activeKind ? "Saving…" : "Save template"}
        </button>
      </div>

      {status && (
        <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: status.kind === "ok" ? "#eaf7ee" : "#fdecec", color: status.kind === "ok" ? "#1f7a3a" : "#a3231b", fontSize: 13 }}>{status.text}</div>
      )}
    </div>
  );
}

// Newest few releases from CHANGELOG.md, bundled at build time (no API route).
function parseChangelog(raw, limit) {
  const blocks = [];
  let cur = null;
  for (const line of raw.split("\n")) {
    const h = line.match(/^## \[?v?([^\]\s]+)\]?\s*(?:[—–-]\s*(.+))?$/);
    if (h) {
      if (blocks.length >= limit) break;
      cur = { version: h[1], date: (h[2] || "").trim(), items: [] };
      blocks.push(cur);
    } else if (cur && /^\s*[-*] /.test(line)) {
      cur.items.push(line.replace(/^\s*[-*] /, "").replace(/`/g, ""));
    }
  }
  return blocks;
}

function WhatsNewCard({ card, heading }) {
  const versions = useMemo(() => parseChangelog(changelogRaw, 5), []);
  if (!versions.length) return null;
  return (
    <div style={card}>
      <div style={heading}>What's New</div>
      <div style={{ maxHeight: 400, overflowY: "auto", WebkitOverflowScrolling: "touch" }}>
        {versions.map(v => (
          <div key={v.version} style={{ marginBottom: 14 }}>
            <div style={{ fontWeight: 700, fontSize: 15, color: "#0a1628" }}>
              v{v.version}{v.date && <span style={{ fontWeight: 400, fontSize: 12, color: "#8899bb" }}> · {v.date}</span>}
            </div>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13, color: "#445", lineHeight: 1.5 }}>
              {v.items.map((t, i) => <li key={i} style={{ marginBottom: 4 }}>{t}</li>)}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function SettingsTab({ onAfterRestore, profile, isAdmin, allUsers, viewAsUserId, setViewAsUserId, refreshUsers, onSetTier }) {
  // Pay rates (migration 075). Loaded here rather than threaded down from the
  // app shell: only this panel needs them, and they are private per person,
  // so there is no value in holding every rate in top-level state the way
  // competencies are.
  const [techPay, setTechPay] = useState({});
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    db.loadTechPay().then(p => { if (!cancelled) setTechPay(p); }).catch(e => console.warn("loadTechPay failed:", e));
    return () => { cancelled = true; };
  }, [isAdmin]);
  // Default Apprentice, one per lead (migrations 094/098, per-lead since 106).
  // The default_assigned_tech trigger stamps the owner's apprentice onto each new
  // document. An admin's row is the original single key, so Lisa's leads (owned
  // by Jake) keep following it; every other lead has
  // `default_apprentice_id:<their uuid>`. Empty = no default.
  const apprenticeLeads = useMemo(() => (allUsers || []).filter(u =>
    u.role === "admin" || ["admin", "service_tech", "journeyman"].includes(u.tier)), [allUsers]);
  const leadKey = (u) => (u.role === "admin" ? "default_apprentice_id" : `default_apprentice_id:${u.id}`);
  const [defaultApprentices, setDefaultApprentices] = useState({});
  const leadKeys = apprenticeLeads.map(leadKey).join(",");
  useEffect(() => {
    if (!isAdmin || !leadKeys) return;
    let cancelled = false;
    Promise.all(leadKeys.split(",").map(k => db.getSetting(k).then(v => [k, v || ""]).catch(() => [k, ""])))
      .then(pairs => { if (!cancelled) setDefaultApprentices(Object.fromEntries(pairs)); });
    return () => { cancelled = true; };
  }, [isAdmin, leadKeys]);
  const handleSetDefaultApprentice = async (key, id) => {
    const prev = defaultApprentices[key] || "";
    setDefaultApprentices(m => ({ ...m, [key]: id }));
    try { await db.setSetting(key, id || null); }
    catch (e) { console.warn("set default apprentice failed:", e); setDefaultApprentices(m => ({ ...m, [key]: prev })); }
  };
  const handleSetPay = async (userId, patch) => {
    const prev = techPay[userId];
    setTechPay(p => ({ ...p, [userId]: { ...(p[userId] || {}), ...patch } }));
    try { await db.setTechPay(userId, patch); }
    catch (e) {
      console.warn("setTechPay failed:", e);
      setTechPay(p => ({ ...p, [userId]: prev }));
    }
  };
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null); // {kind:'ok'|'err', text}
  const [importMode, setImportMode] = useState("merge"); // 'merge' | 'replace'
  const [pendingFile, setPendingFile] = useState(null);
  const [showConfirm, setShowConfirm] = useState(false);
  const fileInputRef = useRef(null);

  // Change password (non-admin only; admins use the Supabase dashboard).
  const [pwOpen, setPwOpen] = useState(false);
  const [pwNew, setPwNew] = useState("");
  const [pwConfirm, setPwConfirm] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const closePw = () => { setPwOpen(false); setPwNew(""); setPwConfirm(""); setPwErr(""); };
  const submitPw = async () => {
    if (pwNew.length < 8) { setPwErr("Password must be at least 8 characters."); return; }
    if (pwNew !== pwConfirm) { setPwErr("Passwords do not match."); return; }
    setPwBusy(true); setPwErr("");
    try {
      const { error } = await supabase.auth.updateUser({ password: pwNew });
      if (error) throw error;
      closePw();
      setStatus({ kind: "ok", text: "Password updated" });
    } catch (e) {
      setPwErr("Could not update password: " + (e?.message || e));
    }
    setPwBusy(false);
  };

  const handleExport = async () => {
    setBusy(true); setStatus(null);
    try {
      const r = await backup.downloadBackup();
      setStatus({ kind: "ok", text: `Exported ${r.rows} rows (${(r.bytes/1024).toFixed(1)} KB). Save the JSON file somewhere safe — iCloud Drive, Files app, or email it to yourself.` });
    } catch (e) {
      setStatus({ kind: "err", text: "Export failed: " + (e.message || e) });
    }
    setBusy(false);
  };

  const handleFilePicked = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow reselecting same file
    if (!file) return;
    try {
      const snap = await backup.readBackupFile(file);
      setPendingFile({ file, snap });
      setShowConfirm(true);
    } catch (err) {
      setStatus({ kind: "err", text: err.message });
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingFile) return;
    setShowConfirm(false);
    setBusy(true); setStatus(null);
    try {
      const r = await backup.importBackup(pendingFile.snap, { mode: importMode });
      const total = Object.values(r.restored).reduce((s, n) => s + n, 0);
      const errs = r.errors.length;
      setStatus({
        kind: errs ? "err" : "ok",
        text: errs
          ? `Restored ${total} rows. ${errs} table${errs !== 1 ? "s" : ""} had errors: ${r.errors.map(e => e.table + " (" + e.message + ")").join("; ")}`
          : `Restored ${total} rows successfully. Reloading…`,
      });
      if (!errs && onAfterRestore) setTimeout(onAfterRestore, 1200);
    } catch (e) {
      setStatus({ kind: "err", text: "Restore failed: " + (e.message || e) });
    }
    setBusy(false);
    setPendingFile(null);
  };

  // Navigation app (src/navApp.js): each person's own choice, saved on their
  // login, so it shows for every tier, not just admins.
  const [navApp, setNavAppState] = useState(getNavApp());
  const [navStatus, setNavStatus] = useState("");
  const handleSetNavApp = async (v) => {
    const prev = navApp;
    setNavAppState(v);
    setNavStatus("Saving…");
    try { await setNavApp(v); setNavStatus("Saved"); }
    catch (e) { console.warn("set nav app failed:", e); setNavAppState(prev); setNavStatus("Could not save. Check your signal and try again."); }
  };

  const card = { background: "#fff", borderRadius: 12, padding: 16, marginBottom: 12, boxShadow: "0 1px 3px rgba(10,22,40,0.06)" };
  const heading = { fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 14, letterSpacing: 1, color: "#8899bb", textTransform: "uppercase", marginBottom: 8 };
  const body = { fontSize: 13, color: "#445", lineHeight: 1.5, marginBottom: 12 };

  return (
    <div style={{ padding: "16px", paddingBottom: 100 }}>
      <div style={card}>
        <div style={heading}>Navigation App</div>
        <div style={body}>Which app opens when you tap Navigate on a job. This is your own setting and follows you to any phone you sign in on.</div>
        <select style={S.input} value={navApp} onChange={e => handleSetNavApp(e.target.value)} aria-label="Navigation app">
          {NAV_APPS.map(a => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
        {navStatus && <div style={{ fontSize: 11, color: "#8894a8", marginTop: 6 }}>{navStatus}</div>}
      </div>

      {isAdmin && (
        <div style={card}>
          <div style={heading}>Default Apprentice</div>
          <div style={body}>Each lead's new invoices and estimates start with the apprentice set here. Two leads can share one apprentice. You can still change or clear it on each job.</div>
          {apprenticeLeads.map(lead => {
            const key = leadKey(lead);
            const value = defaultApprentices[key] || "";
            return (
              <div key={lead.id} style={{ marginBottom: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#333", marginBottom: 4 }}>
                  {(lead.displayName || "Unnamed") + (lead.id === profile?.id ? " (me)" : "")}
                </div>
                <select style={S.input} value={value} onChange={e => handleSetDefaultApprentice(key, e.target.value)}>
                  <option value="">None</option>
                  {(allUsers || []).filter(u => u.id !== lead.id && (u.tier === "apprentice" || u.id === value)).map(u => (
                    <option key={u.id} value={u.id}>{u.displayName || "Unnamed"}</option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      )}

      {isAdmin && (
        <div style={card}>
          <div style={heading}>Users (admin)</div>
          <div style={body}>
            You are signed in as <b>{profile?.display_name || "admin"}</b>. As admin you see every user's data. Pick a user below to filter the entire app to just their work — useful for auditing a journeyman's invoices without him seeing yours. Choose <b>All users</b> to see everything together.
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8, border: viewAsUserId === "" ? `2px solid ${ORANGE}` : "1px solid #dde2ee", background: viewAsUserId === "" ? "#fff7f1" : "#fff", cursor: "pointer" }}>
              <input type="radio" name="viewas" checked={viewAsUserId === ""} onChange={() => setViewAsUserId("")} style={{ accentColor: ORANGE }} />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: 14, color: NAVY }}>All users</div>
                <div style={{ fontSize: 12, color: "#778" }}>Combined view across everyone</div>
              </div>
            </label>
            {(allUsers || []).map(u => {
              const selected = viewAsUserId === u.id;
              return (
                <label key={u.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", borderRadius: 8, border: selected ? `2px solid ${ORANGE}` : "1px solid #dde2ee", background: selected ? "#fff7f1" : "#fff", cursor: "pointer" }}>
                  <input type="radio" name="viewas" checked={selected} onChange={() => setViewAsUserId(u.id)} style={{ accentColor: ORANGE }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14, color: NAVY, display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{u.displayName || "(no name)"}</span>
                      {u.role === "admin" && <span style={{ background: ORANGE, color: "#fff", fontSize: 9, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 1, padding: "1px 5px", borderRadius: 3 }}>ADMIN</span>}
                      {u.tier === "pending" && <span style={{ background: "#f0b429", color: NAVY, fontSize: 9, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 1, padding: "1px 5px", borderRadius: 3 }}>NEEDS A ROLE</span>}
                    </div>
                    <div style={{ fontSize: 12, color: "#778" }}>{u.invoiceCount} invoices · {u.estimateCount} estimates</div>
                    {/* Pay band. Apprentice moves them off the revenue
                        scorecard and onto the competency tracker and flags
                        which skill sheet they fill out. Commission is a
                        separate, per-job call Jake makes on the invoice
                        itself (migration 075) — it does not wait for this. */}
                    <div style={{ display: "flex", gap: 4, marginTop: 7 }} onClick={e => e.preventDefault()}>
                      {[["apprentice", "Apprentice"], ["service_tech", "Service Tech"], ["journeyman", "Journeyman"], ["admin", "Owner"]].map(([val, lbl]) => {
                        const on = (u.tier || "service_tech") === val;
                        return (
                          <button
                            key={val}
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onSetTier(u.id, val); }}
                            style={{
                              flex: 1, padding: "5px 4px", borderRadius: 6, cursor: "pointer",
                              border: on ? `1.5px solid ${ORANGE}` : "1px solid #e4e8f2",
                              background: on ? ORANGE : "#fff", color: on ? "#fff" : "#8899bb",
                              fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700,
                              fontSize: 10.5, letterSpacing: 0.4, textTransform: "uppercase",
                            }}
                          >{lbl}</button>
                        );
                      })}
                    </div>

                    {/* Pay rates. Private to this person and Jake — never
                        shown to anyone else, including another employee. */}
                    <div style={{ display: "flex", gap: 6, marginTop: 7 }} onClick={e => e.preventDefault()}>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 9, color: "#aab4c8", textTransform: "uppercase", letterSpacing: 0.5, fontWeight: 700, marginBottom: 2 }}>$/hr</div>
                        <input
                          key={`hourly-${u.id}-${techPay[u.id]?.hourlyRate ?? "unset"}`}
                          type="number" step="0.5" min="0" inputMode="decimal"
                          defaultValue={techPay[u.id]?.hourlyRate ?? ""}
                          onClick={e => e.stopPropagation()}
                          onBlur={e => handleSetPay(u.id, { hourlyRate: e.target.value === "" ? null : Number(e.target.value) })}
                          placeholder="—"
                          style={{ width: "100%", boxSizing: "border-box", padding: "5px 6px", borderRadius: 6, border: "1px solid #e4e8f2", fontSize: 12.5 }}
                        />
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 9, color: "#aab4c8", textTransform: "uppercase", letterSpacing: 0.5, fontWeight: 700, marginBottom: 2 }}>Base Rate % (flat fallback, overridden by tiers)</div>
                        <input
                          key={`comm-${u.id}-${techPay[u.id]?.commissionPct ?? "unset"}`}
                          type="number" step="1" min="0" max="100" inputMode="decimal"
                          defaultValue={techPay[u.id]?.commissionPct ?? ""}
                          onClick={e => e.stopPropagation()}
                          onBlur={e => handleSetPay(u.id, { commissionPct: e.target.value === "" ? null : Number(e.target.value) })}
                          placeholder="—"
                          style={{ width: "100%", boxSizing: "border-box", padding: "5px 6px", borderRadius: 6, border: "1px solid #e4e8f2", fontSize: 12.5 }}
                        />
                        <div style={{ fontSize: 9.5, color: "#aab4c8", marginTop: 3, lineHeight: 1.4 }}>Flat fallback. Meant to be overridden by commission tiers, but the pay report does not read tiers yet, so this is still the rate it uses.</div>
                      </div>
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
          <button onClick={refreshUsers} style={{ ...S.btn("navy"), width: "100%" }}>Refresh user list</button>
          <div style={{ marginTop: 10, fontSize: 11, color: "#889", lineHeight: 1.5 }}>
            To add a journeyman: open the <a href="https://supabase.com/dashboard/project/cwhgcxxszyvevjpbnnkc/auth/users" target="_blank" rel="noreferrer" style={{ color: ORANGE, fontWeight: 600 }}>Supabase Auth dashboard</a>, click <b>Add user → Create new user</b>, set their email and password, save. Their profile is auto-created with role <code>plumber</code>. They land in an empty workspace; you keep seeing everything.
          </div>
        </div>
      )}
      {/* Shop-wide configuration, admin only. Every one of these cards writes
          a row in the `settings` table, which migration 070 restricted to
          admins — these are not per-user preferences, they are the payment
          instructions on the PDF, the card surcharge, the review links and
          the customer message templates. Shown to a tech they would render
          fine and then fail on save, which is worse than not being there. */}
      {isAdmin && (
        <>
          <MessageTemplatesCard />
          <PaymentInstructionsCard />
          <OnlinePaymentFeeCard />
          <ReviewRequestCard />
        </>
      )}
      <div style={card}>
        <div style={heading}>Backup</div>
        <div style={body}>
          Download every client, invoice, line item, payment, expense, and saved item as a single JSON file you can keep on iCloud, your Mac mini, or your NAS. Re-import it anytime to restore everything.
        </div>
        <button onClick={handleExport} disabled={busy} style={{ ...S.btn("primary"), width: "100%" }}>
          {busy ? "Working…" : "Export everything to JSON"}
        </button>
      </div>

      <div style={card}>
        <div style={heading}>Restore</div>
        <div style={body}>
          Pick a previously-exported backup file. <b>Merge</b> adds rows from the backup without deleting anything new. <b>Replace</b> wipes the cloud database and reinstates the backup exactly — use only if data is corrupted or you want to roll back.
        </div>
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          {[
            { id: "merge",   label: "Merge"   },
            { id: "replace", label: "Replace" },
          ].map(opt => (
            <button
              key={opt.id}
              onClick={() => setImportMode(opt.id)}
              style={{
                flex: 1, padding: "10px 12px", borderRadius: 8, cursor: "pointer",
                border: importMode === opt.id ? `2px solid ${ORANGE}` : "1.5px solid #dde2ee",
                background: importMode === opt.id ? "#fff5ef" : "#fff",
                color: importMode === opt.id ? ORANGE : "#445",
                fontWeight: 700, fontFamily: "'Barlow Condensed', sans-serif",
                letterSpacing: 1, textTransform: "uppercase", fontSize: 13,
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <input ref={fileInputRef} type="file" accept="application/json,.json" onChange={handleFilePicked} style={{ display: "none" }} />
        <button onClick={() => fileInputRef.current?.click()} disabled={busy} style={{ ...S.btn("primary"), width: "100%" }}>
          {busy ? "Working…" : "Choose backup file…"}
        </button>
      </div>

      {status && (
        <div style={{
          ...card,
          background: status.kind === "ok" ? "#eaf6ee" : "#fdecec",
          color: status.kind === "ok" ? "#1f6f3a" : "#8a1f1f",
          border: `1px solid ${status.kind === "ok" ? "#bfe2c8" : "#f3c4c4"}`,
        }}>
          {status.text}
        </div>
      )}

      <div style={{ ...card, background: "#f5f7fb", color: "#556" }}>
        <div style={heading}>Tip</div>
        <div style={{ ...body, marginBottom: 0 }}>
          For peace of mind, export a fresh backup at the end of every workday and keep the last few. The file is portable Postgres-shape JSON, so it stays useful if you ever migrate the app off Supabase to your own NAS / VPS.
        </div>
      </div>

      {!isAdmin && (
        <div style={card}>
          <div style={heading}>Account</div>
          <div style={body}>Signed in as <b>{profile?.display_name || "you"}</b>.</div>
          <button onClick={() => setPwOpen(true)} style={S.btn("ghost")}>Change Password</button>
        </div>
      )}

      <div style={card}>
        <div style={heading}>Sign out</div>
        <div style={body}>
          Signs you out of this device. You'll need your email and password to get back in. Customers viewing public links are not affected.
        </div>
        <button
          onClick={async () => {
            if (!confirm("Sign out of HI Grade Invoicing on this device?")) return;
            try { await supabase.auth.signOut(); }
            catch (e) { alert("Sign-out failed: " + (e?.message || e)); }
          }}
          style={{ ...S.btn("ghost"), borderColor: "#c0392b", color: "#c0392b" }}
        >
          Sign out
        </button>
      </div>

      {pwOpen && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(10,22,40,0.6)", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: "#fff", borderRadius: 14, padding: 22, width: "100%", maxWidth: 380, boxSizing: "border-box" }}>
            <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: NAVY, marginBottom: 12 }}>Change Password</div>
            <label style={S.label}>New Password</label>
            <input type="password" autoComplete="new-password" value={pwNew} onChange={e => setPwNew(e.target.value)} style={{ ...S.input, marginBottom: 10 }} />
            <label style={S.label}>Confirm Password</label>
            <input type="password" autoComplete="new-password" value={pwConfirm} onChange={e => setPwConfirm(e.target.value)} style={{ ...S.input, marginBottom: 10 }} />
            {pwErr && <div style={{ fontSize: 13, color: "#8a1f1f", marginBottom: 10 }}>{pwErr}</div>}
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={closePw} disabled={pwBusy} style={{ ...S.btn("ghost"), flex: 1 }}>Cancel</button>
              <button onClick={submitPw} disabled={pwBusy} style={{ ...S.btn("primary"), flex: 1, opacity: pwBusy ? 0.5 : 1 }}>{pwBusy ? "Saving…" : "Update"}</button>
            </div>
          </div>
        </div>
      )}

      {showConfirm && pendingFile && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(10,22,40,0.6)", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ background: "#fff", borderRadius: 14, padding: 22, width: "100%", maxWidth: 380, boxSizing: "border-box" }}>
            <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: NAVY, marginBottom: 6 }}>
              {importMode === "replace" ? "Replace all data?" : "Merge backup into current data?"}
            </div>
            <div style={{ fontSize: 13, color: "#445", lineHeight: 1.5, marginBottom: 16 }}>
              {(() => {
                const t = pendingFile.snap.tables || {};
                const rows = Object.values(t).reduce((s, r) => s + (r?.length || 0), 0);
                const exported = pendingFile.snap.exportedAt ? new Date(pendingFile.snap.exportedAt).toLocaleString() : "unknown date";
                return `Backup contains ${rows} rows, exported ${exported}.`;
              })()}
              {importMode === "replace" && <div style={{ marginTop: 8, color: "#8a1f1f", fontWeight: 600 }}>This will delete every existing row before importing. Cannot be undone.</div>}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => { setShowConfirm(false); setPendingFile(null); }} style={{ ...S.btn("ghost"), flex: 1 }}>Cancel</button>
              <button
                onClick={handleConfirmRestore}
                style={{
                  ...S.btn("primary"),
                  flex: 2,
                  background: importMode === "replace" ? "#c0392b" : ORANGE,
                }}
              >
                {importMode === "replace" ? "Replace all" : "Merge"}
              </button>
            </div>
          </div>
        </div>
      )}

      <WhatsNewCard card={card} heading={heading} />

      <div style={{ textAlign: "center", color: "#aab1bf", fontSize: 11, padding: "24px 0 8px", fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: 1 }}>
        HI GRADE INVOICING v{APP_VERSION} &nbsp;·&nbsp; {APP_BUILD_DATE}
      </div>
    </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────
// ─── Login Screen ──────────────────────────────────────────────────────────────────────
// Gates the entire authenticated UI. Shown when supabase.auth.getSession()
// returns no active session. The /v/<token> public viewer + /sign signature
// page bypass this entirely (handled in App() below the auth check).
function LoginScreen({ onSuccess }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e?.preventDefault?.();
    setError("");
    if (!email || !password) { setError("Email and password are required."); return; }
    setBusy(true);
    try {
      const { error: e1 } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (e1) throw e1;
      onSuccess?.();
    } catch (err) {
      // Supabase returns "Invalid login credentials" for wrong email or password.
      // Don't leak which one was wrong.
      setError(err?.message || "Sign in failed. Please try again.");
      setBusy(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 24, background: NAVY, fontFamily: "'Barlow', sans-serif" }}>
      <div style={{ width: "100%", maxWidth: 380, background: "#fff", borderRadius: 16, padding: 32, boxShadow: "0 12px 40px rgba(0,0,0,0.4)" }}>
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 800, fontSize: 26, color: NAVY, letterSpacing: 1.5 }}>HI GRADE PLUMBING</div>
          <div style={{ fontSize: 11, color: "#888", letterSpacing: 2, marginTop: 2 }}>LLC · HONOLULU</div>
        </div>
        <form onSubmit={submit}>
          <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: NAVY, marginBottom: 4, letterSpacing: 0.4 }}>EMAIL</label>
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
            autoFocus
            style={{ width: "100%", padding: "10px 12px", border: "1.5px solid #d8dbe2", borderRadius: 8, fontSize: 15, marginBottom: 14, boxSizing: "border-box", outline: "none" }}
          />
          <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: NAVY, marginBottom: 4, letterSpacing: 0.4 }}>PASSWORD</label>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
            style={{ width: "100%", padding: "10px 12px", border: "1.5px solid #d8dbe2", borderRadius: 8, fontSize: 15, marginBottom: 18, boxSizing: "border-box", outline: "none" }}
          />
          {error && (
            <div style={{ background: "#fdecea", color: "#c0392b", borderRadius: 8, padding: "8px 12px", fontSize: 13, marginBottom: 14, lineHeight: 1.4 }}>
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={busy}
            style={{ width: "100%", padding: "12px 16px", background: ORANGE, color: "#fff", border: "none", borderRadius: 8, fontSize: 15, fontWeight: 700, letterSpacing: 0.5, cursor: busy ? "default" : "pointer", opacity: busy ? 0.7 : 1 }}
          >
            {busy ? "SIGNING IN\u2026" : "SIGN IN"}
          </button>
        </form>
        <div style={{ textAlign: "center", color: "#888", fontSize: 11, marginTop: 18 }}>
          Trouble signing in? Reset your password from the Supabase dashboard or call (808) 444-5450.
        </div>
      </div>
    </div>
  );
}

export default function App() {
  // Auth gate state. session === undefined means we haven't checked yet (show
  // a quick splash). null means logged out (show LoginScreen). An object
  // means signed in (render the app).
  const [session, setSession] = useState(undefined);
  useEffect(() => {
    let mounted = true;
    // A null from getSession() on a hard reload can be a transient failure of
    // the token refresh (network not up yet), not a real sign-out. Ask once
    // more before showing the login screen.
    (async () => {
      let { data, error } = await supabase.auth.getSession();
      if (!data?.session && error) {
        await new Promise(r => setTimeout(r, 1200));
        ({ data } = await supabase.auth.getSession());
      }
      if (mounted) setSession(prev => prev || data?.session || null);
    })().catch(() => { if (mounted) setSession(prev => prev || null); });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (!mounted) return;
      // Only an explicit sign-out may drop a session we already have.
      if (!s && event !== 'SIGNED_OUT') return;
      setSession(s || null);
    });
    return () => { mounted = false; sub?.subscription?.unsubscribe?.(); };
  }, []);

  const [data, setData] = useState({ invoices: [], clients: [], savedItems: [], expenses: [], nextNum: 753, nextEstimateNum: 712 });
  const [dbLoading, setDbLoading] = useState(true);
  // Soft-deleted invoices/estimates, loaded on demand when the Recently
  // Deleted tab is opened (see the setTab wrapper below).
  const [deletedInvoices, setDeletedInvoices] = useState([]);
  // When true, the invoice form is opened read-only (preview of a deleted
  // doc). Reset whenever we return to the list so normal opens are editable.
  const [previewReadOnly, setPreviewReadOnly] = useState(false);

  // Multi-user state. profile is the row from the `profiles` table for the
  // signed-in user — { id, display_name, role }. role is 'admin' or 'plumber'.
  // viewAsUserId, when set by an admin, narrows the visible data to that
  // user's owned rows. Persists in localStorage so reload preserves the view.
  const [profile, setProfile] = useState(null);
  const [allUsers, setAllUsers] = useState([]); // admin-only directory
  // Per-user View-as selection — keyed by the signed-in admin's id so it
  // doesn't leak between accounts on the same device. Initial state stays
  // empty until the session loads, then the load effect below populates it.
  const [viewAsUserId, setViewAsUserId] = useState("");
  const [showViewAsSheet, setShowViewAsSheet] = useState(false);
  const viewAsStorageKey = useMemo(() => {
    const uid = session?.user?.id;
    return uid ? `higrade_view_as:${uid}` : null;
  }, [session?.user?.id]);
  useEffect(() => {
    if (!viewAsStorageKey) { setViewAsUserId(""); return; }
    try { setViewAsUserId(localStorage.getItem(viewAsStorageKey) || ""); } catch { setViewAsUserId(""); }
  }, [viewAsStorageKey]);
  useEffect(() => {
    if (!viewAsStorageKey) return;
    try {
      if (viewAsUserId) localStorage.setItem(viewAsStorageKey, viewAsUserId);
      else localStorage.removeItem(viewAsStorageKey);
    } catch {}
  }, [viewAsUserId, viewAsStorageKey]);
  const isAdmin = profile?.role === "admin";
  // Whose tier decides the screen: the person being viewed-as, else the signed-in user.
  const effectiveUser = (isAdmin && viewAsUserId ? allUsers.find(u => u.id === viewAsUserId) : null) || profile;
  // The Call record email links to /?call=<vapi call id>. Read it once, then
  // drop it from the address bar so a reload does not reopen the player.
  const [deepLinkCallId, setDeepLinkCallId] = useState(() => {
    try {
      const id = new URLSearchParams(window.location.search).get("call");
      if (id) {
        const u = new URL(window.location.href);
        u.searchParams.delete("call");
        window.history.replaceState(null, "", u.pathname + u.search + u.hash);
      }
      return id || null;
    } catch { return null; }
  });
  // Effective owner filter — admins can View As another user, everyone else
  // sees only their own rows (RLS already enforces this server-side; the
  // client-side filter only matters for admins narrowing what they see).
  const effectiveOwnerId = isAdmin && viewAsUserId ? viewAsUserId : null;
  // Load profile + (if admin) the full user list any time the session changes.
  useEffect(() => {
    if (!session) { setProfile(null); setAllUsers([]); return; }
    let cancelled = false;
    (async () => {
      try {
        const p = await db.getMyProfile();
        if (cancelled) return;
        setProfile(p);
        if (p?.role === "admin") {
          try { const users = await db.listAllUsers(); if (!cancelled) setAllUsers(users); } catch {}
        } else {
          // Not admin: the roster is just them. listAllUsers would return the
          // same single row under RLS, but this avoids the round trip and
          // still gives their own scorecard something to render from.
          setAllUsers(p ? [{
            id: p.id,
            displayName: p.display_name || "",
            role: p.role || "plumber",
            tier: p.tier || "service_tech",
            createdAt: null,
            invoiceCount: 0,
            estimateCount: 0,
          }] : []);
          // Plumbers can never view-as anyone — clear any stale localStorage flag.
          setViewAsUserId("");
        }
      } catch (e) {
        console.warn("profile load failed:", e);
      }
    })();
    return () => { cancelled = true; };
  }, [session]);
  // Refresh user list (with invoice counts) on demand — SettingsTab uses this.
  const refreshUsers = async () => {
    if (!isAdmin) return;
    try { setAllUsers(await db.listAllUsers()); } catch (e) { console.warn(e); }
  };

  // Apprentice competency levels, both shaped { techId: { skillKey: level } }.
  // RLS scopes them: an admin gets everyone, a tech gets only themselves.
  //
  // Two separate numbers on purpose (migration 071). `competencies` is the
  // owner's sign-off and the only thing the graduation gate reads.
  // `selfLevels` is the tech's own claim, which he writes himself. They are
  // useful precisely where they disagree.
  const [competencies, setCompetencies] = useState({});
  const [selfLevels, setSelfLevels] = useState({});
  useEffect(() => {
    if (!session) { setCompetencies({}); setSelfLevels({}); return; }
    let cancelled = false;
    db.loadCompetencies()
      .then(c => {
        if (cancelled) return;
        setCompetencies(c.signed || {});
        setSelfLevels(c.self || {});
      })
      .catch(e => console.warn("loadCompetencies failed:", e));
    return () => { cancelled = true; };
  }, [session]);

  // An open shift, polled lightly, so the banner is right from whatever tab
  // he is on. A forgotten clock-out is a payroll problem that only shows up a
  // week later, and the clock tab is not where he spends his day.
  //
  // Intentionally not a realtime subscription: this is one small row for one
  // user, the clock is driven from this same device, and a dropped socket
  // failing silently would make the banner lie.
  const [openShift, setOpenShift] = useState(null);
  // Day clock (migration 092): separate from the job shift above, no invoice.
  const [openDay, setOpenDay] = useState(null);
  const [dayBusy, setDayBusy] = useState(false);
  const [dayErr, setDayErr] = useState("");
  const [dayNow, setDayNow] = useState(Date.now());
  useEffect(() => {
    if (!openDay) return;
    setDayNow(Date.now());
    const t = setInterval(() => setDayNow(Date.now()), 20000);
    return () => clearInterval(t);
  }, [openDay]);
  // GPS activity category (migration 097), polled every 5 minutes while on the clock.
  const activitySeg = useActivityTracking({ session: openDay || openShift, myId: session?.user?.id, invoices: data.invoices });
  const toggleDay = async () => {
    setDayErr(""); setDayBusy(true);
    try {
      if (openDay) { await TC.endDay(openDay.id); setOpenDay(null); }
      else setOpenDay(await TC.startDay());
    } catch (e) {
      if (e?.code === "ALREADY_CLOCKED_IN") setOpenDay(await db.loadOpenDayEntry());
      else setDayErr("Could not update the day clock. Check your connection and try again.");
    }
    setDayBusy(false);
  };
  const refreshOpenShift = async () => {
    if (!session) { setOpenShift(null); return; }
    try { setOpenShift(await db.loadOpenTimeEntry()); }
    catch (e) { console.warn("loadOpenTimeEntry failed:", e); }
  };
  useEffect(() => {
    if (!session) { setOpenShift(null); setOpenDay(null); return; }
    let cancelled = false;
    const tick = async () => {
      try {
        const [o, d] = await Promise.all([db.loadOpenTimeEntry(), db.loadOpenDayEntry()]);
        if (!cancelled) { setOpenShift(o); setOpenDay(d); }
      } catch (e) { /* offline: keep whatever the banner already shows */ }
    };
    tick();
    const iv = setInterval(tick, 120000);
    const onFocus = () => tick();
    window.addEventListener("focus", onFocus);
    return () => { cancelled = true; clearInterval(iv); window.removeEventListener("focus", onFocus); };
  }, [session]);

  const handleSetTier = async (userId, tier) => {
    const prev = allUsers;
    setAllUsers(us => us.map(u => u.id === userId ? { ...u, tier } : u));
    try {
      await db.setUserTier(userId, tier);
    } catch (e) {
      console.warn("setUserTier failed:", e);
      setAllUsers(prev);
      alert("Could not change that user's tier.");
    }
  };

  // Optimistic: the grid repaints on tap, then rolls back if the write is
  // rejected. Tapping through sixty skills against a round trip each would
  // be unusable on a phone in a crawlspace.
  const handleSetCompetency = async (techId, skillKey, level) => {
    const prev = competencies[techId]?.[skillKey] ?? 0;
    setCompetencies(c => ({ ...c, [techId]: { ...(c[techId] || {}), [skillKey]: level } }));
    try {
      await db.setCompetency(techId, skillKey, level);
    } catch (e) {
      console.warn("setCompetency failed:", e);
      setCompetencies(c => ({ ...c, [techId]: { ...(c[techId] || {}), [skillKey]: prev } }));
      alert("Could not save that skill level. Check your connection and try again.");
    }
  };

  // A tech rating his own skill. Always writes his own row — the database
  // refuses any other tech_id — so this takes no techId argument, which is
  // also what stops a UI bug from aiming it at someone else.
  const handleSetSelfLevel = async (skillKey, level) => {
    const me = session?.user?.id;
    if (!me) return;
    const prev = selfLevels[me]?.[skillKey];
    setSelfLevels(c => ({ ...c, [me]: { ...(c[me] || {}), [skillKey]: level } }));
    try {
      await db.setSelfCompetency(skillKey, level);
    } catch (e) {
      console.warn("setSelfCompetency failed:", e);
      setSelfLevels(c => {
        const next = { ...(c[me] || {}) };
        if (prev === undefined) delete next[skillKey]; else next[skillKey] = prev;
        return { ...c, [me]: next };
      });
      alert("Could not save your rating. Check your connection and try again.");
    }
  };
  // Apply the View-as filter to in-memory data. Admins viewing themselves or
  // "All" see the full set. Plumbers always see everything they loaded (RLS
  // already filtered to their own rows).
  const filteredData = useMemo(() => {
    if (!effectiveOwnerId) return data;
    const match = (r) => r?.ownerId === effectiveOwnerId;
    // View-as is a UI filter, not impersonation: the queries still run as the
    // admin. A tech's real RLS reach is owned OR assigned OR commission jobs
    // (migrations 053/086), and a job Jake created and assigned to an
    // apprentice is owned by Jake. Matching ownerId alone showed that tech an
    // empty list. Mirror invoices_select here.
    const matchInvoice = (r) => r?.ownerId === effectiveOwnerId
      || r?.assignedTechId === effectiveOwnerId
      || (r?.commissionTechId === effectiveOwnerId && !r?.deletedAt)
      || (r?.apprenticeId === effectiveOwnerId && !r?.deletedAt);
    const visibleInvoices = (data.invoices || []).filter(matchInvoice);
    // Clients follow the jobs (is_my_assigned_client, migration 069).
    const jobClientIds = new Set(visibleInvoices.filter(r => r.assignedTechId === effectiveOwnerId && r.client_id).map(r => r.client_id));
    const matchClient = (r) => r?.ownerId === effectiveOwnerId || jobClientIds.has(r?.id);
    // Saved items are the exception. The price book is shared (migration 043),
    // so what this plumber actually sees is their own items plus the admin's —
    // and the admin is whoever is doing the viewing. Filtering to the viewed
    // user alone would show an empty book that does not match their reality.
    const myId = session?.user?.id;
    const matchItem = (r) => r?.ownerId === effectiveOwnerId || (myId && r?.ownerId === myId);
    return {
      ...data,
      invoices:   visibleInvoices,
      clients:    (data.clients    || []).filter(matchClient),
      savedItems: (data.savedItems || []).filter(matchItem),
      expenses:   (data.expenses   || []).filter(match),
    };
  }, [data, effectiveOwnerId, session?.user?.id]);
  const [tab, setTabRaw] = useState(() => { try { return localStorage.getItem('higrade_nav_tab') || "invoices"; } catch { return "invoices"; } });
  const setTab = (newTab) => {
    try { localStorage.setItem('higrade_nav_tab', newTab); } catch {}
    // The bottom nav now stays mounted over an open invoice/estimate form
    // (v1.76.1), so a tab tap has to back out of the form first — otherwise
    // the tab underneath changes while the form pane keeps covering it.
    if (view === "form") { setView("list"); setSelected(null); }
    if (newTab === 'recently-deleted') {
      const ownerId = effectiveOwnerId || session?.user?.id;
      if (ownerId) {
        db.loadDeletedInvoices(ownerId).then(items => {
          // Show everything. Do NOT auto-purge.
          //
          // This used to hard-delete every row past a 30-day cutoff the moment
          // the tab was opened. loadDeletedInvoices is scoped only by owner_id,
          // so "past 30 days" meant every soft-deleted document Jake owns, not
          // the ones he was looking at. On 2026-10-16 that was 28 invoices,
          // $30,554.95 of payment rows and 73 line items, 24 of them belonging
          // to clients unrelated to whatever prompted the visit, four marked
          // paid. permanentlyDeleteInvoice is a bare delete and cascades to
          // payments, events and versions, so a single tab click was
          // unrecoverable from the app.
          //
          // Purging stays a deliberate act: the row's own Delete button still
          // calls permanentlyDeleteInvoice. If an automatic retention sweep is
          // wanted later it belongs in a server-side job with its own log, not
          // on a render path.
          setDeletedInvoices(items);
        }).catch(e => console.error('loadDeletedInvoices failed:', e));
      }
    }
    setTabRaw(newTab);
  };
  // Clean up the stale nav-restore key written by a bad deploy — if left in
  // localStorage it could re-open client edit forms unexpectedly.
  useEffect(() => { try { localStorage.removeItem('higrade_clients_nav'); } catch {} }, []);
  // Messages matches each thread's client_id against data.clients, which
  // otherwise only refreshes once per launch (loadAll) or an explicit
  // pull-to-refresh. A client created or linked to a thread after that keeps
  // showing its phone number instead of its name until the app is relaunched,
  // even though the thread's own messages (fetched independently) are fresh.
  // Refresh just the clients table whenever Messages is opened, and again if
  // the app comes back to the foreground while still on it.
  useEffect(() => {
    if (tab !== "messages") return;
    const refreshClients = () => { db.loadClients().then(clients => setData(d => ({ ...d, clients }))).catch(() => {}); };
    refreshClients();
    const onVis = () => { if (document.visibilityState === "visible") refreshClients(); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [tab]);
  const [view, setView] = useState("list");
  const [openingDoc, setOpeningDoc] = useState(false);
  const [selected, setSelected] = useState(null);
  // A new document's first save gives it an id. The form is keyed on the
  // document id (FormBoundary, v1.38.5), so without this the id arriving
  // remounted the form, and the old form's save-on-close ran with no id and
  // minted a second number: every new estimate or invoice was saved twice
  // (EST1200 and EST1201). autoSaveInvoice records here which id the open
  // "new" form just received, and the key stays the same for it.
  const adoptedFormKeyRef = useRef(null);
  const FORM_SLIDE_MS = 300;
  const [formMounted, setFormMounted] = useState(false);
  const [formVisible, setFormVisible] = useState(false);
  useEffect(() => {
    if (view === 'form') {
      setFormMounted(true);
      const id = requestAnimationFrame(() => setFormVisible(true));
      return () => cancelAnimationFrame(id);
    } else {
      setFormVisible(false);
      setPreviewReadOnly(false); // back to list — next form open is editable
      const timer = setTimeout(() => setFormMounted(false), FORM_SLIDE_MS);
      return () => clearTimeout(timer);
    }
  }, [view]);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const kbTimer = useRef(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    // iOS does not always resize the visual viewport when the keyboard opens
    // (Jake, 2026-11-17: the nav bar sat over the Messages reply box with the
    // keyboard up). On a touch screen, focusing a text field means the keyboard
    // is coming: hide the nav now; leaving it re-checks the viewport.
    const touch = window.matchMedia?.('(pointer: coarse)').matches;
    const isText = (el) => !!el && (el.tagName === 'TEXTAREA' || el.isContentEditable
      || (el.tagName === 'INPUT' && !/^(button|checkbox|radio|range|submit|reset|file|color|date|time|datetime-local|month|week)$/i.test(el.type || '')));
    const focusedText = () => !!touch && isText(document.activeElement);
    const onResize = () => {
      // Keyboard height is purely innerHeight - vv.height. Do NOT include
      // vv.offsetTop: when iOS pans the layout up to surface a focused
      // input (e.g. an input deep in the Client Detail / Edit form),
      // offsetTop grows and would make the formula think the keyboard is
      // closing — which used to flip keyboardOpen mid-edit and kick a
      // scroll-to-top, yanking the field out from under Jake.
      const open = window.innerHeight - vv.height > 100 || focusedText();
      clearTimeout(kbTimer.current);
      kbTimer.current = setTimeout(() => setKeyboardOpen(open), 120);
    };
    const onFocusIn = (e) => { if (touch && isText(e.target)) { clearTimeout(kbTimer.current); setKeyboardOpen(true); } };
    const onFocusOut = () => { if (touch) { clearTimeout(kbTimer.current); kbTimer.current = setTimeout(() => setKeyboardOpen(focusedText() || window.innerHeight - vv.height > 100), 250); } };
    vv.addEventListener('resize', onResize);
    vv.addEventListener('scroll', onResize);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    onResize();
    return () => {
      clearTimeout(kbTimer.current);
      vv.removeEventListener('resize', onResize);
      vv.removeEventListener('scroll', onResize);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);
  // The header only mounts after the splash/login/loading screens return
  // early, so a mount-time effect with [] deps saw a null ref and never
  // observed anything: the height stayed at the 64px default and the clock
  // banners (which grow the header) covered the top of every tab. A callback
  // ref puts the element in state, so the observer attaches when it exists.
  const [globalHeaderEl, setGlobalHeaderEl] = useState(null);
  const globalHeaderRef = setGlobalHeaderEl;
  const [globalHeaderH, setGlobalHeaderH] = useState(64);
  useLayoutEffect(() => {
    const el = globalHeaderEl;
    if (!el) return;
    const measure = () => {
      const h = el.getBoundingClientRect().height || el.offsetHeight;
      if (h > 0) setGlobalHeaderH(h);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [globalHeaderEl]);
  const [newDocType, setNewDocType] = useState("invoice");
  // Bumped every time the + button asks for a brand-new document, so the
  // still-mounted InvoiceForm resets even on two new documents in a row
  // (where `selected` stays null and the id dep alone would not change).
  const [newDocSeq, setNewDocSeq] = useState(0);
  // When the user picks Send from the long-press quick-actions menu on the
  // list, we route them into the invoice form AND tell the form to pop its
  // send-method sheet automatically. The form clears this back to null after
  // it consumes it (see onAutoSendConsumed).
  const [autoSendKind, setAutoSendKind] = useState(null); // null | 'invoice' | 'estimate'
  const [showGlobalAI, setShowGlobalAI] = useState(false);
  // Persistent chat history for the global AI Assistant. Lives on the App
  // so closing/reopening the modal preserves history. Also mirrored to
  // localStorage so it survives a page reload. The greeting is added on
  // first mount only when there's no saved history.
  // Per-user chat history. The storage key is suffixed with the signed-in
  // user's id so two accounts on the same device (e.g. you and your
  // journeyman both signing in on your Mac) never see each other's chat.
  // We also one-time migrate any pre-existing global key onto your account
  // so your existing history isn't lost when this lands.
  const chatStorageKey = useMemo(() => {
    const uid = session?.user?.id;
    return uid ? `higrade_global_ai_chat:${uid}` : null;
  }, [session?.user?.id]);
  const [globalAIMsgs, setGlobalAIMsgs] = useState(null);
  // Reload chat history every time the active account changes. Source of
  // truth is the ai_chat_history table on Supabase. localStorage is now
  // only an offline cache so the chat shows up instantly while the network
  // request is in flight, and so an offline reload still works.
  useEffect(() => {
    if (!chatStorageKey) { setGlobalAIMsgs(null); return; }
    let cancelled = false;

    // 1) Hydrate immediately from localStorage cache so the UI doesn't blink.
    try {
      const raw = localStorage.getItem(chatStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length) setGlobalAIMsgs(parsed);
      }
    } catch {}

    // 2) Then fetch the authoritative copy from Supabase.
    (async () => {
      const remote = await db.loadChatHistory();
      if (cancelled) return;
      if (remote === null) {
        // Network/permission error — keep whatever the cache gave us.
        return;
      }
      if (Array.isArray(remote) && remote.length > 0) {
        // Filter out the legacy empty-greeting message if it slipped in.
        const filtered = remote.filter(m => !(m.role === "assistant" && /I can see \d+ invoices and \d+ clients/.test(m.text || "")));
        setGlobalAIMsgs(filtered.length ? filtered : null);
        try { localStorage.setItem(chatStorageKey, JSON.stringify(filtered)); } catch {}
        return;
      }
      // No server-side history yet. If localStorage has something, push it
      // up so we don't lose it (one-shot migration per device per user).
      try {
        const cached = localStorage.getItem(chatStorageKey);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length) {
            await db.saveChatHistory(parsed);
            return;
          }
        }
      } catch {}
      setGlobalAIMsgs(null);
    })();

    return () => { cancelled = true; };
  }, [chatStorageKey]);
  const [showMore, setShowMore] = useState(false);
  const [unreadMessages, refreshUnreadMessages] = useUnreadMessages(isAdmin);
  const [showPriceBook, setShowPriceBook] = useState(false);
  const [openClientId, setOpenClientId] = useState(null);
  const [messagesFocus, setMessagesFocus] = useState(null);
  // Counter bumped by the header "+" button when on the Expenses tab. The
  // ExpensesTab watches this with useEffect and opens its modal in response.
  // (Invoices/Estimates have direct onNew handlers, so they don't need this.)
  const [expenseNewToken, setExpenseNewToken] = useState(0);
  const [gcalAuthed, setGcalAuthed] = useState(false);
  // Server env vars the /api/gcal route reported missing, if any. Kept in state
  // rather than read from the module so the Calendar tab re-renders once the
  // status call lands.
  const [gcalMissing, setGcalMissing] = useState([]);
  // The connection state is server-side now, so it cannot be known
  // synchronously — start false and ask on mount. This used to read a token out
  // of localStorage that expired after an hour and could not be refreshed,
  // which is exactly why the calendar kept asking to be reconnected. Nothing
  // here expires: if the grant is stored, this comes back connected on every
  // machine and in the iOS build.
  // Keyed on the session, not on mount. /api/gcal authenticates with the
  // Supabase access token, and `session` is undefined for the first render
  // while getSession() resolves — a mount-only check would ask before there
  // was anything to ask with, get "not connected", and leave the Connect
  // button up for the rest of the session.
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    GCal.checkStatus()
      .then(s => { if (!cancelled) { setGcalAuthed(s.connected); setGcalMissing(s.missing || []); } })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [session]);
  // Per-tab sub-header slot. Tab components render their KPI strip / filter
  // tabs into this so brand header + sub-header sit together inside a single
  // sticky container at App level (no offset math, no jitter on iOS Safari).
  // Slot is keyed by tab name so stale pushes from a previous tab can't blank
  // out the new tab's header. We render `content` only when `key` matches the
  // currently active tab. (Previously: a parent useEffect on [tab] nulled the
  // slot AFTER children's mount effects ran, which blanked the new header.)
  const [subHeader, setSubHeaderState] = useState({ key: null, content: null });
  const setSubHeader = (key, content) => {
    if (content === null || content === undefined) setSubHeaderState({ key: null, content: null });
    else setSubHeaderState({ key, content });
  };
  // Sticky-header layout uses a CSS-only stack: brand header + tab sub-header
  // are siblings inside one sticky container, both with `top: 0`, glued
  // together by `display: flex; flex-direction: column`. No JS measurement —
  // measurement-based offsets caused micro-jitter on iOS Safari during scroll
  // because the brand header's getBoundingClientRect height changes by ~1px
  // when transitioning to sticky.
  const rootRef = useRef(null);
  const [textZoom, setTextZoom] = useState(() => parseFloat(localStorage.getItem('higrade_text_zoom') || '1'));
  const cycleZoom = () => {
    const next = textZoom >= 1.55 ? 1 : textZoom >= 1.25 ? 1.6 : 1.3;
    setTextZoom(next);
    localStorage.setItem('higrade_text_zoom', String(next));
  };
  // Edge-swipe-from-left back gesture. Mirrors iOS: starting a touch within
  // the leftmost ~22px of the viewport and dragging right by >70px (and
  // mostly horizontal) fires a window 'app-back' custom event. Active
  // "back-able" views (InvoiceForm, ClientsTab in detail/edit) listen for
  // it and step back. We also render a thin orange bar that grows with the
  // drag to give visual feedback.
  const [edgeSwipeX, setEdgeSwipeX] = useState(0);
  useEffect(() => {
    const EDGE_PX = 22;       // only start when finger lands this close to the left edge
    const TRIGGER_PX = 70;    // horizontal distance that fires app-back on release
    const LOCK_PX = 8;        // movement required before locking horizontal vs vertical
    let startX = 0, startY = 0;
    let active = false;       // true once we've seen a valid edge touchstart
    let locked = null;        // 'h' | 'v' | null — direction lock after first move
    let dx = 0;

    const onStart = (e) => {
      // Only single-finger swipes from the left edge.
      if (e.touches.length !== 1) { active = false; return; }
      // A swipe inside a modal should not navigate the app backwards.
      if (touchInOverlay(e.target, rootRef.current)) { active = false; return; }
      // A touch that lands in a text field is not a gesture. The user is
      // tapping to focus, dragging the caret, or pulling a selection handle,
      // and iOS keeps sending touchmove throughout. This is the same guard the
      // tab swiper got in 404696e ("Fix iPhone text-selection drag in inputs",
      // bug #6) after it was seen shoving the page on a real device; that fix
      // was only ever applied to the carousel, and these two handlers, which
      // are also document-level and also non-passive, never got it.
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) { active = false; return; }
      const t = e.touches[0];
      if (t.clientX > EDGE_PX) { active = false; return; }
      startX = t.clientX;
      startY = t.clientY;
      dx = 0;
      active = true;
      locked = null;
    };
    const onMove = (e) => {
      if (!active) return;
      const t = e.touches[0];
      const ddx = t.clientX - startX;
      const ddy = t.clientY - startY;
      if (locked == null) {
        if (Math.abs(ddx) < LOCK_PX && Math.abs(ddy) < LOCK_PX) return;
        locked = Math.abs(ddx) > Math.abs(ddy) ? 'h' : 'v';
        if (locked === 'v') { active = false; setEdgeSwipeX(0); return; }
      }
      if (locked === 'h') {
        // Only show indicator while pulling rightward.
        dx = Math.max(0, ddx);
        setEdgeSwipeX(dx);
        // Suppress browser back swipe + page scroll while we own the gesture.
        if (e.cancelable) e.preventDefault();
      }
    };
    const onEnd = () => {
      if (active && locked === 'h' && dx > TRIGGER_PX) {
        window.dispatchEvent(new CustomEvent('app-back'));
      }
      active = false;
      locked = null;
      dx = 0;
      setEdgeSwipeX(0);
    };

    // touchmove must be non-passive so preventDefault() works on iOS Safari.
    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onEnd);
    };
  }, []);

  // Pull-to-refresh: when the user is at the very top of the page in list
  // view and drags downward past a threshold, reload everything from
  // Supabase. Mirrors the native iOS/Android refresh gesture.
  const [ptrPull, setPtrPull] = useState(0);     // visual pull distance (px)
  const [ptrRefreshing, setPtrRefreshing] = useState(false);
  const ptrViewRef = useRef('list');             // current view (synced via effect)
  const ptrRefreshingRef = useRef(false);

  const refreshAll = async () => {
    if (ptrRefreshingRef.current) return;
    ptrRefreshingRef.current = true;
    setPtrRefreshing(true);
    try {
      const fresh = await db.loadAll();
      hydrateTemplatesFromSettings(fresh.settings);
      setData(fresh);
      nextNumRef.current = fresh.nextNum || nextNumRef.current;
      nextEstimateNumRef.current = fresh.nextEstimateNum || nextEstimateNumRef.current;
      bumpDocNum(fresh.nextDocNum);
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(fresh)); } catch {}
    } catch (e) {
      console.error('Refresh failed:', e);
    } finally {
      ptrRefreshingRef.current = false;
      setPtrRefreshing(false);
    }
  };

  useEffect(() => {
    const TOP_TOLERANCE = 2;     // window.scrollY must be within this of 0
    const TRIGGER_PX = 80;       // pull distance that fires a refresh
    const MAX_PX = 140;          // cap on visual pull (rubber-band)
    const LOCK_PX = 8;
    let startX = 0, startY = 0;
    let active = false;
    let locked = null;           // 'h' | 'v' | null
    let dy = 0;

    const onStart = (e) => {
      // Only when sitting at the top of the list view, no modals open.
      if (ptrViewRef.current !== 'list') { active = false; return; }
      if ((window.scrollY || document.documentElement.scrollTop || 0) > TOP_TOLERANCE) { active = false; return; }
      if (e.touches.length !== 1) { active = false; return; }
      // The page being at the top says nothing about what the finger is on. A
      // modal, or any area with its own scrollbar, owns this gesture.
      if (touchInOverlay(e.target, rootRef.current) || touchInScroller(e.target)) { active = false; return; }
      // A touch that lands in a text field is not a gesture. The user is
      // tapping to focus, dragging the caret, or pulling a selection handle,
      // and iOS keeps sending touchmove throughout. This is the same guard the
      // tab swiper got in 404696e ("Fix iPhone text-selection drag in inputs",
      // bug #6) after it was seen shoving the page on a real device; that fix
      // was only ever applied to the carousel, and these two handlers, which
      // are also document-level and also non-passive, never got it.
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) { active = false; return; }
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      dy = 0;
      active = true;
      locked = null;
    };
    const onMove = (e) => {
      if (!active) return;
      const t = e.touches[0];
      const ddx = t.clientX - startX;
      const ddy = t.clientY - startY;
      if (locked == null) {
        if (Math.abs(ddx) < LOCK_PX && Math.abs(ddy) < LOCK_PX) return;
        // Only lock vertical if drag is mostly down. Up or horizontal -> bail.
        if (ddy > 0 && Math.abs(ddy) > Math.abs(ddx)) {
          locked = 'v';
        } else {
          active = false;
          setPtrPull(0);
          return;
        }
      }
      if (locked === 'v') {
        // Resistance curve: linear up to MAX_PX, soft cap beyond.
        const raw = Math.max(0, ddy);
        dy = raw < MAX_PX ? raw : MAX_PX + (raw - MAX_PX) * 0.2;
        setPtrPull(dy);
        if (e.cancelable) e.preventDefault();
      }
    };
    const onEnd = () => {
      if (active && locked === 'v' && dy > TRIGGER_PX) {
        refreshAll();
      }
      active = false;
      locked = null;
      dy = 0;
      setPtrPull(0);
    };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the PTR view-ref synced so the touch handler (which closes over
  // an empty deps array) always sees the current view.
  useEffect(() => { ptrViewRef.current = view; }, [view]);

  // Synchronous counter for invoice IDs. setData's functional updater is
  // deferred, so when handleGlobalAIAction runs 20 times in a tight loop
  // (bulk-create) the closure-captured `newInvoice` race-conditions and only
  // one ends up persisted. Using a ref lets each call grab a unique ID and
  // build the full record up-front, before any state update or DB write.
  const nextNumRef = useRef(753);
  // Estimates use their own counter (EST####). Same race-avoidance pattern.
  const nextEstimateNumRef = useRef(712);
  // Shared document counter. Estimates and invoices draw from ONE sequence so a
  // converted estimate keeps its number (EST1000 -> INV1000). The number
  // identifies the job, not the document, which is what makes the pairing
  // collision-proof: a number is issued once, so the invoice side can never
  // land on one the estimate side already used. Legacy documents keep their old
  // numbers -- see db.js loadAll for why this cannot be applied backwards.
  // NEVER assign this downwards; only ever raise it, or a stale cache would
  // reissue a number that is already on a customer's PDF.
  const nextDocNumRef = useRef(1000);
  const bumpDocNum = (n) => { if (typeof n === "number" && n > nextDocNumRef.current) nextDocNumRef.current = n; };
  // Reserve the next document number.
  //
  // The number now comes from allocate_doc_number() in the database, under a
  // row lock, because computing it here was only ever correct for one tab. This
  // app is not the only writer: a second device, the Telegram manager bot, the
  // AI receptionist and direct SQL all create documents. Whoever read the
  // counter second issued a number the first had already taken, and the losing
  // write does not fail -- the id is free, so both documents exist and the
  // estimate/invoice PAIR is broken forever. EST1035 and EST1040 are both this.
  //
  // Falls back to the local counter when the call fails, because a plumber
  // under a house with no signal still has to be able to write an invoice. The
  // fallback can collide, exactly as before; it is the lesser of the two
  // failures, and it stays rare instead of being the normal path.
  //
  // The local ref is still advanced past whatever the server issued, so a
  // subsequent offline mint does not land on top of it.
  const mintDocId = async (type) => {
    let num = null;
    try {
      const { data: allocated, error } = await supabase.rpc("allocate_doc_number");
      if (error) throw error;
      if (typeof allocated === "number" && allocated > 0) num = allocated;
    } catch (e) {
      console.warn("[docnum] allocator unreachable, using local counter:", e?.message || e);
    }
    if (num == null) num = nextDocNumRef.current;
    // v1.60.1: a number is only handed out when no EST or INV row (live or in
    // Recently Deleted) holds it. A stale counter used to hand back a number
    // already in use, and the new document then overwrote that one.
    for (let tries = 0; tries < 20; tries++) {
      const pad = String(num).padStart(4, "0");
      let taken = false;
      try { taken = !!(await db.fetchInvoiceUpdatedAt(`EST${pad}`)) || !!(await db.fetchInvoiceUpdatedAt(`INV${pad}`)); }
      catch { taken = false; } // cannot check: the save's own guard still refuses an existing id
      if (!taken) break;
      console.warn(`[docnum] ${pad} is already used; trying the next number`);
      num += 1;
    }
    bumpDocNum(num + 1);
    return { num, id: `${type === "estimate" ? "EST" : "INV"}${String(num).padStart(4, "0")}` };
  };
  // Keep the synchronous counter aligned with state whenever state advances
  // (e.g. after a load from Supabase or after a single-doc create updates state).
  useEffect(() => {
    if (typeof data.nextNum === "number" && data.nextNum > nextNumRef.current) {
      nextNumRef.current = data.nextNum;
    }
  }, [data.nextNum]);
  useEffect(() => {
    if (typeof data.nextEstimateNum === "number" && data.nextEstimateNum > nextEstimateNumRef.current) {
      nextEstimateNumRef.current = data.nextEstimateNum;
    }
  }, [data.nextEstimateNum]);
  useEffect(() => { bumpDocNum(data.nextDocNum); }, [data.nextDocNum]);

  useEffect(() => {
    // Don't fire the heavy loadAll until we know the user is signed in.
    // Without this, RLS would reject every query on a fresh page load.
    if (!session) return;

    // Hydrate from localStorage cache immediately so the app renders
    // without a loading screen on every iOS background/foreground cycle.
    let hasCached = false;
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        // The cache can hold rows soft-deleted since it was written (another
        // device, Lisa); drop them so they never paint before loadAll lands.
        if (Array.isArray(cached.invoices)) cached.invoices = cached.invoices.filter(i => !i.deletedAt);
        setData(cached);
        nextNumRef.current = cached.nextNum || 753;
        nextEstimateNumRef.current = cached.nextEstimateNum || 712;
        bumpDocNum(cached.nextDocNum);
        hydrateTemplatesFromSettings(cached.settings);
        hasCached = true;
      }
    } catch {}
    // If we have cached data, skip the loading screen and refresh silently
    // in the background. First-ever load still shows the splash.
    if (hasCached) setDbLoading(false);
    else setDbLoading(true);

    db.loadAll()
      .then(d => {
        setData(d);
        nextNumRef.current = d.nextNum || 753;
        nextEstimateNumRef.current = d.nextEstimateNum || 712;
        bumpDocNum(d.nextDocNum);
        hydrateTemplatesFromSettings(d.settings);
        setDbLoading(false);
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(d)); } catch {}
      })
      .catch(e => {
        console.error('Supabase load failed:', e);
        if (!hasCached) {
          try {
            const raw = localStorage.getItem(CACHE_KEY);
            if (raw) { setData(JSON.parse(raw)); } else { setData({ invoices: [], clients: [], savedItems: [], expenses: [], nextNum: 753, nextEstimateNum: 712 }); }
          } catch { setData({ invoices: [], clients: [], savedItems: [], expenses: [], nextNum: 753, nextEstimateNum: 712 }); }
        }
        setDbLoading(false);
      });
  }, [session]);

  useEffect(() => {
    if (!dbLoading) try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch {}
  }, [data, dbLoading]);

  // App-level handler for the edge-swipe 'app-back' event. Priority:
  //   1. Close global AI modal if open
  //   2. Close "More" sheet if open
  //   3. Exit invoice form (mirrors the form's own back button)
  //   4. ClientsTab handles its own modes via its own listener
  useEffect(() => {
    const onBack = () => {
      if (showGlobalAI) { setShowGlobalAI(false); return; }
      if (showMore) { setShowMore(false); return; }
      if (view === "form") {
        // Tell InvoiceForm to flush autosave then unmount. The form listens
        // for 'app-back-form' and calls its own handleBack so pending edits
        // aren't lost.
        window.dispatchEvent(new CustomEvent('app-back-form'));
        return;
      }
      // ClientsTab listens directly when in detail/edit mode.
    };
    window.addEventListener('app-back', onBack);
    return () => window.removeEventListener('app-back', onBack);
  }, [view, showGlobalAI, showMore]);

  // Seed the global AI greeting once data has loaded for the first time, but
  // only if there's no saved chat history. After this, the user's full chat
  // history is preserved across closes and reloads.
  useEffect(() => {
    if (globalAIMsgs == null && !dbLoading) {
      setGlobalAIMsgs([{ role: "assistant", text: "Aloha Jake. What can I help you with today?" }]);
    }
  }, [globalAIMsgs, dbLoading]);

  // After iOS evicts the PWA and the user returns, the app reloads to the list.
  // If there was a client editor open on a specific invoice, navigate back to it
  // so the draft persistence hook can restore the editor.
  const clientDraftNavRestoredRef = useRef(false);
  useEffect(() => {
    if (dbLoading) return;
    if (clientDraftNavRestoredRef.current) return;
    clientDraftNavRestoredRef.current = true;
    if (view !== 'list') return;
    try {
      const ctxRaw = localStorage.getItem('higrade_client_draft_ctx');
      if (!ctxRaw) return;
      const { invoiceId, key } = JSON.parse(ctxRaw);
      if (!invoiceId || !key) return;
      if (!localStorage.getItem(key)) return; // draft itself gone — skip
      const inv = data.invoices.find(i => i.id === invoiceId);
      if (!inv) return;
      setSelected(inv);
      setView('form');
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbLoading, data.invoices]);

  // Persist the global AI chat history to localStorage on every change so it
  // survives page reloads. Cap at 200 messages to keep the payload small.
  useEffect(() => {
    if (!Array.isArray(globalAIMsgs)) return;
    const trimmed = globalAIMsgs.length > 200 ? globalAIMsgs.slice(-200) : globalAIMsgs;
    // Mirror to localStorage immediately so an offline reload still has it.
    try { if (chatStorageKey) localStorage.setItem(chatStorageKey, JSON.stringify(trimmed)); } catch {}
    // Debounced server save so we're not hammering Supabase on every
    // keystroke-driven render. 600 ms after the last change wins.
    const handle = setTimeout(() => { db.saveChatHistory(trimmed); }, 600);
    return () => clearTimeout(handle);
  }, [globalAIMsgs, chatStorageKey]);

  // Reset the global AI chat: clears history and restores the greeting.
  const resetGlobalAIChat = () => {
    setGlobalAIMsgs([{ role: "assistant", text: "Aloha Jake. What can I help you with today?" }]);
    // Clearing the chat also drops any turn that was waiting to be resumed,
    // or reopening the chat would pick up a question from the history Jake
    // just deleted (v1.94.0).
    if (session?.user?.id) clearCheckpoint(session.user.id, "agent");
  };

  const addExpense = async (exp) => {
    const id = await db.upsertExpense(exp);
    const saved = { ...exp, id };
    setData(d => {
      const idx = (d.expenses||[]).findIndex(e => e.id === exp.id);
      if (idx >= 0) return { ...d, expenses: d.expenses.map(e => e.id === exp.id ? saved : e) };
      return { ...d, expenses: [saved, ...(d.expenses||[])] };
    });
  };
  const deleteExpense = async (id) => {
    try {
      await db.deleteExpense(id);
    } catch (e) {
      console.error('Delete expense failed:', e);
      alert('Could not delete this expense: ' + (e.message || e));
      return;
    }
    setData(d => ({ ...d, expenses: (d.expenses||[]).filter(e => e.id !== id) }));
  };

  // Reads the freshest data through dataRef, not this render's closure: a step
  // that follows another in the same chat message (add items to the estimate
  // it just created) would otherwise look it up where it does not exist yet.
  // opts.strict: throw when a save fails instead of only logging it. The chat
  // agent (src/aiAgent.js) uses this so a failed write reaches the model as an
  // error rather than a silent success.
  const handleGlobalAIAction = async (parsed, opts = {}) => {
    console.log('[handleGlobalAIAction]', parsed.action, parsed);
    const data = dataRef.current;
    // Every write here also lands in dataRef at once. React only re-renders
    // (and so only refreshes dataRef) on a later task, and the chat agent runs
    // a turn's tool calls back to back inside one promise chain. Without this,
    // a second write in the same turn (book a visit, then set the job site)
    // started from the copy read before the first and put the document back
    // into state without its visits: the job vanished from the Calendar tab,
    // its Google event showed as "Other", until the next reload. The database
    // kept the visit throughout, which is why it looked like a delay.
    const setDataNow = (fn) => { dataRef.current = fn(dataRef.current); setData(fn); };
    const fail = (e) => { console.error(e); if (opts.strict) throw e; };
    if (parsed.action === "create_invoice" || parsed.action === "create_estimate") {
      const inv = parsed.invoice || {};
      const year = new Date(today()).getFullYear();
      const docType = parsed.action === "create_estimate" ? "estimate" : "invoice";
      const isEst = docType === "estimate";
      // Reserve a unique ID synchronously so rapid back-to-back calls (bulk
      // create) don't collide. One shared sequence across both types.
      const { num, id } = await mintDocId(docType);
      // A GE half tax client gets 0.5% unless the caller set something else.
      // The per-invoice chat's JSON template always says 4.712, so that
      // value counts as "not set" here.
      const taxClient = (data.clients || []).find(c => (inv.client_id && c.id === inv.client_id) || (!inv.client_id && c.name === inv.client));
      const docTax = (inv.tax == null || (taxClient?.geHalfTax && inv.tax === TAX_RATE)) ? defaultTaxFor(taxClient) : inv.tax;
      // Date is always the actual creation date — the AI's date suggestion is
      // discarded (it was often guessing wrong dates). Both date and dueDate
      // start as today; dueDate later auto-bumps to the send date on first send.
      // VALIDATION: Reject empty client name (prevents blank invoice spam bug)
      const clientName = (inv.client || "").trim();
      if (!clientName) {
        throw new Error(`Cannot create ${docType} without a client name. Please specify a valid client.`);
      }
      
      const newInvoice = { id, year, createdVia: parsed.createdVia || opts.createdVia || (opts.strict ? "app_header_ai" : "app_ai_chat"), createdFrom: parsed.createdFrom || null, type: docType, client: clientName, date: today(), dueDate: today(), status: docType === "estimate" ? "draft" : "outstanding", items: inv.items || [], tax: docTax, discount: inv.discount || 0, discountType: inv.discountType || "$", notes: inv.notes || "", payments: [],
        // The RPC assigns a new document to whoever saves it; mirror that here
        // so the form shows it before the next reload (migration 053/058).
        ...(session?.user?.id ? { assignedTechId: session.user.id } : {}),
        // The chat agent passes these so a document it creates carries its
        // client link and job site the way one picked in the form does.
        ...(inv.client_id ? { client_id: inv.client_id } : {}),
        ...(inv.clientInfo ? { clientInfo: inv.clientInfo } : {}),
        ...(inv.jobAddress ? { jobAddress: inv.jobAddress } : {}) };
      // Persist FIRST so we don't show success in the UI for records that fail
      // to land in Supabase. If the write throws we surface the error.
      let saveResult;
      try {
        saveResult = await db.upsertInvoice(newInvoice, true);
        await db.claimInvoiceOwner(id);
      } catch (e) {
        console.error('DB write failed for', id, e);
        // Roll back the synchronous counter so the next call reuses this number.
        // Only safe when nothing else has minted since -- otherwise leave the
        // gap, because a gap is free and a reissued number is not.
        if (nextDocNumRef.current === num + 1) nextDocNumRef.current = num;
        throw e;
      }
      const stamped = { ...newInvoice, updatedAt: saveResult?.updatedAt || null };
      setDataNow(d => ({
        ...d,
        invoices: [stamped, ...d.invoices],
        nextNum: isEst ? d.nextNum : Math.max(d.nextNum, num + 1),
        nextEstimateNum: isEst ? Math.max(d.nextEstimateNum || 712, num + 1) : (d.nextEstimateNum || 712),
      }));
      return stamped;
    }
    if (parsed.action === "add_items") {
      const inv = data.invoices.find(i => i.id === parsed.invoiceId);
      if (inv) {
        const updated = { ...inv, items: [...(inv.items || []), ...(parsed.items || [])] };
        setDataNow(d => ({ ...d, invoices: d.invoices.map(i => i.id === parsed.invoiceId ? updated : i) }));
        await db.upsertInvoice(updated, false);
        await syncLinkedDoc(updated, inv); // a converted estimate's new lines reach its invoice
        return updated;
      }
    }
    if (parsed.action === "save_item") {
      const item = parsed.item || {};
      // Only ever update an item this user owns. A shared admin item matched by
      // name would fail the owner-scoped write policy, and silently at that.
      const myId = session?.user?.id;
      const existing = data.savedItems.find(i =>
        i.name.toLowerCase() === item.name.toLowerCase() && (!myId || !i.ownerId || i.ownerId === myId));
      if (existing) {
        const updated = { ...existing, price: item.price, category: item.category || existing.category };
        setDataNow(d => ({ ...d, savedItems: d.savedItems.map(i => i.id === existing.id ? updated : i) }));
        await db.updateSavedItem(updated);
      } else {
        const id = await db.insertSavedItem({ category: item.category || "Custom", name: item.name, price: item.price });
        setDataNow(d => ({ ...d, savedItems: [...d.savedItems, { id, category: item.category || "Custom", name: item.name, price: item.price }] }));
      }
    }
    if (parsed.action === "create_client") {
      const c = parsed.client || {};
      const cs = parseCityState(c.address2 || '');
      const city = cs.city || '';
      const state = cs.state || '';
      const zip = c.address3 || '';
      const addresses = (c.address1 || city || zip)
        ? [{ id: 'primary', label: '', line1: c.address1 || '', line2: c.unit || '', city, state, zip, line3: [city, state, zip].filter(Boolean).join(' ') }]
        : [];
      const form = { name: c.name || "", email: c.email || "", email2: c.email2 || "", mobile: c.mobile || c.phone || "", phone: c.phone || c.mobile || "", address1: c.address1 || "", unit: c.unit || "", address2: c.address2 || "", address3: c.address3 || "", addresses };
      const dupId = await db.findDuplicateClient(form);
      if (dupId) {
        const existing = dataRef.current.clients.find(x => x.id === dupId);
        if (existing) return { ...existing, duplicate: true };
      }
      const id = await db.insertClient(form);
      const newClient = { ...form, id };
      setDataNow(d => ({ ...d, clients: [...d.clients, newClient] }));
      return newClient;
    }
    if (parsed.action === "update_invoice") {
      const inv = data.invoices.find(i => i.id === parsed.invoiceId);
      if (!inv) return;
      const c = parsed.changes || {};
      const validStatus = (s) => ["outstanding", "paid", "partial", "net30"].includes(s);
      const updated = {
        ...inv,
        ...(typeof c.client === "string" ? { client: c.client } : {}),
        ...(typeof c.date === "string" ? { date: c.date } : {}),
        ...(typeof c.dueDate === "string" ? { dueDate: c.dueDate } : {}),
        ...(typeof c.status === "string" && validStatus(c.status) ? { status: c.status } : {}),
        ...(typeof c.notes === "string" ? { notes: c.notes } : {}),
        ...(typeof c.discount === "number" ? { discount: c.discount } : {}),
        ...(typeof c.tax === "number" ? { tax: c.tax } : {}),
      };
      setDataNow(d => ({ ...d, invoices: d.invoices.map(i => i.id === parsed.invoiceId ? updated : i) }));
      try { await db.upsertInvoice(updated, false); } catch (e) { fail(e); }
      return updated;
    }
    if (parsed.action === "delete_invoice") {
      const inv = data.invoices.find(i => i.id === parsed.invoiceId);
      if (!inv) return;
      try { await db.deleteInvoice(parsed.invoiceId); } catch (e) { fail(e); return; }
      db.recordDocEvent(parsed.invoiceId, 'deleted', { via: opts.createdVia || 'ai' });
      setDataNow(d => ({ ...d, invoices: d.invoices.filter(i => i.id !== parsed.invoiceId) }));
    }
    if (parsed.action === "add_payment") {
      const inv = data.invoices.find(i => i.id === parsed.invoiceId);
      const p = parsed.payment;
      if (!inv || !p || typeof p.amount !== "number") return;
      const payments = [...(inv.payments || []), { amount: p.amount, method: canonicalMethod(p.method) || "Cash", date: p.date || today(), note: p.note || "" }];
      const totals = calcTotals({ ...inv, payments });
      // Total owed = principal + late fee; mark paid only when payments cover
      // both (mirrors the per-invoice chat handler so both AI paths agree).
      const netBalance = totals.balance + (calcLateFee({ ...inv, payments }, totals).fee || 0);
      const updated = { ...inv, payments, status: netBalance <= 0.005 ? "paid" : (totals.paid > 0 ? "partial" : inv.status) };
      setDataNow(d => ({ ...d, invoices: d.invoices.map(i => i.id === inv.id ? updated : i) }));
      try { await db.upsertInvoice(updated, false); } catch (e) { fail(e); }
      return updated;
    }
    // Replace a document's lines from a fresh copy (v1.64.1: a deleted change
    // order's lines coming off an invoice that is not open).
    if (parsed.action === "set_items") {
      const base = parsed.base || data.invoices.find(i => i.id === parsed.invoiceId);
      if (!base) return;
      const updated = { ...base, items: parsed.items || [] };
      setDataNow(d => ({ ...d, invoices: d.invoices.map(i => i.id === base.id ? { ...i, ...updated } : i) }));
      try { const r = await db.upsertInvoice(updated, false); if (r?.updatedAt) setDataNow(d => ({ ...d, invoices: d.invoices.map(i => i.id === base.id ? { ...i, updatedAt: r.updatedAt } : i) })); } catch (e) { fail(e); }
      return updated;
    }
    if (parsed.action === "remove_item") {
      const inv = data.invoices.find(i => i.id === parsed.invoiceId);
      const idx = (parsed.itemIndex || 0) - 1;
      if (!inv || idx < 0) return;
      const updated = { ...inv, items: inv.items.filter((_, i) => i !== idx) };
      setDataNow(d => ({ ...d, invoices: d.invoices.map(i => i.id === inv.id ? updated : i) }));
      try { await db.upsertInvoice(updated, false); await syncLinkedDoc(updated, inv); } catch (e) { fail(e); }
      return updated;
    }
    if (parsed.action === "update_item") {
      const inv = data.invoices.find(i => i.id === parsed.invoiceId);
      const idx = (parsed.itemIndex || 0) - 1;
      const c = parsed.changes || {};
      if (!inv || idx < 0) return;
      const updated = {
        ...inv,
        items: inv.items.map((it, i) => i === idx ? {
          ...it,
          ...(typeof c.name === "string" ? { name: c.name } : {}),
          ...(typeof c.desc === "string" ? { desc: c.desc } : {}),
          ...(typeof c.qty === "number" ? { qty: c.qty } : {}),
          ...(typeof c.price === "number" ? { price: c.price } : {}),
          ...(typeof c.taxable === "boolean" ? { taxable: c.taxable } : {}),
        } : it),
      };
      setDataNow(d => ({ ...d, invoices: d.invoices.map(i => i.id === inv.id ? updated : i) }));
      try { await db.upsertInvoice(updated, false); await syncLinkedDoc(updated, inv); } catch (e) { fail(e); }
      return updated;
    }
    if (parsed.action === "update_client") {
      const target = data.clients.find(c => c.name === parsed.clientName);
      if (!target) return;
      const c = parsed.changes || {};
      const updated = {
        ...target,
        ...(typeof c.email === "string" ? { email: c.email } : {}),
        ...(typeof c.email2 === "string" ? { email2: c.email2 } : {}),
        ...(typeof c.phone === "string" ? { phone: c.phone, mobile: c.phone } : {}),
        ...(typeof c.address1 === "string" ? { address1: c.address1 } : {}),
        ...(typeof c.unit === "string" ? { unit: c.unit } : {}),
        ...(typeof c.address2 === "string" ? { address2: c.address2 } : {}),
        ...(typeof c.address3 === "string" ? { address3: c.address3 } : {}),
      };
      try { await db.updateClient(updated); db.recordClientVersion(updated, "AI updated").catch(() => {}); } catch (e) { fail(e); }
      setDataNow(d => ({ ...d, clients: d.clients.map(cc => cc.id === target.id ? updated : cc) }));
      return updated;
    }
    if (parsed.action === "add_job_site") {
      // Same shape the form's "Add property" and the client editor write, so
      // the job-site dropdown, the PDF and the calendar all read it normally.
      const target = data.clients.find(c => c.id === parsed.clientId);
      if (!target) throw new Error("Client not found");
      const a = parsed.site || {};
      const site = {
        id: newAddressId(),
        label: a.label || "",
        nickname: a.nickname || "",
        line1: a.line1 || "",
        line2: a.line2 || "",
        city: a.city || "",
        state: a.state || (a.city ? "HI" : ""),
        zip: a.zip || "",
        notes: a.notes || "",
      };
      site.line3 = [site.city, site.state, site.zip].filter(Boolean).join(" ");
      const updated = { ...target, addresses: [...(target.addresses || []), site] };
      try { await db.updateClient(updated); } catch (e) { fail(e); return; }
      db.recordClientVersion(updated, "AI added job site").catch(() => {});
      setDataNow(d => ({
        ...d,
        clients: d.clients.map(c => c.id === target.id ? updated : c),
        invoices: refreshInvoicesForClient(d.invoices, updated),
      }));
      return { client: updated, site };
    }
    if (parsed.action === "set_job_site") {
      // Point a document at one of its client's job sites. Mirrors picking it
      // from the dropdown in the form, including the clientInfo address lines.
      const inv = data.invoices.find(i => i.id === parsed.invoiceId);
      if (!inv) throw new Error("Document not found");
      const addr = parsed.address;
      const updated = {
        ...inv,
        jobAddress: addr,
        clientInfo: { ...(inv.clientInfo || {}), address1: addr.line1 || "", address2: addr.line2 || "", address3: addr.line3 || "" },
      };
      setDataNow(d => ({ ...d, invoices: d.invoices.map(i => i.id === inv.id ? updated : i) }));
      try { await db.upsertInvoice(updated, false); } catch (e) { fail(e); }
      return updated;
    }
    if (parsed.action === "add_visit") {
      // Book an appointment ON a document, the way ScheduleJobModal does:
      // append to invoices.visits (the schedule's source of truth), create the
      // Google event with the shared builder, and mark the visit pending when
      // Google is unreachable so the startup sweep pushes it later. Never
      // write gcal_date directly; the sync_first_visit trigger derives it.
      const inv = data.invoices.find(i => i.id === parsed.invoiceId);
      if (!inv) throw new Error("Document not found");
      const kind = parsed.visit.kind || (inv.type === "estimate" ? "estimate" : "job");
      // A job booked before visits existed (or by Lisa) keeps its appointment
      // in the legacy fields only. Seed it first, exactly as the modal does,
      // or the trigger would overwrite that appointment with the new one.
      const existing = (Array.isArray(inv.visits) && inv.visits.length)
        ? inv.visits.map(v => ({ ...v }))
        : (inv.gcalDate ? [{
            id: "v_" + Math.random().toString(36).slice(2, 10),
            start: inv.gcalDate.slice(0, 16),
            minutes: inv.gcalDurationMinutes || defaultJobMins,
            label: "",
            kind: inv.type === "estimate" ? "estimate" : "job",
            eventId: inv.gcalEventId || null,
          }] : []);
      const v = {
        id: "v_" + Math.random().toString(36).slice(2, 10),
        start: parsed.visit.start,
        minutes: parsed.visit.minutes || defaultJobMins,
        label: parsed.visit.label || "",
        kind,
        eventId: null,
      };
      let calendarError = null;
      if (gcalAuthed && GCal.isConfigured()) {
        try {
          const resp = await GCal.createEvent(buildCalendarEvent(inv, v, defaultJobMins));
          v.eventId = resp?.id || null;
          v.builtBy = "app";
        } catch (e) {
          calendarError = e?.message || String(e);
          v.pending = true;
        }
      } else {
        v.pending = true;
      }
      const visits = [...existing, v];
      try { await db.updateInvoiceVisits(inv.id, visits); } catch (e) { fail(e); return; }
      const first = [...visits].sort((a, b) => a.start.localeCompare(b.start))[0];
      const updated = { ...inv, visits, gcalDate: first.start, gcalEventId: first.eventId || null, gcalDurationMinutes: Number(first.minutes) || null };
      setDataNow(d => ({ ...d, invoices: d.invoices.map(i => i.id === inv.id ? updated : i) }));
      return { invoice: updated, visit: v, calendarError, calendarConnected: gcalAuthed && GCal.isConfigured() };
    }
    // Lisa's outbound actions. A text sends at once; a call is only queued and
    // waits for Jake's Telegram approval. Both return the line the chat shows.
    if (parsed.action === "send_sms" || parsed.action === "place_call") {
      const phone = String(parsed.phone || "").trim();
      const inv = parsed.invoiceId ? data.invoices.find(i => i.id === parsed.invoiceId) : null;
      let r;
      try {
        r = parsed.action === "send_sms"
          ? await sendLisaText({ phone, message: parsed.message, invoice: inv })
          : await queueLisaCall({ phone, name: parsed.name, about: parsed.about, context: parsed.context, invoiceId: inv?.id });
      } catch (e) {
        if (opts.strict) throw e;
        return { text: (parsed.action === "send_sms" ? "Text not sent: " : "Call not queued: ") + (e.message || e) };
      }
      return r;
    }
    // Approve a pending outbound call in response to Jake's one-word approval
    if (parsed.action === "approve_call") {
      const token = String(parsed.callToken || "").trim();
      if (!token || token === "pending") {
        // For 'pending' placeholder, we'd need to query the database for the most recent
        // unapproved call. For now, return an error message telling Jake to use the link.
        return { text: "I found a pending call but cannot identify which one without more context. Please tap the approval link that was sent on Telegram, or be more specific about which call you want to approve." };
      }
      try {
        const r = await approveLisaCall({ callToken: token });
        return r;
      } catch (e) {
        if (opts.strict) throw e;
        return { text: "Call approval failed: " + (e.message || e) };
      }
    }
    if (parsed.action === "delete_client") {
      const target = data.clients.find(c => c.name === parsed.clientName);
      if (!target) return;
      try { await db.deleteClient(target.id); } catch (e) { fail(e); return; }
      setDataNow(d => ({ ...d, clients: d.clients.filter(cc => cc.id !== target.id) }));
    }
  };

  const updateInvoice = async (form) => {
    const year = new Date(form.date || today()).getFullYear();
    if (selected) {
    // Same invariant the auto-save flush enforces: the payload's own id must
    // match the row it is about to be written to. Both of these overwrite the
    // id with selected.id, so without this a form holding one document's
    // contents would silently overwrite another document's row.
    if (form.id && form.id !== selected.id) {
        console.error("Refusing save: form is holding a different document", { formId: form.id, targetId: selected.id });
        alert(`Not saved. This form is showing ${form.id} but is pointed at ${selected.id}. Close the app and reopen it, then try again.`);
        return;
      }
      const updated = { ...form, id: selected.id, year };
      // Update local state first so the UI is always responsive,
      // even if the Supabase write later throws.
      setData(d => ({ ...d, invoices: d.invoices.map(inv => inv.id === selected.id ? updated : inv) }));
      try { await db.upsertInvoice(updated, false); }
      catch (e) { console.error('Save failed (kept local copy):', e); alert('Saved locally. Cloud sync failed: ' + (e.message || e)); }
    } else {
      const isEst = form.type === "estimate";
      const { num, id } = await mintDocId(form.type);
      const newInv = { ...form, id, year };
      setData(d => ({
        ...d,
        invoices: [newInv, ...d.invoices],
        nextNum: isEst ? d.nextNum : Math.max(d.nextNum, num + 1),
        nextEstimateNum: isEst ? Math.max(d.nextEstimateNum || 712, num + 1) : (d.nextEstimateNum || 712),
      }));
      try { await db.upsertInvoice(newInv, true); }
      catch (e) { console.error('Save failed (kept local copy):', e); alert('Saved locally. Cloud sync failed: ' + (e.message || e)); }
    }
    // Always return to the list, regardless of cloud sync result.
    setView("list"); setSelected(null);
  };

  const deleteInvoice = async (id) => {
    try {
      await db.deleteInvoice(id);
      db.recordDocEvent(id, 'deleted', { via: 'menu', by: session?.user?.id || null });
    } catch (e) {
      console.error('Delete invoice failed:', e);
      alert('Could not delete this invoice: ' + (e.message || e));
      return;
    }
    // Clean up the per-invoice AI chat history so we don't accumulate
    // orphan localStorage keys for invoices that no longer exist.
    try { localStorage.removeItem(`higrade_inv_chat_${id}`); } catch {}
    setData(d => ({ ...d, invoices: d.invoices.filter(inv => inv.id !== id) }));
    setView("list"); setSelected(null);
  };

  // Restore a soft-deleted invoice/estimate: clear deleted_at, drop it from
  // the Recently Deleted list, and reload the main data so it reappears in
  // its normal tab. Also return to the list if we were previewing it.
  const restoreInvoice = async (id) => {
    try {
      await db.restoreInvoice(id);
      db.recordDocEvent(id, 'restored', { by: session?.user?.id || null });
    } catch (e) {
      console.error('Restore invoice failed:', e);
      alert('Could not restore this: ' + (e.message || e));
      return;
    }
    setDeletedInvoices(d => d.filter(inv => inv.id !== id));
    db.loadAll().then(fresh => setData(fresh)).catch(e => console.error(e));
    setView("list"); setSelected(null);
  };

  // Permanently (unrecoverably) delete a soft-deleted invoice/estimate.
  const permanentlyDeleteInvoice = async (id) => {
    if (!confirm('Permanently delete this? It cannot be recovered.')) return;
    try {
      await db.permanentlyDeleteInvoice(id);
    } catch (e) {
      console.error('Permanent delete failed:', e);
      alert('Could not delete this: ' + (e.message || e));
      return;
    }
    setDeletedInvoices(d => d.filter(inv => inv.id !== id));
  };

  // ─── Quick-action handlers (used by the long-press action sheet on the
  // invoice list). All accept the full invoice object so they don't need
  // to look it up themselves.

  // Build a PDF Blob via the same helper the public viewer uses, so the
  // shared/printed file matches what the customer would see.
  const buildInvoicePdfBlob = async (inv) => {
    const mod = await import('./printablePdf.js');
    const t = calcTotals(inv);
    const lateFee = calcLateFee(inv, t);
    const paymentInstructions = inv.type === 'estimate' ? '' : resolvePaymentInstructions();
    const photos = inv.id ? await fetchInvoicePhotos([inv.id, ...linkedDocIds(inv, dataRef.current?.invoices || [])]) : [];
    // An estimate's PDF carries its Sent date and the job's approved change
    // orders, like its Preview (v1.58.0).
    let pdfInv = inv, changeOrders = [], coJobId = null;
    if (inv.type === 'estimate' && inv.id) {
      try { pdfInv = { ...inv, sentAt: await db.firstSentAt(inv.id) }; } catch { /* no Sent date */ }
      coJobId = jobInvoiceId(inv, dataRef.current?.invoices || []);
      if (coJobId) { try { changeOrders = await listChangeOrders(coJobId); } catch { /* none shown */ } }
    }
    return await mod.buildPrintablePdf(pdfInv, { lateFee, paymentInstructions, photos, changeOrders, coJobId });
  };

  const shareInvoice = async (inv) => {
    try {
      const blob = await buildInvoicePdfBlob(inv);
      const filename = `${inv.id || 'invoice'}.pdf`;
      const file = new File([blob], filename, { type: 'application/pdf' });
      // navigator.share with files works on iOS Safari + Chrome Android.
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: inv.id, text: `${inv.id} - ${inv.client || ''}` });
        return;
      }
      // Fallback: open the PDF in a new tab so the user can use the browser's
      // own share/save controls.
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      if (err && err.name === 'AbortError') return; // user cancelled
      console.error('Share failed:', err);
      alert('Could not share this invoice: ' + (err.message || err));
    }
  };

  const sendInvoice = (inv) => {
    // The send flow lives inside the invoice form (which has its own
    // email-vs-text picker). Open the form AND tell it to pop the same
    // send-method sheet the Send Email button triggers, so the long-press
    // Send action behaves identically to opening the invoice and tapping Send.
    setSelected(inv);
    setView('form');
    setAutoSendKind(inv?.type === 'estimate' ? 'estimate' : 'invoice');
  };

  const printInvoice = async (inv) => {
    try {
      const blob = await buildInvoicePdfBlob(inv);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      console.error('Print failed:', err);
      alert('Could not generate the PDF. Please try again.');
    }
  };

  const copyInvoiceLink = async (inv) => {
    try {
      let token = inv.viewToken;
      if (!token) {
        token = await db.ensureViewToken(inv);
        // Persist the token onto the in-memory invoice so the next call is a
        // no-op and the form's share button shows the same URL.
        const updated = { ...inv, viewToken: token };
        setData(d => ({ ...d, invoices: d.invoices.map(i => i.id === inv.id ? updated : i) }));
      }
      const link = `${window.location.origin}/v/${token}`;
      await navigator.clipboard.writeText(link);
      alert(`Link copied:\n${link}`);
    } catch (err) {
      console.error('Copy link failed:', err);
      alert('Could not copy the link: ' + (err.message || err));
    }
  };

  // Toggle paid/unpaid via a synthetic payment row tagged with note
  // "Marked paid" so the action is reversible without nuking real payments.
  const toggleInvoicePaid = async (inv) => {
    const isPaid = inv.status === 'paid';
    let updated;
    if (isPaid) {
      // Strip only synthetic rows — preserve any real payments the user logged.
      const payments = (inv.payments || []).filter(p => p.note !== 'Marked paid');
      const t = calcTotals({ ...inv, payments });
      const status = payments.length === 0
        ? (inv.status === 'net30' ? 'net30' : 'outstanding')
        : (t.balance <= 0.01 ? 'paid' : 'partial');
      updated = { ...inv, payments, status };
    } else {
      const t = calcTotals(inv);
      const balance = Math.max(0, t.balance);
      const synthetic = {
        id: Date.now() + Math.floor(Math.random() * 100000),
        amount: balance,
        method: 'Other',
        date: today(),
        note: 'Marked paid',
      };
      const payments = [...(inv.payments || []), synthetic];
      updated = { ...inv, payments, status: 'paid' };
    }
    setData(d => ({ ...d, invoices: d.invoices.map(i => i.id === inv.id ? updated : i) }));
    try { await db.upsertInvoice(updated, false); }
    catch (e) { console.error('Toggle paid failed (kept local copy):', e); alert('Saved locally. Cloud sync failed: ' + (e.message || e)); }
  };

  // Persist a payment recorded via PaymentModal from the quick-actions menu.
  // The modal already builds the updated invoice (new payment row + status).
  const recordPayment = async (updated) => {
    setData(d => ({ ...d, invoices: d.invoices.map(i => i.id === updated.id ? updated : i) }));
    try { await db.upsertInvoice(updated, false); }
    catch (e) { console.error('Record payment failed (kept local copy):', e); alert('Saved locally. Cloud sync failed: ' + (e.message || e)); }
  };

  const duplicateInvoice = async (inv) => {
    const isEst = inv.type === 'estimate';
    // A duplicate is a new job, so it always takes a fresh number -- never the
    // source document's.
    const { num, id: newId } = await mintDocId(inv.type);
    const copy = {
      ...inv,
      id: newId,
      createdVia: 'app_duplicate', createdFrom: inv.id,
      date: today(),
      year: new Date().getFullYear(),
      payments: [],
      viewToken: undefined,
      // A duplicate is a new, unsigned, unconverted document (v1.60.3). It used
      // to keep the source's conversion link (so EST1202, a copy of EST1200,
      // jumped to INV1200 instead of converting) and its customer signature:
      // the fields are signatureData / signedAt, not signature / signatureDate.
      convertedToId: null,
      downPaymentInvoiceId: null,
      signatureData: null,
      signedAt: null,
      declinedAt: null,
      declinedReason: null,
      jobCompletedOn: null,
      createdAt: null,
      createdBy: null,
      updatedAt: null,
      // A duplicate starts unscheduled. Carrying the schedule over also carried
      // the Google event ids, so both documents pointed at the same events and
      // unscheduling either one deleted the other's appointments.
      visits: [],
      gcalDate: null,
      gcalEventId: null,
      gcalDurationMinutes: null,
      followUpDate: null,
      followUpEventId: null,
      status: isEst ? 'draft' : 'outstanding',
    };
    setData(d => ({
      ...d,
      invoices: [copy, ...d.invoices],
      nextNum: isEst ? d.nextNum : Math.max(d.nextNum, num + 1),
      nextEstimateNum: isEst ? Math.max(d.nextEstimateNum || 712, num + 1) : (d.nextEstimateNum || 712),
    }));
    try { await db.upsertInvoice(copy, true); }
    catch (e) { console.error('Duplicate failed (kept local copy):', e); alert('Saved locally. Cloud sync failed: ' + (e.message || e)); }
    setSelected(copy);
    setView('form');
  };

  // Refresh the in-memory invoice list after a client edit so the UI reflects
  // the new name / email / address without requiring a page reload.
  // Matches on client_id (primary link) or client_name when client_id is null
  // (older invoices that were created before client_id started being set).
  function refreshInvoicesForClient(invoices, client) {
    const primary = (Array.isArray(client.addresses) && client.addresses[0]) || null;
    // Use either ALL lines from the structured address OR ALL flat fields — never mix
    // the two sources per-field, or "Honolulu HI" ends up in both address2 and address3.
    const freshInfo = {
      name: client.name || null,
      email: client.email || null,
      phone: client.mobile || client.phone || null,
      address1: primary ? (primary.line1 || '') : (client.address1 || null),
      address2: primary ? (primary.line2 || '') : (client.address2 || null),
      address3: primary ? (primary.line3 || '') : (client.address3 || null),
    };
    return invoices.map(inv => {
      const matchById   = client.id && inv.client_id === client.id;
      const matchByName = !inv.client_id && inv.client === client.name;
      if (!matchById && !matchByName) return inv;
      return {
        ...inv,
        client: client.name || inv.client,
        client_id: client.id || inv.client_id,
        clientInfo: freshInfo,
        billingAddress: client.billingAddress ?? inv.billingAddress,
      };
    });
  }

  const saveClient = async (form, editing) => {
    if (editing === "new") {
      const dupId = await db.findDuplicateClient(form);
      const dup = dupId && dataRef.current.clients.find(c => c.id === dupId);
      if (dup) {
        alert(`Client with this phone/email already exists: ${dup.name}. Showing existing record.`);
        setView("list"); setTab("clients"); setOpenClientId(dup.id);
        return dup;
      }
      const id = await db.insertClient(form);
      const saved = { ...form, id };
      setData(d => ({ ...d, clients: [...d.clients, saved] }));
      db.recordClientVersion(saved, "Created").catch(() => {});
    } else {
      const saved = { ...form, id: editing };
      await db.updateClient(saved);
      setData(d => ({
        ...d,
        clients: d.clients.map(c => c.id === editing ? saved : c),
        invoices: refreshInvoicesForClient(d.invoices, saved),
      }));
      db.recordClientVersion(saved, "Saved").catch(() => {});
    }
  };

  // Bulk-insert path used by the CSV importer. Same as saveClient(form, "new")
  // but exposed as its own handler so the importer can call it per-row
  // sequentially. Each call updates state immediately, so the Clients list
  // animates as rows land.
  const importClient = async (form) => {
    const id = await db.insertClient(form);
    setData(d => ({ ...d, clients: [...d.clients, { ...form, id }] }));
    return id;
  };

  const saveItemToLibrary = async (item) => {
    const id = await db.insertSavedItem({ category: "Custom", name: item.name, price: item.price });
    setData(d => ({ ...d, savedItems: [...d.savedItems, { id, category: "Custom", name: item.name, price: item.price }] }));
  };

  // Write reconciliation results and mirror the earliest visit into the legacy
  // fields locally, the same rule sync_first_visit() applies in the database.
  const applyVisitUpdates = async (updates) => {
    if (!updates?.length) return;
    for (const u of updates) {
      try { await db.updateInvoiceVisits(u.id, u.visits); }
      catch (e) { console.warn(`[sync] could not save visits for ${u.id}:`, e?.message || e); }
    }
    setData(d => ({
      ...d,
      invoices: d.invoices.map(inv => {
        const u = updates.find(x => x.id === inv.id);
        if (!u) return inv;
        const first = u.visits.filter(v => v.start).sort((a, b) => a.start.localeCompare(b.start))[0] || null;
        return {
          ...inv,
          visits: u.visits,
          gcalDate: first ? first.start : null,
          gcalEventId: first ? (first.eventId || null) : null,
          gcalDurationMinutes: first ? (Number(first.minutes) || null) : null,
        };
      }),
    }));
  };

  const defaultJobMins = parseInt(data.settings?.gcal_default_minutes, 10) || DEFAULT_JOB_MINUTES;

  // Always reconcile against the freshest invoices, not whatever a closure
  // captured when the handler was created. A sweep that started before an
  // earlier one saved would otherwise still see eventId: null and create again.
  const dataRef = useRef(data);
  dataRef.current = data;
  // Google review request: the first time an invoice is seen flipping to paid.
  // An invoice not in the map yet (first load, new row) is only recorded, so
  // opening the app never texts anyone about an old payment.
  // One reconciliation at a time, and a record of every visit already pushed
  // this session. Two callers exist — the startup sweep and the calendar's own
  // fetch — and both fire on the same auth change.
  const reconcilingRef = useRef(false);
  const pushedVisitsRef = useRef(new Set());

  const runReconcile = async (events) => {
    if (reconcilingRef.current) return;
    reconcilingRef.current = true;
    try {
      const updates = await reconcileVisitsWithGoogle({
        invoices: dataRef.current.invoices,
        events,
        canWrite: true,
        fallbackMinutes: defaultJobMins,
        pushed: pushedVisitsRef.current,
      });
      await applyVisitUpdates(updates);
      if (isAdmin) {
        // Admins (Jake) are never invited to their own calendar.
        const skip = new Set((allUsers || []).filter(u => u.role === "admin").map(u => u.id));
        if (profile?.id) skip.add(profile.id);
        await syncCrewInvites(dataRef.current.invoices, events, skip);
      }
    } catch (e) {
      console.warn('[sync] reconcile failed:', e?.message || e);
    } finally {
      reconcilingRef.current = false;
    }
  };

  // Reconcile whatever the calendar just fetched. Cheap: the events are
  // already in hand, so this adds no API call of its own.
  const reconcileFromEvents = (events) => runReconcile(events);

  // One sweep per session, over a wider window than whatever week happens to be
  // on screen. Without it a job moved in Google three weeks out would not be
  // noticed until the calendar was scrolled to that week.
  const sweptRef = useRef(false);
  useEffect(() => {
    if (sweptRef.current) return;
    if (!gcalAuthed || !GCal.isConfigured()) return;
    if (!(data.invoices || []).length) return;
    sweptRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const evs = await GCal.listEvents(calAddDays(new Date(), -30), calAddDays(new Date(), 90));
        if (cancelled) return;
        await runReconcile(evs);
      } catch (e) { console.warn('[sync] startup calendar sweep failed:', e?.message || e); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gcalAuthed, data.invoices.length]);

  // Jump from a document's schedule card to that day on the calendar. Leaving
  // the form unmounts it, which flushes any pending auto-save first.
  const [calendarFocus, setCalendarFocus] = useState(null);
  const openCalendarAt = (dateStr) => {
    if (!dateStr) return;
    setCalendarFocus(dateStr);
    setSelected(null);
    setView("list");
    setTab("calendar");
  };

  // Open a document from elsewhere in the app (currently the calendar). The tab
  // is deliberately left alone: the form renders outside the tab switch, so
  // backing out returns you to wherever you came from rather than dumping you
  // on the Invoices list.
  const openInvoiceById = async (id) => {
    const inv = (data.invoices || []).find(i => i.id === id);
    if (!inv) { alert(`${id} could not be found. It may have been deleted.`); return; }
    // The calendar may hand us a bare invoices row. Fetch the line items and
    // payments before the form mounts so it never renders without them.
    if (!Array.isArray(inv.items) || !Array.isArray(inv.payments)) {
      setOpeningDoc(true);
      try {
        const full = await db.loadInvoiceWithItems(id);
        setSelected(withLists(full || inv));
      } catch (e) {
        alert(`Could not load ${id}: ${e?.message || e}`);
        return;
      } finally {
        setOpeningDoc(false);
      }
    } else {
      setSelected(inv);
    }
    setView("form");
  };

  // Convert estimate ↔ invoice. Creates a NEW document (separate ID) so the
  // original is preserved (change-order friendly).
  // Turn an estimate down, or put it back in play. Goes through a narrow RPC,
  // never saveInvoice, so a later ordinary edit cannot quietly revive it.
  const toggleEstimateDeclined = async (inv, declined, reason) => {
    if (!inv?.id) return;
    const before = inv;
    const stamp = declined ? new Date().toISOString() : null;
    setData(d => ({
      ...d,
      invoices: d.invoices.map(i => i.id === inv.id
        ? { ...i, status: declined ? 'declined' : 'outstanding',
            declinedAt: stamp, declinedReason: declined ? (reason || null) : null }
        : i),
    }));
    try {
      const res = await db.setEstimateDeclined(inv.id, declined, reason);
      // Keep the lock token current so the next edit to this estimate does not
      // trip the concurrent-edit check.
      if (res?.updatedAt) {
        setData(d => ({
          ...d,
          invoices: d.invoices.map(i => i.id === inv.id ? { ...i, updatedAt: res.updatedAt } : i),
        }));
      }
    } catch (e) {
      setData(d => ({ ...d, invoices: d.invoices.map(i => i.id === inv.id ? before : i) }));
      alert(`Could not update ${inv.id}.\n\n${e.message || e}`);
    }
  };

  const convertInvoice = async (form, targetType) => {
    const year = new Date(form.date || today()).getFullYear();
    const isEstTarget = targetType === "estimate";
    const idPrefix = isEstTarget ? "EST" : "INV";

    // Converting an already-converted estimate would mint a second invoice for
    // the same job -- and under shared numbering it would ask for a number that
    // is already taken. Send the user to the existing document instead.
    const alreadyConverted = !isEstTarget
      && (form.convertedToId || data.invoices.find(d => d.type === "estimate" && d.convertedToId === form.id));
    if (alreadyConverted) {
      const existingId = form.convertedToId || alreadyConverted.id;
      const existing = data.invoices.find(d => d.id === existingId);
      if (existing) {
        alert(`${form.id} was already converted to ${existingId}. Opening it instead.`);
        setSelected(existing);
        setView("form");
        setTab(existing.type === "estimate" ? "estimates" : "invoices");
        return true;
      }
      // The counterpart is not in live data, so it was deleted. Falling through here
      // would mint a SECOND invoice carrying another copy of this estimate's payments,
      // which is how duplicates multiply. Stop and say what happened.
      alert(
        `${form.id} was already converted to ${existingId}, but that document is not in ` +
        `the active list — it is most likely in Recently Deleted. Restore it instead of ` +
        `converting again, or the payment would be copied onto a second invoice.`
      );
      return;
    }

    // ── A conversion that stopped halfway ─────────────────────────────────────
    // v1.35.3 to v1.42.0 saved the new invoice and then crashed before marking
    // the estimate converted. Converting again would mint a second invoice for
    // the same job (the paired number is taken). Under shared numbering
    // (>= 1000) the paired invoice can only be this estimate's own conversion,
    // so when it exists and nothing links to it, finish the job instead: link
    // the estimate to it and clear what moved. The invoice is not touched.
    if (!isEstTarget) {
      const n = parseInt((/^(?:EST|INV)(\d+)$/.exec(form.id || "") || [])[1], 10);
      const orphanId = Number.isFinite(n) && n >= 1000 ? `INV${String(n).padStart(4, "0")}` : null;
      const orphan = orphanId && data.invoices.find(d => d.id === orphanId && d.type === "invoice");
      const claimed = orphan && data.invoices.some(d => d.id !== form.id && d.convertedToId === orphanId);
      if (orphan && !claimed) {
        if (!window.confirm(`${orphanId} already exists from an earlier conversion of ${form.id} that did not finish.\n\nLink them and finish the conversion? ${orphanId} keeps its current contents.`)) return;
        const sum = ps => (ps || []).reduce((t, p) => t + (Number(p.amount) || 0), 0);
        // Only clear the estimate's payments when the invoice already carries
        // them; otherwise keep them, so no money disappears.
        const paymentsMoved = sum(orphan.payments) >= sum(form.payments) - 0.01;
        const visitsMoved = (orphan.visits || []).length > 0;
        const finished = {
          ...form, convertedToId: orphanId, status: "converted",
          ...(paymentsMoved ? { payments: [] } : {}),
          ...(visitsMoved ? { visits: [], gcalEventId: null, gcalDate: null, gcalDurationMinutes: null } : {}),
        };
        try {
          // iPhone Safari drops requests that are in flight around a native
          // confirm() and reports "TypeError: Load failed". This write only
          // links two existing documents, so repeating it is harmless: retry
          // network failures a few times before giving up.
          const saveFinished = async () => {
            try { await db.upsertInvoice(finished, false); }
            catch (e) {
              if (e?.code !== "CONCURRENT_EDIT") throw e;
              const freshUpdatedAt = await db.fetchInvoiceUpdatedAt(form.id);
              await db.upsertInvoice({ ...finished, updatedAt: freshUpdatedAt }, false);
            }
          };
          for (let attempt = 1; ; attempt++) {
            try { await saveFinished(); break; }
            catch (e) {
              const network = e instanceof TypeError || /load failed|failed to fetch|network/i.test(String(e?.message || e));
              if (!network || attempt >= 3) throw e;
              await new Promise(r => setTimeout(r, 1500 * attempt));
            }
          }
          setData(d => ({ ...d, invoices: d.invoices.map(inv => inv.id === form.id ? finished : inv) }));
          if (!paymentsMoved) alert(`${form.id} has payments that ${orphanId} does not show, so they were left on the estimate. Check both before relying on either total.`);
          setSelected(orphan);
          setView("form");
          setTab("invoices");
          return true;
        } catch (e) {
          console.error("Finishing conversion failed:", e);
          alert("Could not finish the conversion: " + (e.message || e) + "\n\nNothing new was created. Refresh and try again.");
        }
        return;
      }
    }

    // ── The number ────────────────────────────────────────────────────────────
    // The number identifies the job, not the document, so a conversion keeps it:
    // EST1000 becomes INV1000. Reusing it is safe precisely because the shared
    // sequence issued that number once -- no independently created invoice can
    // ever have claimed it.
    //
    // Legacy documents are the exception. Their numbers come from the old
    // side-by-side sequences, where INV0767 and EST0767 are both real and
    // unrelated. Reusing the number there would collide with a document already
    // sent to a customer, so those fall back to a fresh one off the shared
    // sequence and stay linked by the cross-link button instead.
    const sourceNum = parseInt((/^(?:EST|INV)(\d+)$/.exec(form.id || "") || [])[1], 10);
    const pairedId = Number.isFinite(sourceNum)
      ? `${idPrefix}${String(sourceNum).padStart(4, "0")}`
      : null;
    // data.invoices holds only live rows (db.loadAll filters deleted_at is null), so a
    // soft-deleted EST/INV carrying this number looks free. Upserting onto it would
    // revive nothing: migrations/059 does `on conflict (id) do update` and never clears
    // deleted_at, so the result is an invoice invisible in the app and a 404 on the
    // customer's link — and the RPC's payment delete-and-reinsert would wipe the deposit
    // this flow just moved, with no copy left on the estimate. fetchInvoiceUpdatedAt has
    // no deleted_at filter, so it sees trashed rows too.
    let pairedIsFree = !!pairedId && !data.invoices.some(d => d.id === pairedId);
    if (pairedIsFree) {
      try {
        if (await db.fetchInvoiceUpdatedAt(pairedId)) {
          console.warn(`${pairedId} exists but is soft-deleted; minting a fresh id instead.`);
          pairedIsFree = false;
        }
      } catch (e) {
        // Fail safe: mint a fresh id rather than risk writing onto a trashed row.
        console.warn(`Could not confirm ${pairedId} is free; minting a fresh id:`, e);
        pairedIsFree = false;
      }
    }
    let num, newId;
    if (pairedIsFree) {
      num = sourceNum;
      newId = pairedId;
      bumpDocNum(sourceNum + 1);
    } else {
      ({ num, id: newId } = await mintDocId(targetType));
      if (pairedId) console.warn(`Cannot reuse ${pairedId} (already exists); minted ${newId} instead.`);
    }
    // MOVE payments forward, do not copy them. A down payment recorded on an
    // estimate becomes the opening paid balance on the new invoice, and the
    // estimate must then stop carrying it, or the same money exists on two
    // documents at once with nothing to reconcile them. That is what put one
    // $10,062.82 transfer on five rows for Filippo Cortivo and left $18,293.19
    // double-booked across five clients (audit 2026-10-16). The source
    // estimate is cleared below, where convertedToId is stamped.
    //
    // Each row still gets a fresh id so the insert cannot collide with the
    // source document's rows before they are removed.
    // invoice -> estimate keeps the invoice (v1.51.1), so its payments stay on it.
    const carriedPayments = (isEstTarget ? [] : (form.payments || [])).map(p => ({
      ...p,
      id: Date.now() + Math.floor(Math.random() * 100000),
      note: p.note || (targetType === "invoice" ? "Down payment (from estimate)" : ""),
    }));
    const totals = calcTotals(form);
    const carriedPaid = carriedPayments.reduce((s, p) => s + p.amount, 0);
    // Status of the new doc:
    //   estimate → invoice: "paid" if deposit covers it, "partial" if some,
    //                       "outstanding" if none.
    //   invoice  → estimate: "converted", linked to the invoice it came from.
    const initialStatus = targetType === "invoice"
      ? (carriedPaid >= totals.total - 0.01 ? "paid" : carriedPaid > 0 ? "partial" : "outstanding")
      : "converted";
    // A visit Lisa booked lives only in gcalDate (no visits[] entry). Treat it
    // as one visit so it moves too; otherwise the estimate kept it and the
    // calendar showed the job twice (EST1214 / INV1214, 2026-11-17).
    const sourceVisits = Array.isArray(form.visits) && form.visits.length
      ? form.visits
      : (form.gcalDate
          ? [{ id: "v_" + Math.random().toString(36).slice(2, 10), start: String(form.gcalDate).slice(0, 16), minutes: Number(form.gcalDurationMinutes) > 0 ? Number(form.gcalDurationMinutes) : 90, label: "", eventId: form.gcalEventId || null }]
          : []);
    const movedVisits = targetType === "invoice"
      ? sourceVisits.map(v => ({ ...v, kind: "job" }))
      : [];
    const copy = {
      ...form,
      id: newId,
      type: targetType,
      year,
      createdVia: "app_conversion", createdFrom: form.id,
      // Carry payments over; reset only signature + scheduling state.
      payments: carriedPayments,
      signatureData: null,
      signedAt: null,
      status: initialStatus,
      // estimate -> invoice MOVES the schedule: the invoice takes the estimate's
      // visits (relabelled kind "job") and so its Google event ids, and the
      // estimate is cleared below. Anything else (invoice -> estimate) starts
      // unscheduled: the invoice keeps its own visits and events.
      gcalEventId: movedVisits.length ? form.gcalEventId || null : null,
      gcalDate: movedVisits.length ? form.gcalDate || null : null,
      visits: movedVisits,
      gcalDurationMinutes: movedVisits.length ? form.gcalDurationMinutes ?? null : null,
      followUpEventId: null,
      followUpDate: null,
      // viewToken must be unique across all invoices, so never carry it. An
      // estimate made from an invoice points at that invoice, exactly as if it
      // had been converted into it, so the cross-link shows on both.
      convertedToId: isEstTarget ? form.id : null,
      // A brand-new row: not the source's age (src/docLinks.js SYNC_SINCE).
      createdAt: null,
      viewToken: null,
      // Down-payment settings belong to the estimate, not the invoice it
      // becomes. Carrying them over made the new invoice think it still owed
      // a deposit and left it pointing at another invoice.
      downPaymentPct: targetType === "estimate" ? (form.downPaymentPct || 0) : 0,
      downPaymentInvoiceId: null,
      notes: form.notes ? form.notes : "",
    };
    // Two flows:
    //   estimate → invoice: KEEP the source estimate, stamp it with
    //                       convertedToId so the Estimates list counts it
    //                       as "closed" (records of every signed estimate).
    //   invoice  → estimate: KEEP the invoice untouched (v1.51.1; it used to be
    //                       deleted). The new estimate carries convertedToId
    //                       = the invoice, so the two are linked.
    const updateSource = !isEstTarget;
    // payments: [] is the other half of the move. The save RPC
    // (migrations/059) deletes and reinserts a document's payment rows on
    // every save, so persisting an empty list removes them from the estimate.
    // Hand-keyed rows have a null paypal_capture_id and so are not protected
    // by that RPC's PayPal clause; a genuine PayPal down payment never lands
    // on an estimate anyway, because paypal-capture-order.js converts first.
    // The estimate hands its visits to the invoice, so it must stop claiming
    // the same Google events (two rows on one event is the duplicate we avoid).
    // Declared here, not inside the else below: the cloud save further down
    // reads it too. Scoped inside the else (v1.35.3 to v1.42.0) it threw
    // "Can't find variable: sourceUpdated" after the invoice had already been
    // saved, so every in-app conversion stopped halfway.
    const sourceUpdated = !updateSource ? null : { ...form, convertedToId: newId, status: "converted", payments: [], ...(movedVisits.length ? { visits: [], gcalEventId: null, gcalDate: null, gcalDurationMinutes: null } : {}) };
    if (!updateSource) {
      setData(d => ({
        ...d,
        invoices: [copy, ...d.invoices],
        nextNum: isEstTarget ? d.nextNum : Math.max(d.nextNum, num + 1),
        nextEstimateNum: isEstTarget ? Math.max(d.nextEstimateNum || 712, num + 1) : (d.nextEstimateNum || 712),
      }));
    } else {
      setData(d => ({
        ...d,
        invoices: [copy, ...d.invoices.map(inv => inv.id === form.id ? sourceUpdated : inv)],
        nextNum: isEstTarget ? d.nextNum : Math.max(d.nextNum, num + 1),
        nextEstimateNum: isEstTarget ? Math.max(d.nextEstimateNum || 712, num + 1) : (d.nextEstimateNum || 712),
      }));
    }
    try {
      await db.upsertInvoice(copy, true);
      // The insert trigger stamps the Default Apprentice on the new document.
      // Carry the source's own choice instead, including "none". undefined means
      // the source never loaded one, so the default stands.
      if (form.apprenticeId !== undefined) {
        try { await db.setInvoiceApprentice(newId, form.apprenticeId); }
        catch (e) { console.warn("carry apprentice on convert failed:", e); }
      }
      if (updateSource) {
        // Before stamping convertedToId on the source estimate, delete any
        // invoices that share its viewToken. Those are orphans left by a
        // previous failed conversion (step 1 succeeded but step 2 threw),
        // and they block the unique constraint on view_token.
        if (form.viewToken) {
          const orphanIds = await db.deleteOrphansByViewToken(form.viewToken, form.id);
          if (orphanIds.length) {
            setData(d => ({ ...d, invoices: d.invoices.filter(inv => !orphanIds.includes(inv.id)) }));
          }
        }
        // This write is the second half of the payment move, so it must not be
        // allowed to fail quietly: the payments are already on the new invoice
        // by now, and if the estimate keeps its copies the money is
        // double-booked again. Self-heal on a stale token exactly as
        // autoSaveInvoice does, and let a genuine second failure reach the
        // outer catch.
        const sourcePayload = sourceUpdated;
        try {
          await db.upsertInvoice(sourcePayload, false);
        } catch (e) {
          if (e?.code === 'CONCURRENT_EDIT') {
            const freshUpdatedAt = await db.fetchInvoiceUpdatedAt(form.id);
            await db.upsertInvoice({ ...sourcePayload, updatedAt: freshUpdatedAt }, false);
          } else {
            throw e;
          }
        }
      }
    } catch (e) {
      console.error('Convert/save failed (kept local copy):', e);
      alert(
        'Conversion saved locally but the cloud sync failed: ' + (e.message || e) +
        '\n\nRefresh before carrying on. If a payment was recorded on the estimate it may ' +
        'now exist on both documents, so check the new invoice and the estimate before ' +
        'treating either total as correct.'
      );
    }
    // Relabel the existing Google events in place (PATCH, never create): kind and
    // colour flip to "job" and the title/description lose the Estimate label.
    // Text is rewritten for app-built events; Lisa's keep the caller's words but
    // still get the new title and colour (buildCalendarPatch, titleChanged).
    if (movedVisits.length && GCal.isConnected()) {
      for (const v of movedVisits) {
        if (!v.eventId) continue;
        try {
          await GCal.updateEvent(v.eventId, buildCalendarPatch(buildCalendarEvent(copy, v, copy.gcalDurationMinutes), v, { titleChanged: true }));
        } catch (e) {
          console.warn("Could not relabel calendar event for", v.eventId, e);
        }
      }
    }
    // Open the new doc immediately.
    setSelected(copy);
    setView("form");
    setTab(targetType === "estimate" ? "estimates" : "invoices");
    return true;
  };

  // v1.88.1: a conflict retry must never undo a conversion. EST1211 was
  // converted on Jake's phone at 9:47 on 2026-11-21 while it was still open on
  // Kaulana's; his phone's next save lost the lock, re-read only the token and
  // wrote its stale copy back: link gone, status back, and the visit back on the
  // estimate, so the job showed twice on the calendar. When the row we lost to
  // is converted and our copy is not, keep the server's copy and drop ours.
  const warnedConvertedRef = useRef(new Set());
  const lostToConversion = (mine, server) => {
    if (!server?.convertedToId || mine?.convertedToId || mine?.type !== "estimate") return false;
    setData(d => ({ ...d, invoices: d.invoices.map(inv => inv.id === server.id ? server : inv) }));
    if (!warnedConvertedRef.current.has(server.id)) {
      warnedConvertedRef.current.add(server.id);
      alert(`${server.id} was converted to ${server.convertedToId} on another device, so this screen's copy was not saved. Open ${server.convertedToId} to keep working.`);
    }
    return true;
  };

  const partialSaveInvoice = async (updated) => {
    if (!selected?.id) return;
    // Same invariant the auto-save flush enforces: the payload's own id must
    // match the row it is about to be written to. Both of these overwrite the
    // id with selected.id, so without this a form holding one document's
    // contents would silently overwrite another document's row.
    if (updated.id && updated.id !== selected.id) {
      console.error("Refusing partial save: form is holding a different document", { formId: updated.id, targetId: selected.id });
      return;
    }
    const year = new Date(updated.date || today()).getFullYear();
    // Carry updatedAt from the loaded copy so the RPC's optimistic-lock check
    // can detect concurrent edits from another device.
    const withMeta = { ...updated, id: selected.id, year, updatedAt: updated.updatedAt ?? selected.updatedAt };
    try {
      const res = await db.upsertInvoice(withMeta, false);
      const stamped = { ...withMeta, updatedAt: res?.updatedAt || withMeta.updatedAt };
      setData(d => ({ ...d, invoices: d.invoices.map(inv => inv.id === selected.id ? stamped : inv) }));
    } catch (e) {
      if (e?.code === 'CONCURRENT_EDIT') {
        // Self-heal: a concurrent write touched updated_at (often it's our
        // own auto-save still in flight, or a bulk backend script). Re-fetch
        // the freshest token and retry once — only show the alert if the
        // retry also fails. Without this retry, signing on iPhone almost
        // always tripped the "updated on another device" message because
        // the signature modal save raced the autosave triggered by the
        // status flip.
        try {
          // Keep change-order lines the server gained meanwhile (see autoSaveInvoice).
          const server = await db.loadInvoiceWithItems(selected.id).catch(() => null);
          if (lostToConversion(withMeta, server)) return;
          const freshUpdatedAt = server?.updatedAt ?? await db.fetchInvoiceUpdatedAt(selected.id);
          const retried = { ...withMeta, items: server && Array.isArray(withMeta.items) ? mergeChangeOrderLines(withMeta.items, server.items) : withMeta.items, updatedAt: freshUpdatedAt };
          const res2 = await db.upsertInvoice(retried, false);
          const stamped = { ...retried, updatedAt: res2?.updatedAt || freshUpdatedAt };
          setData(d => ({ ...d, invoices: d.invoices.map(inv => inv.id === selected.id ? stamped : inv) }));
        } catch (e2) {
          if (e2?.code === 'CONCURRENT_EDIT') {
            alert('This invoice was updated on another device. Pull down to refresh, then re-apply your changes.');
          } else {
            console.error('Partial-save retry failed:', e2);
          }
        }
      } else {
        console.error('Auto-save failed:', e);
      }
    }
  };

  // Silent auto-save — persists the form without navigating away. Creates a
  // new invoice on first call (assigning the next ID) and updates in place
  // thereafter. Returns the saved record so the form can lock onto its ID.
  // Copy the shared fields of a just-saved document onto its linked estimate
  // or invoice. Reads the partner fresh from the database, so its own
  // payments, status and schedule are what is really stored, never a stale
  // local copy. Never throws: the document itself is already saved.
  const syncLinkedDoc = async (saved, prev = null) => {
    try {
      const all = dataRef.current?.invoices || [];
      const notesPartner = syncPartner(saved, all);
      // v1.64.1: a line changed on a converted estimate is changed on its invoice.
      const itemsPartner = prev && Array.isArray(prev.items) && !sameItems(prev.items, saved.items) ? itemSyncTarget(saved, all) : null;
      const partner = notesPartner || itemsPartner;
      if (!partner) return;
      if (notesPartner && itemsPartner && notesPartner.id !== itemsPartner.id) return; // never two targets
      if (!itemsPartner && syncEqual(saved, partner)) return;
      const write = async () => {
        const fresh = await db.loadInvoiceWithItems(partner.id);
        if (!fresh || fresh.deletedAt) return null;
        const items = itemsPartner ? applyItemDiff(prev.items, saved.items, fresh.items) : null;
        if (!items && (!notesPartner || syncEqual(saved, fresh))) return fresh;
        const next = { ...fresh, ...(notesPartner ? syncPatch(saved) : {}), ...(items ? { items } : {}) };
        // More work on a paid invoice leaves a balance.
        if (items && next.status === "paid" && calcTotals(next).total > calcTotals(fresh).total + 0.005) next.status = "partial";
        const res = await db.upsertInvoice(next, false);
        return { ...next, updatedAt: res?.updatedAt || next.updatedAt };
      };
      let done;
      try { done = await write(); }
      catch (e) { if (e?.code !== 'CONCURRENT_EDIT') throw e; done = await write(); }
      if (done) {
        const fn = d => ({ ...d, invoices: d.invoices.map(inv => inv.id === done.id ? { ...inv, ...done } : inv) });
        dataRef.current = fn(dataRef.current);
        setData(fn);
      }
    } catch (e) {
      console.warn(`Could not copy ${saved?.id} to its linked document:`, e);
    }
  };

  const autoSaveInvoice = async (form) => {
    const year = new Date(form.date || today()).getFullYear();
    // Existing record — just update.
    if (form.id || selected?.id) {
      const id = form.id || selected.id;
      const prevCopy = (dataRef.current?.invoices || []).find(inv => inv.id === id) || null;
      // Preserve the updatedAt token from whichever copy has the freshest one.
      const carriedUpdatedAt = form.updatedAt ?? selected?.updatedAt ?? null;
      const updated = { ...form, id, year, updatedAt: carriedUpdatedAt };
      setData(d => ({
        ...d,
        invoices: d.invoices.some(inv => inv.id === id)
          ? d.invoices.map(inv => inv.id === id ? updated : inv)
          : [updated, ...d.invoices],
      }));
      let stamped = updated;
      try {
        const res = await db.upsertInvoice(updated, false);
        stamped = { ...updated, updatedAt: res?.updatedAt || updated.updatedAt };
        setData(d => ({ ...d, invoices: d.invoices.map(inv => inv.id === id ? stamped : inv) }));
      } catch (e) {
        if (e?.code === 'CONCURRENT_EDIT') {
          // Self-heal: the row was touched outside this client (could be a
          // genuine concurrent edit, or a backend-side bulk script bumped
          // updated_at). Re-fetch the freshest token and retry once. Only
          // surface the alert if the second attempt also fails — then it's
          // almost certainly a real concurrent edit.
          try {
            // Re-read the row we lost to. A change order approved while this
            // screen was open added lines on the server; replaying our copy
            // as-is would delete them, so keep them (marked lines only).
            const server = await db.loadInvoiceWithItems(id).catch(() => null);
            if (lostToConversion(updated, server)) return server;
            const freshUpdatedAt = server?.updatedAt ?? await db.fetchInvoiceUpdatedAt(id);
            const mergedItems = server && Array.isArray(updated.items) ? mergeChangeOrderLines(updated.items, server.items) : updated.items;
            const coMerged = mergedItems !== updated.items;
            const retried = { ...updated, items: mergedItems, ...(coMerged && server?.status ? { status: server.status } : {}), updatedAt: freshUpdatedAt };
            const res2 = await db.upsertInvoice(retried, false);
            stamped = { ...retried, updatedAt: res2?.updatedAt || freshUpdatedAt, ...(coMerged ? { mergedChangeOrderLines: true } : {}) };
            setData(d => ({ ...d, invoices: d.invoices.map(inv => inv.id === id ? stamped : inv) }));
          } catch (e2) {
            if (e2?.code === 'CONCURRENT_EDIT') {
              alert('This invoice was updated on another device. Pull down to refresh, then re-apply your changes.');
            } else {
              console.error('Auto-save retry failed (kept local copy):', e2);
            }
          }
        } else {
          console.error('Auto-save failed (kept local copy):', e);
        }
      }
      if (!selected || selected.id !== id) setSelected(stamped);
      // Same internal notes on the job's other document (src/docLinks.js; the
      // estimate's customer-facing contents are frozen at conversion). Awaited, so opening the other document
      // through the cross-link (which flushes first) shows the copy.
      await syncLinkedDoc(stamped, prevCopy);
      return stamped;
    }
    // New record — mint an ID from the shared sequence.
    const isEst = form.type === "estimate";
    const { num, id } = await mintDocId(form.type);
    const created = { ...form, id, year };
    // Keep the open form mounted as this document (see adoptedFormKeyRef).
    adoptedFormKeyRef.current = { id, key: `new${newDocSeq}` };
    setData(d => ({
      ...d,
      invoices: [created, ...d.invoices],
      nextNum: isEst ? d.nextNum : Math.max(d.nextNum, num + 1),
      nextEstimateNum: isEst ? Math.max(d.nextEstimateNum || 712, num + 1) : (d.nextEstimateNum || 712),
    }));
    setSelected(created);
    let stamped = created;
    try {
      const res = await db.upsertInvoice(created, true);
      stamped = { ...created, updatedAt: res?.updatedAt || null };
      setData(d => ({ ...d, invoices: d.invoices.map(inv => inv.id === id ? stamped : inv) }));
      setSelected(stamped);
    } catch (e) {
      console.error('Auto-save (create) failed:', e);
      alert('Save failed: ' + (e.message || String(e)));
    }
    return stamped;
  };

  const removeClient = async (id) => {
    try {
      await db.deleteClient(id);
    } catch (e) {
      console.error('Delete client failed:', e);
      // 23503 = foreign key violation. Should be impossible after migration
      // 007, but keep a friendly message in case someone is on an old schema.
      if (String(e?.code) === '23503' || /foreign key/i.test(e?.message || '')) {
        alert('Cannot delete this client — they still have invoices linked to them. Update the database to allow this (run migration 007).');
      } else {
        alert('Could not delete this client: ' + (e.message || e));
      }
      return;
    }
    // Locally clear the client_id on any cached invoices so the list view stays consistent.
    setData(d => ({
      ...d,
      clients: d.clients.filter(c => c.id !== id),
      invoices: d.invoices.map(inv => inv.client_id === id ? { ...inv, client_id: null } : inv),
    }));
  };

  const removeSavedItem = async (id) => {
    try {
      await db.deleteSavedItem(id);
    } catch (e) {
      console.error('Delete saved item failed:', e);
      alert('Could not delete this item: ' + (e.message || e));
      return;
    }
    setData(d => ({ ...d, savedItems: d.savedItems.filter(i => i.id !== id) }));
  };

  // 4 main tabs visible in the bottom bar; the rest live inside a "More" sheet.
  // Computed up here (not after the early returns below) because it owns
  // Hook calls (useRef/useState/useLayoutEffect), which must run on every
  // render in the same order — a Hook declared only on the post-login
  // render path would mismatch the hook list built on the splash/login
  // renders and crash the whole app blank.
  const mainNavItems = [
    { id: "invoices",  label: "Invoices",  icon: "invoice"   },
    { id: "estimates", label: "Estimates", icon: "estimates" },
    { id: "calendar",  label: "Calendar",  icon: "calendar"  },
    ...(isAdmin ? [{ id: "messages", label: "Messages", icon: "messages" }] : []),
    { id: "clients",   label: "Clients",   icon: "clients"   },
  ];
  const moreNavItems = [
    ...(isAdmin ? [{ id: "calls", label: "Calls", icon: "phone" }] : []),
    ...(isAdmin ? [{ id: "location", label: "Location", icon: "pin" }] : []),
    ...(isAdmin ? [{ id: "aichats", label: "AI Chats", icon: "ai" }] : []),
    ...(isAdmin ? [{ id: "takeoffs", label: "Takeoffs", icon: "pencil" }] : []),
    { id: "timeclock", label: "Time Clock", icon: "clock"    },
    { id: "payments",  label: "Payments",   icon: "dollar"   },
    { id: "pricebook", label: "Price Book", icon: "items"    },
    { id: "reports",   label: "Reports",    icon: "chart"    },
    { id: "expenses",  label: "Expenses",   icon: "receipt"  },
    { id: "settings", label: "Settings", icon: "settings" },
    { id: "recently-deleted", label: "Recently Deleted", icon: "trash" },
  ];
  // Highlight "More" when the active tab lives inside the sheet.
  const isMoreTab = moreNavItems.some(n => n.id === tab);
  // Which of the N nav slots (main items + the trailing "More" slot) is lit,
  // so the sliding indicator circle knows where to animate to.
  const activeNavSlot = isMoreTab ? mainNavItems.length : mainNavItems.findIndex(n => n.id === tab);
  // Measure the actual button the indicator should sit behind (not a %
  // guess) so it's pixel-centered regardless of nav padding/gaps/width.
  const navBtnRefs = useRef([]);
  const [indicatorRect, setIndicatorRect] = useState(null);
  useLayoutEffect(() => {
    const btn = navBtnRefs.current[activeNavSlot];
    if (!btn) { setIndicatorRect(null); return; }
    const size = 46;
    setIndicatorRect({
      left: btn.offsetLeft + btn.offsetWidth / 2,
      top: btn.offsetTop + btn.offsetHeight / 2 - size / 2,
      size,
    });
  }, [activeNavSlot, keyboardOpen]);

  // Public routes — must come before the auth + dbLoading gates so customers
  // can view/sign/pay invoices without an owner account.
  if (window.location.pathname === "/sign") return <SignaturePage />;
  if (window.location.pathname.startsWith("/co/")) return <ChangeOrderPage token={window.location.pathname.slice(4)} />;
  if (window.location.pathname === "/welcome") return <WelcomePage />;
  if (window.location.pathname === "/approve-call") return <ApproveCallPage />;
  if (window.location.pathname.startsWith("/v/")) {
    const token = window.location.pathname.slice(3);
    return <PublicViewerPage token={token} />;
  }

  // Auth gate. While we're still resolving the session, show the same
  // navy splash so the page doesn't flicker through a flash of LoginScreen
  // for already-signed-in users.
  if (session === undefined) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", background: NAVY }}>
      <div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 22, letterSpacing: 2 }}>HI GRADE PLUMBING</div>
    </div>
  );
  if (!session) return <LoginScreen onSuccess={() => { /* auth listener flips session */ }} />;

  if (dbLoading) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", background: NAVY, flexDirection: "column", gap: 16 }}>
      <div style={{ color: ORANGE, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 22, letterSpacing: 2 }}>HI GRADE PLUMBING</div>
      <div style={{ color: "#8899bb", fontSize: 13 }}>Loading…</div>
    </div>
  );

  // Invited and not yet assigned by Jake (tier is set in Settings). Nothing
  // else in the app is shown until then. See WelcomePage.jsx.
  if (profile?.tier === "pending") return (
    <PendingSetupScreen
      name={profile.display_name}
      onRecheck={async () => { const p = await db.getMyProfile(); if (p) setProfile(p); }}
      onSignOut={async () => { try { await supabase.auth.signOut(); } catch {} }}
    />
  );

  // Local memos kept for any leftover uses; both honor the View-as filter so
  // counts stay consistent with what the user actually sees in tab content.
  const invoices = (filteredData.invoices || []).filter(i => i.type !== "estimate");
  const estimates = (filteredData.invoices || []).filter(i => i.type === "estimate");

  return (
    <div ref={rootRef} style={{ fontFamily: "'Barlow', sans-serif", background: LIGHT, minHeight: "100dvh", maxWidth: textZoom === 1 ? 480 : "none", width: `${100 / textZoom}%`, margin: textZoom === 1 ? "0 auto" : "0", position: "relative", paddingTop: globalHeaderH, paddingBottom: NAV_CLEARANCE, zoom: textZoom }}>
      {/* Edge-swipe-back visual indicator: a thin orange bar on the left
          edge that grows with the drag. Only renders while a swipe is in
          progress (edgeSwipeX > 0). Pointer-events: none so it can't
          intercept touches. */}
      {edgeSwipeX > 0 && (
        <div style={{ position: "fixed", top: 0, left: 0, height: "100vh", width: Math.min(edgeSwipeX, 120), background: `linear-gradient(90deg, ${ORANGE}cc 0%, ${ORANGE}33 70%, transparent 100%)`, pointerEvents: "none", zIndex: 9999, transition: "none" }} />
      )}

      {/* Pull-to-refresh indicator: a circular spinner that descends from
          the top of the viewport as the user pulls down. Goes solid orange
          past the trigger threshold, and animates while a refresh is in
          flight. Pointer-events:none so it never blocks touch. */}
      {(ptrPull > 0 || ptrRefreshing) && (
        <div style={{
          position: "fixed", top: 0, left: "50%",
          transform: `translate(-50%, ${ptrRefreshing ? 24 : Math.min(ptrPull * 0.45, 60)}px)`,
          width: 36, height: 36, borderRadius: "50%",
          background: "#fff",
          boxShadow: "0 2px 8px rgba(10,22,40,0.25)",
          display: "flex", alignItems: "center", justifyContent: "center",
          zIndex: 9999, pointerEvents: "none",
          transition: ptrRefreshing ? "transform 0.2s ease" : "none",
          opacity: ptrRefreshing ? 1 : Math.min(1, ptrPull / 60),
        }}>
          <div style={{
            width: 20, height: 20, borderRadius: "50%",
            border: `2.5px solid ${ORANGE}`,
            borderTopColor: ptrRefreshing ? "transparent" : (ptrPull > 80 ? ORANGE : "#ffd6bf"),
            animation: ptrRefreshing ? "hi-spin 0.7s linear infinite" : "none",
            transform: ptrRefreshing ? "none" : `rotate(${ptrPull * 4}deg)`,
          }} />
        </div>
      )}
      <style>{`@keyframes hi-spin { to { transform: rotate(360deg); } }`}</style>
      {showViewAsSheet && isAdmin && (
        <div onClick={() => setShowViewAsSheet(false)} style={{ position: "fixed", inset: 0, background: "rgba(10,22,40,0.55)", zIndex: 10000, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
          <div onClick={e => e.stopPropagation()} style={{ background: "#fff", width: "100%", maxWidth: 480, maxHeight: "75vh", overflowY: "auto", borderRadius: "16px 16px 0 0", padding: "14px 14px 24px" }}>
            <div style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, letterSpacing: 1, color: NAVY, marginBottom: 10 }}>VIEW AS</div>
            {[{ id: "", displayName: "View as myself (all users)", tier: "" }, ...(allUsers || [])].map(u => {
              const selected = viewAsUserId === u.id;
              return (
                <button key={u.id || "all"} onClick={() => { setViewAsUserId(u.id); setShowViewAsSheet(false); }}
                  style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, width: "100%", textAlign: "left", padding: "12px", marginBottom: 6, borderRadius: 8, border: selected ? `2px solid ${ORANGE}` : "1px solid #dde2ee", background: selected ? "#fff7f1" : "#fff", cursor: "pointer" }}>
                  <span style={{ fontWeight: 700, fontSize: 14, color: NAVY, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{u.displayName || "(no name)"}</span>
                  {u.tier && <span style={{ background: "#eef1f8", color: "#556", fontSize: 10, fontWeight: 700, letterSpacing: 0.5, padding: "2px 7px", borderRadius: 10 }}>{u.tier}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {deepLinkCallId && isAdmin && <CallRecordingModal callId={deepLinkCallId} onClose={() => setDeepLinkCallId(null)} />}
      {openingDoc && <div style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(255,255,255,0.7)", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 18, color: "#1a2b4a" }}>Loading...</div>}
      {showGlobalAI && <GlobalAIModal data={data} getData={() => dataRef.current} userLabel={`${profile?.display_name || session?.user?.email || "unknown"} (${isAdmin ? "admin" : "tech"})`} userId={session?.user?.id || null} openDocId={() => (view === "form" ? selected?.id || null : null)} msgs={globalAIMsgs || []} setMsgs={setGlobalAIMsgs} onResetChat={resetGlobalAIChat} onClose={() => setShowGlobalAI(false)} onAction={handleGlobalAIAction} onOpenDoc={(inv) => { setShowGlobalAI(false); setSelected((dataRef.current?.invoices || []).find(i => i.id === inv?.id) || inv); setView("form"); /* the card holds a copy from when it was made; open the live one, or later visits and edits drop out (v1.72.3) */ }} onOpenClient={(cl) => { setShowGlobalAI(false); setView("list"); setTab("clients"); setOpenClientId(cl.id); }} />}

      <div ref={globalHeaderRef} style={{ position: "fixed", top: 0, left: "50%", transform: "translateX(-50%)", width: "100%", maxWidth: textZoom === 1 ? 480 : "none", zIndex: 600, boxShadow: "0 2px 12px rgba(0,0,0,0.3)" }}>
        <div style={{ background: NAVY, padding: "16px 20px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: "#fff", fontSize: 18, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 1.5, lineHeight: 1.1, display: "flex", alignItems: "center", gap: 8 }}>
              HI GRADE PLUMBING
              {isAdmin && <span style={{ background: ORANGE, color: "#fff", fontSize: 9, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 1.2, padding: "2px 6px", borderRadius: 4 }}>ADMIN</span>}
            </div>
            {isAdmin ? (
              <button
                onClick={() => setShowViewAsSheet(true)}
                aria-label="Switch who you are viewing as"
                style={effectiveOwnerId
                  ? { background: ORANGE, color: "#fff", border: "none", borderRadius: 10, padding: "2px 8px", fontSize: 10, letterSpacing: 1, fontWeight: 700, textTransform: "uppercase", cursor: "pointer", maxWidth: 190, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
                  : { background: "transparent", color: ORANGE, border: "none", padding: 0, fontSize: 10, letterSpacing: 3, fontWeight: 600, textTransform: "uppercase", cursor: "pointer" }}
              >
                {effectiveOwnerId
                  ? `Viewing as ${(allUsers.find(u => u.id === effectiveOwnerId)?.displayName) || "user"} \u25BE`
                  : `${profile?.display_name ? profile.display_name.toUpperCase() : "LLC"} \u00B7 View as\u2026`}
              </button>
            ) : (
              <span style={{ color: ORANGE, fontSize: 10, letterSpacing: 3, fontWeight: 600, textTransform: "uppercase" }}>
                {profile?.display_name ? `${profile.display_name.toUpperCase()}` : "LLC · HONOLULU"}
              </span>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              onClick={cycleZoom}
              aria-label="Text size"
              title="Text size"
              style={{ width: 36, height: 36, background: "transparent", borderRadius: 8, border: "1px solid rgba(255,255,255,0.25)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0, flexDirection: "column", gap: 0 }}
            >
              <span style={{ color: "#fff", fontSize: textZoom >= 1.55 ? 13 : textZoom >= 1.25 ? 11 : 9, fontWeight: 700, lineHeight: 1, fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: 0.5 }}>Aa</span>
            </button>
                        <NotificationsBell
              onOpenInvoice={(invoiceId) => {
                const inv = data.invoices.find(i => i.id === invoiceId);
                if (inv) { setSelected(withLists(inv)); setView("form"); }
              }}
              onOpenClient={(clientId) => { setView("list"); setTab("clients"); setOpenClientId(clientId); }}
              onOpenMessages={(d) => { setView("list"); setTab("messages"); setMessagesFocus({ clientId: d.client_id, phone: d.phone, leadId: d.lead_id, n: Date.now() }); }}
            />
            <button
              onClick={() => setShowGlobalAI(v => !v)}
              aria-label="AI assistant"
              style={{ width: 36, height: 36, background: "transparent", borderRadius: 8, border: `2px solid ${ORANGE}`, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0 }}
            >
              <Icon name="ai" size={18} color={ORANGE} />
            </button>
          </div>
        </div>

        {/* On the clock. Lives in the fixed header so it follows him across
            every tab — an open shift he forgets about is a timesheet Jake has
            to reconstruct from memory a week later. Tapping it goes to the
            clock, which is where the Clock Out button is. */}
        {openDay && !isAdmin && (
          <button
            onClick={() => { setView("list"); setTab("timeclock"); }}
            style={{
              width: "100%", border: "none", cursor: "pointer", background: "#0e7a64",
              color: "#fff", padding: "7px 20px", display: "flex", alignItems: "center",
              justifyContent: "space-between", gap: 8, textAlign: "left",
            }}
          >
            <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 12.5, letterSpacing: 1, textTransform: "uppercase" }}>
              Day started · {TC.fmtMinutes(TC.elapsedMinutes(openDay, dayNow))}
              {isAdmin && <ActivityBadge seg={activitySeg} style={{ marginLeft: 8, background: "rgba(255,255,255,0.22)", padding: "1px 8px", fontSize: 12 }} />}
            </span>
            <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, flexShrink: 0, opacity: 0.9 }}>
              Clock →
            </span>
          </button>
        )}
        {openShift && (
          <button
            onClick={() => { setView("list"); setTab("timeclock"); }}
            style={{
              width: "100%", border: "none", cursor: "pointer", background: "#16a085",
              color: "#fff", padding: "7px 20px", display: "flex", alignItems: "center",
              justifyContent: "space-between", gap: 8, textAlign: "left",
            }}
          >
            <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 12.5, letterSpacing: 1, textTransform: "uppercase", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              On the clock{openShift.invoiceId ? ` · ${openShift.invoiceId}` : ""}
              {!openDay && isAdmin && <ActivityBadge seg={activitySeg} style={{ marginLeft: 8, background: "rgba(255,255,255,0.22)", padding: "1px 8px", fontSize: 12 }} />}
            </span>
            <span style={{ fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, flexShrink: 0, opacity: 0.9 }}>
              Clock out →
            </span>
          </button>
        )}
      </div>

      {view === "list" && (tab === "invoices" || tab === "estimates" || tab === "expenses") && (
        <button
          onClick={() => {
            if (tab === "invoices")  { setSelected(null); setNewDocType("invoice");  setNewDocSeq(n => n + 1); setView("form"); }
            else if (tab === "estimates") { setSelected(null); setNewDocType("estimate"); setNewDocSeq(n => n + 1); setView("form"); }
            else if (tab === "expenses") { setExpenseNewToken(t => t + 1); }
          }}
          aria-label="New"
          style={{ position: "fixed", bottom: NAV_CLEARANCE, right: 20, width: 56, height: 56, background: ORANGE, borderRadius: "50%", border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0, zIndex: 1100, boxShadow: "0 4px 16px rgba(232,98,42,0.45)" }}
        >
          <Icon name="plus" size={28} color="#fff" />
        </button>
      )}
      <>
        {view === "list" && subHeader.key === tab && (
          <div style={{ position: "sticky", top: globalHeaderH, zIndex: 500, background: LIGHT }}>
            {subHeader.content}
          </div>
        )}
        {tab === "invoices"  && <InvoiceList isAdmin={isAdmin} invoices={(filteredData.invoices || []).filter(i => i.type !== "estimate")} allDocs={filteredData.invoices || []} setSubHeader={setSubHeader} onNew={() => { setSelected(null); setNewDocType("invoice"); setNewDocSeq(n => n + 1); setView("form"); }} onSelect={inv => { setSelected(inv); setView("form"); }} onDelete={deleteInvoice} onShare={shareInvoice} onSend={sendInvoice} onPrint={printInvoice} onGetLink={copyInvoiceLink} onTogglePaid={toggleInvoicePaid} onRecordPayment={recordPayment} onDuplicate={duplicateInvoice} />}
        {tab === "estimates" && <EstimatesTab isAdmin={isAdmin} invoices={(filteredData.invoices || []).filter(i => i.type === "estimate")} allDocs={filteredData.invoices || []} setSubHeader={setSubHeader} onNew={() => { setSelected(null); setNewDocType("estimate"); setNewDocSeq(n => n + 1); setView("form"); }} onSelect={inv => { setSelected(inv); setView("form"); }} onDelete={deleteInvoice} onShare={shareInvoice} onSend={sendInvoice} onPrint={printInvoice} onGetLink={copyInvoiceLink} onConvert={(inv) => convertInvoice(inv, "invoice")} onDuplicate={duplicateInvoice} onToggleDeclined={toggleEstimateDeclined} />}
        {tab === "messages"  && <MessagesTab clients={data.clients} isAdmin={isAdmin} onUnreadChange={refreshUnreadMessages} focus={messagesFocus} onOpenClient={(clientId) => { setView("list"); setTab("clients"); setOpenClientId(clientId); }} />}
        {tab === "clients"   && <ClientsTab clients={filteredData.clients} invoices={filteredData.invoices} setSubHeader={setSubHeader} onSave={saveClient} onDelete={removeClient} onImportClient={importClient} onSelectInvoice={inv => { setSelected(inv); setView("form"); }} openClientId={openClientId} onOpenedClient={() => setOpenClientId(null)} isAdmin={isAdmin} />}
        {tab === "items"     && <ItemsTab savedItems={filteredData.savedItems} onDelete={removeSavedItem} myId={session?.user?.id} />}
        {tab === "payments"  && <PaymentsTab invoices={filteredData.invoices} />}
        {tab === "expenses"  && <ExpensesTab expenses={filteredData.expenses || []} onSave={addExpense} onDelete={deleteExpense} newToken={expenseNewToken} />}
        {tab === "reports"   && <ReportsTab invoices={filteredData.invoices} expenses={filteredData.expenses || []} allInvoices={data.invoices} users={allUsers} isAdmin={isAdmin} myId={session?.user?.id} myName={profile?.display_name || profile?.displayName} competencies={competencies} selfLevels={selfLevels} onSetCompetency={handleSetCompetency} onSetSelfLevel={handleSetSelfLevel} />}
        {tab === "calendar"  && <CalendarTab isAdmin={isAdmin && !effectiveOwnerId} invoices={filteredData.invoices} gcalAuthed={gcalAuthed} gcalMissing={gcalMissing} onAuthChange={setGcalAuthed} defaultJobMinutes={defaultJobMins} onOpenInvoice={openInvoiceById} focusDate={calendarFocus} onFocusConsumed={() => setCalendarFocus(null)} onEventsFetched={reconcileFromEvents} />}
        {tab === "calls" && isAdmin && <CallsTab isAdmin={isAdmin} setSubHeader={setSubHeader} onOpenInvoice={openInvoiceById} onOpenClient={(clientId) => { setView("list"); setTab("clients"); setOpenClientId(clientId); }} />}
        {tab === "location" && isAdmin && <LocationLog isAdmin={isAdmin} users={allUsers} onOpenInvoice={openInvoiceById} />}
        {tab === "takeoffs" && isAdmin && <Takeoffs clients={data.clients} onOpenInvoice={openInvoiceById} onOpenDoc={(doc) => { setSelected(doc); setNewDocType("estimate"); setView("form"); }} onCreateEstimate={({ client, items }) => {
          // Same client and job site fields the chat agent's create_document sets,
          // so the estimate opens the way one made in the form does.
          const site = (Array.isArray(client.addresses) && client.addresses[0]) || null;
          const lines = site
            ? { address1: site.line1 || "", address2: site.line2 || "", address3: site.line3 || "" }
            : { address1: client.address1 || "", address2: client.address2 || "", address3: client.address3 || "" };
          return handleGlobalAIAction({
            action: "create_estimate", createdVia: "app_takeoff",
            invoice: { client: client.name, client_id: client.id, items, notes: "",
              clientInfo: { name: client.name, email: client.email || "", phone: client.phone || client.mobile || "", ...lines },
              jobAddress: site || client.billingAddress || null },
          }, { strict: true });
        }} />}
        {tab === "aichats" && isAdmin && <AIChatLog isAdmin={isAdmin} users={allUsers} onOpenInvoice={openInvoiceById} />}
        {tab === "timeclock" && <TimeClockTab invoices={filteredData.invoices || []} isAdmin={isAdmin} myId={session?.user?.id} users={allUsers} onOpenInvoice={openInvoiceById} onShiftChange={setOpenShift} activitySeg={activitySeg} />}
        {tab === "settings"  && <SettingsTab onAfterRestore={() => window.location.reload()} profile={profile} isAdmin={isAdmin} allUsers={allUsers} viewAsUserId={viewAsUserId} setViewAsUserId={setViewAsUserId} refreshUsers={refreshUsers} onSetTier={handleSetTier} />}
        {tab === "recently-deleted" && (
          <RecentlyDeletedTab
            invoices={deletedInvoices}
            onRestore={restoreInvoice}
            onPermanentDelete={permanentlyDeleteInvoice}
            onPreview={(inv) => { setSelected(inv); setPreviewReadOnly(true); setView("form"); }}
          />
        )}
      </>

      {formMounted && (
        <div style={{ position: "fixed", top: globalHeaderH, bottom: 0, left: "50%", width: "100%", maxWidth: 480, zIndex: 1200, overflowY: "auto", overflowX: "hidden", background: LIGHT, paddingBottom: NAV_CLEARANCE, boxSizing: "border-box", transform: formVisible ? "translateX(-50%)" : "translateX(calc(-50% + 100vw))", transition: `transform ${FORM_SLIDE_MS}ms cubic-bezier(0.25, 0.46, 0.45, 0.94)` }}>
          <FormBoundary key={(() => {
            const id = selected?.id;
            if (!id) return `new${newDocSeq}`;
            const a = adoptedFormKeyRef.current;
            if (a && a.id === id) return a.key;
            adoptedFormKeyRef.current = null; // a different document: normal key
            return id;
          })()} onClose={() => { setView("list"); setSelected(null); }}>
          <InvoiceForm
            invoice={selected}
            defaultType={newDocType}
            newDocSeq={newDocSeq}
            onOpenCalendar={openCalendarAt}
            clients={data.clients}
            savedItems={data.savedItems}
            gcalAuthed={gcalAuthed}
            data={data}
            onAIAction={handleGlobalAIAction}
            autoSendKind={autoSendKind}
            onAutoSendConsumed={() => setAutoSendKind(null)}
            onSave={updateInvoice}
            onPartialSave={partialSaveInvoice}
            onAutoSave={autoSaveInvoice}
            onCancel={() => { setView("list"); setSelected(null); }}
            onDelete={deleteInvoice}
            onSaveItem={saveItemToLibrary}
            onUpdateClient={async (updated) => {
              await db.updateClient(updated);
              db.recordClientVersion(updated, "Saved").catch(() => {});
              setData(d => ({
                ...d,
                clients: d.clients.map(c => c.id === updated.id ? { ...c, ...updated } : c),
                invoices: refreshInvoicesForClient(d.invoices, updated),
              }));
            }}
            onCreateClient={async (form) => {
              const dupId = await db.findDuplicateClient(form);
              const dup = dupId && dataRef.current.clients.find(c => c.id === dupId);
              if (dup) {
                alert(`Client with this phone/email already exists: ${dup.name}. Using the existing record.`);
                return dup;
              }
              const id = await db.insertClient(form);
              const newClient = { ...form, id };
              db.recordClientVersion(newClient, "Created").catch(() => {});
              setData(d => ({ ...d, clients: [...d.clients, newClient] }));
              return newClient;
            }}
            onOpenClient={(c) => { setView("list"); setTab("clients"); setOpenClientId(c.id); }}
            onConvert={convertInvoice}
            onOpenLinked={(doc) => { setSelected(doc); setTab(doc.type === "estimate" ? "estimates" : "invoices"); }}
            isAdmin={isAdmin}
            isReadOnly={previewReadOnly}
            viewerId={effectiveUser?.id}
            viewerIsAdmin={effectiveUser?.role === "admin"}
            viewerName={effectiveUser?.display_name || ""}
            viewerTier={effectiveUser?.tier || ""}
            openShift={openShift}
            onShiftChange={setOpenShift}
            onRestore={restoreInvoice}
            users={allUsers}
            myId={session?.user?.id}
          />
          </FormBoundary>
        </div>
      )}

      {!keyboardOpen && (
        <nav style={{
          position: "fixed", bottom: NAV_BOTTOM_INSET, left: "50%", transform: "translateX(-50%)",
          width: "calc(100% - 28px)", maxWidth: 452, minHeight: NAV_HEIGHT, boxSizing: "border-box",
          background: "rgba(6,8,14,0.58)", backdropFilter: "blur(26px) saturate(150%)", WebkitBackdropFilter: "blur(26px) saturate(150%)",
          border: "1px solid rgba(255,255,255,0.22)", borderRadius: 30,
          display: "flex", alignItems: "center", gap: 2, padding: 4,
          zIndex: 1300, boxShadow: "0 10px 26px rgba(0,0,0,0.30), 0 2px 6px rgba(0,0,0,0.20), inset 0 1px 0 rgba(255,255,255,0.30), inset 0 -1px 0 rgba(0,0,0,0.15)",
        }}>
          {indicatorRect && (
            <span aria-hidden="true" style={{
              position: "absolute", top: indicatorRect.top, left: indicatorRect.left,
              transform: "translateX(-50%)", width: indicatorRect.size, height: indicatorRect.size, borderRadius: 16,
              background: "rgba(232,98,42,0.88)",
              boxShadow: "0 3px 10px rgba(232,98,42,0.5), inset 0 1px 1px rgba(255,255,255,0.3)",
              transition: "left .32s cubic-bezier(0.34, 1.56, 0.64, 1)",
              zIndex: 0, pointerEvents: "none",
            }} />
          )}
          {mainNavItems.map((n, i) => (
            <button key={n.id} ref={el => navBtnRefs.current[i] = el} onClick={() => setTab(n.id)} style={{ position: "relative", zIndex: 1, flex: 1, padding: "8px 2px 7px", background: "transparent", border: "none", borderRadius: 20, cursor: "pointer", color: "#f0f2f8", textShadow: "0 1px 2px rgba(0,0,0,0.5)", fontSize: 9, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
              <span style={{ position: "relative", display: "inline-flex" }}>
                <Icon name={n.icon} size={20} color="#f0f2f8" />
                {n.id === "messages" && unreadMessages > 0 && (
                  <span style={{ position: "absolute", top: -4, right: -9, minWidth: 15, height: 15, borderRadius: 8, background: "#e53935", color: "#fff", fontSize: 9, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 3px" }}>{unreadMessages > 99 ? "99+" : unreadMessages}</span>
                )}
              </span>
              {n.label}
            </button>
          ))}
          <button ref={el => navBtnRefs.current[mainNavItems.length] = el} onClick={() => setShowMore(true)} style={{ position: "relative", zIndex: 1, flex: 1, padding: "8px 2px 7px", background: "transparent", border: "none", borderRadius: 20, cursor: "pointer", color: "#f0f2f8", textShadow: "0 1px 2px rgba(0,0,0,0.5)", fontSize: 9, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
            <Icon name="more" size={20} color="#f0f2f8" />
            More
          </button>
        </nav>
      )}

      {showPriceBook && (
        <PriceBook
          items={data.savedItems}
          onSelect={async item => {
            setShowPriceBook(false);
            try {
              const newInv = await handleGlobalAIAction({
                action: "create_invoice", createdVia: "app_price_book",
                invoice: { date: today(), dueDate: today(), items: [{ name: item.name, desc: item.desc || "", qty: 1, price: item.price, taxable: item.taxable, unit: item.unit || "ea", discount: 0, discountType: "%" }], tax: TAX_RATE, discount: 0 },
              });
              if (newInv) { setSelected(newInv); setView("form"); setNewDocType("invoice"); }
            } catch (e) { alert("Could not create invoice: " + (e.message || e)); }
          }}
          onClose={() => setShowPriceBook(false)}
        />
      )}
      {showMore && (
        <div onClick={() => setShowMore(false)} style={{ position: "fixed", inset: 0, background: "rgba(10,22,40,0.55)", zIndex: 1400, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
          <div onClick={e => e.stopPropagation()} style={{ width: "100%", maxWidth: 480, background: "#fff", borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: "10px 0 max(20px, env(safe-area-inset-bottom))", boxShadow: "0 -8px 24px rgba(0,0,0,0.18)" }}>
            <div style={{ width: 40, height: 4, background: "#dde2ee", borderRadius: 2, margin: "4px auto 12px" }} />
            <div style={{ padding: "0 18px 8px", fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 13, color: "#8899bb", letterSpacing: 1.5, textTransform: "uppercase" }}>More</div>
            <div style={{ padding: "0 14px 8px" }}>
              <button
                onClick={toggleDay}
                disabled={dayBusy}
                style={{
                  width: "100%", border: openDay ? "none" : `2px solid ${NAVY}`, borderRadius: 12, cursor: dayBusy ? "default" : "pointer",
                  padding: "12px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
                  background: openDay ? "#16a085" : "#fff", color: openDay ? "#fff" : NAVY, opacity: dayBusy ? 0.6 : 1,
                  fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, textTransform: "uppercase", letterSpacing: 1,
                }}
              >
                <span style={{ fontSize: 17 }}>{dayBusy ? "Working…" : openDay ? "End Day" : "Start Day"}</span>
                <span style={{ fontSize: 13, opacity: 0.9, textTransform: "none", letterSpacing: 0.3 }}>
                  {openDay ? `${TC.fmtMinutes(TC.elapsedMinutes(openDay, dayNow))} since ${new Date(openDay.clockInAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Total paid hours incl. drive time"}
                </span>
              </button>
              {dayErr && <div style={{ color: "#c0392b", fontSize: 12, marginTop: 6 }}>{dayErr}</div>}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4, padding: "4px 8px 8px" }}>
              {moreNavItems.map(n => (
                <button key={n.id} onClick={() => { if (n.id === "pricebook") { if (view === "form") { setView("list"); setSelected(null); } setShowPriceBook(true); setShowMore(false); } else { setTab(n.id); setShowMore(false); } }} style={{ background: tab === n.id ? "#fff5ef" : "none", border: "none", cursor: "pointer", padding: "14px 4px", borderRadius: 12, display: "flex", flexDirection: "column", alignItems: "center", gap: 6, color: tab === n.id ? ORANGE : NAVY, fontFamily: "'Barlow Condensed', sans-serif", fontWeight: 700, fontSize: 11, letterSpacing: 0.5, textTransform: "uppercase" }}>
                  <Icon name={n.icon} size={26} color={tab === n.id ? ORANGE : NAVY} />
                  {n.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
