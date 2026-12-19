# HI Grade Invoicing — Handoff for Claude Code

Read this file first. It captures everything an AI agent needs to safely continue work on this repo.

## Owner
- **Jacob "Jake" Petersen** — jacobmip@gmail.com
- HI Grade Plumbing LLC, Honolulu HI · GET tax 4.712% (0.5% for GE half tax clients) · GE license GE-187-330-7136-01
- Mac mini + Windows keyboard + Safari; iPhone for live testing
- Jake's auth UUID: `0a3bcefd-6faf-4bae-b43b-cd4492dd9938`
- Test journeyman UUID: `fbf88c7c-ae9c-4601-af22-d0959d59a040` (test@higradeplumbing.com)

## Hard rules — do not break
1. **Always commit and push after a working set of changes.** Jake reviews on his phone immediately.
2. **Never touch the pre-push backup hook.** It exists to protect data.
3. **Never create a pre-commit hook.**
4. Git identity: `user.email "jacobmip@gmail.com"`, `user.name "Jacob Petersen"`.
5. Use a commit message file (`/tmp/commitmsg.txt` + `git commit -F`), not inline `-m` for multi-line messages.
6. **SQL migrations: apply them yourself with `AI-OS/scripts/apply-migration.py`.** It drives the
   Supabase Management API, which is the only one of the three doors to this database that runs
   DDL. Jake does not paste SQL by hand. Working since 2026-10-20.
   - **Dry-run first.** Copy the file with its final `commit;` changed to `rollback;` and apply
     that. It compiles every statement against the real database and leaves nothing behind.
   - **Then verify by exercising the mechanism, not by reading your own migration back.** For an
     RLS change that means assuming the affected user's identity inside a rolled-back
     transaction: `set local role authenticated; set local request.jwt.claims =
     '{"sub":"<uuid>","role":"authenticated"}';` and attempting both what should work and what
     should be refused.
   - **An RLS-filtered UPDATE or DELETE affects zero rows instead of erroring.** A write the
     policy's USING clause excludes looks like a success to the caller. A WITH CHECK violation
     does raise. Plan for the silent case — it is how duplicate rows and phantom saves happen.
   - **Exception: Claude Code cloud sessions started from Jake's phone (claude.ai/code) have no
     Supabase credentials.** The rule above still holds everywhere else: Claude Code on the Mac
     mini and the Hermes Agent CLI both reach Supabase. In a phone cloud session, write and test
     the migration file, push it, then give Jake a **ready-to-paste prompt for his Hermes Agent**
     that names the file, says to dry-run, apply and verify it per this rule, and says what result
     to report back. Do not ask him to paste SQL into the editor. The in-app AI reaches the
     database only through the app's own RLS-scoped tools, never DDL.
   - If Jake ever does need to run one by hand: **one query per code block**, because he copies a
     whole box at a time, always include https://supabase.com/dashboard/project/cwhgcxxszyvevjpbnnkc/sql/new,
     and remember the editor only returns the result of the **last** statement in a batch.
7. **Never use the words "scrape" / "scraping" / "crawl" / "crawling".** Use "extract" / "fetch" / "read".
8. **No emoji in chat or code output.** (The ⚠️ in the AI chat fallback is the only intentional one.)
9. Jake works mostly from his phone — keep replies short, no long diagnostic detours.
10. **Verify Jake is logged into the right account before destructive RLS / chat-history work.** Past bug: chat history got moved to the wrong account because we didn't check first.
11. **Before committing any changes to `src/App.jsx`, first copy it to `src/App.jsx.bak` and commit that backup as a separate commit with message "Backup App.jsx before [description of change]".** Push the backup commit before making any code changes. This gives Jake a one-command restore point: `cp src/App.jsx.bak src/App.jsx`.
12. **Push directly to `main` — no feature branches, no PRs, no merge step.** Vercel auto-deploys from `main`, and Jake prefers commits to land live without an extra merge. Only work on a separate branch if Jake explicitly asks in that session. (If a session is launched pinned to a development branch, that pin overrides this for that session, but it is not the default Jake wants.)
13. **Before every `git push origin main`, update `src/version.js` and `CHANGELOG.md`.**
    - Bump the version: patch (+0.0.1) for bug fixes / small changes, minor (+0.1.0) for new features, major (+1.0.0) for big architectural changes. Also update `APP_BUILD_DATE` to today's date (YYYY-MM-DD).
    - Prepend a new `## vX.Y.Z — YYYY-MM-DD` section to `CHANGELOG.md` describing every change in that push.
    - Commit both files in the same commit as the code change (not a separate commit).
    - **macOS sed syntax (this machine is macOS — GNU sed flags do not work):** `sed -i '' 's/old/new/' file`. Never use `sed -i 's/...' file` without the `''` — it fails silently and leaves the version unbumped, which is the cause of every split-commit CI failure. If sed fails for any reason, edit `src/version.js` directly with a Write tool instead.
    - **This is enforced by CI** (`.github/workflows/release-check.yml`): a push
      to `main` that touches `src/`, `api/` or `supabase/migrations/` without
      bumping `src/version.js` fails the check, as does a version with no
      matching `CHANGELOG.md` section. It does not block the deploy — Vercel
      builds the same push regardless — so a red check means go back and add
      the entry, never that the business is down. `src/App.jsx.bak` is exempt,
      since rule 11 pushes it on its own.
    - The check exists because this rule was missed for fifteen commits between
      2026-09-02 and 2026-09-07 — the server-side OAuth rewrite, migrations 045
      to 051 and the SMS compliance work all shipped while the app reported
      1.10.1. Rule 14 was followed across those same commits, so the sessions
      had read this file. The difference is that rule 14 binds to the work
      ("not finished until") while rule 13 was a ritual at the end of a
      session, and the ritual is what got dropped. A git hook would not have
      helped: every Claude Code web session starts from a fresh clone, so
      `.git/hooks` is empty where most of the work happens.
    - **Also update the `// vX.Y.Z` comment on line 1 of `public/sw.js` to the new version.** The service worker only reinstalls when its bytes change, and its `activate` handler clears all caches; without the stamp, Android/Chrome keeps serving old cached assets.
14. **Update the docs in the same commit as the change.** `CLAUDE.md` is the
    single source of truth for the schema, migrations, document numbering, the
    invariants and the sharp edges; `HANDOFF.md` covers architecture patterns,
    the writers outside the app, and service/native setup. Nothing is documented
    in both — a fact in two places drifts into two different facts.
    A change to any of the following is not finished until the doc is updated
    alongside it: the database schema, a new migration, how documents are
    numbered or identified, an invariant or trigger, a new API endpoint or
    source file, or an AI model id. This rule exists because CLAUDE.md described
    the schema as of migration 018 for two months while the database went to
    041 — `version.js` and `CHANGELOG.md` stayed current the whole time because
    rule 13 forced them, and nothing forced this.
    - **It binds every writer, not just Claude Code.** Jake's Hermes agent works on
      this repo and this database too, and it reads `AI-OS/.hermes.md`, not this file.
      On 2026-10-28/29 it shipped migrations 101-105 and new source files while
      updating only `AI-OS/STATUS.md`. The two docs have different jobs: **this file
      is how the app works** (schema, migrations and whether each is applied, files,
      routes, invariants, model ids); **`AI-OS/STATUS.md` is where things stand**
      (open items, what waits on Jake). A change that touches both updates both.
    - **Enforced by CI since 2026-10-29** (`docs-updated` job in
      `.github/workflows/release-check.yml`): a push that adds a migration this file
      does not name as `**NNN**`, or a `src/` or `api/` file this file does not name,
      goes red. Like rule 13's check it never blocks the deploy. It cannot see a
      database change made without a migration file, so those still rely on the
      reminder in `AI-OS/scripts/apply-migration.py` and on the rule itself.
15. **Run `tests/lisa/run.sh` before pushing anything that changes what Lisa says.**
    That is `api/_lib/lisa-*`, `sms-agent.js`, `yelp-agent.js`, `client-history.js`,
    `estimate-agent.js`, `sms-reply-capture.js` and the texts in `vapi-call-ended.js`.
    It replays real conversations she got wrong through the real `draftReply`
    (sends nothing) and exits 1 on any failure; do not push red. Every new Lisa
    mistake with a customer becomes a case in `tests/lisa/cases.mjs` in the same
    commit as its fix. Jake, 2026-11-14: "You need to test it better and avoid
    things like this from ever happening."
    Phone Lisa (v1.82.2): her Vapi prompt is GENERATED from `lisa-soul.js` by
    `scripts/phone-prompt.mjs`; never edit it in the Vapi dashboard. After any
    change to `lisa-soul.js`, `service-fees.js` or `scripts/phone-prompt.mjs`, run
    `tests/lisa/run.sh --all`, then `node scripts/vapi-sync.mjs` (needs
    `/Users/jake/AIOS/.env`), or the phone drifts from text and Yelp again.
    Outbound Lisa (v1.85.11, assistant ebd3867d) is the same build with
    `buildPrompt({ outbound: true })`: only the start of the call differs (why we
    called from `{{purpose}}`/`{{context}}`, someone else answering, voicemail,
    do-not-call). vapi-sync patches both and gives outbound inbound's tool list.
    Phone mistakes become cases in `tests/lisa/phone.mjs` (checks there must catch
    what she said, not a negated phrase: see v1.82.4).
    Phone stays on gpt-4.1 (v1.82.3): Vapi offers Claude only up to Haiku 5.5,
    which scored 3/6 in `--model=claude-haiku-5-5`; switch only after a test call.
    The grader may reason before its JSON; tests take the last {"pass": ...} object
    in its text (v1.82.6), so "grader unreadable" means no verdict at all.

## Stack
- **Frontend**: Vite + React. `src/App.jsx` is ~10,300 lines and intentionally monolithic; a few later features live in their own files (see Source layout).
- **DB**: Supabase Postgres, project ref `cwhgcxxszyvevjpbnnkc`.
- **Auth**: Supabase Auth, email + password. Multi-user: `profiles.role` is `admin` or `plumber`.
- **Native**: Capacitor shells for iOS and Android (`ios/`, `android/`) — see `NATIVE.md` and `DEV.md`.
- **Telephony**: Vapi (AI receptionist, "Lisa") + Twilio SMS. Outbound SMS is gated off pending A2P 10DLC.
- **Hosting**: Vercel, project `jacobmips-projects/higrade-invoicing`. Auto-deploys on push to `main`.
- **Live**: https://higrade-invoicing.vercel.app
- **Test harness**: https://higrade-invoicing.vercel.app/estimator-test.html
- **Repo**: https://github.com/jacobmip/higrade-invoicing.git
- **Supabase SQL editor**: https://supabase.com/dashboard/project/cwhgcxxszyvevjpbnnkc/sql/new
- **Supabase Auth Users**: https://supabase.com/dashboard/project/cwhgcxxszyvevjpbnnkc/auth/users

