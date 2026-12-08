// Crash/suspend recovery for one in-flight agent turn (src/aiAgent.js).
//
// The problem this solves: Lisa's loop runs in the browser, up to MAX_STEPS
// model calls per message, and every one of her tools executes here (see the
// header of aiAgent.js for why). When iOS suspends the WebView — phone locked,
// app switched away, Safari tab backgrounded — the in-flight fetch to /api/ai
// stalls and the loop stops at whatever step it was on. Before v1.92.0 nothing
// about that turn was written down, so coming back meant a spinner that never
// resolved and an answer that was gone for good.
//
// So the loop now writes a checkpoint to localStorage as it goes, and can be
// handed one back to continue from. The checkpoint is per user and per surface,
// so Jake's phone and the office iPad do not fight over one key.
//
// THE INVARIANT THAT MATTERS: a resume must never re-run a tool that already
// ran. Lisa's write tools mint document numbers, record payments and book
// calendar jobs. Replaying one would double-charge a customer or duplicate an
// invoice. That is why the checkpoint tracks progress *inside* a step
// (`phase`, `toolIdx`, `results`) and not just which step we were on: if the
// suspend lands between tool three and tool four, the resume picks up at tool
// four. Re-calling the model is safe and idempotent; re-calling a tool is not.

const KEY_PREFIX = 'higrade_agent_inflight';
const STATE_VERSION = 1;

// A checkpoint older than this is not worth resuming. The conversation has
// moved on, the app's data has been reloaded, and the model's view of "today"
// in the context block may be a day stale. Discard and let Jake re-ask.
const MAX_AGE_MS = 30 * 60 * 1000;   // 30 minutes

// localStorage is a ~5MB bucket shared with the chat history cache, the draft
// chat and everything else the app keeps. Screenshots are data URLs and a
// single one can be several hundred KB, so a turn with four photos replayed
// across six messages can be larger than the whole quota. Budget well under
// it and shed images rather than lose the turn.
const SIZE_BUDGET = 1_500_000;       // ~1.5MB of serialized JSON

export function newTurnId() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch {}
  return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function keyFor(userId, surface) {
  return `${KEY_PREFIX}:${surface || 'agent'}:${userId || 'anon'}`;
}

// ─── Image shedding ──────────────────────────────────────────────────────────
// Drop image blocks so an oversized turn still fits. Replayed history photos
// go first: they are context for a follow-up question, and the model has
// already reasoned over them in its own assistant turns, which we keep. The
// current message's photos go only if that was not enough.
//
// A content array that loses its last block entirely would be invalid to the
// API, so a stripped image is replaced with a text note rather than removed.
// The note is also honest with the model about why it cannot see the picture
// any more.
const DROPPED_NOTE = '[screenshot not available after the app was reopened]';

function stripImages(messages, { keepLastUserPhotos }) {
  const lastUserIdx = keepLastUserPhotos
    ? messages.map(m => m.role).lastIndexOf('user')
    : -1;
  return messages.map((msg, i) => {
    if (i === lastUserIdx) return msg;
    if (!Array.isArray(msg.content)) return msg;
    let touched = false;
    const content = msg.content.map(block => {
      if (block?.type !== 'image') return block;
      touched = true;
      return { type: 'text', text: DROPPED_NOTE };
    });
    return touched ? { ...msg, content } : msg;
  });
}

function serializeWithinBudget(state) {
  let json = JSON.stringify(state);
  if (json.length <= SIZE_BUDGET) return json;

  // Stage 1: shed replayed history photos, keep the current message's.
  let shed = { ...state, working: stripImages(state.working, { keepLastUserPhotos: true }), photosShed: 'history' };
  json = JSON.stringify(shed);
  if (json.length <= SIZE_BUDGET) return json;

  // Stage 2: shed every image.
  shed = { ...state, working: stripImages(state.working, { keepLastUserPhotos: false }), photosShed: 'all' };
  json = JSON.stringify(shed);
  if (json.length <= SIZE_BUDGET) return json;

  // Still too big: tool results, not images. Nothing safe left to drop — a
  // truncated working array would hand the model an invalid conversation.
  return null;
}

// ─── Read / write ────────────────────────────────────────────────────────────

/**
 * Write the checkpoint. Called often (after every model call and after every
 * single tool), so it must stay cheap and must never throw into the loop.
 *
 * @returns {boolean} true if the checkpoint is now on disk
 */
export function saveCheckpoint(userId, surface, state) {
  try {
    const payload = { ...state, v: STATE_VERSION, userId, surface: surface || 'agent', savedAt: Date.now() };
    const json = serializeWithinBudget(payload);
    if (!json) {
      // Cannot persist this turn. Clear any older checkpoint so a resume does
      // not pick up a stale one and answer the wrong question.
      clearCheckpoint(userId, surface);
      return false;
    }
    localStorage.setItem(keyFor(userId, surface), json);
    return true;
  } catch (e) {
    // Quota exceeded, private mode, storage disabled. The turn still runs; it
    // just cannot be recovered if the app is suspended.
    try { clearCheckpoint(userId, surface); } catch {}
    return false;
  }
}

/**
 * Read a resumable checkpoint, or null. Discards anything stale, from another
 * user, or written by a different version of this format.
 */
export function loadCheckpoint(userId, surface) {
  try {
    const raw = localStorage.getItem(keyFor(userId, surface));
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (!state || state.v !== STATE_VERSION) { clearCheckpoint(userId, surface); return null; }
    if (state.userId !== userId) { clearCheckpoint(userId, surface); return null; }
    if (!Array.isArray(state.working) || !state.working.length) { clearCheckpoint(userId, surface); return null; }
    if (Date.now() - (state.savedAt || 0) > MAX_AGE_MS) { clearCheckpoint(userId, surface); return null; }
    if (state.done) { clearCheckpoint(userId, surface); return null; }
    return state;
  } catch {
    try { clearCheckpoint(userId, surface); } catch {}
    return null;
  }
}

export function clearCheckpoint(userId, surface) {
  try { localStorage.removeItem(keyFor(userId, surface)); } catch {}
}

/**
 * One plain sentence naming what is still outstanding, for the chat bubble
 * that appears when a turn could not be picked back up automatically. Jake
 * reads this on a phone, so it stays short and says which question it was.
 */
export function describeCheckpoint(state) {
  if (!state) return '';
  const asked = (state.text || '').trim();
  const short = asked.length > 60 ? asked.slice(0, 57) + '...' : asked;
  const where = state.phase === 'tools' ? 'part-way through the work' : 'still waiting on an answer';
  return short ? `Unfinished: "${short}" (${where}).` : `An unfinished task (${where}).`;
}