## Source layout
```
src/
  App.jsx            — routing, all modals, AI chat, invoice form, client list (~10,300 lines); `ClientEditFields` has optional First name / Last name / Company fields (v1.48.0)
  App.jsx.bak        — restore point, see hard rule 11
  db.js              — all Supabase reads/writes (~990 lines); v1.89.0: loadAll() filters invoices to last 365 days + open/unpaid, cuts startup from ~950 to ~400 rows
  printablePdf.js    — jsPDF invoice/estimate generator
  JobPhotos.jsx      — per-job photo gallery
  OnMyWay.jsx        — "on my way" customer notification; also logs a GPS ping (migration 131, `db.logOnMyWayPing()`) under the tech's own session whenever a fix is captured
  navApp.js          — per-user Navigate app (Phone default / Apple / Google / Waze): `mapsUrl()` used by both Navigate buttons (JobActions, OnMyWay), `setNavApp()` saves to the user's own auth `user_metadata.nav_app` (no table, no migration), cached in localStorage `higrade_nav_app` and cleared on sign-out. Settings card "Navigation App" shown to every tier (v1.51.0). Test: `test/e2e/nav-app.mjs`
  JobActions.jsx    — Call / On My Way / Navigate row (Preview tab) and the clock in/out button, both for non-admin users in the standard form. Its "On My Way" is the plain `sms:` composer (no Twilio), unlike OnMyWay.jsx; since migration 131 it also fires a best-effort GPS fix straight into `on_my_way_pings`, never delaying the composer
  Communications.jsx — client profile Communications tab: texts + calls timeline (admin), plays audio via /api/call-recording
  CallRecordings.jsx — Lisa's call recordings: list + player on the estimate (admin), and the `/?call=<id>` modal the Call record email opens
  CallsTab.jsx       — admin-only Calls tab (More sheet): all `vapi_calls` rows, linked or not, read via PostgREST; list of direction / name / summary / time / duration with Client and Document chips, detail sheet with full summary, transcript and a recording player (v1.45.0)
  LocationLog.jsx    — admin-only Location tab (More sheet, migration 131): every `on_my_way_pings` row, newest first — tech name, timestamp (Hawaii time), a Document chip and a "View on Map" link (`google.com/maps?q=lat,lng`). A one-shot GPS stamp per "On My Way" press, not live tracking (that's TeamMap.jsx / ActivityBits.jsx)
  Takeoffs.jsx       — admin-only Takeoffs tab (More sheet, v1.93.0, migration 133): plans, photos or scope notes in; the job as the reader wrote it (every count and run editable); the priced result (flags, questions, estimate lines, parts by phase with Ferguson numbers, Copy order list). The reader runs once on the server (`/api/takeoff`); every edit after that reprices in the browser with `runTakeoff()`, no model call. Autosaves to `takeoffs`. Create estimate goes through `handleGlobalAIAction` `create_estimate` (`createdVia: 'app_takeoff'`) and opens the returned document object (`onOpenDoc`), not `openInvoiceById`, whose `data.invoices` predates the new document. Hours, costs and markup show on this screen only. Test: `test/e2e/takeoffs.mjs`
  TeamMap.jsx        — admin Team Map card in Reports: Leaflet (CDN) map of clocked-in techs, reads `db.loadTeamPositions()` (v1.35.0)
  lisaActions.js     — `sendLisaText()` / `queueLisaCall()` / `approveLisaCall()`: the AI chat's send_sms, place_call, and approve_call, shared by the per-invoice chat (App.jsx `handleGlobalAIAction`) and the global agent (`aiAgent.js`); text and call queue use `/api/sms-inbound`, approve uses `/api/approve-call` (v1.38.0, approve_call added v1.43.1)
  reviewRequest.js   — orphaned since v1.41.1: nothing imports it (the Google review text was removed from App.jsx because it caused a constant page refresh)
  Messages.jsx       — Messages tab, plus `ClientThread` reused in the client profile and the estimate/invoice Messages tab (admin only). A bell tap passes `focus` (`clientId`/`phone` for texts, `leadId` for Yelp, v1.78.4) and the tab opens that thread on the right channel
  PriceBook.jsx      — price book picker; portaled to `document.body`, sized to `visualViewport` and a fixed height on phones, so it opens on screen from a scrolled invoice, stays above the keyboard and keeps its top in place with few results (v1.57.4-5)
  AddressAutocomplete.jsx — street input with Google Places suggestions (v1.37.0); calls `/api/geocode?mode=autocomplete`, then `/api/geocode?address=` for city/state/zip
  TimeClockTab.jsx   — Time Clock tab: start/stop a shift with the raw GPS fix, job picker, the week's entries. Pay numbers are computed by the migration 072 trigger, never here; a bad GPS fix never blocks a clock event
  ActivityBits.jsx   — GPS activity display (migration 097): the tech's own `ActivityBadge` and the admin's live `ActivityBoard`
  HoursTracker.jsx   — admin Hours card in Reports: all workers' time_entries by week or range, admin edit of start/end (v1.28.8)
  ApproveCallPage.jsx — public `/approve-call?token=` page: Jake approves or cancels one queued outbound call from a link; talks only to `/api/approve-call` (v1.43.0)
  WelcomePage.jsx    — `/welcome` invite onboarding (public route) and the Pending-setup screen (migrations 082-083)
  docLinks.js        — a job's estimate and invoice kept together (v1.52.0): `linkedDocIds()` (conversion link either way, down-payment invoice, or same number >= 1000) for shared photo/history READS; `syncPartner()` (conversion link only, pair made on/after `SYNC_SINCE`) whose internal notes `syncLinkedDoc()` in App.jsx copies after every `autoSaveInvoice`. Since v1.53.0 the invoice never rewrites the estimate's items, customer notes, tax or discount. **Since v1.64.1 estimate line changes go one way onto the invoice:** `syncLinkedDoc(saved, prev)` takes the estimate's copy before the save, and `applyItemDiff()` applies only what changed (added lines go in before the change order lines; an edit replaces the matching non-change-order line; a removal deletes it; a line the invoice already changed is skipped). `itemSyncTarget()` is any conversion link, whatever `SYNC_SINCE` says. Paths: `autoSaveInvoice` and `handleGlobalAIAction` `add_items` / `update_item` / `remove_item`. A paid invoice that gains work goes to `partial`. Test: `test/e2e/link-sync.mjs`
  ChangeOrders.jsx   — change orders (migration 111, v1.53.0): `ChangeOrdersCard` on an invoice, rendered at the bottom of the Line Items section and hidden (not unmounted) during change-order mode (admin; write lines, email and/or text the link via `/api/sms-inbound` op `send_change_order`, status list; pushes lines approved after the screen loaded into the open form; reloads on the `higrade:change-orders` window event). Shared `saveChangeOrder()` / `sendChangeOrderTo()` / `listChangeOrders()` are used by the card and by the invoice AI chat, whose `create_change_order` / `update_change_order` / `send_change_order` actions run through `runChangeOrderAction()` (prompt text: `changeOrdersPromptBlock()`, v1.54.0). Photos: `uploadChangeOrderPhoto()`, the editor's Add photos / From job photos (`JobPhotoPicker`), and photos attached to an AI chat message go on the change order it creates or names (v1.55.0) and `ChangeOrderPage`, the public `/co/<token>` page (sign to approve, or decline). **Since v1.57.0 lines are built inside the invoice**: the card's `onBuild(row|null)` turns on change-order mode in `InvoiceForm` (`coMode`), where the Line Items section shows the change order's lines and the invoice's own +, Price Book, `ItemModal`, `LineItemRow` and AI chat (`handleAddFromAI`, `handleLocalAIAction` update/remove, prompt gets `currentInvoice.coModeSeq`) all act on them; the row is saved as a draft on a debounce through one serial chain (`coSaveNow`, `coRowRef`) so one change order never becomes two; Review & send is `ChangeOrderSendSheet` in `SendDraftCard.jsx`. The old line editor only opens approved/declined change orders read-only. `ChangeOrderPhotos` is the shared photo strip. **Since v1.58.0 a converted estimate shows the same card** (`onEstimate`, keyed on `coInvoiceId` in `InvoiceForm` = `jobInvoiceId()`), change-order mode works there too, and its Preview/PDF/customer link list approved change orders under the frozen lines (`ChangeOrderAddenda`, `changeOrderJobTotals()`). Test: `test/e2e/estimate-co.mjs`; `mergeChangeOrderLines()` / `CO_MARK_RE` keep approved lines through a stale save. Tests: `test/e2e/change-order.mjs`, `test/change-order.test.mjs`
  SendDraftCard.jsx  — also `ChangeOrderSendSheet` (v1.57.0: lines summary, photos, note, then this draft). The draft shown in both AI chats before anything goes to a customer (v1.56.0): a text (editable phone and message) or a change order (the exact email, rendered, and text from `preview_change_order`, with Email/Text choices). Sends only on Send; Cancel sends nothing; status and result are stored on the chat message
  billTo.js          — bill-to / job-site address resolution
  competencies.js    — apprentice skill catalog + graduation math (migration 054)
  geTax.js           — GE license number, 0.5% GE half tax rate, isGeHalfTax() (migration 059)
  paymentMethods.js  — the eight payment method spellings, canonicalMethod(), one colour/glyph table (migration 061)
  backup.js          — manual backup export + restore
  aiAgent.js         — app-wide AI chat agent: tool loop + every tool executor. **Resumable since v1.94.0:** the loop checkpoints itself through `agentResume.js` and takes a `resume` checkpoint to continue one. `callModel` has an AbortController and a 3-minute timeout (there was none before, so a fetch orphaned by iOS suspending the WebView never settled and the chat span forever); a dropped connection throws with `.resumable = true`, which is what App.jsx keys its auto-resume off. Also `notifyTurnFinished()` -> `/api/ai-notify`. `getMessages()` labels each line through `sentBy()` in `src/messageAttribution.js` (v1.95.1; the label was inverted before that). **One calendar since v1.96.2:** `dayCalendar(date, token)` asks `/api/availability` with Jake's own session, the same check text, Yelp and phone Lisa book against; `get_schedule` returns it as a `calendar` row per day (today onward, 31 days a call, six requests at a time), and `schedule_job` books nothing over a busy block unless `book_over_busy` is set. Tests: `test/agent-resume.test.mjs`, `test/agent-calendar.test.mjs`
  messageAttribution.js — who sent an outbound text, Jake or Lisa (v1.95.1). **The rule is the opposite of what it looks like**, and was coded backwards until v1.95.1: Lisa read her own automatic replies as Jake's and told him "I saw your reply to him in the thread" about a text she had sent herself 22 seconds earlier. A Twilio message SID (`SM`/`MM` + 32 hex) on an outbound row means **JAKE**, because only the human-triggered paths capture the Twilio send: `sms-inbound.js` admin branch, `on-my-way.js`, `_lib/change-order.js`, `_lib/receipt.js`. Null, or a Vapi call id, means **LISA**: `_lib/sms-agent.js` `logOutbound`, `_lib/sms-reply-capture.js`, `schedule-request.js` (null) and `vapi-call-ended.js` (Vapi uuid). **The rule depends on Lisa's paths not recording a SID** — "fixing" `logOutbound` to store one destroys the only signal and silently inverts attribution again, so `test/message-attribution.test.mjs` reads those source files and fails loudly if it changes. The durable fix is a `sent_by` column; until then, this. Test: `test/message-attribution.test.mjs`
  agentResume.js     — one in-flight agent turn, checkpointed to localStorage so an iOS suspend (phone locked, app switched) does not lose it (v1.94.0). Keyed per user and per surface; discarded after 30 minutes, on a user mismatch or on a format change. **The checkpoint tracks progress inside a step (`phase`, `toolIdx`, `results`), not just which step:** a resume must never re-run a tool that already ran, because Lisa's write tools record payments and mint document numbers. Re-sending the conversation to the model has no side effects; replaying `record_payment` charges a customer twice. Sheds replayed screenshots, then all screenshots, to stay inside a 1.5MB budget rather than blow the localStorage quota it shares with the chat history cache. Test: `test/agent-resume.test.mjs`
  contacts.js        — phone contact import (iOS)
  googleCalendar.js  — gcal sync helpers
  apiBase.js         — API base URL helper (rewrites /api for native builds)
  supabase.js        — Supabase client init
  version.js         — APP_VERSION + APP_BUILD_DATE, see hard rule 13
  main.jsx           — entry
api/                 — Vercel functions. **Hard limit: 12 nodejs routes — see below.**
  ai.js                    — per-invoice AI chat; `mode: 'agent'` relays one turn of the global chat agent. **No auth and `Access-Control-Allow-Origin: *`** — it is an open relay to Anthropic on Jake's API key. Pre-existing; flagged 2026-12-07, not yet fixed
  ai-notify.js             — **edge route (not counted against the 12)**, v1.94.0: pushes "Lisa finished" to Jake's phone when a chat turn lands while the app is backgrounded. The loop runs in the browser, so nothing server-side knows a turn ended and there is nothing to poll; the client calls this itself. **Requires a valid Supabase user token, verified against GoTrue on every call** (unlike `ai.js` next door) — an unauthenticated push endpoint is a way to put arbitrary text on the owner's lock screen. The title is fixed server-side; only a 180-char preview of Lisa's own reply is taken from the request. Sends through `_lib/telegram.js` since v1.95.0 (it called the dead `_lib/push-edge.js` in v1.94.0 and delivered nothing). Title and preview go out as **one** message, not two
  ai-estimator.js          — structured estimate generation, AND the client extractor via `{ task: 'extract_client' }`, AND the lead ballpark via `{ task: 'lead_estimate', invoice_id }` (webhook-secret Bearer; answers 202 and works under `waitUntil`, v1.39.0); web-form leads call it from `schedule-request.js`, and `sms-inbound.js` has `op: 'propose_estimate'` (v1.39.1)
  extract-receipt.js       — receipt OCR to expense
  paypal-create-order.js / paypal-capture-order.js / paypal-webhook.js
                           — the PayPal rail. Being retired in favour of Stripe; handled 16 payments ($11,246) in the 12 months to 2026-11-15, 5% of revenue. Its estimate down-payment path (auto-convert on deposit) has NEVER fired in production: zero rows
  stripe-create-session.js — **edge route (not counted against the 12)**: POST `{token}` re-derives the balance plus any late fee server-side and opens a Stripe Checkout session for card + ACH, returning `{url}` for the browser to redirect to. Falls back to card-only if ACH is not yet active on the Stripe account. Adds no surcharge (v1.84.0). Invoices only; returns `estimates_not_supported` for an estimate
  stripe-webhook.js        — **edge route (not counted against the 12)**: the only thing that records Stripe money. Verifies `Stripe-Signature` against the Web Crypto API (t + v1 HMAC-SHA256 over `t.rawBody`, 300s replay window, non-v1 schemes ignored, constant-time compare). **Records on `payment_intent.succeeded` only, never on `checkout.session.completed`**, because an ACH debit can clear checkout and fail days later, so the ledger must not show paid before funds move; checkout and failure events only notify. Deduped on `stripe_payment_intent_id` (migration 128) plus a pre-check. Needs `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`
  send-email.js / send-estimate.js / submit-signature.js / track-open.js
  public-invoice.js        — service-role read for /v/<token>; since v1.58.0 also returns `dates` (sent, signed, job started/completed) and, for an estimate, the job's approved change orders (`changeOrders`, `coJobId`). Test: `test/public-estimate.test.mjs`
  register-device.js       — APNs token upsert. **Writes to a table that does not exist** (see the push warning below), so every call has failed silently since it was written
  call-recording.js        — edge route: GET ?id=<call id> streams a recording to an admin (logic in _lib/call-recording.js). Edge, so not counted against the 12
  vapi-call-ended.js       — Vapi end-of-call webhook + call record email; an inbound caller with a booked visit (`matchClient` + `upcomingVisits`) gets no lead capture, kickoff or drip, the call links to that job (v1.81.3); any caller already on file gets no kickoff or drip (v1.81.7); also `GET ?recording=<callId>` (admin session) for a call's recording link **A caller who said no on the call gets nothing automatic (v1.96.3)**: `callSaidNo()` (`_lib/said-no.js`) is read once per report; follow-up texts still queued for that number are stopped (`stopDrip(to, 'customer_declined')` in `_lib/sms.js`), an outbound call starts no drip even when it looks like a voicemail, and an inbound one gets no kickoff text and no drip. The call is still recorded and mailed and an inbound one still files its lead. Test: `test/call-said-no.test.mjs` (the handler end to end, fetch stubbed). **A callback owed after the call is acted on (v1.96.4)**: right after the call is recorded, `fileCallback()` (`_lib/callback-queue.js`) runs unless the caller said no. A callback Lisa will make herself returns `callback.scheduled`, and an outbound call then starts no drip (`skipped: 'callback scheduled: no follow-up texts'`); anything else is one Telegram to Jake and the rest of the handler is unchanged. `callQueueRow()` now also selects `id, phone, invoice_id, queued_by, approval`. Test: `test/callback.test.mjs`.
  approve-call.js          — edge route (not counted against the 12): GET `?token=` returns one call_queue row's details and state, POST `{token, approval}` writes `call_queue.approval` (the column the Telegram APPROVE reply writes). Token-only, no session. Answers only a row that is `queued` with `approval_asked_at` set, and only once: a repeat or conflicting answer returns the stored decision (v1.43.0). The admin-session path (the app chat's place_call) dials at once only when `outbound_calls_enabled` is true, it is inside `outbound_call_hours` (default 8-19 HST) and the row's `scheduled_for` has come; otherwise it stores `approval = approved` and the (next open) `scheduled_for`, and AI-OS `outbound_call.py` dials it (v1.91.0; before that it dialed Jay at 11 PM)
  takeoff.js               — **edge route (not counted against the 12)**, admin session only (v1.93.0). `op: 'costs'` returns Jake's last Ferguson cost for every catalog part (`ferguson_order_history`, service role, newest first) plus the `pricebook_*` settings. `op: 'read'` `{ notes, files: [{path,name}], images: [{path}], current? }` signs 15-minute links to objects in the private `takeoff-plans` bucket and has the model fetch them itself, so a plan set never passes through the request body; heartbeat stream like `/api/ai`. Logic in `_lib/takeoff-agent.js`
  availability.js          — edge route: Jake's busy blocks and free 90+ minute windows for one Hawaii day (invoices' `gcal_date` and `visits` plus the business calendar and every calendar in `google_credentials.read_calendar_ids`, i.e. Jake's personal and Work calendars; v1.75.0 to v1.91.2 read the business calendar only. `PERSONAL_CALENDARS_BLOCK` turns the personal ones off again once a service tech runs calls alone. Personal events reach Lisa as "Busy"; all-day, Free and declined events never block). Returns `suggested_free_slots` (regular hours, done by 5 PM) and `after_hours_free_slots` (weekdays, 3:30 to 8:30 PM) since v1.92.0. Called by Lisa's `checkAvailability` Vapi tool before she books; authenticated by the webhook secret, or by a signed-in admin's session for the app's own readers (Polish with AI in `Messages.jsx`, and since v1.96.2 the chat agent's `get_schedule` and `schedule_job` in `src/aiAgent.js`); fails closed with 502. Self-contained because `_lib/gcal.js` imports `node:crypto`
  sms-inbound.js           — Twilio inbound SMS webhook; also the Messages tab reply box (POST with an admin Bearer token and no Twilio signature sends and logs one text). The same admin POST with `op: 'place_call'` files a `call_queue` row for the AI chat's `place_call` (never dials; the AI-OS runner still needs the Telegram APPROVE) and sends a Telegram heads-up via `telegramNotify()` (v1.38.0). The send op (not `place_call`) also accepts `Authorization: Bearer <webhook secret>` for Lani on Telegram, and an optional `invoice_id` writes an `sms_sent` version snapshot server-side (v1.38.3). `op: 'ivr_checkin'` (admin session only) dials the commercial contractor's check-in robot line at once through `_lib/ivr-checkin.js` (v1.82.0)
  gcal.js                  — Google Calendar: server-side OAuth, callback, read/write, and attendee ops (`attendee`, `tech_email`) that invite the commission apprentice to a job's event (v1.27.5). Two ops take the webhook secret instead of a session: `delete` (migration 099) and `sync_visits` (v1.96.0, migration 134's trigger; runs `_lib/visit-sync.js`)
  eta.js / geocode.js      — travel time + address lookup; geocode.js also serves Places suggestions via `?mode=autocomplete&input=&sessiontoken=` (edge)
  on-my-way.js             — edge route: On My Way button. Reads the caller's GPS, gets an ETA (Google if a key exists, else OSRM), texts the client via Twilio, logs to client_messages. Gated by settings.sms_outbound_enabled; the invoice read runs under the caller's JWT so RLS decides access
  **APNs HAS NEVER WORKED, AND TELEGRAM REPLACED IT IN v1.95.0.** Verified
  2026-12-08. The live transport is now `_lib/telegram.js`; every APNs path below
  is dead code, kept only as groundwork if Apple push is ever finished. All four
  of these would have to be done first, and the fourth costs money:
    1. `public.device_tokens` does not exist. Migration 011 creates it but was
       never applied; 015 shipped `notifications` alone on purpose.
    2. No APNs credentials anywhere (`APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_KEY_P*`).
    3. The Xcode project requests no push entitlement: no `.entitlements` file and
       no `CODE_SIGN_ENTITLEMENTS`, so `registerForRemoteNotifications` cannot
       succeed even on a device build.
    4. APNs needs the paid Apple Developer Program. A free Personal Team cannot
       create a push-enabled App ID. Jake is not enrolled as of 2026-12-08.
  Jake opens the app from the **home-screen PWA**, not the native build, so a
  device push would not have reached him even if all four were done.
  `PUSH_SETUP.md` has said this was unfinished since July; CLAUDE.md did not
  carry the warning, and v1.94.0's `ai-notify.js` was built on the assumption
  that it worked. **Do not add a new APNs caller. Use `_lib/telegram.js`.**

  _lib/telegram.js         — **the one place that reaches Jake (v1.95.0).** The live
                             notification transport, replacing APNs. Free, needs no Apple
                             enrolment, not tied to one device or app install, so it works
                             from the PWA, the desktop browser and any route. No node
                             builtins on purpose so edge routes can import it. Credentials:
                             `TELEGRAM_TOKEN`/`TELEGRAM_CHAT_ID` env first, then
                             `settings.telegram_bot_token`/`settings.telegram_chat_id`
                             (populated and verified 2026-12-08), then the chat-id fallback
                             already hardcoded in three other files. **Checks the response
                             body for `ok === true`, never just the status** — Telegram
                             answers a bad token or wrong chat id with `{"ok":false}`, and a
                             200 can carry it too; `AI-OS/scripts/notify.sh` carries the same
                             warning because curl's exit code called those failures success.
                             Truncates at 4096 chars (Telegram rejects a longer message
                             outright rather than trimming it) and never logs the send URL,
                             which contains the bot token. Never throws. Mirror of
                             `AI-OS/scripts/notify.sh` on the Mac side.
                             Test: `test/telegram.test.mjs`
  **Three older copies of this still exist** in `stripe-webhook.js`,
  `_lib/convert-estimate.js` and `_lib/lead-estimate.js`, each with its own inline
  fetch and the same hardcoded chat id. They work, but they trust the HTTP status
  instead of the body. Migrate them to `_lib/telegram.js` when next touched.

  _lib/notify.js           — bell row + Telegram + (dead) APNs fan-out. `notifyAll()` writes the `notifications` row, sends one Telegram message via `_lib/telegram.js`, then attempts APNs. **nodejs only** (`node:crypto`, `Buffer`), so an edge route cannot import it; import `_lib/telegram.js` directly instead. Takes `silent` for an alert that can wait until he next picks up the phone. `pushToAllDevices()` now returns `{disabled:true}` immediately when `APNS_KEY_ID`/`APNS_KEY_P8` are unset, so it stops asking Supabase for a table that does not exist — that PGRST205 error on every notification is what hid the dead rail for months. **Before v1.95.0 every payment, invoice-open and signed-estimate alert was dropped in silence**
  _lib/push-edge.js        — the same APNs push, **edge-safe** (v1.94.0): signs the ES256 token with Web Crypto instead of `node:crypto`, which also drops `notify.js`'s hand-written `derToJose()` since WebCrypto already returns the raw r||s pair Apple wants. Exists because the 12-node cap means a new push caller cannot be a node route. Same env vars, host selection, payload shape and dead-token pruning as `notify.js` — **change one, change the other**. **Orphaned since v1.95.0 — nothing imports it** (`ai-notify.js` was its only caller and now uses `_lib/telegram.js`). Kept because the ES256 signer is correct and tested, so finishing Apple push later is a wiring job, not a rewrite. Test: `test/agent-resume.test.mjs`
  _lib/sms.js              — Twilio send helper; `alreadySentMessage()` (once-only guard for lead texts) and `recordSmsSnapshot()` (v1.38.4) and `recentOutboundSms()` (any outbound text in N minutes; guards the v1.40.1 booking confirmation)
  _lib/yelp-agent.js — Lisa on Yelp for the Zapier path (v1.61.0): `draftYelpReply()`, reached by `POST /api/sms-inbound` `{ op: 'yelp_reply', lead_id, message, first_name?, job?, survey?, timing?, dates?, location?, phone?, new_lead?, attachment_urls? }` (v1.63.3: the New Lead Zap sends the form fields; a new thread is claimed with an insert-if-absent holding the message, so the two triggers can never both answer one first message) (photos since v1.63.1: up to four https links sent as images on that turn only; a 400 from an unfetchable link retries text-only and flags it) with the webhook secret as Bearer (every `yelp_*` op also takes Zapier's names `yelp_lead_id` / `content`, and answers carry the draft as both `reply` and `content`, v1.72.5). Keeps the thread in `yelp_threads` (migration 115), drafts with `YELP_MODEL` (default `claude-opus-5-5` since v1.63.0, `output_config.effort: 'medium'` since v1.65.0, no temperature, `fallbacks: 'default'` under beta `server-side-fallback-2026-07-01`; the model answers JSON parsed like `sms-agent.js`), and returns `{ should_send, reply, skip_reason, flags, captured_phone }`. It sends NOTHING: the Zap's Yelp Leads "Create Message" step posts the reply. Respects `settings.yelp_autoreply_enabled` (v1.66.0; missing = on): when 'false' it records the message and returns `should_send: false`. The app header's `lisa_switch` tool flips it and `sms_autoreply_enabled` (phone is not covered). `op: 'yelp_log'` `{ lead_id, message }` (v1.65.0) records a message the business posted on Yelp (Zapier New Business Message) so Jake's own replies are in the thread; Lisa's own echoes are skipped by a words-only match. `op: 'yelp_send'` `{ lead_id, text }` (v1.73.0, admin session only) is Jake's own Yelp message from the app (Yelp tab reply box, AI header `send_yelp` draft card): `sendYelpMessage()` posts it through the catch hook in `settings.yelp_bump_hook_url` and saves it as `by: 'owner', via: 'app'`, so the follow-up script treats it as Jake's reply. `op: 'yelp_phone'` `{ lead_id, phone }` (v1.72.2, webhook secret only) stores Yelp's phone for a lead via `setYelpPhone()` when the thread has none. `op: 'yelp_bump'` `{ lead_id }` (v1.68.0, webhook secret only) returns `generateYelpBump()`'s 1 to 2 sentence follow-up draft for a lead who has not answered (404 with no thread or no business message yet); `saveBumpSent(leadId, serviceSummary)` stamps `second_message_sent_at` / `service_summary`. The first reply's prompt carries a one-question diagnostic section by job type, skipped when the form answers it or the job can be quoted. **Since v1.81.0 prices come from `_lib/estimate-agent.js`, not `saved_items`; the rest of this paragraph is the v1.62.0 history.** **Since v1.62.0 it quotes** (Jake's call 2026-11-09: faster estimates close more leads): only simple jobs that match a `saved_items` line, always as a RANGE (v1.62.1, Jake: a range beats one solid price): several matching lines give lowest to highest, and a single book price is expanded in code to "P to H" with H = P plus 25% rounded up to the next $25, so the low end is always the book price. A request is "continuing" (no Aloha opener, and since v1.85.4 no sign-off at all: only the first reply is signed; `tests/lisa/yelp-format.mjs` checks it) unless the caller passes `new_lead: true`, because the Zapier New Consumer Message trigger fires for follow-ups; Lisa never sends a link or form (v1.72.1). Quotes use the book's dollar amounts exactly, with "Estimates sight unseen can't be confirmed until we're on the job site in person." appended by code, and "call or text" wherever it points to 808-444-5450. Code re-checks every `$` figure against the book and holds anything else; big or open-ended jobs (`BIG_JOB`: repipe, sewer, slab, remodel, gas, tankless, commercial) get no price book in the prompt, and any quote over $2,500 is held. Each quote sends Jake a one-line Telegram FYI. Other held drafts (a decided fix, the owner's name, hourly rate or trip fee or discount, 8-reply ceiling, empty body, API failure) go to Jake on Telegram instead. Voice rules are a port of `AI-OS/infra/n8n/code/build-reply.js`; change both. A helper, not a route v1.75.1: `extractContact()` uses digit lookarounds, not `\b` ("+18084291919" never matched), and a ready-to-book reply with no phone or address on the thread asks for it instead of confirming. v1.76.0: `serviceFeeRule()` in the prompt and a `service call` mention exempts the $185/$325 fee from the price-book range and disclaimer in `polish()`; a promised follow-up in the sent text Telegrams Jake; step 2 asks for everything missing in one message. v1.85.12: a booked thread no longer drops new times (only the customer's own visit is dropped), and a reply claiming a booking that this turn did not make (`claimsBooking()`) is rewritten to "let me get it locked in" with an URGENT Telegram (Alexander, 2026-11-17; v1.85.13 excludes "booked up").
  _lib/yelp-booking.js — Lisa on Yelp, who and when (v1.63.0): `matchClient()` (phone the customer typed via `lookup_client_by_phone`, then service address = house number + first street word unique in `clients.address1`, then the Yelp name "First L." unique among clients with an upcoming visit; a record with no last name cannot contradict the initial), `upcomingVisits()` (same today-onward rule as migration 113), `onMyWayToday()` (`invoice_versions` `sms_sent` note "On My Way" since Hawaii midnight), `bookVisit()` (`create_estimate_from_lead` with `lead_channel 'yelp'` and `lead_secret`, then `push_invoice_to_calendar`), `requestChange()` (`request_visit_change`, keyed on the client's phone on file; cancels only since v1.74.0). `inBusinessHours(t)` (v1.74.0: weekday, start 8 AM to 3 PM Hawaii, at least an hour out) and `saveClientContact({ clientId, fullName, email, phone, address })` and `clientIdForDoc()` (v1.75.0: what a Yelp customer sends goes onto their profile, empty fields only, second email to email2). `moveVisit({ clientId, visitStart, newTime })` (v1.74.0: Lisa applies a Yelp reschedule herself; Google event PATCH via `_lib/gcal.js` first, then `invoices.visits`, then `invoice_events` `visit_moved`; the caller checks hours and `checkAppointment` first). A name-only match may confirm a day and time but reveals nothing else and must verify before a change is requested. `openSlots({ prefer })` (v1.65.0): real open times from `/api/availability`, weekdays, starts 8 AM to 3 PM, one morning and one afternoon per day, days the customer named first, with `fullDays`; `requestedDates(text)` turns "Thursday", "tomorrow", "11/13" into dates. v1.95.2: `openSlots()` looks up to eight weekdays further when a blocked stretch leaves fewer than two days with an opening; `moveDates(text, bookedDays)` is the days to check for a customer moving a visit (two weeks of each weekday named, minus the day turned down); `otherOpenTimes(t, lead)` is the one reply for a refused time, on every channel. A booked customer gets the open list only when `asksToMove()` (`_lib/lisa-guards.js`) is true, and `namesOnlyListedTimes()` in `sms-agent.js` replaces a move offer that names a day she was not handed. v1.95.3: `openSlots({ part, skip })`: `part` ('morning' | 'afternoon', from `partOfDay()`) keeps that half of the day only, afternoons from 1 PM; `skip` leaves out the day of the visit being moved. A booked customer also gets the list when our last text asked them to pick a new time (`continuesMove()`). A helper, not a route
  _lib/address-verify.js — Every address Lisa records is looked up first (v1.78.0): `verifyAddress(raw)` (Google geocoder, Oahu bounds, `VITE_GOOGLE_MAPS_API_KEY` with the app Referer) returns `verified` (precise street address, same house number, on Oahu; `formatted`, `line1`, `unit`, `city`, `zip`), `unsure` (`suggestion`), `not_found` or `error`. `cleanAddress()` strips HTML, chatter sentences and `Label:` fields and pulls the unit; `sameAddress()`; `addressQuestion()` is Lisa's ask; `clientAddressFields()` maps to `address1` / `address_unit` / `address2` / `address3`. Used by sms-agent, yelp-agent, schedule-request, vapi-call-ended (after the call) and `/api/geocode?mode=verify`. A helper, not a route
  (sms-agent, v1.79.4: a booked visit is found by phone too; the customer's own visit is never "taken"; a reply naming a time other than the booked one is replaced with the booked time; v1.79.5: the messages before a 12-hour gap and every estimate sent to the phone in 60 days go into the prompt, and (v1.79.6) Lisa books work from a sent estimate onto that estimate herself via `bookOnEstimate()` + `push_invoice_to_calendar`, never as a new lead.)
  _lib/address-split.js — `splitAddress(str)` splits a one-line "street, unit, city, HI zip" locally (no Google), null when there is nothing to split. `fixFiledAddress(estimateId)` runs after every lead filing (yelp-booking, sms-agent, schedule-request, vapi-call-ended) because the filing RPCs take one address string: splits the estimate's `job_address` and the client's flat fields / `addresses[]` when they still hold the one-liner (v1.79.3). A helper, not a route
  _lib/estimate-booking.js — Booking work from an estimate already sent (v1.79.7): `sentEstimates({clientId, phone})`, `sentEstimatesPrompt(ests)`, `bookOnEstimate({estimateId, ests, appointment})` (gcal_date + updated_at while empty, then `push_invoice_to_calendar`). Used by yelp-agent; sms-agent has the same logic inline (`sentEstimatesBlock`, `bookOnEstimate`). A helper, not a route
  _lib/lisa-soul.js — Lisa's soul, ONE copy for every channel (v1.80.0): `lisaIdentity(channel)` + `lisaSoul({channel, fees})` hold who she is and every customer rule. sms-agent and yelp-agent build their prompts from it; since v1.90.0 the app's header AI (`AGENT_SYSTEM` in agent-tools.js) is Lisa too and embeds `lisaSoul({ channel: 'text' })` for the drafts she writes for Jake and add only format, context and JSON. A customer-facing rule added to a channel file instead of here is drift. The phone (Vapi) prompt is still separate Our email `OFFICE_EMAIL` (higradeplumbing@gmail.com, v1.85.10) is given whenever a customer asks where to send drawings, plans or photos; phone Lisa spells it "H, I, grade plumbing".
  _lib/lisa-guards.js — The checks every Lisa reply passes before sending (v1.80.0): `cleanStyle` (dashes, links, wrong numbers, reach-out, call or text), `checkPrices` (since v1.81.0 only this turn's estimate-agent numbers, lone low -> the estimate range, over $1,000 held, then "That's a rough estimate, it could be more or less once we see it in person." since v1.80.2), `scrubOwner` (Jake/Jacob -> we), `styleFlags`, `guardBody` (all in order). v1.96.1: `namedRecently(ours, name)` + `dropName(body, name)`: the customer's name now and then, never message after message; a name used to address them is removed when one of our last `NAME_GAP` (4) messages already had it (Yelp `polish()` via `ours`, and always on the first reply since the Aloha opener has it; text `draftReply()` over our texts of the last 12 hours). The rule itself is in `lisa-soul.js`, so the phone has it as a rule only. Yelp `polish()` and text `draftReply()` both use them. Also the move readers shared by text and Yelp: `asksToMove()` (`MOVE_WORDS` + `DAY_NO_GOOD`, v1.95.2; postpone since v1.95.3), `continuesMove(ourLastText)` (`MOVE_QUESTION`: our last text asked a booked customer to pick a new time, so their answer is the move), `partOfDay()`, and `lisaRepliesSincePerson(rows)` / `PERSON_SENT_SID` (the loop cap counts Lisa's replies since a person last texted; the SID rule is a copy of `src/messageAttribution.js`, kept identical by `test/lisa-move-continues.test.mjs`)
  _lib/known-name.js — A name we already know for a phone number (v1.85.10): `knownNameForPhone()` reads `yelp_threads.first_name`, then `call_queue.client_name`; `isPlaceholderName()` spots 'Missed call - no name given' and the like. vapi-call-ended passes it to `capture_abandoned_call` when the call gave no name, sms-agent uses it before 'Text lead - no name given', and `saveClientContact()` lets any real name (even a first name alone) replace a placeholder. Valente, 2026-11-16: named on Yelp, filed as a missed call when he called back.
  _lib/call-followup.js — after an outbound call (v1.91.0): `callOutcome(message)` (voicemail from Vapi's reason, the greeting's own words or the summary; no_answer; dropped only on a line failure; talked), `followUpTexts({ name, topic, outcome })` (the three drip texts, used by `vapi-call-ended.js` for outbound calls; since v1.91.1 outbound Lisa leaves no voicemail, so the voicemail text says she tried calling; topic is the `Follow-up text topic:` line `queueLisaCall()` adds to `call_queue.context`), and the calling-hours helpers `api/approve-call.js` uses before it dials (`parseHours`, `inCallingHours`, `nextCallingOpen`, `hawaiiLocalToDate`). Since v1.96.3 also `dripDecision(message)`: whether a finished call earns the follow-up texts (`estimate_filed`, `customer_declined`, `voicemail_or_no_answer`, `no_engagement`, `engaged_no_booking`); `vapi-call-ended.js` `shouldQueueDrip()` is this. Pure, edge-safe. Test: `test/call-followup.test.mjs`. A helper, not a route
  _lib/said-no.js — has this customer told us no (v1.96.3)? `saidNo(text)` for their own words, `summarySaysNo(summary)` for Vapi's summary, `callSaidNo(message)` (either one), `threadSaidNo(messages)` (their last two messages in a thread). Returns the words that decided it, or null. **The one place every automatic follow-up asks**: found or hired someone else, cancelled, no longer needs it, already fixed, not interested, called by mistake, do not contact, and Yelp's own "has booked another business" / "is no longer pursuing this job". It only ever stops a follow-up; it never changes a reply. It leans toward staying quiet, and leaves out phrases that are only sometimes a no ("never mind", "we're all set", "no thanks"); Vapi's closing "No action is required" is not a no either, it ends voicemails and hang-ups too. Guards: "haven't found another plumber", "if I need to cancel", "had it fixed last year and it is leaking again" are not a no. A new way a customer says no goes here, with the real sentence added to `test/said-no.test.mjs`. Pure, edge-safe. A helper, not a route
  _lib/yelp-followup-stop.js — `yelpFollowUpStopped(leadId)` (v1.96.3): asked by the `yelp_bump` op before it drafts a nudge. When the customer's last two Yelp messages say no (`said-no.js`) it stamps `yelp_threads.followup_stopped_at` / `followup_stop_reason = 'customer_declined'` (migration 135) and the op answers `{ ok, skip }` with no `reply`; AI-OS `scripts/yelp_followup.py` lists only unstamped threads, so there is no nudge and no call, now or later. Lisa still answers them. Throws if the thread cannot be read or stamped, so a failure sends nothing. Deliberately not in `yelp-agent.js`: that file is what Lisa says. Test: `test/said-no.test.mjs`. A helper, not a route
  _lib/callback.js — a callback asked for or promised on a phone call (v1.96.4), read from the words said, not from a flag a model sets. `callbackAsk(message, { now, hours })` returns `{ by: 'customer' | 'lisa' | 'summary', quote, promise, when, approx, outside }` or null: the customer asked us to call ("call me back at 4", "try me again in an hour") or answered Lisa's "when would be a better time for us to call you back?" with a time; or Lisa said we will call ("we'll call you back shortly"); or only Vapi's summary says a call is owed (enough to tell Jake, never a time to dial on). Never from a voicemail or an unanswered call, never when the customer says they will call us, and a request made early in a call that then carried on (more than 8 turns from the end) is dropped. `parseWhen(text, now, { hours, summary, answer })` reads the time as Hawaii wall clock: clock times ("2 o'clock", "2:30", "after 5" = 5:15), relative ("in an hour"), days and day parts ("tomorrow morning" = 9 AM, afternoon 1 PM, evening 5:30 PM, a bare day 10 AM, "later" = 2 hours; these set `approx`). A bare hour takes the reading still ahead and inside calling hours, unless the summary names AM or PM. `outside` = outside `settings.outbound_call_hours` or more than 7 days out. A run of digit groups is masked first (`maskNumbers`): a phone number read aloud came through speech to text as "call you at 8:08. 7. 9254". `callbackNotice()` builds the one Telegram line. Pure, no I/O. **A new phrasing goes here with its sentence added to `test/callback.test.mjs`.** A customer who said no is not handled here: the caller checks `said-no.js` first.
  _lib/callback-queue.js — `fileCallback({ message, phone, callId, outbound, getQueueRow, getName, estimateId, notify })` (v1.96.4), called once per finished call by `vapi-call-ended.js`. Claims the callback on the call record with a conditional write (`vapi_calls.callback_asked_at is null`, migration 136), so a report delivered twice acts once. **Lisa returns the call herself** when she placed it, the call came from a `call_queue` row that was already allowed (`approval = 'approved'`, or `queued_by` `yelp_followup` / `practice`), it was not itself a callback, and a usable time was said: one new `call_queue` row with the same phone, name, purpose and invoice, `scheduled_for` = that time, `queued_by = 'callback'`, and `context` carrying the old context plus a `Callback:` line saying when we rang and when they asked for. Pending drip texts for the number stop (`stop_reason` `callback_scheduled`) and Jake gets one Telegram with the call number to cancel. One pending callback per number. AI-OS `scripts/outbound_call.py` dials `callback` rows with no Telegram approval (Jake, 2026-12-18: "Lisa calls back herself"), driven every two minutes by `scripts/yelp_followup.py`; a callback reached more than 45 minutes late is not dialled and Jake is told. **Everything else is one Telegram to Jake and no call**: they called us (`inbound`), no time given, a time outside calling hours, a second callback in a row, or a first call nobody approved. Never throws. Test: `test/callback.test.mjs`. A helper, not a route.
  _lib/promises.js — `promisedFollowUp(reply)` (v1.76.0): the sentence in a sent reply that commits us to a call, text or follow-up, or null. Yelp and text Lisa Telegram Jake with it. A helper, not a route
  _lib/estimate-agent.js — The estimate agent, ONE price brain for every Lisa (v1.81.0): `estimateJob()` (Opus 5.5 tool loop: past_jobs, parts_cost from `ferguson_order_history`, drive_time for a named town (v1.81.1), traffic at the visit time or the next weekday 8 AM (v1.81.2), web_search x2; website estimator's market ranges (kept in sync with `higrade-site` by hand; electric water heater $2,000-$3,000 since v1.85.7, gas 40-50 gal $2,400-$3,600 since v1.85.8; tankless $3,500-$6,000, sewer spot repair $2,500-$6,000, gas line $1,200-$3,500 since v1.85.9); drive-time travel 30+ min +$150, 60+ +$300 via `VITE_GOOGLE_MAPS_API_KEY`; commercial/high-rise/special-order rules), `estimatePrompt()` (Lisa's ESTIMATE block), `estimateNote()` (the Telegram), `AUTO_SEND_MAX` $1,000, `PRICE_ASK`. Text and Yelp Lisa call it with a 15s deadline; the price book is not a price source. Never sends. A helper, not a route
  _lib/service-fees.js — `serviceFees(prices)` (Service Call / Diagnostic and High-Rise Service Call from `saved_items`, fallbacks 185 / 325) and `serviceFeeRule(fees)`, the one fee answer every Lisa gives (v1.76.0, reworded v1.80.1): a minimum of the fee, credited back on any repair. Never quote on a phone call or send them to call for a price, but a price-book job always gets its rough range in writing (v1.80.2). A helper, not a route
  _lib/takeoff-data.js — takeoff data, pure, shipped to the browser (v1.93.0): `FIXTURES` (per fixture: UPC fixture units, rough-in and trim parts, hours by phase), the parts catalog (`partInfo()`, `catalogItemNumbers()`), `RUN_HOURS` / `FIXED_HOURS` / `ACCESS`, the gas and water sizing tables, and `JOB_SCHEMA` (the job the reader writes and the engine reads; also the model's output format). Costs in this file are round placeholders, never Jake's real cost; an item number here is a candidate that prints only when it is in his purchase history. A helper, not a route
  _lib/takeoff-engine.js — the takeoff engine, pure (v1.93.0): `runTakeoff(job, { costs, settings })` returns `{ summary, groups, phases[{hours, parts, material_cost, material_sell, labor_sell, price}], lines, flags, assumptions, clarifications }`; `orderList()` / `orderListText()`; `drainSize` / `ventSize` / `waterSize` / `gasSize`. All arithmetic, no model: same job, same price. Pricing is the price book formula (hours x `pricebook_rate` + parts at markup) with one difference: the small-part markup goes by the line total, not the unit cost, so 110 ft of copper is not doubled. Test: `node --test test/takeoff.test.mjs`. A helper, not a route
  _lib/takeoff-agent.js — the takeoff agent (v1.93.0): `TAKEOFF_SYSTEM`, `takeoffRequest()`, `readPlans()`. Reads plans (PDF by link) and scope notes and writes the job; never prices, never talks to a customer. `TAKEOFF_MODEL` (default `claude-opus-5-5`), adaptive thinking, effort high, structured output on `JOB_SCHEMA`, server-side fallback. Node/edge only (reads `process.env`): never import it from `src/`. A helper, not a route
  _lib/client-history.js — One brain per client (v1.71.0): `clientTimeline({ clientId, phone, limit })` calls the `client_timeline` RPC (migration 122: texts, calls with Lisa's summary, Yelp messages, documents sent) with the service key; `otherChannelsBlock({ clientId, phone, exclude, currentFrom })` turns the customer's whole history (every channel, every number on the record, no time limit since v1.81.7) into a dated prompt block, leaving out only the conversation being answered; `clientFactsBlock(clientId)` is what is on file (name, couple flag, phones, email, addresses). `historyBlock()` / `clientFacts()` are the pure halves the replay test uses. Used by `sms-agent.js` (exclude 'text') and `yelp-agent.js` (exclude 'yelp'); phone Lisa gets the same whole history via `lookup_client_by_phone().recent_contact` (migrations 123, 127). Never throws. A helper, not a route
  _lib/sms-agent.js — Lisa's SMS booking agent: `autoReply()` (live path, called from `sms-inbound.js` under `waitUntil` since v1.82.1; with `messageId` it waits `BURST_WAIT_MS` and lets the newest text of a burst answer, `newerInbound()`; photo texts reach the model as "[sent 2 photos]" via `asMessages()`/`photoNote()`), `draftReply()` (shared preview path), `logOutbound()`. When `ready_to_file` fires it calls `create_estimate_from_lead()` with `lead_secret` (NOT `sms_webhook_secret` — they are different values; using the wrong one silently fails with FORBIDDEN inside the RPC), then calls `push_invoice_to_calendar()` as a synchronous belt-and-suspenders on top of the `trg_push_lead_appointment` trigger (v1.44.0). v1.76.0: model `claude-opus-5-5`; `systemPrompt()` takes `openEstimateDate/Problem/Urgency` (missing params crashed every draft from v1.50.0); a scheduled customer's `appointment` is cleared before `checkAppointment` so their own visit cannot turn a reply into "booked up"; `needs_human` and any promised follow-up (`promisedFollowUp`) Telegram Jake; prices are the service call fee rule only. v1.85.22: `isUpcoming()` — a `gcal_date` or visit before today (Hawaii) is history, not a booking, everywhere the agent asks "is this already scheduled" (open-estimate lookup, phone fallback, `ownVisits`, `bookOnEstimate`, the filing re-check, the estimates list in the prompt). EST1211 kept its 11/13 visit and Lisa told Mariane "Friday at 4:30" for the wrong Friday. v1.85.26: rebooking a doc whose visit is past also clears `gcal_event_id` (push_invoice_to_calendar skips a doc that has one) and bumps `updated_at`. v1.85.27: a booked customer's NEW time is no longer dropped (only their own visit is); the booked-visit guard hands it to Jake (needs_human, "second visit or a move?") with a no-claim reply. `claimsBooking()` (now in lisa-guards.js, shared with Yelp) rewrites any "you're set" that this turn does not book. `max_tokens` 4000 (thinking counts against it; 1200 cut drafts off), and an unparseable draft Telegrams Jake instead of silently skipping. v1.86.1: `TAPBACK` early exit in `autoReply()` (no reply to "Liked/Loved/Reacted X to" reactions); `cleanStyle()` only turns a period into "?" when a subject follows the verb, so "Have a great day." stays a statement. v1.86.2: lisa-soul contractor rule says back a known deadline instead of asking; the read-everything rule says known facts back.
  _lib/visit-move.js — `lisaMoveVisit({ clientId, visitStart, newTime, who, phone, channel })` (v1.82.2): Lisa moves a booked visit herself on text and on the phone: business hours, `checkAppointment`, then `moveVisit` (calendar + app) and one Telegram. Returns a status (moved, unchanged, outside_hours, busy, check_failed, failed) the caller words for its channel. Phone reaches it through `sms-inbound.js` `op: 'phone_move_visit'` { phone, visit_start, new_time } (webhook secret only; the caller is matched from caller ID), which is the Vapi `rescheduleAppointment` tool. A helper, not a route
  _lib/sms-reply-capture.js — `handleInfoReply()`: a reply to our "email address" request text that is just an email is written to the newest estimate (last 7 days, by `client_info` phone) and the client, then confirmed; anything else returns null and `sms-inbound.js` falls through to `autoReply()` (v1.40.2). Address replies always go to Lisa since v1.81.7 (the canned path saved "4545A Sierra Dr. Low water pressure..." as a street). A helper, not a route
  _lib/availability-check.js — `checkAppointment()`: asks `/api/availability` whether one proposed time has 90+ free minutes (regular or after-hours windows); returns free / busy (with next opening) / error, never throws. Used by `_lib/sms-agent.js` and `schedule-request.js`; both drop the appointment unless it is free (v1.39.5). Whether an after-hours time may be booked is `_lib/visit-hours.js`'s call, not this one
  _lib/visit-hours.js — when Lisa may book, ONE copy for every channel (v1.92.0, no Node imports so the edge route reads it too): `visitHours(t)` -> regular (weekdays, starts 8 AM to 3:30 PM, done by 5) | after_hours (weekdays, starts after 3:30 up to 7 PM) | weekend | outside | too_soon (inside the hour). `inBusinessHours`, `inAfterHours`, `afterHoursFeeLine(fee)` (the $185 service call, waived if they approve the estimate and we do the work) and `afterHoursFeeTold(ourTexts, fee)`: text and Yelp book an after-hours time only after one of our earlier messages stated the fee. Moves stay regular-hours only
  _lib/gcal.js             — Google token refresh + calendar helpers
  _lib/calendar-event.js   — what a job looks like on Google (v1.96.0, moved out of App.jsx): `JOB_KINDS`, `visitKind`, `calJobWhat`, `buildCalendarEvent`, `buildCalendarPatch`, `findUnlinkedEventForVisit`, `calZonedParts`, `hawaiiIso`. Pure, no imports; App.jsx imports it, so the app and the server build the same event. Times are written as Hawaii wall clock with `-10:00`, never through `new Date(start)` (that read the device's zone)
  _lib/visit-sync.js       — `syncVisits(id, { google })` (v1.96.0): the server half of the app's reconciliation, run by `/api/gcal` `sync_visits` whenever migration 134's trigger sees an upcoming visit with no `eventId` or marked `pending`. Links an existing event (document number, same day), else creates; pushes `pending` times; writes ids back with an `updated_at` check and merges into a concurrent app save. `claim_visit_sync` (one sync per job) and `claim_calendar_push` (shared with `push_invoice_to_calendar`, so Lisa's first-visit push and this never both create). Past visits are not backfilled. Test: `test/visit-sync.test.mjs`
  _lib/agent-tools.js      — global chat agent: model id, system prompt, tool schemas
  _lib/estimator.js        — the AI estimator's prompt, saved-price fetch, `callEstimator()` and parser; shared by `ai-estimator.js` and `lead-estimate.js`. Prompt edits go here (v1.39.0)
  _lib/lead-estimate.js    — `proposeLeadEstimate()`: ballpark for web/sms/yelp leads, stored in `invoices.estimator_items`, Jake asked on Telegram. Sends nothing to the customer (v1.39.0)
  _lib/ivr-checkin.js      — `placeCheckinCall()`: check Jake in/out of a commercial contractor's job on their IVR line. One-off Vapi assistant that only presses keys (dtmf tool); number and PIN from settings `checkin_ivr_phone` / `checkin_ivr_pin`, never sent to the browser. Files a `call_queue` row as `status 'calling'`, `queued_by 'checkin'` so the runner never dials or redials it; AI-OS `outbound_call.py check` emails the result. No approval, hours or `outbound_calls_enabled` gate (it never reaches a customer). Prompt mirrored in AI-OS `outbound_call.py checkin` (v1.82.0)
  _lib/extract-client.js   — screenshot to client records (vision). A helper, not a route, to stay under the function cap
  _lib/invoice-money.js    — **edge-safe** (no `node:` imports, deliberately): `calcTotals`, `calcLateFee`, `loadByViewToken`, `reconcileInvoiceStatus`, `honoluluDate`, `supabaseCfg`. The one server implementation of what an invoice still owes. `_lib/convert-estimate.js` re-exports `reconcileInvoiceStatus` from here rather than keeping its own copy, because that file imports `node:crypto` and so cannot be imported by an edge route. Do not fork this math: the browser already has copies in `src/App.jsx` and `src/printablePdf.js`, and a divergence here is the difference between charging 30% and charging $30. `discount_type` is `'%'` or `'$'`, never `'percent'`. `honoluluDate()` exists because `toISOString()` is UTC and therefore already tomorrow in Hawaii after 2pm, which is wrong for a payment date
  _lib/convert-estimate.js — estimate -> invoice conversion shared by `submit-signature.js` (Approve & Sign on `/v/<token>`) and `paypal-capture-order.js` (deposit): same number, items, visits and recorded deposits move to the invoice, estimate ends `converted` with `converted_to_id`. Also `telegramNotify()` (needs `TELEGRAM_TOKEN` in Vercel). A helper, not a route v1.85.23: an estimate with no `visits[]` but a `gcal_date` (how Lisa books) is moved as one synthesized visit, here and in `convertInvoice`, so the estimate's schedule is released and the job is not on the calendar twice.
  _lib/receipt.js          — automatic paid-in-full receipt (v1.85.20, migration 130): `sendPaidReceipt(invoiceId, {source})` emails it through `/api/send-email` (`isPaidInFull`, same as the Send Email button) and texts it from Lisa's number, logged to the thread, an `sms_sent` snapshot and an `invoice_events` `sent` row with `meta.kind = 'receipt'`. Called by `paypal-capture-order.js`, `paypal-webhook.js`, `stripe-webhook.js` (edge, via `sms-inbound` op `send_receipt` with the webhook secret) and the app (`db.upsertInvoice` posts op `send_receipt` with the session when a payment is dated today or yesterday). It sends nothing unless: an invoice, not deleted, balance <= $0.01, newest payment dated today or yesterday in Honolulu (save_invoice re-inserts payment rows on every save, so `created_at` cannot be used), `settings.auto_receipt_enabled` is not 'false', and the conditional PATCH on `receipt_sent_at IS NULL` wins. Both channels failing releases the claim. Node only (`sms.js`). A helper, not a route
  _lib/change-order.js     — change orders (migration 111): `loadPublicChangeOrder()` (via `public-invoice.js ?co=`), `approveChangeOrder()` / `declineChangeOrder()` (via `submit-signature.js {coToken}`), `handleChangeOrderReply()` (a short YES text in `sms-inbound.js`, before Lisa), `previewChangeOrder()` (admin op `preview_change_order`: the exact text and email, sends nothing, v1.56.0), `sendChangeOrder()` (admin op `send_change_order`: `to` phone and/or `email`; email goes straight to Resend from this helper, BCC higradeplumbing@gmail.com, `changeOrderEmail()`; each channel is tried on its own and the result lists what went out, v1.54.0). Approval is a conditional PATCH on `status = sent`, so it applies once; it then inserts the lines on the invoice marked `Change order #N, approved <date>`, bumps `updated_at`, turns `paid` into `partial`, logs an `invoice_events` `change_order_approved` row and tells Jake on Telegram. A helper, not a route
  _lib/call-recording.js   — links each Vapi call to its estimate (`vapi_calls`) and fetches a short-lived recording link from Vapi. A helper, dispatched from `vapi-call-ended.js`
public/
  estimator-test.html — standalone test harness for AI estimator + extractor
supabase/migrations/ — numbered SQL, applied by hand in the SQL editor
local-mirror/        — optional local Postgres replica, see its README
```

### The 12-function ceiling — read before adding anything to `api/`

Vercel's **Hobby plan allows 12 nodejs functions per deployment**, and this project sits at
**exactly 12**. Add a thirteenth and *every deploy fails*, with a failure mode that wastes
days: the build still succeeds, so `vite build` passes locally and in CI, the release check
goes green, and the only symptom is `status ● Error` at "Deploying outputs…" **with no error
message anywhere in the build log.** That is precisely what happened when
`api/schedule-request.js` landed on 2026-10-18: the site silently served a five-day-old
build until 2026-10-24, and the `/schedule` page it added never went live at all.

Count with:
```bash
for f in api/*.js; do grep -q "runtime: 'edge'" "$f" || echo "$f"; done | grep -v '^api/_' | wc -l
```

Three ways to add a route without breaking the deploy:
- **`runtime: 'edge'`** — edge functions do not count against the 12. Fourteen already are
  (`ai.js`, `eta.js`, `extract-receipt.js`, `geocode.js`, `send-email.js`,
  `send-estimate.js`). Only works without node builtins (no `node:crypto`, no APNs signing).
- **Put it in `api/_lib/`** and dispatch from an existing route on a `task` field. This is
  how the client extractor works; its only caller was the test harness, so it never needed a
  public URL.
- **Upgrade to Pro (~$20/month)**, which removes the cap and raises the 10s function
  ceiling. Note `ai-estimator.js` asks for `maxDuration: 90` and has silently been getting
  **10s** all along, because Hobby clamps it.

### Where the other docs fit
Nothing below is duplicated in `CLAUDE.md`; see hard rule 14.

- **`HANDOFF.md`** — architecture patterns to preserve, the writers-outside-the-app
  table, optimistic locking, PayPal and notification flows, service credentials
  and setup, iOS/Capacitor, brand and styling. Also portable: it is written to be
  dropped into a tool that does not auto-load this file.
- **`CHANGELOG.md`** — the release log, one entry per version.
- **`NATIVE.md`**, **`DEV.md`**, **`PUSH_SETUP.md`** — native builds, local dev, APNs.
- **`local-mirror/README.md`** — optional local Postgres replica.

## Database schema (current through migration 113; migration 074 was a concurrent session's — see its own commit)
Most tables carry `owner_id uuid references auth.users(id)` with RLS scoped to
`owner_id = auth.uid() OR is_admin()`.

**The assigned tech is the second way in (migrations 053 and 069).** `invoices` SELECT allows
`assigned_tech_id = auth.uid()`, and since 069 so does UPDATE — but not DELETE, and the WITH
CHECK pins `assigned_tech_id = auth.uid() and deleted_at is null`, so an assigned tech cannot
trash a job, restore one, reassign it, or unassign himself.

**A job's parts are reached through the job, never through `owner_id`.** `invoice_items`,
`payments`, `invoice_versions`, `invoice_events` and `job_photos` are keyed on the parent
invoice via `is_my_assigned_job()`; `clients` and `client_versions` via
`is_my_assigned_client()`. `owner_id` on a child row is stamped by a trigger to whoever
inserted it, which makes it useless as an access key as soon as two people touch one job —
that is exactly what 069 fixed, and why 053 alone left an apprentice looking at a $0 job with
no line items and no phone number.

**Read access without write access is a bug, not a safe middle ground.**
`save_invoice_with_items` DELETEs and re-INSERTs the whole item and payment set on every save.
Grant SELECT on payments without DELETE and the caller reads them, sends them back, deletes
none (RLS filters it silently) and inserts copies — a duplicate payment row per save.

- `profiles` — id (FK auth.users), display_name, role ('admin'|'plumber'), tier ('pending'|'apprentice'|'service_tech'|'journeyman'|'admin'), created_at
  - **Employee tiers and what each is meant to do: see "Employee tiers" below.**
  - **`tier` is not `role`.** `role` drives `is_admin()` and therefore every RLS policy; `tier` (migration 054) is pay band and which Reports scorecard the person gets, and touches no policy. Never fold one into the other.
- `tech_competencies` — tech_id, skill_key, level 0–4, note, updated_at, updated_by, plus **self_level, self_note, self_updated_at (migration 071)**. `level` is the owner's sign-off and the only input to the graduation gate. `self_level` is the tech's own claim, writable only on his own rows, enforced by a BEFORE trigger (`guard_competency_signoff`) rather than RLS or a grant — RLS cannot restrict which columns an UPDATE touches, and a column grant would be per-role, which here is the same `authenticated` role as the owner. `skill_key` matches a `key` in `src/competencies.js` — the catalog is code, not a table, so it is versioned. A stored row whose skill has been removed from the catalog is orphaned and ignored, never deleted.
- `time_entries` — one clock-in/clock-out per person per visit (migration 072). `tech_id`, `invoice_id` (nullable — shop/drive/supply time has no job), `kind`, both clock timestamps, both raw lat/lng + accuracy, and **clock_in_m/clock_out_m/clock_in_on_site/clock_out_on_site/minutes — all computed by `tg_time_entry_compute()`, never accepted from the client.** A partial unique index on `(tech_id) where clock_out_at is null and kind <> 'day'` caps one open job-type shift per person, and a second one caps one open `day` clock (migration 092). A non-admin may close his own open shift and nothing else: not reopen a closed one, not move its start, not touch anyone else's row. Self-or-admin read/write by RLS; delete is admin-only. `tg_time_entry_offsite_alert()` (migration 073) texts `settings.notify_to` via `send_owner_sms()` the moment either end of a shift computes off-site — verified delivering for real on 2026-10-26.
- `time_activity` — GPS activity segments inside a clock session (migration 097): `tech_id`, `clock_session_id` (-> `time_entries`), `start_time`, `end_time`, `last_seen_at`, `category` (`on_job|in_transit|parts_run|shop|stationary|off_clock`), `invoice_id`, lat/lng. One open segment per tech (partial unique index). Tech inserts and closes his own; admin all. Informational: paid hours come from `time_entries`. Written by `src/activity.js` / `db.recordActivity()`; the 5-minute poll runs in the web view, so it pauses when the app is backgrounded. `settings.home_base_lat/lng` (blank) is the shop anchor.
- `on_my_way_pings` — one-shot GPS stamp per "On My Way" press (migration 131): `tech_id`, `invoice_id` (text, nullable), `lat`/`lng`, `created_at`. Not continuous like `time_activity` above — one row per button press, written under the tech's own session straight from the browser (`db.logOnMyWayPing()`), no new API route. RLS: a tech reads only his own rows; admin reads and writes everyone's. Fed by both "On My Way" buttons, `OnMyWay.jsx` (Twilio) and `JobActions.jsx`'s plain `sms:` composer. Admin view: `src/LocationLog.jsx`, the Location tab.
- `takeoffs` — a plan set or scope list turned into a priced job (migration 133): `owner_id` (default `auth.uid()`), `name`, `notes`, `job` jsonb (`JOB_SCHEMA`), `files` jsonb `[{path, name, kind: pdf|image, size}]`, `invoice_id` text (the estimate made from it; no FK, a document's id changes on conversion), timestamps. **Admin only, not owner-scoped:** it holds the cost side of a bid. The priced result is never stored; the engine recomputes it from `job` and today's Ferguson costs on every open. Files live in the private storage bucket `takeoff-plans` (50 MB, PDF/JPG/PNG/WebP, admin-only policy `takeoff_plans_admin` on `storage.objects`), read only through signed links.
- `tech_pay` — tech_id (PK), hourly_rate, commission_pct (migration 075). Self-or-admin read, admin-only write — not on `profiles`, because `profiles_read` is deliberately `using (true)` and a pay rate stored there would be readable by any logged-in account.
- `invoices.commission_tech_id` / `invoices.material_cost` (migration 075) — who earns commission on this job (`NULL` = hourly only) and the parts cost, set by the owner alone. **Not a rule the database infers**: Jake's own three-part test (solo / he sold it / he collected it) is a judgment call he makes per job, not three tracked signals. "Collected it" is enforced by gating commission on `status = 'paid'`, not a column. A trigger (`guard_invoice_commission`) pins both fields against any non-admin, including during an otherwise-ordinary save of a job assigned to him.
- `clients` — name, **first_name, last_name, company_name (migration 109, all nullable text; `name` stays the display name; used for salutations, see `salutationName()` in `api/send-email.js` / `api/send-estimate.js` and `firstNameOf()` in `api/_lib/sms-agent.js`)**, email, email2, **phone and mobile (two separate text columns — lead intake, e.g. Lisa, writes `mobile`; a manual quick-add writes `phone`; neither is ever derived from the other)**, address1/2/3, `addresses` jsonb (multi-property, each with its own admin notes), billing_address, notes, ge_half_tax (migration 059), **lisa_autoreply (migration 110, boolean default true; false stops Lisa's SMS auto-reply for this client; toggled by an admin-only pill in `ClientThread`)**
  - **Sharp edge: a client's real number can live in `mobile` alone, with `phone` blank.** Most reads fall back (`client.phone || client.mobile`, see `findDuplicateClient`, invoice header fields, PDF). The client editor (`ClientEditFields`) shows one Phone box bound to `phone`; as of v1.68.2 both entry points that open it (`ClientsTab.startEdit`, the invoice's inline Edit Client) seed that box with `phone || mobile` so a `mobile`-only client doesn't look like its number vanished. Any new code that reads a client's number directly from the row (not through the editor) still needs the same fallback — grep for `.phone` before assuming it's populated. `clientPayload()` in `db.js` writes `phone` and `mobile` independently from whatever the caller sends; a save does not clear one just because the other was present.
  - **`blacklisted` / `blacklist_reason` (migration 103).** Admin toggle in `ClientEditFields`; the client detail and the invoice form's Bill To show a red banner but never block a document. `api/vapi-call-ended.js` (`findBlacklistedClient()`, service role, last-10-digit match, fails open) skips lead capture, kickoff/confirmation text and drip for a matching number, keeping only the `vapi_calls` row. Lisa's live in-call `lookup_client_by_phone()` is unchanged, so she still answers the call.
  - **GE half tax has no invoice column.** A client with `ge_half_tax` is a GC we sub for: picking them sets a new document's tax to 0.5%. An invoice is GE half tax exactly when `tax = 0.5` (`isGeHalfTax()` in `src/geTax.js`), and that alone decides whether the preview, customer link and PDF print the GE license number. The per-invoice toggle just flips the rate.
- `client_versions` — full client snapshots, mirrors invoice_versions
- `invoices` — id (`EST####`/`INV####`), type, client snapshot, job_address / billing_address jsonb, show_billing_address, status, tax, discount, converted_to_id, down_payment_pct, down_payment_invoice_id, view_token, internal_notes, source, late_fee_waived, gcal_date, gcal_event_id, gcal_duration_minutes, visits jsonb, assigned_tech_id, deleted_at, updated_at
  - **`job_completed_on` (migration 112, date, nullable)** — when the job was completed. Written only by `db.setInvoiceJobDates()` (a direct update; `save_invoice_with_items` never names it). **Since v1.59.1 an invoice has three dates:** Job started **is** `date` (the invoice date); `job_completed_on`; and `due_date`, which follows completion (`dueFor()` in `InvoiceForm`: completion, or completion + 30 when status is `net30`; base is `date` while completion is blank) until Jake types another (`dueFollows()` decides whether it is still following). Sending an invoice (`stampCompletionOnSend()`, which replaced `autoUpdateDueDate()` for invoices) stamps completion with today when blank and moves a following due date with it. `job_started_on` from 112 is **unused** (the invoice date holds the start); do not reintroduce it. Displayed by `docDates()` / `pdfDates()`: Job started, Job completed, and Due only when it differs from completion. An estimate's dates need no column: **Sent** is its first `invoice_events` `sent` row (`db.firstSentAt()`), **Approved** is `signed_at`.
  - **`created_via` / `created_from` / `created_by` (migration 113, v1.60.0)** — how the document came to exist. The BEFORE INSERT trigger `aa_invoices_stamp_origin` (`stamp_document_origin()`) fills blanks: `created_by` = `auth.uid()`; `created_via` = `lisa_<lead_channel>` when `source = 'ai_lead'`, `outside_app` with no logged-in user (Lani, Hermes, scripts), else `app`. Writers that know better set it: `db.upsertInvoice(inv, true)` PATCHes `inv.createdVia || 'app_manual'` and `inv.createdFrom` after every new save (`app_ai_chat` / `app_header_ai` from `handleGlobalAIAction`, `app_price_book`, `app_takeoff` from the Takeoffs tab, `app_conversion` from `convertInvoice` and the AI card, `app_duplicate`); `_lib/convert-estimate.js` PATCHes `customer_signed` (submit-signature) or `paypal_deposit` with `created_from` = the estimate. Shown by `createdLabel()` (History's first row) and given to the header AI by `docSummary()`. `save_invoice_with_items` never names these columns. Deletions and restores log `invoice_events` `deleted` (meta `via` menu | ai) / `restored` (`db.recordDocEvent()`).
  - **`owner_id` is not `assigned_tech_id`.** `owner_id` is whoever created the row; `assigned_tech_id` (migration 053) is who *ran* the job. Anything that pays or scores a tech must use `assigned_tech_id`. **Migration 069 stopped the restamping:** the `on conflict` branch used to set `owner_id = excluded.owner_id`, handing the document to whoever saved it last, which was survivable only while the owner was the sole writer. It is now `coalesce(public.invoices.owner_id, excluded.owner_id)`. Deliberate transfer goes through `claimInvoiceOwner()`.
- `invoices.apprentice_id` (migration 094) — the apprentice on the job. Starts as the owner's default apprentice (stamped by `default_assigned_tech()` on INSERT only, when null): since migration 106 the key `default_apprentice_id:<owner uuid>`, falling back to the original `default_apprentice_id` for admins only. Set per lead in Settings > Default Apprentice (an admin's row writes the original key), then editable per job from the admin-only "Apprentice on this job" picker under Assigned Tech, which writes the column directly (`db.setInvoiceApprentice`, v1.41.9) because `save_invoice_with_items` never names it. Conversion carries it across, including null: `convertInvoice` in App.jsx re-writes it after the insert, and `_lib/convert-estimate.js` inserts it and PATCHes back a deliberate null the trigger refilled. Not the same as `commission_tech_id` (the "Commission" picker, which decides pay). Since 095 it grants SELECT on the invoice row only.
- **Status vocabularies differ by type (v1.36.0).** Invoices: `outstanding`, `net30`, `partial`, `paid` (Overdue is computed). Estimates: `draft`, `sent`, `approved`, `declined`, `converted`; `Expired` is computed from age, not stored. `estimateDisplay()` in `App.jsx` is the one mapping; a legacy estimate row holding `outstanding` reads as Draft, **unless it has an `invoice_events` `sent` row (`db.wasSent()`), which reads as Sent (v1.59.2): only the email and text paths in `InvoiceForm` write `status = sent` (`markEstimateSent()`), so sends by the AI chats or by Lani/Lisa were showing Draft.** Lisa's `create_estimate_from_lead` and `set_estimate_declined()` (restores to `outstanding`) still write the old word, so those rows rely on that mapping. Approval on the customer link auto-converts (see `_lib/convert-estimate.js`); the in-app in-person signature modal still only sets `approved`.
- `invoices.estimator_items` / `invoices.estimator_approval` (migration 100) — the AI ballpark for a web/sms/yelp lead and Jake's answer. Items is `{items:[{name,desc,qty,price}], total, min, max, sms_body, assumptions, summary, generated_at}` (`sms_body` is the exact text the bot sends on APPROVE, v1.39.1; since v1.39.2 it ends with the estimate's `/v/<view_token>` link, minting and saving the token if the row has none); non-null means Telegram approval was requested (the "already asked" guard). Approval is null (waiting) | `approved` | `declined`, check-constrained, written only by the manager bot (`telegram-bot/bot.js`). **Gate on `lead_channel`, not `source`**: `source` is `ai_lead` for phone calls too. Phone/`lisa` leads never get one. Not in `save_invoice_with_items`, same reason as `declined_at`. On APPROVE the bot texts the customer through `/api/sms-inbound` (webhook-secret Bearer), then inserts the proposal's lines and deletes the generic Service Call line with the service role, so it is subject to the open-form overwrite below.
- `invoice_items` — invoice_id, name, description, qty, price, unit, discount, taxable, sort_order
- `invoice_versions` — snapshots for the History tab (`sent_at`, **not** `created_at`)
- `invoice_events` — audit trail (`sent`, `opened`, …) with `created_at`. Change orders log their own kinds on the job's invoice (v1.59.3): `change_order_sent` (meta seq, label, email, phone, total; written by `sendChangeOrder()`), `change_order_declined`, `change_order_approved` (meta `via` null = added without customer approval, from the app). **Never log a change order send as `sent`**: `sent` means the document itself went out and drives `db.wasSent()` (the Unsent tab and the estimate's Sent label). History (`historyRow()` in `InvoiceForm`) names each row by the document the event belongs to (`ev._doc` / `invoice_id`), not the one on screen.
- `payments` — invoice_id (text, the document id like `INV1024`), amount, surcharge, method, date (text), note, paypal_order_id, paypal_capture_id (unique), **stripe_session_id, stripe_payment_intent_id (unique, migration 128)**. `surcharge` is NOT NULL default 0 and is now always 0: the online surcharge was turned off in v1.84.0, see `src/App.jsx` for why no compliant rate exists while PayPal is the rail.
- `saved_items` — line-item library. Reads are shared (migration 043): every plumber sees admin-owned items plus their own. Writes stay owner-scoped, so only the owner can change an item. Unique on `(owner_id, name)`.
- `client_messages` — id, client_id (nullable: rows logged before the client existed), owner_id, phone_number, direction (`inbound`|`outbound`), body, related_call_id (overloaded: Twilio SID, Vapi call id or null — **on an outbound row this is the only record of who sent it, and it reads backwards: a Twilio SID means Jake sent it by hand, null or a Vapi id means Lisa sent it automatically.** See `src/messageAttribution.js`; do not change what any send path stores here without reading it), media jsonb `[{url,type}]`, created_at, **read_at (migration 088; null on an inbound row = unread)**. RLS owner-or-admin. Written only through `log_client_message()`. The app matches a row to a client by `client_id`, else last 10 phone digits (`src/Messages.jsx`).
- `job_photos` — per-invoice photos and videos (`type` before | after | other | photo | video)
- `expenses` — receipt OCR output
- `notifications` — in-app bell. **`device_tokens` does NOT exist** — migration 011 created it but was never applied, and 015 deliberately shipped `notifications` alone ("Skips device_tokens (APNs) since push credentials aren't configured yet"). Anything reading or writing `device_tokens` gets PGRST205 and drops the row
- `ai_chat_history` — user_id PK, messages jsonb (max 200); **RLS self-only, admins do NOT bypass**
- `settings` — key/value, service-role only. Holds the secrets that are not in the Vercel env: `twilio_sid`, `twilio_token`, `vapi_private_key`, `lead_secret`, `sms_webhook_secret`, `gcal_webhook_secret`, and **`telegram_bot_token` + `telegram_chat_id` (added 2026-12-08)** which `_lib/telegram.js` falls back to. Storing them here rather than only in the Vercel dashboard means any machine with Supabase access can verify and rotate them; the dashboard cannot be read from a laptop. Counters live here too: `next_doc_num` is live, `next_num` and `next_estimate_num` are retired. `invoice_followup_live` (migration 055) gates every customer reminder the follow-up script sends; anything but `'true'` means preview only.
  - **Not readable by everyone any more (migration 070).** It used to be one policy, `for all using (true)`, so any account that could log in could read and write the Twilio and Vapi credentials, the webhook secrets, the kill switches and the alert destinations. `is_privileged_setting(key)` is the deny-list; admins read everything, a tech reads the rest. Writes are admin-only **except the three counter keys**, which `save_invoice_with_items` (SECURITY INVOKER) upserts at the end of every new-document save — without that carve-out a non-admin cannot create any document at all.
  - Add a new secret to `is_privileged_setting()`. Ordinary business config needs no migration; it is readable by default on purpose.
- `invoice_reminders` — invoice_id, tier (1/7/14/30), days_overdue, channel ('sms'|'email'), status ('sent'|'failed'), recipient, amount_due, message, provider_id, error, sent_at. Migration 055. Written only by `scripts/invoice_followup.py` in the AI-OS repo under the service role; admins read. A partial unique index on `(invoice_id, tier) where status = 'sent'` is the duplicate guard.
- `vapi_calls` — call_id (Vapi uuid, PK), invoice_id, phone, seconds, created_at, **direction ('inbound' default | 'outbound', migration 093)**, **client_id (uuid, no FK), transcript (text, capped 20000) and call_queue_id (bigint; set only on outbound rows) from migration 108**. `scripts/outbound_call.py check` (AI-OS) now sets summary, transcript, call_queue_id and a last-10-digit-matched client_id on outbound rows; `recordCall()` stores the transcript for inbound ones, leaving client_id null. Migration 067. Outbound rows are written by `AI-OS/scripts/outbound_call.py check`, not the webhook; the app labels each row Inbound/Outbound in `CallRecordings`. One row per Lisa call, written by `/api/vapi-call-ended` under the service role, admin-read only. No FK to invoices on purpose. **Holds no audio:** recordings stay in Vapi's private storage and are fetched on demand via `GET https://api.vapi.ai/call/{id}/mono-recording` (private key, `settings.vapi_private_key` or `VAPI_PRIVATE_KEY`), whose 302 `Location` is a short-lived signed URL the app plays directly. Read the redirect, never follow it with the Bearer header attached. Calls before 2026-10-27 are linked only where an abandoned-call note carried the id. **`callback_asked_at`, `callback_due`, `callback_note`, `callback_queue_id` (migration 136, v1.96.4)**: a callback asked for or promised on this call, when they asked for it, the words, and the `call_queue` row that returns it (null when Jake was told instead); written by `api/_lib/callback-queue.js`.
- `change_orders` — migration 111. id uuid, invoice_id (FK invoices, cascade), seq (unique per invoice; shown as `INV####-CO<seq>`), items jsonb `[{name, desc, qty, price, taxable}]`, note, photos jsonb `[{url, job_photo_id}]` (v1.55.0: new photos are uploaded to the `job-photos` bucket and also filed as a `job_photos` row on the invoice, caption `Change order N`; picking a job photo only references it; the public read returns https URLs only), status `draft|sent|approved|declined`, view_token (unique, >= 16 chars, the `/co/<token>` link), sent_at/sent_to (phone)/sent_email, approved_at/approved_via (`signature|sms`)/approved_name/signature_data/approval_message, declined_at, applied_at (lines added to the invoice; null after an approval means adding them failed), owner_id, created_at, updated_at. RLS: admin all; the job's assigned/commission tech (`is_my_assigned_job`) may read, insert and update while `draft|sent`, never approve or delete. Approval only through the service role in `api/_lib/change-order.js`. Not an `invoices` row on purpose: no number, not in lists or reports, untouched by the invoice triggers and writers. **Keyed on the job's invoice; the converted estimate shares them (v1.58.0):** `jobInvoiceId()` in `src/ChangeOrders.jsx` (and `jobInvoiceIdFor()` in `api/public-invoice.js`) maps an estimate to its `converted_to_id`, else the same-number INV; an unapproved estimate has none. The estimate's own items stay frozen; approved change orders are listed under them as add-ons (`ChangeOrderAddenda`, `drawChangeOrders()` in the PDF) with the job total. **The invoice side is labelled, not locked (v1.64.0; v1.59.0 to v1.63.3 locked it).** On an invoice whose linked estimate is approved/converted (`lockedEst` = `signedEstimateFor()` in `src/ChangeOrders.jsx`, admin only), `lineKinds` labels each line `estimate` (matches the estimate's lines by name, desc, qty, price), `co` (carries the `CO_MARK_RE` mark) or `loose` (anything else, including an edited estimate line). Labels only: Jake edits, deletes and adds freely (a verbal OK is enough), and +, Price Book, the invoice AI `add_items` and the header AI `add_line_items` / `handleGlobalAIAction` `add_items` write straight to the invoice. A change order is optional, via the card's + Change order. The signed **estimate** stays frozen: the header AI's `add_line_items` refuses on it and points at the invoice or `draft_change_order`. **Deleting (v1.64.1):** the x on each row of `ChangeOrdersCard` deletes any change order after a confirm (admin RLS allows it). For an approved, applied one, `onDeleted` -> `removeChangeOrderLines()` in `InvoiceForm` also removes its `CO_MARK_RE` lines with that seq: from the form on the invoice, or from the estimate through `handleGlobalAIAction` `set_items` on a fresh copy of the invoice. It logs `invoice_events` `change_order_deleted` (meta seq, label, status). **Get signature now (in person)** (v1.60.2: `ChangeOrderSendSheet` `onSignNow` -> `InPersonSignatureModal` with `co`, which shows the lines and asks the printed name -> `approveWithoutCustomer({ signature, name })` -> `approveChangeOrderInApp(row, { signature, name })`, `approved_via` 'signature', history meta `inPerson`) and **Add to invoice without approval** (`approveWithoutCustomer()` -> `approveChangeOrderInApp()`) marks the row approved with `approved_via` null (no migration: the check allows null, and null means "added by HI Grade") and `applied_at` now, and the open form appends `coInvoiceLines()` and saves, so the server never writes items under an open form for it.
- `google_credentials` — the app's server-side Google OAuth refresh token, plus `calendar_id` (the write target, must match the receptionist's Apps Script) and `read_calendar_ids` (every calendar the Calendar tab displays). Migration 045/046.

### Helper functions and RPCs
- `is_admin()` / `is_admin_uid(uid)` — SECURITY DEFINER; the second breaks RLS recursion in profiles policies
- `is_my_assigned_job(invoice_id text)` / `is_my_assigned_client(client_id uuid)` — SECURITY DEFINER, STABLE, migration 069. The access key for every child row of an invoice. Definer on purpose: a policy on `invoice_items` that queried `invoices` directly would re-enter the invoices policies per row. Both answer one yes/no question about the caller's own assignments and leak nothing about anyone else's work.
- `is_privileged_setting(key text)` — IMMUTABLE, migration 070. The `settings` read deny-list.
- `admin_owner_ids()` — SECURITY DEFINER, migration 043. Admin user ids, used by the shared price book policy. Reading `profiles` under RLS from another table's policy can silently return nothing, hence the definer.
- `set_owner_id()` — trigger, stamps owner_id on insert. **Returns NULL under the service-role key** (`auth.uid()` is null), which is how down-payment invoices ended up invisible — see migration 037.
- `save_invoice_with_items(...)` — the main upsert. Redefined by seven migrations; rebuild it from its live definition, never from an old file.
- `default_assigned_tech()` — trigger, migration 058. A new invoice row with no `assigned_tech_id` gets its `owner_id`, so every document starts assigned to whoever created it (Jake for his own and for Lisa's leads, a plumber for theirs).
- `enforce_invoice_id_type()` — trigger, migration 039. An `EST` row is an estimate and an `INV` row is an invoice; blocks any write that would introduce a mismatch, grandfathers rows already mismatched.
- `bump_doc_num(n)` — advance-only shared counter, migration 040
- `canonical_payment_method(text)` + `payments_canonical_method()` — function and BEFORE INSERT OR UPDATE trigger on `payments`, migrations 061 and 064, **both applied and verified 2026-10-20** (trigger present in `pg_trigger`; folding proven on 28 inputs that match `canonicalMethod()` exactly; trigger proven to fire by an `update` inside a rolled-back transaction). Folds a method spelling to one of the eight canonical labels and **leaves an unrecognised value alone**. Mirrors `canonicalMethod()` in `src/paymentMethods.js`; change the two together. A trigger and not a check constraint on purpose, so restoring an old backup cannot fail hard on a label nobody anticipated. Never use `initcap()` here — it turns `PAYPAL` into `Paypal`.
- `visits[]` entries are `{ id, start, minutes, label, kind, eventId, builtBy, pending? }`. `kind` is `job` / `estimate` / `emergency` and drives the Google event colour; absent, it falls back to the document type, so nothing needed backfilling when it was added. `builtBy: "app"` marks an event this app created — only those get their description and location patched on a reschedule, so a booking from Lisa keeps the caller's own words. Both live in the jsonb, so neither cost a migration.
- `sync_visits_to_calendar()` — AFTER INSERT OR UPDATE OF `visits` trigger `zz_invoices_sync_visits_calendar`, migration 134 (v1.96.0). Posts `sync_visits` to `/api/gcal` when an upcoming visit has no `eventId` or is `pending`. **It never deletes an event**: a stale app form saves a visit list back without a visit added elsewhere, so a missing visit is not a cancel. A writer that cancels deletes its own event (`cancel_visit` in AI-OS `agent-writes.js` posts `delete` with the webhook secret). **Any writer outside the app that moves a visit must set `pending: true` on it**, or the app's sweep reads Google's old time back over the move.
- `sync_first_visit()` — trigger, migration 044. Mirrors the earliest entry of `invoices.visits` into `gcal_date` / `gcal_event_id` / `gcal_duration_minutes`. Runs only when `visits` is a non-empty array, so the AI receptionist writing `gcal_date` directly on a lead is left alone.
- `create_estimate_from_lead(...)` / `capture_abandoned_call(...)` — AI receptionist. Since migration 065 a booked appointment is written as a one-entry `visits` array in the same INSERT (kind `estimate`, no `builtBy`, `eventId` null until `set_invoice_gcal_event()` fills it), and since 066 numbers come from `allocate_doc_number()`.
- `set_invoice_internal_notes(...)`, `set_invoice_gcal_event(...)`, `push_invoice_to_calendar(...)`, `notify_owner_of_lead(...)`, `propagate_client_to_invoices(...)`, `lookup_client_by_phone(...)`, `log_client_message(...)`, `client_message_thread(...)`

**`src/App.jsx` and `src/db.js` are not the only writers to `invoices`.** The AI
receptionist inserts through SECURITY DEFINER RPCs called straight from Vapi and
from serverless routes, so no front-end guard applies to them and a JS-only grep
never finds them. This has already caused two production breaks. Before changing
anything about how documents are numbered, identified, typed or scheduled, read
**"Writers outside the app"** in `HANDOFF.md`.

## Document numbering (migration 040)
One shared sequence for both types, so a converted estimate keeps its number:
EST1000 becomes INV1000. The number identifies the **job**, not the document —
that is what makes it collision-proof, since a number is issued once. Invoice
numbers are therefore not contiguous, which was an accepted trade-off.

- Mint via `mintDocId(type)` in App.jsx, which draws from `nextDocNumRef`.
- Never mint from `nextNumRef` / `nextEstimateNumRef`. They are dead.
- Never assign `nextDocNumRef` downwards; use `bumpDocNum()`, which only raises.
- **A duplicate is a new job (v1.60.3).** `duplicateInvoice` clears `convertedToId`, `downPaymentInvoiceId`, `signatureData`/`signedAt` (the old code cleared non-existent `signature`/`signatureDate`), decline, completion and timestamps. Copies made earlier carry their source's link; `staleConversionLink()` in `src/ChangeOrders.jsx` detects them (duplicated from a document with the same link, or another estimate with the invoice's number claims it), `InvoiceForm` clears the link on open and saves, and `jobInvoiceId()` / `signedEstimateFor()` ignore stale links and prefer the same-number estimate.
- **A new document never lands on an existing number (v1.60.1).** `save_invoice_with_items` upserts, so a new save with a used id overwrites that job. `mintDocId()` skips any number an EST or INV row (live or soft-deleted) already uses, and `db.upsertInvoice(inv, true)` refuses with `ID_TAKEN` when the id exists. Only pass `isNew = true` for a brand-new document. EST1201 was converted onto the existing INV1200 on 2026-11-09 this way (the pairing free-check failed, and the counter handed back 1200).
- **A paired invoice with nothing linked to it is a half-finished conversion** (v1.42.1). Since v1.42.3 the cross-link button pairs by number too when no link is stored (`linkedDoc` in `InvoiceForm`): the invoice shows `← EST####`, and the estimate shows `→ INV####` marked `unfinished`, whose tap runs the finish path. Without it an unlinked invoice showed `→ Estimate`, which deletes the invoice. Under shared numbering INV1070 can only be EST1070's conversion, so `convertInvoice` finishes the job (links the estimate, clears what moved) instead of minting a second invoice. v1.35.3 to v1.42.0 left one of these behind on every in-app conversion.
- Documents below 1000 predate this. The old scheme ran two independent
  sequences, so `INV0767` and `EST0767` are both real and unrelated. Conversion
  checks whether the paired id is free and falls back to a fresh number when it
  is not; legacy pairs stay linked by the cross-link button instead.

## Migrations applied (in order)
- **001–016** — foundational schema, items, payments, saved items, versions, events, PayPal, notifications, auth lockdown, estimate down payments
- **017** — multi-user: profiles, owner_id, RLS scoping, admin role, View-as. **The file is not in the repo**; it was applied directly in the SQL editor. Reconstruct from the live schema if you need it.
- **018–022** — ai_chat_history, client_versions, estimate counter fix, propagate fix, address unit
- **023–036** — AI receptionist: lead capture, auto-pricing, appointments, SMS/email alerts, caller ID, calendar webhook, message log, abandoned-call capture, phone lookup
- **037** — backfill invoices orphaned by the missing `owner_id`
- **038** — calendar timezone fix
- **039** — id/type trigger
- **040** — shared document number
- **041** — put the AI receptionist on the shared counter
- **042** — `gcal_duration_minutes` on invoices, so a scheduled job's length survives without Google
- **043** — shared price book: `admin_owner_ids()` plus a widening SELECT policy on `saved_items`
- **044** — `visits` jsonb: a job can be scheduled across several appointments
- **045–046** — server-side Google OAuth (`google_credentials`), and the shared Work calendar as the single write target. **Since 2026-11-09 the write target is the business calendar `higradeplumbing@gmail.com`** (data change, no migration): `calendar_id` = it, `read_calendar_ids` = primary + Work + it, and the Apps Script `CAL_ID` matches. Work stays in the read list so jobs booked there before the switch still block time and still move or cancel (`onEventCalendar` tries every read calendar)
- **047** — the calendar callback writes into `visits` instead of `gcal_event_id`, which the `sync_first_visit` trigger was overwriting
- **048** — stop `save_invoice_with_items` restamping `gcal_date` as UTC
- **049–050** — lead timestamps in Hawaii time, and a backfill of the ten rows already written wrong
- **051** — inbound SMS media and alerts
- **052** — `push_invoice_to_calendar()` rewritten to match `buildCalendarEvent()` in `src/App.jsx`: title `Work · Client · Document`, the whole job site in the location field, line-item names as a SCOPE block, the document's real type instead of a hardcoded "Estimate", and a `colorId` in the webhook payload
- **053** — `assigned_tech_id` on invoices for the per-tech KPI scorecard: the column, a backfill from `owner_id`, a partial index, `save_invoice_with_items` taught to carry it, and `invoices_select` widened so a tech can see the jobs assigned to them. The update branch treats an absent or null key as "leave the assignment alone" and the literal string `'none'` as "clear it", so the AI receptionist's RPCs — which know nothing about the column — cannot blank out an assignment.
- **054** — apprentice competencies: `profiles.tier`, the `tech_competencies` table and its RLS. Pairs with `src/competencies.js`.
- **055** — `invoice_reminders` and the `invoice_followup_live` setting, for the daily overdue-invoice reminder script in the AI-OS repo
- **056** — declined estimates: `invoices.declined_at` / `declined_reason`, `set_estimate_declined()`, and the `estimate_valid_days` setting (30)
- **057** — the `bot_outbound_send_enabled` setting, the gate on the AI-OS bot sending a customer follow-up
- **058** — `default_assigned_tech()`, a BEFORE INSERT trigger (`zz_invoices_default_assigned_tech`, named to fire last) that fills a null `assigned_tech_id` from `owner_id`. Covers the writers that bypass `save_invoice_with_items`: the receptionist's RPCs, the PayPal down-payment insert, and converting an unassigned estimate. Insert only, so a job deliberately set to Unassigned stays that way.
- **059** — `clients.ge_half_tax`: per-client GE half tax (0.5%) default, see `src/geTax.js`
- **059 (second file)** — `059_save_invoice_internal_notes.sql`: `save_invoice_with_items` no longer drops `internal_notes`. **There are two 059 files.** `059_client_ge_half_tax.sql` sorts first and does not touch the function, so the order is harmless, but any tool that assumes one file per number will mis-order them. Do not renumber either — both are committed and applied.
- **060** — `allocate_doc_number()`: document numbers handed out by the database under a row lock, instead of computed in the browser from the snapshot loaded at app start
- **061** — **applied and verified 2026-10-20.** `canonical_payment_method()` and the `trg_payments_canonical_method` trigger on `payments`, so one payment method has one spelling no matter which writer stored it. Pairs with `src/paymentMethods.js`, which normalizes every read and write inside the app — the app was already correct without the trigger; this closes the writers that bypass it (the Telegram manager, ad-hoc REST or psql, a restore that skips `backup.js`). Its repair `update` touched 0 rows, as expected on a database repaired on 2026-10-16.
- **062** — `invoices.lead_channel`: where a lead came from, as a column you can group by, so marketing can be judged on revenue rather than lead counts. Deliberately does **not** reuse `invoices.source`, because `trg_notify_owner_of_lead` (026) and `trg_push_lead_appointment` (033) both key off `source = 'ai_lead'`.
- **063** — two bugs found by actually inserting a lead row: `create_estimate_from_lead` never set `owner_id`, so under anon/service_role auth (`auth.uid()` null) the estimate landed with a null owner, failed the `invoices_select` policy, and was invisible to Jake in his own app while still emailing him. Also fixes the lead appointment being stamped in the wrong zone.
- **064** — **applied and verified 2026-10-20.** Corrects one divergence in 061: `canonical_payment_method('   ')` returned `'   '` where the JS returns `''`, because 061 detected the blank and then handed back its argument instead of the trimmed value. A method of three spaces is worse than an empty one — it is falsy in neither language, so it survives `<> ''` guards while displaying as nothing. Parity is now exact on 28 inputs; `null` still returns `null`, which is deliberate and not a divergence.
- `20260515_job_photos.sql`, `20260515_price_book_seed.sql` — date-named, apply after the numbered set

- **065** — **applied 2026-10-27; visits and Hawaii time verified live, numbering was NOT** — its exact-text match on the numbering block missed the live definition (likely whitespace) and skipped it. 066 does that part. `create_estimate_from_lead` writes `visits` when Lisa books, so her jobs are visible to the calendar sync, the manager bot and the chat agent. Patches the live definition (041 pattern) because **062 and 063 were written from an old copy of the function** and, if that copy is live, undid 049 (Hawaii time) and the shared counter; 065 restores both, each only if the old text is present. Tested on a local Postgres 16 against the 063 text, a variant with 049 already applied, and a mismatched variant (aborts, nothing changed).

- **066** — **applied and verified 2026-10-27** (live definition calls `allocate_doc_number()` and no longer references `next_estimate_num`). Puts `create_estimate_from_lead` on `allocate_doc_number()`, finding the old numbering block by its first and last lines rather than exact text. Checked live before writing: the function still read `next_estimate_num`. Tested locally against a definition 065 had skipped.

- **067** — **applied 2026-10-27; recordings confirmed playing by Jake 2026-10-29.** `vapi_calls`, admin-read RLS, and a backfill of the call ids abandoned-call notes already carried. Tested locally, safe to re-run.

- **068** — `call_queue`: Lisa's outbound queue.
- **069** — assigned tech can work the job: line items, pricing, client record, photos and history keyed off `assigned_tech_id` (`is_my_assigned_job`, `is_my_assigned_client`). Also stopped `owner_id` restamping on conflict.
- **070** — `settings` no longer readable/writable by every login; `is_privileged_setting()` deny-list, counters carved out.
- **071** — competency self-assessment: `self_level` / `self_note`, with the `guard_competency_signoff` trigger.
- **072** — `time_entries`, the GPS time clock; distance and on-site computed server-side.
- **073** — owner SMS alert when a shift computes off-site (`send_owner_sms()`).
- **074** — `log_client_message` overload, from a concurrent session.
- **075** — `tech_pay` (hourly_rate, commission_pct), `invoices.commission_tech_id` / `material_cost`, `guard_invoice_commission`.

**On disk but not in this list:** `076_call_queue_suggested.sql` and `077_lead_name_phone_transfer.sql` are uncommitted drafts from a parallel session (applied state unchecked). `078_apprentice_hourly_rate.sql` sets the apprentice's $25/hr and is written but **not applied**: it raises until the Auth login for kmakaula23@gmail.com exists.

- **079** — **applied 2026-10-27.** Merged the duplicate Les Lee client: the "Missed call - no name given" row (bfe6491a) had 3 inbound `client_messages`; they now point at the real row 7a188e28 and the junk row is deleted. Guarded to delete only a `Missed call` placeholder with no email or phone.
- **080** — **applied 2026-10-27.** `tech_commission_tiers` (tech_id, threshold_cents, rate_pct; unique per tech and threshold; self-or-admin read, admin write). Apprentice seeded 0 -> 15%, $1,500 -> 18%, $3,000 -> 20%. **Read by `PayrollCard` since v1.27.4** (`src/commissionTiers.js`): thresholds are weekly (Mon-Sun) collected on the tech's paid commission jobs, the tier reached applies to the whole week (not marginal), commission = rate x (collected - parts cost). `tech_pay.commission_pct` is the flat fallback only when a tech has no tier rows.
- **081** — **applied 2026-10-27.** `invoice_items` is reachable only by admin (`invoice_items_admin`) or the assigned tech on a non-deleted job (`invoice_items_assigned`, 069). The `owner_id`-keyed `invoice_items_select` and `invoice_items_modify` are dropped, so a `commission_tech_id` who is not the assigned tech can neither read nor write that job's items.

- **082** — **applied 2026-10-27.** `profiles_tier_check` widened to `pending | apprentice | technician | service_tech | journeyman | admin`. A text CHECK, not a Postgres enum. Additive, touches no policy.
- **083** — **written and dry-run 2026-10-27, NOT applied** (apply when the `/welcome` build deploys). `handle_new_user()` files new logins as tier `pending`; `complete_my_onboarding(name)` lets a pending person set his own `display_name` (profiles has no self-update policy). Exercised as the test journeyman inside a rolled-back transaction: name set, self tier write refused, rollback left the live rows unchanged.
- **083** applied 2026-10-27 (with 078, Kaulana's $25/hr).
- **084** — **applied 2026-10-27.** Merged `technician` into `service_tech`: rows updated, `profiles_tier_check` is now `pending | apprentice | service_tech | journeyman | admin`, column default `service_tech`.
- **085** — **written, applied state unchecked.** Sets Kaulana (kmakaula23@gmail.com) to tier `apprentice`; raises if the row is missing.

- **086** — **applied and verified 2026-10-27.** `invoices_select` also admits `commission_tech_id = auth.uid()` (non-deleted). SELECT only: no write policy, and `invoice_items` stays assigned-tech/admin (081), so a commission-only tech sees the job but not its line items. The form is view-only for him (`commissionOnly` in `InvoiceForm`).
- **View-as is not impersonation.** `filteredData` in `App()` narrows data already loaded as the admin; RLS never runs as the viewed user. Its invoice match must mirror `invoices_select` (owner / assigned / commission) or a tech's view comes up empty (fixed v1.27.4).
- **087** — **applied 2026-10-27.** `invoices.material_entries` jsonb `[{id, desc, amount}]`; `material_cost` is their sum, written together by `db.setInvoiceMaterialEntries()`. `guard_invoice_commission` rebuilt from its live definition to pin the new column.

- **088** — **applied 2026-10-27.** `client_messages.read_at` for the Messages tab; backfilled read.
- **089** — **applied 2026-10-27.** `job_photos_type_check` widened to `before | after | other | photo | video`. Without it every texted attachment failed to attach to its estimate (051's `attach_media_to_recent_estimate` inserts `photo` / `video`). `client_messages.media` entries are `{url,type,bytes,twilio_media_sid}` or, after two failed re-hosts, `{failed:true,twilio_url,type,twilio_media_sid}`.

- **090** — **applied and verified 2026-10-27.** The commission tech works the job like the assigned tech: `is_my_assigned_job()` / `is_my_assigned_client()` also match `commission_tech_id` (so items, payments, versions, events, client follow at once; the names still say "assigned"), `invoices_update_commission` policy, and `guard_invoice_assignment()` trigger pins `assigned_tech_id` for a commission-only editor. Supersedes the 086 "view-only" note and the old `commissionOnly` form lock. Apprentice limits (no delete, payments, signatures) are UI-only (`viewerTier` in `InvoiceForm`) because `save_invoice_with_items` needs payments writable. Line-item edits by a non-admin are logged by `db.upsertInvoice` as `invoice_events` kind `items_edited`, meta `{editor_id, editor_name, tier, changes:[{op,name,...}]}`; History shows them with an "Edited by apprentice" badge.

- **091** — **applied 2026-10-27.** `invoice_versions.event_type` (`line_item_added` | `line_item_deleted` | `email_sent` | `sms_sent`, null for plain saves and manual snapshots), `triggered_by` (uuid), `triggered_by_name`, `triggered_by_tier`. Written by `db.recordInvoiceVersion(inv, sentTo, note, eventType)`; `snapshotEvent()` in `InvoiceForm` is the form-side caller. No unsaved document is snapshotted (no row to reference).

- **092** — **applied and verified 2026-10-27.** Day clock. `time_entries_kind_check` now allows `day`; `time_entries_day_no_invoice` forces `invoice_id` null for it; the one-open index `time_entries_one_open_per_tech` is limited to `kind <> 'day'` and a new `time_entries_one_open_day_per_tech` covers `kind = 'day'`, so a person can have one open day clock and one open job-type shift at once. A day entry spans the job entries inside it, so **paid hours must never be day + job**: `TC.dayBreakdown()` / `TC.paidMinutes()` in `src/timeclock.js` count each local date once (day clock if present, else job-type shifts). `db.loadOpenTimeEntry()` excludes `day`; `db.loadOpenDayEntry()` returns it. Dry-run exercised as the test journeyman: day and job open together, second open day refused.

- **093** — **applied 2026-10-27.** `vapi_calls.direction`; `call_queue.approval` (`approved`|`denied`, written by the manager bot from a Telegram APPROVE/CANCEL reply), `approval_asked_at`, `notified` (call-summary email sent). The outbound runner will not dial without an approval; see `references/ai-receptionist.md` in AI-OS.
- **094** — **applied and verified 2026-10-27.** `invoices.apprentice_id` (display only, no RLS effect, not in `save_invoice_with_items`). `default_assigned_tech()` also stamps it from `settings.default_apprentice_id` when the new row's owner is an admin; blank or non-uuid setting is ignored. Set in Settings > Default Apprentice. Seeded to Kaulana. Proven in a rolled-back insert: admin-owned row got it, plumber-owned row did not.

- **095** — **applied and verified 2026-10-27.** `invoices_select` also admits `apprentice_id = auth.uid()` (non-deleted). SELECT only: no write policy, and `is_my_assigned_job()` / `is_my_assigned_client()` are untouched, so the apprentice sees the job header on his list and calendar but not its line items, payments or client record. Supersedes the "not an access key" note on 094. `filteredData` View-as mirrors it.

- **096** — **applied and verified 2026-10-27.** `vapi_calls.summary` (text). `direction` was already there from 093.
- **097** — **applied 2026-10-27.** `time_activity`, see the schema entry. Dry-run and exercised as the test journeyman (own insert and close allowed, insert for another tech refused).

- **098** — **applied and verified 2026-10-28.** `default_assigned_tech()` checks the default apprentice against `public.profiles`, not `auth.users`. 094 queried `auth.users` from a SECURITY INVOKER trigger; `authenticated` cannot read it, so every admin-owned invoice INSERT failed with "permission denied for table users". **Never reference `auth.users` in a trigger or policy that runs as the caller.**

- **099** — **applied and verified 2026-10-28.** `delete_gcal_events_on_soft_delete()` + BEFORE UPDATE OF deleted_at trigger `aa_invoices_delete_gcal_events`. When `deleted_at` goes null -> set, every event id on the row (`gcal_event_id` and `visits[].eventId`) is deleted via `net.http_post` to `/api/gcal` (`op: delete`, `Authorization: Bearer <settings.sms_webhook_secret>`, the only op that accepts the secret), and `gcal_event_id`, `gcal_date`, `gcal_duration_minutes`, `visits` are nulled. pg_net sends on commit and does not retry. An event id still referenced by another non-deleted document is left alone: the app's invoice -> estimate conversion saves the new estimate with the same visits, then soft-deletes the source. Restoring a deleted document does not recreate its event. Base URL from `settings.app_base_url`, default the Vercel domain.

- **100** — **applied and verified 2026-10-28.** `invoices.estimator_items` jsonb and `estimator_approval` text (null | approved | declined, check constraint). See the schema entry. Dry-run first, then constraint exercised in a rolled-back transaction.

- **101** — **applied and verified 2026-10-28.** `sms_drip_queue` (phone, call_id, message_index, message, scheduled_at, sent_at, stopped_at, stop_reason). Written by `api/vapi-call-ended.js` when `shouldQueueDrip()` approves an outbound call (v1.39.7: no estimate filed, no opt-out phrase, 5+ customer words or voicemail/no-answer; reason logged, not stored) (rows for messages 2 and 3; message 1 is sent immediately). **Inbound calls (v1.39.8) use the same gate: the kickoff text is message 1, so only 2 and 3 are queued; if the kickoff was not sent, all three are queued with message 1 due now.**, stopped by `api/sms-inbound.js` on any reply, sent by `AI-OS/scripts/sms_drip.py`. RLS on, no policies: service role only. `sms_drip.py` logs messages 2 and 3 to `client_messages` since v1.39.7. `stop_reason` values: `customer_replied` (any text back, `api/sms-inbound.js`), `customer_declined` (they said no on a call, v1.96.3), `booked` / `new_estimate` (the sender, AI-OS `scripts/sms_drip.py`).

- **102** — **applied 2026-10-28 (per AI-OS STATUS; not re-verified here).** `push_invoice_to_calendar()` raises `INVALID_STATE` when the invoice's `client_name` is blank instead of titling the event 'Job', a database backstop for the blank-invoice bug. Documented late, 2026-10-29: it shipped without a CLAUDE.md line, which is what the `docs-updated` CI check now catches.

- **103** — **applied and verified 2026-10-29.** `clients.blacklisted` boolean default false, `clients.blacklist_reason` text. See the schema entry.

- **104** — applied 2026-10-29, **file removed in v1.41.1** with the Google review feature. The `settings.google_review_link` row may still exist in the database; nothing reads it.

- **105** — **written 2026-10-29.** `invoices_client_name_not_empty`: `check (deleted_at is not null or client_name is null or btrim(client_name) <> '')`. Backstop for the autosave guard in `flushAutoSaveRef` (v1.41.0), which stops a new document being saved until a client name exists. Soft-deleted rows are exempt because 62 blank ones already exist (all soft-deleted); restoring one needs a name first. `save_invoice_with_items` turns a null name into `''`, so a blank save now raises a check violation instead of storing a blank row.

- **106** — **applied and verified 2026-10-31.** `default_assigned_tech()` reads the owner's own `settings` key `default_apprentice_id:<owner uuid>` first, then the original `default_apprentice_id` for admins only; skips a uuid that is not a profile or is the owner himself. Settings readable by techs (not on the 070 deny-list), so a tech's own INSERT can read his key; writes stay admin. Guarded: refuses to run unless the live function still has 098's lines (confirmed by re-running it, which correctly self-refused with "already applied"). Verified live, as a real non-admin via a rolled-back transaction: a tech's own per-lead key wins over the admin default, a self-referencing key is correctly skipped, and Jake's own insert still falls back to the admin-wide default.

- **107** — **applied and verified 2026-11-02.** `call_queue.approval_token` text, nullable, unique partial index. Minted by `appPlaceCall` in `api/sms-inbound.js` (`randomBytes(12).toString('base64url')`) and returned as `approvalLink` (`/approve-call?token=`); rows queued before 107 or by `scripts/outbound_call.py` have none. **The link only works once the runner has stamped `approval_asked_at`**, which `appPlaceCall` deliberately does not do (a stamp at queue time makes the runner think approval is already pending and refuse to dial). Until then the page says the call is not waiting yet. To make the link useful, `outbound_call.py` must include it in its Telegram APPROVE request; that change is in the AI-OS repo and is not made.

- **108** — **applied and verified 2026-11-02.** `vapi_calls.client_id` uuid, `transcript` text, `call_queue_id` bigint, all nullable, no foreign keys, no policy change (still admin-read). Feeds the Calls tab (`src/CallsTab.jsx`). Dry-run first, then columns confirmed in `information_schema`.

- **109** — **applied and verified 2026-11-03.** `clients.first_name`, `last_name`, `company_name` (nullable text). Backfill splits a plain personal name on its first space and skips names matching LLC/Inc/Corp/Construction/Contracting/Services/Company/Co.; it is naive (e.g. "AOAO Honolulu Tower" got first_name AOAO), so correct odd rows in the client editor. Three clients set by id (Sand & Sawdust, Gaeta, Megill). `db.js` reads them as `firstName`/`lastName`/`companyName` and writes them only when the caller supplies a string.

- **110** — **applied and verified 2026-11-03.** `clients.lisa_autoreply` boolean not null default true (all 308 existing clients read on). `autoReply()` in `api/_lib/sms-agent.js` returns early when it is false. Admin-only "Lisa" pill toggle (`LisaToggle` in `src/Messages.jsx`, shown in the Messages tab thread header and atop `ClientThread`), written by `db.setClientLisaAutoreply()`. Dry-run first, then column and default confirmed.

- **111** — **applied and verified 2026-11-08.** `change_orders` table with RLS: admin full access; assigned/commission tech can read, insert (draft/sent only), and update (draft/sent only) on their own jobs — approval only comes through the service role. `sent_email` and `photos` columns present. Dry-run clean; verified: journeyman insert on unassigned job blocked, Jake insert+read-back succeeded (view_token 30 chars, seq 1, status draft), all rolled back. Next migration was 112.

- **112** — **applied and verified 2026-11-08.** `invoices.job_started_on` / `job_completed_on` (date, nullable). No RLS change. Dry-run clean; both columns confirmed as type `date` in `information_schema`; Jake update on INV1200 returned `job_completed_on: 2026-11-08`, rolled back. Next migration was 113.

- **113** — **applied and verified 2026-11-08.** `lookup_client_by_phone` now also returns `appointments`: the caller's next 5 visits from `invoices.visits` (today in Hawaii onward, non-deleted invoices and estimates, with start, minutes, what, on_calendar, document). Everything else in the return object is unchanged. Added after Lisa could not tell Javier De la Cuba his 9am visit existed. Verified read-only by replaying the query as of 2026-11-06 (returned INV1084, skipped deleted EST1058). Lisa's prompt got an "[Existing appointments]" section the same day. Next migration was 114.

- **114** — **applied and verified 2026-11-08.** `request_visit_change(p_secret, p_phone, p_action, p_visit_start, p_new_time, p_reason)` backs Lisa's `rescheduleAppointment` and `cancelAppointment` Vapi tools. It is a REQUEST, not a change: it writes nothing to `invoices`, so the calendar and `visits` stay in sync. It inserts a `notifications` row (type `visit_change`, push fan-out), an `invoice_events` row (`visit_change_requested`) and emails `settings.lead_notify_to`; Jake makes the change in the app. Caller is resolved from caller ID, so a request can only name the caller's own visits. Returns `{ok:false, reason}` (no_account, no_appointment, which_one, bad_time) instead of raising; a repeat within 30 min returns `duplicate:true`. Verified in a rolled-back transaction: reschedule, cancel, duplicate, bad time, unknown caller, two visits, bad secret; visit untouched; cleanup confirmed. Next migration is 115.

- **113** — **applied and verified 2026-11-09.** `invoices.created_via` / `created_from` / `created_by` and the `aa_invoices_stamp_origin` BEFORE INSERT trigger (`stamp_document_origin()`), see the schema entry. Backfills `lisa_*` from `source`/`lead_channel` and `app_conversion` from conversion links. Dry-run clean; columns confirmed (text/uuid); service-role insert → `outside_app`, Jake insert → `app` + correct uuid, both rolled back. Counts: 840 null (pre-tracking), 166 `app_conversion`, 26 `lisa_phone`, 5 `lisa_web`, 2 `lisa_sms`. *(Note: two separate changes share the number 113 in this file — the lookup_client_by_phone appointments entry above and this schema migration. Next migration is 114.)*

- **115** — **applied and verified 2026-11-09.** `public.yelp_threads` (`lead_id` text PK, `first_name`, `messages` jsonb `[{role: consumer|business, text, at}]`, `replies_sent`, `phone`, `email`, `held_reason`, timestamps): one row per Yelp lead conversation, so Lisa can answer message three having read one and two, and so a thread has a reply ceiling. RLS on with no policies: service role only. Dry-run clean; proven on a throwaway row (service role reads it, anon gets `[]`), then deleted. Needed `notify pgrst, 'reload schema'` before PostgREST saw it. Next migration was 116.

- **116** — **applied and verified 2026-11-09.** `yelp_threads` gains `client_id` (uuid, FK `clients`, on delete set null), `match_level` (check `phone` | `address` | `name`), `address` and `estimate_id` (text, since `invoices.id` is text). Ties a Yelp thread to the matched client and the visit Lisa booked from it, so one thread can never book twice. No RLS change. Dry-run clean; the four columns confirmed in `information_schema` after a schema reload. Next migration is 117.

- **118** — `118_yelp_followup_tracking.sql`, **applied 2026-11-09 (per commit bd30fb7, v1.68.0).** `yelp_threads.second_message_sent_at`, `call_queued_at` (timestamptz), `service_summary` (text), for the Yelp follow-up cron (`scripts/yelp_followup.py` in AI-OS) and `saveBumpSent()`. No RLS change. Earlier listed here by mistake as a second 116 file; there is only one 116 (`116_yelp_thread_client.sql`).

- **117** — **applied and verified 2026-11-09.** `yelp_threads.form` (text): the Yelp quote form summary, refreshed whenever a Zap sends form fields, given to every Lisa reply (v1.65.0). No RLS change. Dry-run clean; column confirmed after a schema reload. Next migration is 118.

- **119** — **applied and verified 2026-11-09.** One calendar event per Lisa booking. Every Lisa booking fired two pushes (the `trg_push_lead_appointment` insert trigger plus the explicit `push_invoice_to_calendar()` call in `yelp-booking.js` / `sms-agent.js`); the `gcal_event_id` guard is filled by the async Apps Script callback seconds later, so both passed and Dan (EST1204) got two events. New `public.calendar_push_claims` (`invoice_id` PK, `queued_at`; RLS on, no policies): the function claims the job before posting and skips while a claim under 10 minutes old is open. The trigger is now a DEFERRED constraint trigger, so it fires at commit after the line items exist and the event gets its real title and SCOPE. Function body was taken from the LIVE definition, which does not carry migration 102's client_name check. Dry-run proved first push `queued`, second `skipped`. Next migration is 120.

- **120** — **applied and verified 2026-11-09.** `yelp_threads.progress_alert_at` (timestamptz): stamped when Lisa's "thread going nowhere" Telegram goes out (more than 8 replies, no quote, no phone or address, no booking), so it fires once per thread. No RLS change. Column confirmed after a schema reload. Next migration is 121.

- **121** — **applied and verified 2026-11-09.** Policy `yelp_threads_admin_select`: admins (`is_admin()`) may SELECT `yelp_threads`, so the AI header tool `yelp_threads` works. Writes stay service-role only. Verified: anon still gets `[]`. Next migration is 122.

- **122** — **applied and verified 2026-11-09.** One brain per client. `client_id_for_phone(phone)` (unique match on last 10 digits of `phone`/`mobile`, else null; revoked from all API roles). Trigger `link_client_by_phone` (BEFORE INSERT, and on phone change) fills `client_id` on `vapi_calls`, `client_messages`, `yelp_threads` (Yelp also gets `match_level='phone'`). Backfilled: calls 1→25 of 30, texts 193→220 of 231. `client_timeline(p_client_id, p_phone, p_limit)` unions texts, calls, Yelp messages and `invoice_events` sent; admin or service role only (anon gets 42501).

- **123** — **applied and verified 2026-11-09.** `client_timeline` split into `client_timeline_internal` (no gate, revoked from all) and the gated public wrapper. `lookup_client_by_phone()` (body from the LIVE definition) returns `recent_contact` (last 10 items, 30 days) for found AND not-found numbers. Verified: Dan's number returns 10 items. Next migration is 124.

- **125** — **applied and verified 2026-11-11.** `split_client_name` trigger on `clients` (before insert or update of name): when first_name, last_name and company_name are all null and the name looks like a person (letters, spaces, `'.-`; no LLC / Inc / construction / test / lead words), first word to first_name, the rest to last_name. Backfilled clients created since 2026-11-03 (Dan, Ashley Bernard, Tui Scanlan, Michael Rollins, Riley); older single-word clients, many of them businesses, left alone.
- **126** — **applied and verified 2026-11-14.** `tg_split_client_name()` also splits couples: "&" / "and" allowed between first names, both first names to first_name, the last word to last_name ("Neil & Mariane Hannahs" -> "Neil & Mariane" / "Hannahs"; "Neil & Mariane" -> first only). Other names split as in 125. Tested in a rolled-back transaction.
- **127** — **applied and verified 2026-11-14.** One memory for every Lisa: `lookup_client_by_phone()` returns the whole timeline as `recent_contact` (up to 300 items, 1200 chars, no day limit), `phones`, and `appointments` including `gcal_date` bookings (not just `visits[]`). `client_timeline_internal()` matches every number on the client record (`v_phones`), not only the one passed. Verified: the Hannahs return 36 items from either number, an unknown 555 number 0. Next migration is 128.
- **128** — **applied and verified 2026-11-15.** Stripe Checkout tracking: `payments.stripe_session_id` and `payments.stripe_payment_intent_id`, with a partial unique index on the intent (`payments_stripe_intent_idx`) as the webhook dedupe key, and a plain partial index on the session. Mirrors 010 for the Stripe rail. Verified in a rolled-back transaction: a second insert of the same intent raises `unique_violation`, and the 061/064 method trigger still fires, so a Stripe `card` lands as `Credit Card`. **ACH safety: nothing writes a payment row until the money settles.** The webhook records on `payment_intent.succeeded` only, never on `checkout.session.completed`, because a bank debit can clear checkout and fail days later. Jake gets a notification at checkout time instead, so the ledger never shows paid before funds move. Next migration is 129.
- **129** — **applied 2026-11-16 (committed 2026-11-17).** Flat-rate price book: `saved_items.hours numeric(5,2)`, `material_cost numeric(10,2)`, `materials jsonb` ({item_no, name, qty, cost} at Jake's Ferguson price), so sell = max(minimum, ceil5(hours * rate + marked-up materials)). Settings `pricebook_rate` 285, `pricebook_markup` 1.5, `pricebook_markup_small` 2 (parts under `pricebook_small_under` $20), `pricebook_minimum` 225. Items without hours keep their typed price. Verified: 93 items carry hours, all five settings present.
- **130** — **applied and verified 2026-11-17.** `invoices.receipt_sent_at timestamptz`, the one-time claim for the automatic receipt (`_lib/receipt.js`). Backfilled `now()` on every invoice already `paid` (527 rows), so the deploy mailed no receipts for old jobs. `save_invoice` does not name the column, so app saves never clear it. Verified on a throwaway invoice: an old payment date is skipped, two simultaneous calls send one text. (129 is a concurrent session's price-book migration.) Next migration is 131.
- **131** — **applied and verified 2026-11-18.** `on_my_way_pings`, see the schema entry: a one-shot GPS stamp logged whenever a tech presses "On My Way," admin-only to read other techs' rows. Dry-run first, then exercised as the test journeyman in rolled-back transactions: he could insert his own ping, was refused (`42501`, not silent) inserting one under Jake's `tech_id`, and saw only his own row while Jake (admin) saw both. Next migration is 132.
- **132** — **applied and verified 2026-11-18.** `ai_chat_logs`: one row per AI chat exchange (`user_id`, `surface` line_items|header_chat|agent, `invoice_id` text no FK, `prompt`, `reply`, `actions` jsonb, `photos`, `model`). RLS: insert own rows (`user_id = auth.uid()`), everything else admin-only via `is_admin()`; techs cannot read even their own. Written by `db.logAiChat()` from `AIChatPanel` and `runAgentMessage()`; read by `src/AIChatLog.jsx` (More sheet, AI Chats, admin only).
- **133** — **applied and verified 2026-12-07.** `takeoffs` table and the private `takeoff-plans` bucket, both admin only; see the schema entry. Dry-run first, then exercised in a rolled-back block: the test journeyman was refused the insert and the upload (42501) and saw 0 rows and 0 files; Jake inserted (owner stamped) and uploaded.
- **134** — **applied and verified 2026-12-09.** Visits reach Google from the server (v1.96.0): `visit_sync_claims` + `claim_visit_sync()`, `claim_calendar_push()` (migration 119's claim as an RPC), and the `zz_invoices_sync_visits_calendar` trigger described in the schema section. Dry-run first; verified by updating a visit inside a rolled-back transaction and reading the queued `net.http_request_queue` row, then live on INV1031.
- **135** — **applied and verified 2026-12-18.** `yelp_threads.followup_stopped_at` (timestamptz) and `followup_stop_reason` (text), v1.96.3: the automatic Yelp nudge and call are over for this thread. Written by `api/_lib/yelp-followup-stop.js` when the customer said no; AI-OS `scripts/yelp_followup.py` filters on `followup_stopped_at=is.null`. No RLS change, not backfilled (threads older than 72 hours are never nudged). Dry-run first (rolled back, nothing left behind), then verified through the service-role REST door the code uses: the script's filter returned all 31 threads, and the stamp was written against a lead id that does not exist (200, zero rows).
- **136** — **applied and verified 2026-12-18.** `vapi_calls.callback_asked_at` (timestamptz), `callback_due` (timestamptz), `callback_note` (text), `callback_queue_id` (bigint), all nullable, v1.96.4: a callback asked for or promised on a phone call, recorded on the call it happened on. `callback_asked_at` is also the claim (`api/_lib/callback-queue.js` sets it only where it is null, so one report delivered twice queues one call and sends one message). `callback_due` is the time they asked for when one was said; `callback_queue_id` is the `call_queue` row that returns it, null when Jake was told instead. No RLS change. Dry-run first (rolled back), then verified through the service-role REST door the code uses, on a throwaway call row that was deleted afterwards: the first claim returned one row, the second zero.
- **124** — **applied and verified 2026-11-11.** `request_visit_change()` now says "asked on Yelp to MOVE/CANCEL" when reason starts `Yelp:` or `Requested on Yelp`, otherwise "called Lisa" as before. No signature change. Verified: function body contains both "asked on Yelp" and "called Lisa"; Dan's notification reads "Dan asked on Yelp to MOVE their visit." (wants Thu Nov 12 9AM). Existing Yelp visit_change notifications also corrected. Next migration is 125.

**There are two 113 files** (`113_lookup_client_appointments.sql` and `113_document_origin.sql`), written by two sessions on 2026-11-08/09. They touch different things (a function vs. new `invoices` columns and a trigger) and both are applied, so the order is harmless; like the two 059 files, do not renumber either.

Next migration is `135_<short_description>.sql` (076, 077 are taken on disk). **Patching a live function: match on anchors (first and last line), not on a whole block of text** — 065's whole-block match silently missed on whitespace. **Check `ls supabase/migrations/` before picking a number** — this list has twice been behind the directory, which is how 059 ended up duplicated and how 064 was first written as a second 062.

**How 061 and 062 were applied**, since hard rule 6 assumes no programmatic access: through the Supabase **Management API**, `POST /v1/projects/<ref>/database/query` with `SUPABASE_ACCESS_TOKEN`, driven by `scripts/apply-migration.py` in the AI-OS repo. That is the only one of the three doors that runs DDL — PostgREST cannot, and this project's MCP server is pinned `read_only` in `.mcp.json`. Prefer it over pasting into the dashboard.

## Employee tiers (plan, 2026-10-27 — permissions NOT built)
`profiles.tier` is pay band and scorecard today, and since 083 also the onboarding gate. It touches no RLS
policy; `role` still decides `is_admin()`. Nothing below is enforced yet except where marked built.

| tier | meant to be able to do | state |
|---|---|---|
| `pending` | nothing: sees only the Pending-setup screen until Jake assigns a tier | built (gate in `App()`, set by 083 trigger) |
| `apprentice` | limited: works jobs assigned to him (migration 069), clocks in, fills own skill sheet, own hourly rate. No pricing authority, no commission | built as described |
| `service_tech` | solo jobs, create and price his own documents, see own financials (own `tech_pay`, own commission, own revenue scorecard). No other tech's money, no admin settings | partly built: scorecard and own pay rows exist; "own financials" screen does not |
| `journeyman` | nearly full access minus admin settings: all jobs and clients, pricing, reports, no Users/Settings secrets, no pay rates of others, no deleting history | not built: only the Settings button and the check value exist |
| `admin` | everything (`role = 'admin'`) | built |

**`technician` is gone (migration 084).** It was the original spelling of Service Tech; rows were moved to `service_tech`,
the CHECK no longer allows it, and the column default is `service_tech`. Do not reintroduce it.

**To build before the tiers mean anything:** a `my_tier()` SECURITY DEFINER helper for policies (like
`is_admin_uid`, to avoid profiles RLS recursion); journeyman policies on invoices/clients/payments/reports and a
deny on `settings`/`tech_pay`/`profiles` writes; hide admin-only tabs client-side by tier; an own-financials view
for service techs; and a rule for whether tier may ever be self-changed (today only admin can write profiles).

## Invite onboarding (`/welcome`)
Invite email -> `{{ .SiteURL }}/welcome?token_hash=...&type=invite` (template text in
`docs/invite-email-template.md`, pasted into the Supabase dashboard by hand) -> `WelcomePage` calls `verifyOtp`
(also handles PKCE `?code=` and an implicit-flow hash) -> `updateUser({ password, data })` -> `complete_my_onboarding`
-> `/`. The link deliberately skips Supabase's `/verify` so mail scanners cannot spend the one-time token.
Phone lives in auth `user_metadata` only; `profiles_read` is `using (true)` so a column there would be public.
The route is matched in `App()` before the auth gate, like `/sign` and `/v/`.

## AI features
All AI calls go to the Anthropic API via `api/*` (never OpenAI — the model ids
below are the source of truth, and `ANTHROPIC_API_KEY` is the only AI key set).

| Feature | Where | Model |
|---|---|---|
| Per-invoice chat, the estimate assistant (`AIChatPanel`, v1.88.0) | `api/ai.js` mode `doc` (prompt + tools `api/_lib/doc-agent.js`), loop and tool code `src/docAgent.js`, edits through the form's `handleLocalAIAction` | `claude-opus-5-5`, adaptive thinking, effort low, server-side fallback. Test: `tests/doc-agent/run.sh` before any push touching doc-agent.js, docAgent.js or pricing-brain.js. `buildGlobalSystemPrompt` and the JSON action path are no longer used by it |
| Global chat agent (`GlobalAIModal`, titled LISA since v1.90.0: she is Lisa, and `AGENT_SYSTEM` embeds `lisaSoul()` from `api/_lib/lisa-soul.js` for every customer draft) | `api/ai.js` agent mode, `api/_lib/agent-tools.js`, `src/aiAgent.js` | `claude-opus-5-5` (v1.87.0; was Sonnet 5.5), effort medium, server-side fallback |
| AI estimator — job description + photos to a structured estimate | `api/ai-estimator.js` | `claude-opus-5-5`, effort low (v1.87.1; was Sonnet 4.5) |
| Screenshot-to-client extractor (vision) | `api/_lib/extract-client.js`, via `api/ai-estimator.js` with `task: 'extract_client'` | `claude-sonnet-4-5-20250929` |
| Receipt OCR to expense | `api/extract-receipt.js` | `claude-sonnet-4-6` |
| Takeoff agent, plans and scope notes to a job (v1.93.0) | `api/takeoff.js`, `api/_lib/takeoff-agent.js` | `claude-opus-5-5`, adaptive thinking, effort high, structured output, server-side fallback |

### Estimate assistant (v1.88.0)
The AI button inside a document. Works only on the open document: each message carries a `<document>` block (lines numbered from 1, totals, client, notes, change orders), and its tools (`add_lines`, `update_line`, `remove_lines`, `duplicate_line`, `move_line`, `update_document`, `record_payment`, `open_send`, `convert_to_invoice`, `change_order`, `walkthrough_summary`, `search_price_book`, `past_jobs`, web_search) run in the browser against the form via local actions (`append_items`, `move_item`, `restore_doc`, `send_text`, `convert_to_invoice` were added for it; `append_items` keeps the chat open, unlike `add_items`). The chat shows the tool results as a change list, never the model's claim. When every tool in a response is an edit and all succeed, the turn ends without a second model call. Undo = `restore_doc` with the snapshot taken before that message. Walk-through rules (no questions, assumptions recorded, room prefixes, corrections apply to the last line) live in `DOC_SYSTEM`.

### Pricing brain (v1.87.0)
`api/_lib/pricing-brain.js` is the one pricing rulebook for the AI button (`buildGlobalSystemPrompt` + `AIChatPanel` in App.jsx) and the chat agent (`AGENT_SYSTEM` in agent-tools.js): Jake's master estimating prompt (2026-11-18). A pricing rule goes there, never into one prompt. `priceBookLine()` shows each saved item with its hours and parts at cost, so the model rebuilds a price instead of copying it (the old "use the exact saved price" rule quoted $1,180 for a ~$710 job). `pastJobLines()` ranks his past line items by word match, paid invoices first. Since v1.87.1 it also drives `api/_lib/estimator.js` (`/api/ai-estimator`, lead ballparks; Opus 5.5, `fetchPastJobs()`) and Lisa's `api/_lib/estimate-agent.js` (website ranges kept only as the market check; keep them in step with higrade-site).

### Takeoffs (v1.93.0)
Project work (new construction, additions, remodels) priced from a plan set or a scope list. Two halves that never mix: the takeoff agent READS (fixtures by wet area, run lengths, tie-ins, what it could not see) and the engine COUNTS (pipe, fittings, hours, dollars). A price never comes from the model.
- **Fitted to one paid job.** The labor hours in `takeoff-data.js` are fitted to INV0700 (2025-12, bath and laundry addition under a raised house; billed $4,600 drain / $3,200 water / $3,900 trim; the engine gives $4,625 / $3,425 / $3,925 with his Ferguson costs). EST0500 comes out 13 to 25% under. Refit when a real bid shows it is off, and name the job in the commit.
- **Residential scope only.** Urinals, flush valves, floor sinks, grease interceptors, backflow, pumps, tankless, core drilling and after-hours work have no template; the reader lists them as "Not priced by the calculator:" for Jake to price by hand. Gas is priced but always flagged.
- **Sizing is for buying pipe, not a stamped design:** UPC Tables 702.1 / 703.2 (drain, vent) and 610.3 / 610.4 at 46 to 60 psi (water).
- Not built yet: Lisa handing a project lead to it, reading plans a contractor emails in, comparing two revisions of a set, and sending the order list to the Ferguson cart.

### Global chat agent (v1.14.0)
The header's AI button runs a tool-use agent, the same shape as the HI Grade
Manager Telegram bot in the AI-OS repo. `/api/ai` with `mode: 'agent'` relays
one model turn; `runAgentMessage()` in `src/aiAgent.js` runs the loop in the
browser, up to 12 model calls per message.

- **Tools run in the browser, on purpose.** Reads use the data the app already
  loaded plus the app's own `calcTotals`, so chat and screen always agree;
  `query_database` is a GET-only PostgREST read under the user's own JWT (RLS
  applies, fixed table allowlist). Writes go through `handleGlobalAIAction` in
  strict mode, so numbering, the optimistic lock and the calendar builder are
  the app's own. Do not move writes server-side; that would be a second writer
  with its own rules.
- **`handleGlobalAIAction` reads `dataRef.current`, not its closure,** and with
  `{ strict: true }` it throws on a failed save and returns the updated record.
  Without both, "create an estimate then add a line to it" in one message
  silently did nothing on the second step. Its writes go through
  `setDataNow`, which updates `dataRef` immediately: the agent runs a turn's
  tool calls back to back, before React re-renders, so a plain `setData` left
  the next call reading the pre-write copy and undoing the first write in
  state (v1.19.2, a booked visit vanishing from the Calendar tab).
- **The system prompt and tool list are frozen** so they cache. Anything per
  message (Hawaii date and time, who is signed in) goes in a `<context>` block
  at the top of the user message, stored on the message as `agentCtx`.
- **Within a message the conversation is append-only;** across messages only
  text is replayed, plus an `agentTrace` line per reply recording what the
  writes did. Never edit a `working` array mid-loop: it invalidates the
  model's reasoning between steps.
- The edge route writes a space every 4 seconds until the model answers, so a
  long think never hits the edge first-byte timeout; the client just calls
  `res.json()` (leading whitespace is legal JSON). Failures arrive as a 200
  with `{ error }`.
- A write to a document open in the form is refused (`openDocId`), because of
  the open-form overwrite below.
- **Chat cards hold a copy of the document from when they were made** (and
  they persist in `ai_chat_history`). Anything that opens a document from a
  card must look it up live by id: `onOpenDoc` does, via `dataRef` (v1.72.3).
  Opening the stored copy put a visit-less version back into memory on the
  first save, and the calendar showed the booking as a grey "Other" event.
- **The chat reads the calendar through `/api/availability`, never from the app's
  visits alone (v1.96.2).** Every Lisa that offers or books a time asks that one
  route: phone, text, Yelp, Polish with AI, and this chat. Until v1.96.2
  `get_schedule` listed only `invoices.visits`, so a day Jake had blocked on
  Google Calendar looked wide open here and she offered it (2026-12-17, the
  off-island block through Dec 18). A new reader of Jake's free time calls that
  route too; do not rebuild the busy logic in the browser. A day that cannot be
  read comes back as an `error` row and is never reported as open. Booking is
  the one place this chat fails open: an unreadable calendar still lets Jake
  book, with a `calendar_check` note, because he must not be locked out of his
  own schedule. The chat cannot create a block; a block is a timed Busy event on
  the business calendar (all-day and Free events never block).
- **Scheduling with a `document_id` goes through the `add_visit` action,** which
  does what `ScheduleJobModal` does: appends to `invoices.visits` via
  `updateInvoiceVisits`, creates the Google event with `buildCalendarEvent`
  (location from the document's job site), marks the visit `pending` when
  Google is not reachable, and first seeds a legacy `gcal_date` appointment
  (a Lisa booking) into `visits` so the trigger does not overwrite it. Without
  a `document_id` it is a bare calendar event on no job.
- **Job sites:** `add_job_site` appends to `clients.addresses` in the same shape
  as the form's "Add property"; `create_document` sets `jobAddress`,
  `client_id` and `clientInfo` the way picking a client in the form does
  (named site, else the client's first).
- **Screenshots stay visible for follow-ups.** A user message's photos are
  replayed for `PHOTO_REPLAY_MESSAGES` (6) messages, newest first, at most
  `PHOTO_REPLAY_MAX` (4) images per request including the current one, rebuilt
  byte-identically to the original send so the cache still hits. Earlier photos
  drop to their text placeholder. Keep the cap: images count toward the edge
  function's request body limit.
- Tool names and descriptions in `agent-tools.js` must match what the executors
  in `aiAgent.js` actually do. The model believes the descriptions.
- **`web_search` is the one tool with no browser executor.** It is a
  server-side tool (`web_search_20260209`) that runs inside the model call,
  for the Honolulu market check in the pricing rules (v1.20.0). The loop skips
  its blocks and resumes a `pause_turn` by re-sending `working` unchanged.
  Results stay in `working`, which the browser re-sends every step, so keep
  `max_uses` low for the same body-limit reason as the photo cap.
- **Pricing order in `AGENT_SYSTEM`:** price book (always wins) -> materials
  plus 35% or the labor floor -> travel zone -> market check -> position in
  the upper part of the Honolulu range, never the cheapest. Same method as
  `api/ai-estimator.js`; change both together.

### AI receptionist ("Lisa")
Answers the business line through **Vapi**, captures the lead, and files an
estimate mid-call via `create_estimate_from_lead()`. `/api/vapi-call-ended`
handles the end-of-call report; `capture_abandoned_call()` still files a lead if
the caller hangs up first. Inbound customer SMS lands at `/api/sms-inbound`.

**Callbacks (v1.96.4).** When a customer on a call Lisa placed says "bad time, call me back at 2",
the end-of-call webhook queues that call again for 2 (`api/_lib/callback.js` reads it,
`api/_lib/callback-queue.js` acts on it) and Lisa dials it herself, with no second approval, from the
Mac's two-minute job. Jake chose this on 2026-12-18 and gets one Telegram with the call number to
cancel. A callback she may not make (they called us, no time, outside calling hours, a second one in
a row) is one Telegram to Jake instead. Nothing dials a call on a timer except these and the Yelp
follow-up: a call Jake schedules for later in the app chat stays queued until something runs
`outbound_call.py run --live` (the background runner, `AI-OS/scripts/launchd/com.higrade.outbound-calls.plist`,
is not installed).

**Outbound SMS (A2P 10DLC registered as of 2026-10-27):** `settings.sms_outbound_enabled` is `true`.
Inbound customer texts land at `/api/sms-inbound`, which calls `_lib/sms-agent.js` (`autoReply()`). When the model sets `ready_to_file: true` the agent calls `create_estimate_from_lead()` (with `lead_secret` — see sharp edges) then `push_invoice_to_calendar()`. The per-lead trigger `trg_push_lead_appointment` (migration 033) also fires on INSERT for `source='ai_lead'` as a second path to the calendar. SMS leads are filed with `lead_channel='sms'`.

### Pricing model (Option B, locked)
For each line item: `max(materials × 0.35 markup factor, labor floor)`.
Labor floors: $185 minor / $400 standard / $800 major / quote-per-job multi-day.

### Travel zones
- Zone 1 in-town: +$0
- Zone 2 off-town: +$150
- Zone 3 far: +$300

### Photos
Unlimited, paperclip button, auto-resize to 1600px, available in **both** AIChatPanel and GlobalAIModal.

### Chat-history failure mode (recently fixed)
Earlier the model would reply "I've updated the description..." in plain text without emitting the `update_item` action JSON, so the change never happened. The fix:
1. System prompt explicitly maps "adjust / tweak / rewrite / modify / update / change / edit" of any line field to `update_item`, with a worked example of a description rewrite.
2. Hard rule in the prompt: never claim a change without emitting JSON.
3. Defensive guard in `AIChatPanel`: if the reply contains "I've updated/changed [the description/line/item/etc]" but no action JSON was extracted, auto-retry once forcing JSON output. If the retry also fails, surface a visible ⚠️ warning instead of silently lying.

If a similar "AI claims it did something but nothing happened" bug appears for a different action, follow the same pattern: tighten the prompt with examples, add a regex guard + retry.

## Connectors / external services
- **Vercel** — auto-deploy from main, project `jacobmips-projects/higrade-invoicing`
- **Supabase** — DB + auth + storage
- **Anthropic** — every AI feature (`ANTHROPIC_API_KEY`)
- **Resend** — invoice/estimate email from `invoices@higradeplumbing.com`
- **PayPal** — live mode, Smart Buttons + Venmo on the public viewer
- **Twilio** — SMS; inbound works, outbound gated pending A2P 10DLC
- **Vapi** — the AI receptionist's telephony
- **Google Calendar** — invoice → event sync, via a webhook
- **Google Drive** — daily backup destination
- **APNs** — iOS push. **NOT configured and has never worked**, see the push warning below and `PUSH_SETUP.md`

Vercel env vars in use: `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `PAYPAL_CLIENT_ID`,
`PAYPAL_CLIENT_SECRET`, `PAYPAL_ENV`, `PAYPAL_WEBHOOK_ID`, `SUPABASE_URL`,
`SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TWILIO_ACCOUNT_SID`,
`TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `SMS_WEBHOOK_SECRET`, `APNS_*`,
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `TELEGRAM_TOKEN`.

## Daily backup (recurring task in Perplexity Computer)
Cron `0d900b36`, runs `0 4 * * *` UTC:
1. Runs `python3 /home/user/workspace/higrade_backup.py` which dumps every row from every Supabase table to `higrade-backup-YYYY-MM-DD.json`.
2. Uploads the JSON to Jake's Google Drive via the connector.
3. Silent on success; sends a notification on failure.
This is read-only and runs outside Claude Code. Do not duplicate it in this repo.

## Locked UI specs
- Dark navy header, orange Done button.
- Estimate / invoice tabs: Edit · Preview · History · Photos.
- Quick-actions row above line items: Reorder · AI · Saved · Price Book · +.
- Both the quick-add and full client edit modals support `email2`.
- On a converted document the convert button becomes a cross-link showing the
  counterpart's number (`→ INV1000` / `← EST1000`).

## Queued bugs

Verified against the code on 2026-08-26. Anything listed as fixed was confirmed
by reading the source, not by trusting the changelog — six of the original eight
were already done and were sending agents chasing work that did not exist.

### Open

1. **iPhone: long-pressing a client's name selects it as text** — **fixed in
   v1.21.4, live since 2026-10-24, still unconfirmed on the phone.** Nobody has
   checked it yet. This entry used to say confirmation was impossible because
   Vercel had not deployed since 2026-10-18; that block was cleared by v1.22.0
   and about 60 versions have shipped since, so the claim was false for three
   weeks. It is now a 20-second check: long-press a client's name in Clients.
   If it does not select as text, close this bug.
   **What Jake actually reported, on 2026-10-23:** long-pressing the name in
   Clients "doesn't do anything, it just starts selecting it as text". The
   complaint is the selection itself, not the page moving. The old title
   ("drags the page") sent two sessions after the wrong defect.
   **Cause.** The client list row and the client detail header carried no
   `userSelect` / `WebkitUserSelect` / `WebkitTouchCallout: none`, while
   `InvoiceListCard` and `EstimateListCard` have carried all three since bug #6.
   The client cards were simply missed. Both are whole-card buttons, so a
   long-press could only ever produce an iOS selection and callout.
   **Scope of the fix.** Only the non-editable displays. `ClientEditFields`
   keeps its inputs fully selectable — you cannot edit a name you cannot put a
   caret in — and the detail **body** stays selectable on purpose, because
   copying an address or phone number out of it is useful on a job.

### Fixed, keep — a different defect found while chasing the above

- **Pull-to-refresh and edge-swipe-back armed inside text inputs** (v1.21.1).
  Both are document-level and non-passive and neither checked
  `e.target.tagName`, so a drag starting in any in-tree input at scroll top in
  the list view locked the gesture and `preventDefault`'d every move. Both now
  carry the same `INPUT`/`TEXTAREA`/`SELECT`/`isContentEditable` bail that
  commit `404696e` gave the tab swiper in May. **This is real and worth
  keeping, but it was not what Jake was hitting** — he tested it on live
  v1.21.1 and the selection behaviour was unchanged, which is the evidence that
  separated the two defects.
  **Ruled out while hunting, so nobody re-hunts them:** the global
  `touch-action: pan-y` in `index.html`, `S.input`'s
  `touchAction: "manipulation"`, the portaled `ClientPickerModal`, the
  invoice-form client-edit overlay, and `printablePdf.js`. Fourteen other
  candidates were raised and refuted.

### Fixed 2026-10-18 — do not re-open

- **Payment method spellings.** `payments.method` had fifteen spellings of
  eight methods until the rows were repaired on 2026-10-16, and every reader in
  the app was case-sensitive, so Revenue by Method split one method across
  several rows and three colour palettes disagreed. v1.21.0 moved the rule into
  `src/paymentMethods.js`, normalized the read and write chokepoints, put an
  enum on the `record_payment` tool (its description used to suggest "Card",
  which is not a method the app knows), and added the migration 061 trigger
  (corrected by 064), **both applied and verified 2026-10-20**, so a writer
  outside the app can no longer store a raw spelling either.
  **The unrecognised-value-passes-through rule is deliberate** — see the header
  of `src/paymentMethods.js` before "tidying up" a stray label.

### Known state, not bugs

- **`EST0767` is deliberately an invoice.** It carries `type = 'invoice'` with
  an estimate's number because of the form state-bleed bug fixed in v1.3.2, and
  Megill was emailed an invoice under that number before it was caught. Jake
  chose to leave it rather than confuse the customer with a correction. The
  migration 039 trigger grandfathers already-mismatched rows for exactly this
  reason, so it stays editable. **Do not "fix" it.**
- **Documents numbered below 1000 have no paired estimate/invoice numbers.**
  They predate the shared sequence (migration 040) and come from the old
  side-by-side counters, where `INV0767` and `EST0767` are both real and
  unrelated. Conversion falls back to a fresh number when the paired id is
  taken. Legacy pairs are linked by the cross-link button, which never depended
  on numbers matching.

### Blind spot worth knowing

The id/type guards (v1.3.2 app-side, migration 039 in the database) catch a
document whose number contradicts its type. They cannot catch the *other* shape
of state-bleed: if the wrong contents reach the form before the number is
minted, the id is assigned to match what it was handed, and the row looks
perfectly consistent while being the wrong document entirely. v1.3.5 closed the
paths that could cause this (type-scoped drafts, the epoch guard), but if a
document ever turns up with the right-looking number and someone else's
contents, this is the class to investigate — not the id/type rule.

### Fixed — do not re-open

- Secondary email rollout — `email2` is live in the quick-add modal, AI
  `create_client` / `update_client`, and auto-CC on send.
- Job site nickname on the printed PDF and on the on-screen invoice.
- Property selector — shows at `clientAddresses.length >= 1`, with inline
  "Add property".
- Notes on client and per-property — admin-gated, in `ClientEditFields`.
- Version history UI — the History tab, with snapshots and a manual snapshot
  button.
- Saved items sharing model — settled in migration 043. One price book, read by
  every plumber, editable only by its owner. The AI receptionist already priced
  every lead from the admin's book (`c_owner` is hardcoded in
  `create_estimate_from_lead`), so this made the app agree with the business.

The user explicitly chose to **keep `addresses` as JSON** rather than break it out into a separate `properties` table — the migration risk wasn't worth it for a system he runs his business on. Re-evaluate only if cross-property reporting becomes a real need.

## Recent work (2026-08-26)
Rather than a commit list that goes stale immediately, run `git log --oneline -20`.
The session that produced most of the current state did the following, in order:

- Cross-link button between an estimate and its invoice; fixed down-payment
  invoices created by `/api/paypal-capture-order` with a null `owner_id`, which
  RLS then hid entirely (migration 037 backfilled the existing ones)
- Fixed the form bug behind `EST0767`: a new document opened within the 300ms
  slide-out window reused the previous document's state *and* the id auto-save
  writes to, overwriting the old row and flipping its type
- Migration 039: moved the id/type invariant into a database trigger, since the
  app-side guards did not cover the serverless routes or the receptionist RPCs
- Migration 040: shared document numbering; 041 put the receptionist on it too

## Known sharp edges
- **App.jsx is ~10,300 lines.** Use grep, not full reads, to navigate.
- **The app is not the only writer to `invoices`.** See the schema section above and "Writers outside the app" in `HANDOFF.md`. Two production breaks have come from assuming otherwise.
- **Prefer a trigger to an app-side guard** when an invariant must hold. Migration 039 is the model: the front end cannot police writes it never sees.
- **`create_estimate_from_lead()` validates `p_secret` against `settings.lead_secret`, NOT `settings.sms_webhook_secret`.** The two are different values. The SMS agent `_lib/sms-agent.js` fetches `lead_secret` via `leadSecret()` before calling the RPC. Any other caller that passes the SMS webhook secret will silently get a FORBIDDEN from inside the function, caught by its try/catch, with the customer reply already sent — the failure is invisible unless you check the Vercel function log. This is what caused every SMS-booked estimate to vanish before v1.44.0.
- **`set_owner_id()` stamps null under the service-role key.** Any endpoint inserting with the service role must set `owner_id` explicitly or the row is invisible to everyone.
- **Two different systems create Google Calendar events.** The AI receptionist goes DB → webhook → Apps Script, which sets a title, the caller's notes as the description and the job address as the location, then calls `set_invoice_gcal_event()` back with the id. The app goes through `/api/gcal`, which acts with a server-side refresh token stored in `google_credentials` (`src/googleCalendar.js` is now just a thin client for that route, holding no Google credential of its own). When the app edits an appointment it must **PATCH** the existing event, never delete-and-recreate: recreating replaces everything the receptionist put there with the app's own template. Both sides build the event body to the same shape — title `Client - ID`, the job address as the location, contact details and internal notes in the body — so keep `eventFor()` in `ScheduleJobModal` and `push_invoice_to_calendar()` in step. The server function is create-only and skips any invoice that already has an event id, so it will never repair a visit the app failed to sync.
- **The database session is UTC and the business is in Hawaii (UTC-10). Never render `now()` or `current_date` bare.** For the ten hours between 2pm and midnight local — exactly when the after-hours receptionist matters — the server is already on tomorrow's date. `create_estimate_from_lead` stamped lead notes "Sep 03, 08:07 AM" for a 10:07 PM Sep 2 call and dated the estimate a day ahead; all 10 lead rows written before migration 049 carry the wrong date. Use `now() at time zone 'Pacific/Honolulu'` and `(now() at time zone 'Pacific/Honolulu')::date`.
- **`gcal_date` and `visits[].start` are LOCAL wall-clock text, exactly `YYYY-MM-DDTHH:MM`.** They are TEXT columns holding Hawaii time with no offset, and the database runs UTC, so `::timestamptz` anywhere in a write path silently restamps a 6pm job as 6pm *UTC* — which reads back as 8am Hawaii. That is what `save_invoice_with_items` did until migration 048. Cast `::timestamp` (offset discarded) and `to_char(..., 'YYYY-MM-DD"T"HH24:MI')` on the way in. The bug hides well: the lead email cancels it out by rendering in the UTC session, `push_invoice_to_calendar` already casts `::timestamp`, and `App.jsx` renders by slicing characters — so three of the four consumers look correct while the stored value is wrong, and only an honest parse (JS `new Date()`, or `at time zone 'Pacific/Honolulu'`) shows the ten-hour error.
- **Never write `gcal_event_id`, `gcal_date` or `gcal_duration_minutes` directly on an invoice that has visits.** `invoices_sync_first_visit` is a BEFORE INSERT OR UPDATE trigger that rewrites all three from the earliest entry in `visits` on every update, so a direct write is undone inside the same statement with no error. `set_invoice_gcal_event()` — the receptionist's calendar callback — did exactly that and silently lost every event id it was handed (fixed in migration 047 by writing into the visit the trigger derives from). Symptoms if this regresses: the app cannot move or cancel a job Lisa booked, and `push_invoice_to_calendar()` re-pushes create duplicate calendar events because it only skips invoices that already have an id.
- **This project is at the Hobby plan's 12 Node Serverless Function cap.** Fourteen routes in `api/` are `runtime: 'edge'` and do not count; the other twelve do. Adding a thirteenth Node route makes every deploy fail at `Deploying outputs...` **with no error line anywhere in the build log** — the build itself completes fine, so it reads like a platform glitch. This cost a full debugging session on 2026-09-02. Before adding a Node route, either make it `runtime: 'edge'` or fold it into an existing one, the way the OAuth callback lives inside `api/gcal.js` rather than its own file. Count with: `for f in api/*.js; do grep -L "runtime: 'edge'" $f; done | wc -l`
- **Both calendar writers must target the same calendar.** `google_credentials.calendar_id` is the app's write target and must equal the calendar the receptionist's Apps Script has hardcoded (the shared **Work** calendar). If they disagree, everything still appears to work — events are created, no errors are raised — but the two-way reconciliation compares unrelated calendars, matches nothing, and the app never sees a booking Lisa made. That was the state until migration 046. Check it before debugging a "reconciliation isn't working" report. `read_calendar_ids` is a separate list of every calendar the tab displays, and update/delete fall back across it so events left on `primary` by the old browser flow stay editable.
- **The Google OAuth consent screen must stay published to Production.** In "Testing" status Google expires refresh tokens after 7 days, which resurrects the disconnect bug on a weekly cycle instead of an hourly one. Same trap called out in the header of `033_calendar_webhook.sql`.
- **Only one calendar reconciliation may run at a time.** There are two callers — the startup sweep and the calendar's own fetch — and both fire on the same `gcalAuthed` change. Creating an event is the one step repeating cannot undo, so `runReconcile()` holds a lock, reads invoices from a ref rather than a closure, and claims a per-visit key *before* awaiting. Without all three, connecting Google mid-session created every unsynced event twice.
- **Calendar sync is two-way but not live.** `reconcileVisitsWithGoogle()` runs when the Calendar tab fetches events and once per session on app load (-30 to +90 days). Order matters: a visit marked `pending` never reached Google, so it is pushed rather than overwritten; a visit with no `eventId` is created, because `push_invoice_to_calendar()` is create-only and would skip the invoice; otherwise Google's times win, since that is where appointments actually get dragged around. A visit whose event was deleted in Google is left alone — absence from a range query is not proof of deletion. **Before creating, a visit with no `eventId` adopts an existing unclaimed event that names its document number** (same start, or the only one that day) — `findUnlinkedEventForVisit()`. Without that, a visit written by Lani without its event id got a second Google event and the original drew as a grey "Other" block (fixed v1.22.1). The calendar also hides an unlinked event naming a document that already has a job block at the same minute.
- **A job can have several visits.** `invoices.visits` is the source of truth; `gcal_date` and friends are *derived* from the earliest one by a trigger and must never be written by hand once visits exist. They stay because `push_invoice_to_calendar()`, the webhook trigger and `create_estimate_from_lead` all read `gcal_date` — removing it would reach into the AI receptionist.
- **`internal_notes`, `gcal_duration_minutes` and `visits` do not round-trip through `save_invoice_with_items`.** All three are written separately in `db.js` after the main save, deliberately — the RPC never names them, so a full save cannot clobber any of them. Add a column the same way rather than rewriting that function.
- **`invoice_versions` uses `sent_at`, not `created_at`.** `invoice_events` uses `created_at`. Getting this wrong aborts the whole SQL batch.
- **`save_invoice_with_items` has been redefined by seven migrations** and may carry edits made directly in the SQL editor. Rebuild it from `pg_get_functiondef`, never from an old migration file — migration 041 shows the pattern, with asserted replacements.
- **Do not reset the invoice form when backing out to the list.** That path clears `selected` too, and resetting there blanks the form mid-animation; the unmount flush then saves an id-less form and `autoSaveInvoice` mints an empty document. Reset only on an explicit new-document request.
- **Document-level touch handlers must stand down inside modals and nested scrollers.** Pull-to-refresh and edge-swipe-back both `preventDefault()`, which cancels the scroll the finger was about to perform, not just the browser gesture. Pull-to-refresh originally only checked `window.scrollY`, and on a screen whose content fits the page never scrolls — so it claimed every downward drag and nothing with its own scrollbar could be scrolled back up. `touchInOverlay()` and `touchInScroller()` near the top of App.jsx are the guards; any new document-level gesture needs them too.
- **A draft only loads into the document it came from.** `useDraftPersistence` takes an `expectedId` and discards (and deletes) any stored draft whose own `id` differs, on both read and write. The key is built from the `invoice` prop while the contents come from `form` state, and those are a render apart during a document switch — so a draft could be filed under the wrong document's key and then restored into it. That is what made EST1022 open showing INV1021. The backgrounding flush reads its key from a ref, since its listener is registered once at mount.
- **The form is remounted on every document switch** (`FormBoundary key={selected?.id}`, since v1.38.5), so its unmount flush saves the outgoing document's form state at the moment of the switch. Any flow that writes the open document and then opens another must stop that flush, or the stale copy lands on top of its write. Convert does it with `skipFlushRef` in `handleConvert`, kept on when `convertInvoice` returns `true` (it opened the other document). Without it, every conversion from v1.38.5 to v1.42.4 wrote the estimate back as an unlinked draft. Regression test: `test/e2e/convert.mjs` (Playwright against a fake Supabase; run it against `vite preview`). **A new document keeps its form when it gets its number (v1.51.2):** the key is `new<seq>` until the first save, and `adoptedFormKeyRef` in `App()` keeps that key for the id `autoSaveInvoice` just minted; without it the remount ran the old form's flush with no id and minted a second document (every create from v1.38.5 to v1.51.1 saved twice). In the form, `creatingRef` / `createdIdRef` make a save that starts while the first create is in flight wait and reuse its id. Test: `test/e2e/new-doc.mjs`.
- **The crew is invited to their jobs' Google events (v1.85.25).** `setInvoiceApprentice` / `setInvoiceCommissionTech` add or remove the tech on every visit's event (`updateCalendarAttendee`), and `syncCrewInvites()` (App.jsx, run inside `runReconcile`, admin only) adds any apprentice or commission tech missing from an upcoming visit's event. Google sends the invite email. Admin profiles are skipped.
- **Event ids may end in `@google.com` (v1.85.24).** Lisa's bookings store the iCalUID; Google's list and API use the bare id. Compare and call through `GCal.eventKey()` (src/googleCalendar.js), never raw `visit.eventId`, or a job draws twice.
- **Invoice -> estimate keeps the invoice (v1.51.1).** It used to delete it. `convertInvoice` now creates the estimate with `convertedToId` = the invoice and status `converted`, copies no payments or visits, and leaves the invoice row untouched, so `linkedDoc` links both sides. Only estimate -> invoice moves payments and visits. Test: `test/e2e/convert-reverse.mjs`.
- **A job's estimate and invoice share photos, history and contents (v1.52.0, `src/docLinks.js`).** `job_photos` stay keyed on the document they were added to; readers (`fetchInvoicePhotos(ids[])`, `JobPhotos linkedIds`, the PDF, `api/public-invoice.js`) load both ids. `syncLinkedDoc()` (App.jsx, awaited inside `autoSaveInvoice`) loads the partner fresh with `loadInvoiceWithItems`, replaces only `syncPatch()` fields (internal notes, since v1.53.0) and saves it, so the partner's payments and status are never taken from a stale copy. Only the app syncs: outside writers (Lani, Lisa RPCs, `_lib/convert-estimate.js`) write one document, and the other catches up on the next in-app save. Pairs older than `SYNC_SINCE` are read-linked only, never synced. `toInvoice` now carries `createdAt`; a converted copy sets it null (new).
- **The Invoices and Estimates list tabs are a CSS scroll-snap carousel kept straight by `useSnapCarousel()` (v1.57.3).** Native snapping alone left iOS stuck between tabs (an unfinished snap, a width change, and a smooth scroll to a tapped tab that the old 400ms "programmatic" flag misread as a swipe and redirected). The hook squares the track to a column once scrolling stops and no finger is down, treats a tapped tab as a firm target, and re-pins on width change (ResizeObserver) and on return to the app. Do not reintroduce a timer-based "ignore my own scroll" flag. The invoice form's tab track measures its width with a ResizeObserver too (iOS reports `resize` before layout settles), and the form panel is `overflowX: hidden`. Test: `test/e2e/sideways.mjs`.
- **The invoice form scrolls inside its own panel, and that panel has a transform (v1.57.2).** The form sits in a `position: fixed; overflow-y: auto` panel slid in by `transform` (`App()`, z-index 1200), so (1) `window.scrollY` is always 0 and `scrollIntoView` parks things under the sticky form header; use `scrollUnderHeader()` in `InvoiceForm`, which scrolls the nearest scrolling ancestor so the element sits below `formHeaderRef`; and (2) any `position: fixed` sheet rendered inside the form is relative to that panel, not the screen, and opens off-screen once scrolled: **portal sheets to `document.body`** (`ItemModal`, `PriceBook`, the change order editor, `ChangeOrderSendSheet`, the change-order bottom bar and both `InPersonSignatureModal` uses all do; the estimate one was missed until v1.63.2 and opened above the screen). React touch events still bubble through a portal to the form's tab swiper, so a sheet with horizontal gestures also needs `data-no-swipe="true"`. The invoice AI chat (`AIChatPanel`) is inline, not a sheet: while its box has focus, `fitChat()` shrinks it to fit between `topInset()` (the form header) and the keyboard and scrolls the panel (instantly, not smooth), not the window. Phones report the keyboard differently (visualViewport resize, late or no event, Safari panning the page, the webview itself shrinking), so it and `PriceBook` re-measure on every viewport and window event plus timers up to 1.5s after focus, and undo a Safari pan with `window.scrollTo(0, 0)` (v1.57.5). The Price Book sheet has a fixed height on phones so its top does not drop when the search finds little. Their lists use `overscroll-behavior: contain` so they do not drag the invoice. Tests: `test/e2e/pb-ai-scroll.mjs`, `test/e2e/keyboard.mjs`. The tab carousel frame (`trackRef`) slides by transform and must keep `scrollLeft` 0; its `onScroll` resets it. Test: `test/e2e/co-scroll.mjs`.
- **AI "I drafted it" with nothing behind it (fixed v1.57.0).** `CLAIM_RE` in `aiAgent.js` (also used by the invoice chat's `claimsAction`) did not match "drafted", so "I've drafted up a change order" with no action passed as a real answer and nothing was saved. It now matches drafted/prepared/put together/"here's the draft" and the change order action names; the invoice chat retries with a change-order-specific prompt. The header AI had no change order tool at all; it now has `draft_change_order` (`aiAgent.js` `draftChangeOrder`, which runs `runChangeOrderAction` and returns a `co_draft` card).
- **The AI chats never send to a customer on their own (v1.56.0).** Every text and change order send from the invoice chat (`AIChatPanel`) or the header AI (`aiAgent.js` `send_sms`) becomes a `SendDraftCard`; only Jake's Send tap calls `sendLisaText()` / `sendChangeOrderTo()`. The invoice chat's `send_email` opens the form's own `ConfirmSendModal`; the header AI's `send_document_email` already showed a confirm card. `runChangeOrderAction()` returns `{ text, draft }` and never sends. Keep it that way when adding a send action: return a draft, do not send.
- **Change order lines are written by the server while an invoice may be open (v1.53.0).** That is the open-form overwrite below, so two guards: `ChangeOrdersCard` puts lines approved after the screen loaded (`applied_at` > the loaded `updatedAt`) into the form, and the `CONCURRENT_EDIT` retry in `autoSaveInvoice` / `partialSaveInvoice` re-reads the row and keeps any server line marked `Change order #N, approved` that its copy lacks (`mergeChangeOrderLines`), then puts them in the form (`saved.mergedChangeOrderLines`). Keep the mark text identical in `api/_lib/change-order.js` and `src/ChangeOrders.jsx`. A YES text approves only when exactly one change order to that number is open (sent in the last 30 days) and the reply is short and plainly yes (`isYesReply`); otherwise Lisa answers as usual.
- **Every save path checks that the form's own `id` matches the row being written.** `flushAutoSaveRef`, `updateInvoice` and `partialSaveInvoice` all refuse when `form.id` is present and differs from the target. The id/type guard cannot see this: two documents of the same type have matching prefixes, so it waves the write through. This matters because **backing out of the form runs the auto-save flush on unmount** — a form displaying the wrong document turns into a corrupted row simply by leaving it.
- **Never write an auto-grow textarea as an inline `ref={el => ...}` callback.** A new arrow function each render makes React reattach the ref every render, and setting `height = "auto"` to measure collapses the element and clamps the scroll position. Use a stable ref plus a layout effect.
- **iOS Safari `SpeechRecognition.start()`** throws synchronously. Always wrap in try/catch.
- **localStorage chat history is a warm cache only.** The authoritative copy is `ai_chat_history`. Don't reintroduce migration logic that "claims" a legacy key — that made chat jump accounts.
- **Profiles table RLS recursion**: any policy on `profiles` that queries `profiles` infinite-loops. Use `is_admin_uid(auth.uid())`.
- **`form.jobAddress` is an object, not a string.**
- **An open invoice form overwrites any outside write to that invoice's line items, silently, within seconds.** `save_invoice_with_items` replaces the whole item set — it deletes every `invoice_items` row for the document and re-inserts from the payload, so every row gets a fresh uuid on every save. That is the tell when diagnosing: if the item ids changed but the contents did not, a full-set save ran. Combined with `partialSaveInvoice`'s self-heal, an open form beats any external writer. The optimistic lock fires `CONCURRENT_EDIT` as designed, and then [App.jsx:11795](src/App.jsx#L11795) re-fetches the fresh `updated_at` and retries **once with the same stale payload** — its own comment names "a bulk backend script" as an expected cause of the conflict. So bumping `updated_at` before an outside write makes things worse, not safer: it is the trigger for the retry that discards the write. Backing out of the form also flushes the auto-save on unmount, so leaving the screen is itself a full-set save. This cost three attempts to add one change-order line to INV0878 on 2026-09-29, each flattened 20 to 40 seconds later, with no warning shown to Jake and nothing in the logs to distinguish it from a failed insert. **Until this is fixed, an outside writer must have the document closed in every open client, and must not touch `invoices.updated_at`.** The real fix is for the retry to re-merge rather than replay: re-read the row it lost to and rebuild the payload, or make the item write a diff instead of a delete-and-replace.

## Workflow tips for the next agent
- Build before pushing: `npm run build`. It will **not** catch a reference to a variable you deleted — esbuild does not scope-check, so grep for leftovers after a refactor. That exact gap shipped a crash in the AI bulk-create path.
- Jake's phone is the primary device. Test at mobile widths before declaring something fixed.
- Pushing to `main` auto-deploys. Don't run `vercel` manually.
- Jake must hard-reload on his phone to pick up a new build; the service worker caches.
- The per-invoice AI chat's system prompt is near the top of `App.jsx` — search for `update_item`. The global chat's prompt is `AGENT_SYSTEM` in `api/_lib/agent-tools.js`.
- If the AI claims it did something but nothing happened, add a regex guard + retry like the one around `extractActionsJSON` in `AIChatPanel`.
- Another session may be pushing to `main` at the same time. Fetch before you start and rebase if the push is rejected.

— end of handoff —
