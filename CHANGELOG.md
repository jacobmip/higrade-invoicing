# HI Grade Invoicing — Changelog

## v1.99.0 — 2026-12-23

Jake, at 1 AM: "You scheduled a call and now you can't cancel it?!" — and before that, "Where are you getting that phone number from? Don't do anything without me confirming first."

- **Nothing calls a customer until Jake taps Call.** `place_call` used to take the approval token it had just been handed and spend it itself, on every call, with nobody in the path. The 96-bit token, the Telegram APPROVE and the approval link were all real and all bypassed; inside calling hours with no time set, the server then dialed Vapi immediately, so Lisa deciding to ring somebody *was* the phone ringing. It now puts a card in the chat with the number, the reason she will read out and the time, exactly the way email, texts and Yelp have worked since v1.56.0. The prompt had told her to confirm in words for months, which is why the new guard is structural and has a test that reads the source.
- **Lisa can cancel a call.** `cancel_call` and `pending_calls`. She had no way to undo a call she had placed, which is why she told Jake to go and ask Lani to delete a row at 1 AM. A call that is already dialing is reported as such, never silently "cancelled": PostgREST treats an update that matched nothing as a success, so the row is read back.
- **Cancel on a call card now cancels the call.** It used to just hide the card. That is how calls 27 and 28 sat in the queue from 2 November to 23 December.
- **"Send it at 8am" actually schedules it.** `schedule_sms`. A time on a text was silently dropped: Lisa drafted it, said nothing about the time, and the draft sat in the chat waiting for a tap that was meant to happen while Jake was asleep. He approves the wording now and it sends itself at the time. The sender wakes on the hour, so the time rounds up and the card shows the real one rather than letting him believe it went at 8:30.
- **A scheduled text is not cancelled by the customer texting first.** Two separate stop rules would have eaten it, and the second was the dangerous one: the sender stops a follow-up when the number has an invoice, and a receipt link goes *by definition* to someone who has an invoice. Both now skip texts Jake scheduled himself (migration 137).
- **"Turn off outbound calls" is something Lisa can do.** `lisa_switch` gained a `calls` channel. It is deliberately not part of "Lisa off", so pausing her replies does not quietly stop the dialer as well.
- Dropped the `approve_call` tool: it was advertised to the model with no implementation behind it, so calling it only ever returned "Unknown tool".

## v1.98.0 — 2026-12-22

Jake: "My app is taking a long time to load again. It's on the white screen for a decent amount of time. Sometimes I have to force it and reopen it."

- **No more white screen at launch.** Three things held the page blank before any of the app ran, and all three depended on signal:
  - The Google Fonts stylesheet was render-blocking, so nothing painted until Google answered. It now loads without blocking (`index.html`).
  - The page was empty until the 1.5 MB bundle had downloaded and parsed. `index.html` now paints the navy HI GRADE PLUMBING splash itself, straight away. Customer routes (`/v/`, `/sign`, `/co/`, `/welcome`, `/approve-call`) skip it.
  - The service worker waited on the network for the HTML with no limit. It now gives the network 2 seconds, then serves the last good copy and finishes the fetch in the background (`public/sw.js`). This is the hang that needed a force-close.
- **A release no longer makes the next two launches slow.** The service worker deleted every cache each time it activated, and it changes on every release, so the bundle the phone had just downloaded was thrown away and pulled again on the next open. It now keeps the newest 36 bundle files and prunes older ones.
- **A missing bundle can no longer be cached as a web page.** `vercel.json` answers any unknown path with `index.html`, so a bundle file that no longer exists came back as a 200 HTML page and would have been stored under the bundle's name. `/assets/` responses that are HTML are not cached.
- **Invoice and estimate lists load as you scroll.** Each list drew every card in all four of its columns at once, several hundred cards. Each column now draws 40 and adds 40 more as the page nears the bottom. Totals, the year headers' sums, the KPI strip and search still read the whole list. The position is remembered when coming back from a document and starts over when the search or year changes.
- Test: `test/e2e/fast-launch.mjs` (splash with the bundle and fonts hanging, 40 then 80 then all cards, totals and search over the whole list, launch in about 2 s with the HTML stalled, bundle kept across a service worker update). The last three checks fail on the v1.97.0 service worker.

## v1.97.0 — 2026-12-20

- **Reminders that fire when Jake arrives somewhere.** Jake: "remind me next time in Kailua." Lani cannot see where his phone is, so the phone reports instead: a Shortcuts automation on his iPhone ("When I arrive at Kailua") opens the new edge route `api/arrive.js` with a place and a private key.
  - Every reminder waiting for that place goes out as **one** Telegram message, then they are removed. A reminder is removed only after Telegram confirms delivery, so a failed send tries again on the next arrival.
  - A place with nothing waiting sends nothing, and a wrong key sends nothing.
  - It is not tracking: the route only ever hears "arrived at a place he set up".
  - The reminders and the key live in `settings` (`place_reminders`, `arrive_secret`); Lani manages them with `AI-OS/scripts/place_remind.py`. No migration, no change to any screen.
  - Edge route, so the 12 nodejs function count is unchanged. Test: `test/arrive.test.mjs`.

## v1.96.5 — 2026-12-18

- **Lisa makes every call back herself.** v1.96.4 had her return only a callback asked for on a call she placed, once, and sent the rest to Jake. Jake, the same day: "No, if a customer request a call back I want Lisa to do it. I still want notification via telegram though."
  - **A call they placed** now gets a call back from Lisa too: a caller who asks for one ("can someone call me back after 5?"), and a caller Lisa told "we'll call you back shortly" when nobody could take a transfer. The new `call_queue` row says why she is calling ("Calling them back as they asked when they rang us on Wednesday 12:05 PM"), carries their words and Vapi's summary of that call as office context (sentences naming money removed), and points at the estimate that call filed.
  - **No time said**: two hours later when they asked, thirty minutes when Lisa said "shortly". A vague time that would land outside calling hours moves to 9 the next morning. v1.96.4 sent these to Jake.
  - **They push it back again**: Lisa calls again (`queued_by` `callback 2`, `callback 3`). v1.96.4 stopped after one.
  - **A newer request replaces** a call back already waiting for that number, instead of being dropped.
  - **Jake still gets one Telegram every time**, "Callback set", with who, when, their words, the call number to cancel and the customer's number in case he would rather make it himself.
  - **Still not scheduled, and he is told why ("Callback not set")**: a clock time they named outside calling hours (8 AM to 7 PM is his brake, and ringing at a different time is not what they asked), more than a week out, a fourth push-back in a row, Lisa promising again on a call back when they had not asked (two missed transfers in a row would otherwise ring forever), a call where only the summary says one is owed, and a sales call ("have the owner call me back about your Google listing").
  - **A no cancels it.** A customer who declines after asking for a call back, on a later call, by text (including STOP) or on Yelp, has the waiting call cancelled and Jake is told once (`cancelCallbacksOnNo`, `cancelCallbacksOnYelpNo` in `api/_lib/callback-queue.js`, called from `api/vapi-call-ended.js` and `api/sms-inbound.js`). v1.96.4 would still have rung them.
  - **A request made at the start of a long call is kept.** v1.96.4 dropped any request more than 8 turns from the end. The reader (`api/_lib/callback.js`) now drops one only when the call settled it: they said "actually now is fine", or a visit was booked before they hung up.
  - `api/_lib/said-no.js`: "never mind, we found another plumber" was not read as a no, because "never" counted as a word that turns the phrase around. "Never mind" and "not anymore" no longer do. Found by the new text test. Re-run over every stored call, text and Yelp message: the same 14 flagged as before the change, nothing new.
  - A new inbound caller who is getting a call back still gets the "send your address and photos" text, but no "just checking in" texts are queued behind it.
  - What Lisa says did not change: no prompt, no text and no reply path, so the replay suite was not run.
  - Tests: `test/callback.test.mjs` (31), `test/said-no.test.mjs` (two sentences added). `test/schedule-request.test.mjs` still fails with and without this change.

## v1.96.4 — 2026-12-18

- **A callback promised on a phone call was written down nowhere.** 2026-12-16: Lisa rang Judy back about a voicemail. Judy said it was a bad time, Lisa asked when would be better, Judy said "maybe 2 o'clock", Lisa said mahalo and hung up. No call was made at 2. The generic "when you're ready, reply here" text went out the next day and Judy answered that she had hired another plumber. Jake, 2026-12-18: "fix that asap".
  - Cause: the outbound prompt tells Lisa to "ask when is better, say we'll call back then", and nothing read the answer. Text and Yelp have caught her promises since v1.76.0 (`api/_lib/promises.js`); the phone never did.
  - New `api/_lib/callback.js` reads a finished call for a callback: the customer asked for one, or answered Lisa's "when would be a better time for us to call you back?" with a time, or Lisa said we will call. It reads the time from the words ("2 o'clock", "tomorrow morning", "in an hour", "after 5") as Hawaii time. Never from a voicemail, never when the customer says they will call us, and a phone number read aloud is not a time. Run over all 66 stored calls before shipping: it found Judy's 2 PM and the four calls where Lisa told a caller "we'll call you back shortly", and nothing else.
  - New `api/_lib/callback-queue.js`, called by `api/vapi-call-ended.js` when a call ends. **Lisa makes the callback herself** when she placed the first call, that call was already allowed (Jake approved it, or it was a Yelp follow-up) and a usable time was said: the same call is queued again in `call_queue` for that time (`queued_by` `callback`), the follow-up texts are not sent and any still queued are stopped (`stop_reason` `callback_scheduled`), and Jake gets one Telegram with the call number to cancel. Jake was asked whether Lisa should dial on her own, ask first, or only tell him: "Lisa calls back herself". AI-OS `scripts/outbound_call.py` dials `callback` rows with no second approval, on the Mac's two-minute job.
  - **Everything else is one Telegram to Jake and no call from Lisa**: a caller who rang us and was promised a call back, a request with no time, a time outside calling hours (8 AM to 7 PM), or a second callback in a row (she returns one, then it is his). A customer who said no (v1.96.3) is never rung back.
  - Guard rails: one pending callback per number; a report delivered twice acts once (claimed on the call record, migration 136, applied); a callback the dialer reaches more than 45 minutes late is not dialled and Jake is told, because the promise was for a time.
  - What Lisa says did not change: no prompt, no text and no reply path, so the replay suite was not run. The callback call is given one extra line of office context ("we rang at 12:05, it was a bad time and they asked us to call back at 2:00. This is that call.").
  - Found on the way, not changed: nothing dials a queued call on a timer except these callbacks and the Yelp follow-up. A call scheduled for later from the app chat stays queued, because the background runner was never installed.
  - Tests: `test/callback.test.mjs` (24: the times, the real call, the traps, and the webhook end to end with fetch stubbed). `test/call-said-no.test.mjs`: its control case no longer uses a callback request. `test/schedule-request.test.mjs` still fails with and without this change.

## v1.96.3 — 2026-12-18

- **A customer who said no still got the automatic follow-ups.** 2026-12-16: Lisa called Winston back about a voicemail. He said he was not looking for a plumber and the call was a mistake. He got a text that minute and two more over the next two days. Jake, 2026-12-18: "if a customer says they found another plumber or cancel, the automatic follow up doesn't go thru. I don't want to annoy people after they've already rejected our services."
  - Cause: "the customer said no" was a list of fifteen exact phrases in `api/vapi-call-ended.js`, checked only against the caller's words. "Not looking for a plumber" and "a mistake" were not on it. Vapi's own summary said it plainly and was never read.
  - New `api/_lib/said-no.js`, the one place that decides it: found or hired someone else, cancelled, no longer needs it, already fixed, not interested, called by mistake, do not contact, and Yelp's own "has booked another business" / "is no longer pursuing this job". It reads the customer's words and, for a call, Vapi's summary. Run over every stored call, text and Yelp message before shipping: it flagged 13, all real, and nothing that was a job.
  - **Calls** (`api/vapi-call-ended.js`, decision moved to `dripDecision()` in `api/_lib/call-followup.js`): a caller who said no gets no follow-up texts, an inbound one also gets no "send your address and photos" kickoff, and texts still queued for that number from an earlier call are stopped (`stop_reason` `customer_declined`). A no outranks an outcome that merely looks like a voicemail.
  - **Yelp** (`api/_lib/yelp-followup-stop.js`, asked by the `yelp_bump` op in `api/sms-inbound.js`): a customer who answered Lisa with "found someone else" was still due the two-minute nudge and the call, because her "no problem" made her the last speaker again. The thread is now stamped `followup_stopped_at` (migration 135, applied) and drops out of the follow-up for good. AI-OS `scripts/yelp_followup.py` filters on it.
  - **Texts** already stopped on any reply; `stopDrip()` moved from `api/sms-inbound.js` to `api/_lib/sms.js` so calls can use it too.
  - What Lisa says did not change: no prompt, no reply path, and `yelp-agent.js`, `sms-agent.js` and `lisa-soul.js` are untouched, so the replay suite was not run. Lisa still answers anyone who writes or calls; this ends the chasing only.
  - Tests: `test/said-no.test.mjs` (the real sentences, the traps such as "haven't found another plumber yet" and "had it fixed last year and it is leaking again", the drip decision, the Yelp stop) and `test/call-said-no.test.mjs` (the webhook end to end with fetch stubbed; its two "said no" cases fail on v1.96.2). `test/schedule-request.test.mjs` still fails with and without this change.

## v1.96.2 — 2026-12-18

- **Lisa in the app did not see the days Jake blocked off.** 2026-12-17, Jake off island through Fri 12/18: she told him "the calendar is wide open tomorrow, Fri 12/18", wrote a customer a message offering it, then said there were "no blocked days" and that customers could be offered those days too. Neither was true. Text, Yelp and phone Lisa all ask `/api/availability`, which reads the app's visits plus his Google calendars, and that had 12/18 closed all along ("Off island - no bookings"). The chat's `get_schedule` read only the visits on estimates and invoices, and said so in its own description. Jake: "Her brain should be the same across all systems."
  - `src/aiAgent.js`: `get_schedule` now also returns `calendar`, one row per day from today on, read from `/api/availability` with Jake's session (`dayCalendar()`): what is busy, including Google events on no job (a blocked day, a trip, a personal event as "Busy"), and the open windows. A day that cannot be read is an `error` row, never "open". 31 days a call.
  - `schedule_job` checks the same calendar first and books nothing when the time runs into something already there; the error names what is in the way and what is open that day. Jake can still book over it: `book_over_busy`, only after she told him. If the calendar cannot be read the booking goes through with a note, so a Google outage never locks him out of his own schedule.
  - `api/_lib/agent-tools.js`: the Scheduling rules say it is one calendar, to read it before naming, offering or booking any time (to Jake or in a customer draft), that a day with no open time is closed however few visits it has, and that she cannot create a block herself.
  - Nothing customer-facing changed: `/api/availability`, `lisa-soul.js` and the text, Yelp and phone agents are untouched, so the replay suite was not run.
  - Test: `test/agent-calendar.test.mjs` (nine checks, the loop driven with the live 12/18 and 12/21 answers). `test/schedule-request.test.mjs` fails with and without this change (it needs the webhook secret in the environment).

## v1.96.1 — 2026-12-13

- **Lisa said the customer's name in every message.** Ann, on Yelp, 2026-12-13: "Glad you found us again, Ann." then "Mahalo, Ann." then "You're welcome, Ann." in a quick back and forth. Jake: it sounds robotic and fake; now and then is fine, every message is not.
  - `lisa-soul.js` (every channel, the phone included): the name belongs in the first greeting and only now and then after that; if one of her last few messages used it, this one leaves it out.
  - `lisa-guards.js`: `namedRecently(ours, name)` (one of our last `NAME_GAP` = 4 messages used the name) and `dropName(body, name)`, which removes a name used to address the customer ("You're welcome, Ann." -> "You're welcome.") and leaves a name on file alone ("under Ann Hirata"). Yelp `polish()` runs it on the first reply, where the Aloha opener already has the name, and on any reply after a recent use; text `draftReply()` runs it when one of our texts in the last 12 hours used the name. The phone has the rule only: there is no code between her and the caller.
  - `tests/lisa/yelp-format.mjs`: eight checks from Ann's thread, including that the name survives after a gap.
  - Replay at push: text 13/15, the same two after-hours cases that fail without this change (the cases ask for a Wednesday evening and the off-island block through Dec 18 has that day closed); phone 12/13 or 13/13 by run, a different grader miss each time, none about names. Jake approved pushing with those red.

## v1.96.0 — 2026-12-09

- **A visit booked outside the app did not reach Google Calendar until the app was opened.** Lani booked Gaeta's INV1031 for Dec 10 at 11 AM from Telegram; it was in the app and not on the calendar. Only the app, in a browser, created events for visits; `push_invoice_to_calendar()` only ever handles a job's first appointment.
  - Migration 134: a trigger on `invoices.visits`. Any save that leaves an upcoming visit with no `eventId`, or marked `pending`, posts `{ op: 'sync_visits', id }` to `/api/gcal`. Every writer is covered: Lani, the Manager, scripts, the app itself when Google was disconnected.
  - New `api/_lib/visit-sync.js`: the server half of the app's sweep. Links an event that is already there (mentions the document number, same day), else creates one; pushes a `pending` time to its event, with a replacement if Google deleted it; writes the ids back only onto the row it read, merging into a save the app made meanwhile. Past visits are not backfilled.
  - No duplicates: one sync per job at a time (`claim_visit_sync`), and Lisa's first-visit push and this sync share migration 119's claim (`claim_calendar_push`), so only one of them creates that event.
  - The trigger never deletes an event: an app form opened before a visit was added elsewhere saves the old list back without it, and deleting then would erase the booking's last trace. A visit that only lost its `eventId` that way keeps its event; the sync re-links it. An explicit cancel deletes its own event (the app's schedule modal, and now the Manager's and Lani's `cancel_visit`, which posts `delete` to `/api/gcal` unless another live document still points at the event).
- **A move made outside the app was undone by the app.** The Manager's and Lani's `move_visit` (AI-OS `agent-writes.js`) changed the time in the app only, and the app's sweep, which takes Google's time as right, read the old time back. A moved visit is now marked `pending`, so the new time goes to Google.
- **Event times no longer depend on the device's time zone.** `buildCalendarEvent` used `new Date(start)`, read in whatever zone the phone was in: right in Honolulu, three hours off from Reno. It now writes Hawaii time with its fixed -10:00 offset (`hawaiiIso`). The event builders moved out of `App.jsx` into `api/_lib/calendar-event.js`, shared by the app and the server, so an event looks the same whoever made it.
- **Reconnecting Google and crew invites were failing since 2026-10-28.** `api/gcal.js` declared `user` inside the auth block, so `connect_url` and `attendee` threw "user is not defined".
- Test: `test/visit-sync.test.mjs`.

## v1.95.3 — 2026-12-09

- **Lisa went silent on Jay Okada mid-booking.** His "Tuesday 12/22 11:00 is ok I'll have a check for $7015.70" (2026-12-08 3:51 PM) got no reply and nothing was moved. The loop cap stops at 12 texts per conversation and counted every outbound text in it: Jake's three, a check-in, and only 8 of Lisa's.
  - The cap now counts Lisa's own replies since a person last texted the thread (`lisaRepliesSincePerson()` in `_lib/lisa-guards.js`; a Twilio SID means a person, per `src/messageAttribution.js`). An autoresponder loop has no person in it, so it is still stopped at 12.
  - Hitting the cap is never silent now: Jake gets a Telegram with their text (`_lib/telegram.js`). Texting them from the app resets it.
- **"Afternoon be ok" got "You're set for Thursday at 11 AM".** Jay was answering Lisa's "What other time works for you?" about the visit he had asked to postpone. No move word in it, so it was not read as a move and the booked-visit guard restated the old time.
  - New `continuesMove()` in `_lib/lisa-guards.js`: when our last text asked a booked customer to pick a new time (Lisa's "What other time works", "Which works for you?", "move the visit"; Jake's "can we do Tuesday Dec 22?", "Does that work?"), their answer is part of the move. Text and Yelp both use it, and the days to look at come from their last few messages ("Next Tuesday at same time", then "Afternoon be ok").
  - `openSlots({ part })`: "afternoon" gets afternoon times only, starting at 1 PM; "morning" gets mornings.
  - `openSlots({ skip })`: a move never offers a later time on the same day being moved away from.
  - "Postpone" is a move word now (Jay's first text was "Postpone Wednesday appointment").
- **Tests:** new `test/lisa-move-continues.test.mjs` (8 tests, no network) with Jay's thread and texts word for word. Two new replay cases: "booked customer answers our 'what other time' with a part of the day" and "booked customer says yes to the new day we offered" (must move the visit to that time). `run.sh --all`: Yelp format 12/12, phone 13/13, text 14/15; the one miss was the new part-of-day case, a grader reading of its own expectation, which was reworded and then passed 4 of 4.

## v1.95.2 — 2026-12-08

- **Lisa offered days that were blocked on the calendar, then refused them.** Jake had Dec 12 to 18 blocked. Jay Okada, booked for Monday Dec 21, wrote "21st doesn't work" and got "You're set for Monday at 9 AM". He wrote "Monday 12/21 doesn't work. Try a Tuesday or Thursday" and Lisa offered Tue Dec 15 and Thu Dec 17, both inside the block, then answered each pick with "That time is already taken. What other time works for you?" The block was working the whole time; Lisa was naming days without having seen the calendar.
  - **"Doesn't work" is now a move.** `DAY_NO_GOOD` in `_lib/lisa-guards.js` reads a day turned down ("21st doesn't work", "can't do Monday") as asking to move. It needs a day in the same sentence, so "the disposal doesn't work" is not one. `MOVE_WORDS` moved there from `sms-agent.js`; `asksToMove()` is both, shared by text and Yelp.
  - **A customer moving a visit gets the real open times.** A booked customer was handed no list at all (so that "Thanks" never came back as times re-offered), which left Lisa to make days up when one asked to move. Text and Yelp now read the calendar when `asksToMove()` is true. `moveDates()` in `_lib/yelp-booking.js` looks at the next two of each weekday they named, leaves out the day they turned down, and the days that come back full are named to her as full.
  - **She can only say days she was handed.** `namesOnlyListedTimes()` in `sms-agent.js` checks every clock time, pinned weekday and date in a move offer against the open list, the days shown as full, and the customer's own visit. A reply that names anything else is replaced with the first two open times, word for word from the calendar. It runs whatever `action` the model set: the reply Jay got went out on a path the booked-visit guard never looked at.
  - **A refused move offers open times.** New `otherOpenTimes()` in `_lib/yelp-booking.js` is the one reply for a time Lisa has to turn down. Text moves used a bare "What other time works for you?"; they now use it, as new bookings and Yelp already did. On the phone, `rescheduleAppointment` returns `open_times` and a `say` that names them.
  - **A blocked week no longer empties the list.** `openSlots()` looked at the next four weekdays and stopped. When the calendar was read and fewer than two of those days have an opening, it now looks up to eight weekdays further for the first that do. A calendar that could not be read still offers nothing.
  - Both prompts now say never to put forward a day that is not on the list, and the text prompt tells her not to re-ask the address or the job on a visit that is already booked.
  - Tests: 13 in new `test/lisa-move-offer.test.mjs` (no network), including the exact reply Jay got failing the check. New replay case "booked customer says their day does not work" in `tests/lisa/cases.mjs`. `tests/lisa/run.sh --all`: Yelp 12/12, text 13/13, phone 12/13 with the one miss (a grader call on the contractor-drawings case, phone prompt untouched) passing on rerun.

## v1.95.1 — 2026-12-08

- **Lisa was reading her own texts as Jake's.** She told him "I saw your reply to him in the thread" about a message she had sent herself 22 seconds after the customer wrote in. The rule deciding who sent an outbound text was exactly inverted.
  - `client_messages.related_call_id` is the only record of who sent an outbound message, and it reads backwards from how it looks. Only the paths a **human** triggers capture the Twilio response and store its message SID: the `sms-inbound.js` admin branch (Jake typing in the app, and Lani), `on-my-way.js`, `_lib/change-order.js` and `_lib/receipt.js`. The paths **Lisa** drives on her own store null (`logOutbound`, `sms-reply-capture.js`, `schedule-request.js`) or a Vapi call id (`vapi-call-ended.js`).
  - `src/aiAgent.js` and the `query_database` tool description both said the opposite: SID means Lisa, null means Jake. So every text Jake sent by hand was labelled LISA and every automatic reply Lisa sent was labelled JAKE, in both the thread she reads and the prompt telling her how to read it.
  - Fixed in new `src/messageAttribution.js`, which both now use. A Vapi call id is correctly Lisa, not Jake, because it is not a message SID.
  - 10 tests (`test/message-attribution.test.mjs`), including the real thread from the screenshot asserted both ways: correct under the new rule, inverted under the old one.
  - **Two of those tests read the send paths themselves**, because the whole rule rests on Lisa's paths not recording a SID. A well-meaning change to `logOutbound` would destroy the signal and silently invert attribution again; now it fails out loud instead. The durable fix is a `sent_by` column on `client_messages`, which this does not add.

## v1.95.0 — 2026-12-08

- **Notifications actually arrive now, over Telegram instead of Apple push.** New `api/_lib/telegram.js` is the one place in the app that reaches Jake, mirroring `AI-OS/scripts/notify.sh` on the Mac side. Free, no Apple Developer enrolment, and not tied to one device or app install, so it works from the home-screen PWA, the desktop browser and any server route. No node builtins, so edge routes can import it.
  - **`/api/ai-notify` delivers for the first time.** v1.94.0 shipped it calling `_lib/push-edge.js`, which could never have worked. Title and preview now go out as one message, not two.
  - **Payment, invoice-open and signed-estimate alerts are fixed.** `notifyAll()` in `_lib/notify.js` now sends a Telegram message alongside the bell row. Every one of those alerts had been silently dropped since the file was written, because APNs has never functioned: `public.device_tokens` does not exist, no APNs credentials are set, the Xcode project requests no push entitlement, and APNs needs the paid Apple Developer Program.
  - `pushToAllDevices()` returns `{disabled:true}` immediately when `APNS_KEY_ID`/`APNS_KEY_P8` are unset, instead of asking Supabase for a missing table on every notification. That PGRST205 on every send is what hid the dead rail for months.
  - Credentials resolve from `TELEGRAM_TOKEN`/`TELEGRAM_CHAT_ID` env first, then `settings.telegram_bot_token`/`settings.telegram_chat_id`, which were populated and verified against Telegram's `getMe` on 2026-12-08. Keeping them in Supabase as well as the Vercel dashboard means they can be verified and rotated from any machine; the dashboard cannot be read from a laptop, which is why the APNs gap went unnoticed so long.
  - **Checks the response body for `ok === true`, never just the HTTP status.** Telegram answers a bad token or wrong chat id with `{"ok":false}`, and a 200 can carry it too. `notify.sh` carries the same warning because curl's exit code reported those failures as success. Truncates at 4096 characters, because Telegram rejects a longer message outright rather than trimming it. Never logs the send URL, which contains the bot token. Never throws, so a failed notification cannot take down the payment handler that triggered it.
  - 13 new tests (`test/telegram.test.mjs`) covering each of those, including that the token never reaches a log line or a return value. Verified end to end by sending a real message through the production code path with no env vars set, so the Supabase fallback was exercised.
- `api/_lib/push-edge.js` is now orphaned; nothing imports it. Kept because the Web Crypto ES256 signer is correct and tested, so finishing Apple push later would be wiring rather than a rewrite.
- Known duplication left alone: `stripe-webhook.js`, `_lib/convert-estimate.js` and `_lib/lead-estimate.js` each still have their own inline Telegram fetch with the same hardcoded chat id, and each trusts the HTTP status rather than the body. Documented in CLAUDE.md to migrate when next touched.
- Node function count unchanged at 12 of the Vercel Hobby cap.

## v1.94.1 — 2026-12-08

- **Docs fix: push notifications have never worked, and CLAUDE.md implied they did.** No code change. Verified against the live database and the Xcode project while setting up the iOS build:
  - `public.device_tokens` does not exist. Migration 011 creates it but was never applied; 015 shipped `notifications` alone on purpose, saying so in its own header. So `/api/register-device` has failed silently on every call, and every push from `_lib/notify.js` (payments, invoice opens, signed estimates) has been a no-op.
  - No APNs credentials are configured anywhere, and the Xcode project requests no push entitlement (no `.entitlements`, no `CODE_SIGN_ENTITLEMENTS`), so a device build could not register either.
  - APNs also requires the paid Apple Developer Program; a free Personal Team cannot create a push-enabled App ID.
  - CLAUDE.md listed `device_tokens` among the existing tables and APNs among the configured integrations. `PUSH_SETUP.md` has described the work as unfinished since July, but nothing cross-referenced it. v1.94.0's `ai-notify.js` was written on the assumption the rail worked.
  - Every affected entry in CLAUDE.md now carries the warning, with the four blockers listed in one place next to `_lib/notify.js`.
- **`ios/App/Podfile`**: `cap sync` added the missing `CapacitorPushNotifications` pod. The plugin has been in `package.json` without a Podfile entry, more evidence the native push path was never completed. Full iOS build verified (`xcodebuild`, iPhone 17 simulator, BUILD SUCCEEDED), which also compiles v1.94.0's `AppDelegate.swift` background-task change for the first time.
- Note: Jake opens the app from the **home-screen PWA**, not the native build, so v1.94.0's Layer 1 (resumable chat) is what actually fixes the phone-lock bug and it was already live. The Xcode/AppDelegate layer does not apply to a PWA install.

## v1.94.0 — 2026-12-07

- **Lisa's chat survives the phone locking.** Her reply loop runs in the browser, so locking the phone or switching apps mid-question used to kill the in-flight request and strand the whole turn behind a spinner that never resolved. The answer was gone and the question had to be re-asked. Now the turn checkpoints itself as it goes and picks up where it left off.
  - The checkpoint records progress *inside* a step, not just which step it was on (`src/agentResume.js`). That is the safety property: a resumed turn continues at the next tool and never re-runs one that already finished. Replaying `record_payment` would charge a customer twice, so re-sending the conversation to the model is allowed and re-running a write is not. Verified against a scripted three-payment turn resumed from the middle.
  - Coming back to the app finishes the turn automatically. If it cannot, the chat says what was left unfinished and which question it was, instead of failing silently.
  - `callModel` had no AbortController at all, which is why a dead connection never errored. It now has one plus a 3-minute timeout, and returning to the foreground after 25+ seconds away kills the orphaned request so the resume is immediate rather than a three-minute wait.
  - Clearing the chat history also drops any pending turn, so reopening cannot resurrect a deleted question.
  - Screenshots are shed from an oversized checkpoint (replayed ones first, then all) rather than blowing the localStorage quota the chat history cache shares. A checkpoint is dropped after 30 minutes, on a user mismatch, or on a format change.
- **A push when a turn lands while you are not looking.** New `api/ai-notify.js` (edge, so it costs none of the 12 node function slots). Unlike `/api/ai` next door it requires a real signed-in Supabase user, verified on every call, and fixes the notification title server-side: an open push endpoint is a way to put arbitrary text on the owner's lock screen. APNs signing moved to `api/_lib/push-edge.js`, which does ES256 through Web Crypto because the existing `_lib/notify.js` needs `node:crypto` and cannot load on edge.
- **iOS: the app asks for a few more seconds before it suspends** (`AppDelegate.swift`, `beginBackgroundTask`), so a nearly-finished answer can land instead of being cut off. Best-effort — iOS grants around 30 seconds and can refuse. **This part needs an Xcode rebuild to reach the phone;** everything above ships in the web deploy.
- Docs: `/api/ai` is recorded in CLAUDE.md as unauthenticated with `Access-Control-Allow-Origin: *`, an open relay to Anthropic on Jake's API key. Pre-existing and still open.
- Corrected the edge route count in CLAUDE.md from twelve to fourteen in both places it is stated.

## v1.93.0 — 2026-12-07

- **Takeoffs: a plan set or a scope list in, a priced job out.** New admin tab under More. Upload the plans (PDF) or site photos, or paste the contractor's scope, and tap Build the takeoff. You get the fixtures by room, a material list with your Ferguson part numbers and your last cost for each, labor hours by phase, the questions to send the contractor, and estimate lines written the way you write them (Drain Rough-In, Water Line Rough-In, Gas, Finish Trim). Create estimate makes the draft and opens it.
  - Two halves on purpose. The takeoff agent (`api/_lib/takeoff-agent.js`, Opus 5.5) only reads: what is on the drawings and what it could not see. The engine (`api/_lib/takeoff-engine.js`) does every count and every dollar, so the same job always gives the same price. Change a fixture count or a run length and it reprices on the spot with no AI call.
  - Priced with the price book formula ($285 an hour plus parts at markup). The hours are fitted to INV0700, the Hunekai St bath and laundry: you billed $4,600 / $3,200 / $3,900 and the engine gives $4,625 / $3,425 / $3,925. One paid job is a thin fit; it comes out 13 to 25% under your older EST0500.
  - One judgment call to confirm: the 2x small-part markup goes by the line total, not the unit cost. By unit cost, every foot of copper pipe is "under $20" and gets doubled.
  - Built for houses, additions and small remodels. Commercial items (flush valves, floor sinks, backflow, core drilling, after-hours work) are listed as "Not priced by the calculator" for you to price by hand. Gas is priced and always flagged for a check.
  - Hours, costs and markup show on the Takeoffs screen only. The estimate gets the line, its description and its price.
- Migration 133 (applied): `takeoffs` table and the private `takeoff-plans` file bucket, admin only.
- New edge route `/api/takeoff` (admin session only; does not count against the 12 functions). Tests: `node --test test/takeoff.test.mjs`, `test/e2e/takeoffs.mjs`.

## v1.92.0 — 2026-12-07

- **Jake's personal and Work calendars block Lisa's bookings again.** `/api/availability` (the one check behind phone, text, Yelp, the web form and moves) read only the business calendar since v1.75.0, so a timed event on Jake's personal calendar never stopped a booking. It now reads the business calendar plus every calendar in `google_credentials.read_calendar_ids`. Jake, 2026-12-07: this changes again once a service tech can run calls on his own; flip `PERSONAL_CALENDARS_BLOCK` in `api/availability.js`. Personal events reach Lisa as "Busy", never by title. A personal calendar that no longer exists (404/410) is skipped; anything else still fails closed. Still not blocking, on any calendar: all-day events, events marked Free (Google adds flights and hotels from Gmail as Free) and declined events.
- **Booking hours: regular visits are done by 5 PM.** Starts 8 AM to 3:30 PM on weekdays (was 3 PM). One copy of the rule in the new `api/_lib/visit-hours.js`, read by text, Yelp, moves, `openSlots`, the phone line's availability and the app's Polish helper.
- **After-hours visits.** Weekdays, starts after 3:30 PM up to 7 PM, for the $185 service call (price book "Service Call / Diagnostic"), waived if they approve the estimate and we do the work. Jake turned down the book's $425 after-hours call. Lisa offers one only when the customer asks for an evening time, states the fee first and books on their yes:
  - text and Yelp: an after-hours time they have not heard the fee for gets the fee and "Want me to book it?", nothing booked. A yes after the fee books it and Jake gets a Telegram with the terms quoted. A customer already booked still goes to Jake, now with the fee in the reply.
  - phone: `/api/availability` returns `after_hours_free_slots` beside `suggested_free_slots`, with guidance; the prompt rule comes from the soul.
  - Never raised about a visit already on the books, whatever its time.
  - Moves stay inside regular hours.
- **Phone prompt, asking for a person:** the never-transfer rule now comes first, and "Let me see if I can get someone" applies only when she is transferring. The old order made gpt-4.1 say "please hold" to a sales caller who named the owner (live prompt failed 2 of 6; now 8 of 8).
- **Tests:** three new text cases (evening time gets the fee first; a yes after the fee books it as after hours; booked customer asking for an evening time hears the fee), one new phone case (evening time gets the fee before booking). `replay.mjs` finds an open evening on the live calendar and can check what Lisa decided to book (`check`). `run.sh --all`: 37/37 (Yelp format 12, text 12, phone 13), run against the new `/api/availability` served locally.
- **Calendar:** a Busy "Off island - no bookings" event on the business calendar, Sat Dec 12 to Fri Dec 18 (Jake in Reno).

## v1.91.2 — 2026-12-07

- **Text Lisa no longer drops a booked customer's request for more work.** A customer with a visit already booked who asked about more work (a water heater on top of a pressure visit) got "You're set for <booked time>" and the new request vanished. The booked-visit guard in `sms-agent.js` replaced any reply naming another time. It now hands these to Jake instead (`needs_human`, nothing booked):
  - an agreed time that is taken or outside booking hours says so ("Sorry, Thursday at 9 AM just got taken...")
  - a "yes" to a time Lisa offered in her last text is confirmed with the team even when the model did not fill in the appointment
  - extra work ("can you also...") with a time no longer counts as a request to move the visit, and a time outside 8 AM to 3 PM gets a straight answer
- **Lisa soul:** a contractor deadline that has already passed is said back with "is that still open?", never asked for from scratch. Whenever Lisa mentions a booked visit she gives the day and the time.
- **Phone (both assistants synced):** on voicemail her whole turn is the `end_reception_call` tool call, with no goodbye and no "I'll end the call now". Anything said is recorded on the customer's voicemail. Outbound assistant checked: no `voicemailMessage`, no `voicemailDetection`, nothing changed there.
- **Tests:** `replay.mjs` gives the "customer agrees to an offered time" case a slot that is open on the live calendar now, so it stops turning into a "taken" case when the calendar fills. New case: booked customer asks for an after-hours time for more work. `run.sh --all`: 34/34 (Yelp format 12, text 10, phone 12).

## v1.91.1 — 2026-12-07

- **Lisa leaves no voicemail on an outbound call** (Jake's choice): on a greeting, answering machine or carrier recording she says nothing and ends the call, and the follow-up text does the work. `scripts/phone-prompt.mjs` outbound rule changed; it reaches the phone only after `tests/lisa/run.sh --all` and `node scripts/vapi-sync.mjs` are run on the Mac.
- The follow-up text after a voicemail now says "I just tried giving you a call about ..." instead of claiming she left a voicemail.
- `tests/lisa/phone.mjs`: new case "outbound: voicemail greeting gets no message"; a case may set `silentOk` so saying nothing passes.

## v1.91.0 — 2026-12-07

- **Calls no longer go out at night.** Saying yes to a call in the app chat used to dial on the spot, with no calling-hours or on/off check (Jay was called at 11 PM on 2026-12-07). `api/approve-call.js` now dials only when outbound calls are switched on, it is inside `settings.outbound_call_hours` (default 8 AM to 7 PM Hawaii) and the call's time has come. Otherwise the call is stored approved with its `scheduled_for`, and AI-OS `outbound_call.py` dials it when it is due.
- **Lisa can schedule a call.** The header AI's `place_call` takes `when` (Hawaii YYYY-MM-DDTHH:MM; "tomorrow morning" means 9:00) and a `topic` for the follow-up text. She confirms the time with Jake and reports when it will dial.
- **Follow-up text after an outbound call fits what happened** (`api/_lib/call-followup.js`). A voicemail greeting is recognised from the transcript, not only from Vapi's ended reason, so a voicemail gets "I just left you a voicemail about your water heater estimate" instead of "Sorry we got cut off". A missed call says she tried calling, a real conversation thanks them and invites a time, and "our call dropped" is used only when the line failed mid-conversation. All three drip texts name what the call was about and greet by first name. Test: `test/call-followup.test.mjs`.

## v1.90.0 — 2026-12-07

- The app's AI assistant is now Lisa: the same Lisa who answers the phone, texts, replies on Yelp, makes calls, books visits and sends follow-ups. The header reads LISA. With Jake she speaks in the first person about her own customer conversations ("I texted Dan Tuesday"), reading client_history, yelp_threads and get_messages before answering, and talks to him plainly (no Aloha, no sign-off). Every text, Yelp message or call reason she drafts follows her customer rules from `api/_lib/lisa-soul.js`, the one copy text, Yelp and phone Lisa read, so they sound like her. Pricing, tools and the tap-to-send drafts are unchanged.
- The `place_call` tool description said it waits for approval; the code dials right away after Jake's yes in chat. The description now matches.

## v1.89.0 — 2026-11-25

- **Faster startup — invoice load now filters by recency and status.** The app was loading all 949 invoices at startup; with 2,264 invoice items and 593 payments also loading in parallel, initial load time had grown to 5–10 seconds on mobile as the archive grew. The invoice query now loads only documents from the last 365 days plus any that are still open/unpaid regardless of age (outstanding, net30, partial, sent, approved). This cuts the initial invoice payload from ~949 rows to ~400, with no loss of active data. Old paid invoices are still accessible via direct navigation and search; they just no longer delay app startup.

## v1.88.1 — 2026-11-21

- **A stale screen can no longer undo a conversion.** EST1211 was converted to INV1211 while the estimate was still open on another phone. That phone's next save lost the lock, re-read only the token, and wrote its old copy back: the link was gone, and the visit was back on the estimate, so the job showed twice on the calendar. Both conflict retries (`autoSaveInvoice`, `partialSaveInvoice`) now check the row they lost to: when it is converted and the local copy is not, the server copy wins, the local copy is dropped, and the screen says once that it was converted on another device. EST1211 repaired by hand (converted, linked, schedule cleared).

## v1.88.0 — 2026-11-18

- **New estimate assistant** behind the AI button in an estimate or invoice, replacing the old chat (which wrote commands into its reply text and often said "Done" for edits it never made). It works only on the open document, never asks which one, and edits it with real tools that run against the open form, so every change shows on screen and the chat lists exactly what changed ("Added line 3: Master Bath — Replace Sink Angle Stops, $250"). A change shows only if the tool did it.
- **Walk-through mode** for voice-to-text on a job site: every message is the next thing to add, no questions mid-walk (assumptions are recorded instead), room names prefix the line ("Master Bath — ..."), corrections like "make that two" and "scratch the last one" apply to the last line, and "show me everything from this walk-through" lists every line, price, total and assumption.
- Commands: add, change, remove, duplicate and move lines; discount (% or $), tax, notes, client and dates; record a payment; open the email send screen or the text preview (nothing goes out until Jake taps Send); convert to an invoice (Jake confirms); change orders. Prices follow the shared pricing brain with Jake's price book and past jobs.
- **Undo** on the latest assistant message puts the document back as it was before that message.
- One model call per message when every edit succeeds: simple edits in 1.3 to 3 seconds, pricing a new line 6 to 10 seconds (Opus 5.5, effort low, `/api/ai` mode `doc`). Full access for apprentices too. Logged to AI Chats.
- New test `tests/doc-agent/run.sh`: a 20-command walk-through against a fake open document with the real prompt, tools and price book. 20/20.
- **Role on this job** picker for apprentice-tier techs ("Kaulana on this job": Not on job / Apprentice / Service Tech). Service Tech makes him the assigned tech with commission on; Apprentice puts him on as the apprentice, hourly only, with Jake as the assigned tech. One profile, the role is per job. Apprentice-tier techs can now be picked as the Assigned Tech, and one with solo jobs shows on the Tech Scorecard.

## v1.87.2 — 2026-11-18

- The line-item AI chat can duplicate a line ("duplicate_item", exact copy with its description, also in change-order mode). Jake asked it to duplicate EST1222's water heater line; it said "Done" and nothing happened.
- Its prompt now spells out the update_item and remove_item JSON (it never had, so the model guessed), and the open document's lines include their descriptions.
- The "said it but did nothing" guard now catches "Done." and "duplicated/copied", not only "Done!", and its retry asks for whatever action fits instead of always update_item.
- A plain "yes" only approves a Lisa call when the chat just queued one.

## v1.87.1 — 2026-11-18

- Every pricing AI now uses the one pricing brain (`api/_lib/pricing-brain.js`). Lisa's estimate agent (text, Yelp) anchors on Jake's past jobs and benchmarks first, with the website's ranges kept as the market check; it no longer marks parts a flat 1.35x. The AI estimator behind `/api/ai-estimator` and the lead ballparks drop "use the saved price exactly" and the 35% markup rule, see each price book item's hours and parts, get the 25 closest past line items, and run on Opus 5.5 (was Sonnet 4.5). Lead ballpark budget 8s to 25s.
- Tested: Lisa's estimator 8 to 12s on three jobs (inside its 15s limit), each anchored on real invoices; lead ballpark for a disposal $495 against a paid $470.

## v1.87.0 — 2026-11-18

- **AI pricing rebuilt from Jake's master estimating prompt.** The line-item AI button priced a faucet plus angle stops at $1,180 (fair price about $710): it copied two price book lines whole, a $239 Delta faucet baked into one and a second full 1.25 hr labor charge for the same sink. Now one shared pricing brain (`api/_lib/pricing-brain.js`) drives the AI button and the chat agent: Jake's past invoices first (paid invoices weigh most), his historical benchmarks, the price book as a starting point it rebuilds (it now sees each item's hours and parts), same-visit add-ons priced as extra time only, customer types (condo, commercial, property manager $150 dispatch, contractor, Sand & Sawdust), and an internal pricing note to Jake that never goes on the document.
- The AI button now runs on Opus 5.5 with thinking (was Haiku 4.5), with a keep-alive so a long think never times out and a server-side fallback model. The chat agent moves from Sonnet 5.5 to Opus 5.5.
- The AI button gets the 30 past line items closest to the job (from the open document and what was typed), with date, doc, client, status and price.
- **New admin-only "AI Chats" tab** (More sheet): every AI chat exchange by every user, with who asked, which document, what they typed, the line items and prices the AI proposed, and its reply. New table `ai_chat_logs` (migration 132); anyone writes their own rows, only an admin can read them.

## v1.86.2 — 2026-11-18

- Lisa (all channels, via lisa-soul.js) says back a deadline, address or date the customer already gave ("we have your Nov 19 deadline") instead of asking for it again. Phone Lisa kept asking Valente for a bid deadline he had put in his Yelp message.
- Phone test "outbound: contractor asks where to email drawings" now fails on any deadline re-ask, so the miss can no longer pass on a lenient grade.

## v1.86.1 — 2026-11-18

- Text Lisa no longer answers tapback reactions ("Liked ...", "Reacted 👍 to ..."). She answered Lynn's thumbs-up with a send-off.
- The question-mark fix in `cleanStyle()` (lisa-guards.js) now needs a subject after the opening verb ("Have you", "Is the"). "Have a great rest of your day." had become "Have a great rest of your day?".

## v1.86.0 — 2026-11-18

- **New admin-only Location tab** (More sheet): every time a tech presses "On My Way," his GPS fix is logged with the time and which job, so Jake can see where he actually was at that moment. Not live tracking — a one-shot stamp per press. "View on Map" opens it as a pin in Google Maps; a Document chip jumps to the job.
- Covers both "On My Way" buttons: the Twilio one (`OnMyWay.jsx`, Edit tab) and the plain-text one techs actually use day to day (`JobActions.jsx`, Preview tab) — the second never had GPS at all before this.
- New table `on_my_way_pings` (migration 131). Written straight from the browser under the tech's own login, no new API route. RLS: a tech can only ever see his own pings; only Jake sees everyone's.

## v1.85.27 — 2026-11-17

- Text Lisa no longer drops a new time from a customer who already has a visit booked. Only their own visit's time is dropped; any other agreed time goes to Jake ("second visit or a move?") and the customer hears "works on our end, let me confirm with the team". Yelp had the same fix in v1.85.12.
- Text Lisa never tells a customer they are booked unless this turn books or moves something, or they already have a visit. Otherwise the reply becomes "let me get it locked in" and Jake gets an URGENT Telegram. `claimsBooking()` moved to `lisa-guards.js`, shared by text and Yelp.
- Text Lisa's `max_tokens` 1200 -> 4000. Thinking counts against it, and on a harder turn it used 1031 tokens thinking and cut the reply off, so the customer got nothing. An unreadable draft now Telegrams Jake.
- Lisa tests: the graders get today's date (correct "tomorrow" replies were failing), a new case for a booked customer agreeing a second time, and two cases with a too-strict check or missing grader context fixed.
- Migration 129 (price book hours and materials) committed; it was applied 2026-11-16.
## v1.85.26 — 2026-11-17

- Text Lisa can rebook an estimate whose last visit already happened. `push_invoice_to_calendar` skips any doc that already has a `gcal_event_id`, so when Mariane said yes to Friday 12 PM, EST1211 kept last week's event and nothing reached Google; Lisa still told her she was booked. Both booking paths (`bookOnEstimate` and the filing re-check) now drop the past visit's event id along with the new `gcal_date` (the old event stays on the calendar as history), so the push creates the new one, and bump `updated_at` so an open app form cannot silently save the old date back.
## v1.85.25 — 2026-11-17

- The apprentice gets the job in his own Google Calendar. Assigning an apprentice now adds him to the job's Google events (Google emails him the invite) and un-assigning takes him off, same as the commission tech already did. `updateCalendarAttendee` covers every visit's event, not just the first.
- `syncCrewInvites()` runs with each calendar reconcile (admin only): any upcoming visit whose apprentice or commission tech is not on its Google event gets added. Catches jobs Lisa books, visits added later, and jobs assigned before this release. Admins are never invited.
## v1.85.24 — 2026-11-17

- The calendar matches a visit to its Google event even when the saved id ends in `@google.com`. Lisa's bookings store the event's iCalUID, Google lists the bare id, so a converted job (INV1214, Alana) drew twice: once as the job and once as a grey "Other" copy of the same event. `GCal.eventKey()` strips the suffix for the calendar merge, the visit reconcile, and update/delete/attendee calls. 13 documents carry such ids.
## v1.85.23 — 2026-11-17

- Converting an estimate to an invoice now moves a visit Lisa booked. Lisa stores her bookings only in `gcal_date` (no `visits[]` entry), and the convert moved `visits[]` only, so the estimate kept its date and the calendar showed the job twice: once as the estimate, once as the invoice (EST1214 / INV1214, Alana). Fixed in the app (`convertInvoice`) and on the server (`api/_lib/convert-estimate.js`, Approve & Sign and PayPal deposit). The seven converted estimates already doubled (EST1056, 1057, 1175, 1187, 1210, 1214, 1215) had their schedule cleared; their invoices keep it.
## v1.85.22 — 2026-11-17

- Text Lisa no longer treats a visit date that has already passed as a booking. EST1211 still held last Friday's estimate visit (11/13 at 4:30 PM), so when Mariane asked for this Friday after 12, Lisa told her "You're set for Friday at 4:30 PM" and then could not move it. A past `gcal_date` or visit now counts as nothing booked, so Lisa can book the next visit on the same estimate (`api/_lib/sms-agent.js`).
## v1.85.21 — 2026-11-17

- Every customer-facing phone number is now 808-444-5450 (Lisa's line), not Jake's cell 808-393-0015: invoice, receipt, estimate and change order emails, the signed-estimate email, the printable PDF, the public invoice page, the PayPal error message and the welcome and sign-in pages. `settings.notify_to` (where Jake's alerts go) is unchanged.
## v1.85.20 — 2026-11-17

- Send by text on a paid-in-full invoice now sends a receipt ("Mahalo for your payment! Your invoice INV1172 for $575.92 is paid in full. Here is your receipt:"), matching the email. It used to send "Tap the link to view and pay" no matter what (Jennifer Doan, INV1172).
- Automatic receipt: when an invoice reaches a zero balance, the customer gets the receipt by email and by text, once (`api/_lib/receipt.js`, migration 130). Fires for PayPal, Stripe, and payments recorded in the app. Only for a payment dated today or yesterday, so editing an old paid job never sends one. Off switch: `settings.auto_receipt_enabled = 'false'`. Shows in History as a send.
## v1.85.19 — 2026-11-17

- The bottom nav hides as soon as a text field is focused on a touch screen, not only when the visual viewport shrinks. iOS sometimes does not resize it, and the nav sat over the Messages reply box with the keyboard up.
- Polish writes tomorrow as "tomorrow (Wednesday)", so "tomorrow Wednesday, Thursday" no longer reads like two days.

## v1.85.18 — 2026-11-17

- Polish with AI reads Jake's open start times for the next five weekdays (from tomorrow) from `/api/availability`, the same calendar check Lisa books against: weekdays 8 AM to 3 PM starts with 90 minutes free. It only offers those, drops any day the draft names that is full, and names two or three when the draft just asks what works. On a fully booked Tuesday it offered "Tuesday, Wednesday, Thursday, Friday or Saturday".
- `/api/availability` also accepts a signed-in admin's session (Authorization: Bearer), besides the webhook secret.

## v1.85.17 — 2026-11-17

- On My Way text greets the client's `first_name` (migration 109). It used the first word of `name`, so Gaeta Construction got "Aloha Gaeta" instead of "Aloha Andreas". A company with no first name on file gets "Aloha there".

## v1.85.16 — 2026-11-17

- Polish with AI gets the week laid out day by day in Hawaii time (Today, Tomorrow, then each date) and a rule that "tomorrow" is never named again as its own day. On Tuesday it polished Jake's draft to "tomorrow, Wednesday, or Thursday, Friday".
- The message reply box grows as you type or polish, up to about a third of the screen, then scrolls. It was stuck at one line.

## v1.85.15 — 2026-11-17

- Text Lisa: a booked customer asking to change their time no longer gets "You're set for 3 PM. If you need to change it, just let me know." When the reply-time check replaces her draft and the text asks for a change (`WANTS_CHANGE`), she says she is checking with the tech and Jake gets a Telegram. Alana asked three times for 4 PM, past the 3 PM start window, and got the canned line each time.
- Website contact form (higrade-site, deployed the same day): the visitor's preferred time is no longer booked onto the calendar, since the date picker knows nothing about it (an SEO pitch was booked over Lynn at 8 AM). It goes in the lead notes as "Wants ... (not booked)". Sales pitches are emailed but never filed.

## v1.85.14 — 2026-11-17

- A document finds its client by `client_id` first, the name only when there is no id (`clientOfDoc()` in App.jsx: the invoice form's save and address picker, the PDF preview, the chat email card). Lisa filed EST1207 as "Alexander" from Yelp; once the client was renamed Alexander Tacderan the name no longer matched, so the document showed no profile and no saved addresses, and Jake had to reassign it.

## v1.85.13 — 2026-11-17

- `claimsBooking()` read "That day is booked up" as a booking claim (found scanning past threads: Dan's), which would have rewritten the reply and sent a false URGENT. Fixed and tested.

## v1.85.12 — 2026-11-17

- Yelp Lisa told Alexander "You're all set for Tuesday Nov 17 at 10 AM" for his expansion tank, and nothing was booked: a thread that had booked once (`row.estimate_id`) had every new time dropped, the guard from Dan's "that time is taken" (2026-11-09). Jake was late to the job. Now only a time matching the customer's own visit is dropped; a new time on a booked thread is checked and booked like any other. If that time is busy, Lisa says she is double-checking and Jake gets an alert, never "taken".
- Guard: a Yelp reply that says the customer is booked (`claimsBooking()`), when this turn neither books nor moves a visit and it is not a visit already on the books, is rewritten to "let me get it locked in" and Jake gets an URGENT Telegram.
- `tests/lisa/yelp-format.mjs` checks the booking-claim wording.

## v1.85.11 — 2026-11-16

- Outbound Lisa is now the same Lisa. Her Vapi prompt is built from `lisa-soul.js` like inbound's (`buildPrompt({ outbound: true })`), not the old hand-written one, so she books for real instead of "penciling in", follows every customer rule, and has the same tools: reschedule, cancel and transfer were missing. Only the opening differs: why we called, someone else answering, voicemail, do-not-call. `vapi-sync.mjs` patches both assistants.
- A queued call about a job on file books its visit with `createEstimate`, with the document number at the start of `p_problem` so the office can join them.
- The phone catalog read 120 price book items; the book has 138 now, so names late in the alphabet were missing. Limit raised to 400.
- Contractor rule: ask for their deadline only when we do not already know it.
- `src/version.js` was committed empty in v1.85.10, so Vercel failed that build and the live app stayed on v1.85.9: the known-name fix never deployed until now (the phone email fix was live, it is synced to Vapi directly). Restored, and the release check now fails when it cannot read a version.
- Four outbound replay cases in `tests/lisa/phone.mjs` (a case with `call` runs on the outbound prompt).

## v1.85.10 — 2026-11-16

- Lisa gives our email (higradeplumbing@gmail.com) whenever a customer asks where to send drawings, plans or photos, on every channel (`OFFICE_EMAIL` in `lisa-soul.js`). Phone Lisa spells it "H, I, grade plumbing" so it is not typed as "high". A contractor wanting a bid from drawings gets the email and a promise of a bid, not a push for a site visit. Valente asked four times on Yelp and once on a call and was told "the team will email you".
- A caller with no name on the call is filed under a name we already know for that number (Yelp thread first name, then a queued call's name) before falling back to "Missed call - no name given" (`_lib/known-name.js`). Same for text leads. A placeholder name on a client is replaced by any real name Yelp Lisa learns, even a first name alone.
- Replay cases for both: "contractor asks where to email drawings" (text) and "caller asks where to email drawings" (phone).

## v1.85.9 — 2026-11-16

- Estimate agent: three ranges raised to the Honolulu market after a full price book review. Tankless $3,200-$5,500 to $3,500-$6,000. Sewer spot repair $1,800-$4,500 to $2,500-$6,000. Gas line $800-$2,500 to $1,200-$3,500 (Jake's gas line jobs have a $2,575 median). Website estimator changed in the same pass. The `saved_items` price book was updated directly in Supabase the same day (24 prices, 11 duplicates removed, 5 duplicate categories merged).

## v1.85.8 — 2026-11-15

- Estimate agent: gas water heater 40-50 gal range raised from $1,800-$2,800 to $2,400-$3,600 (HomeBlue Honolulu: $2,300-$3,500 for a standard 50 gal gas, 2022 data). Gas now sits above electric ($2,000-$3,000, v1.85.7), as venting and gas work cost more. Website estimator changed in the same pass.

## v1.85.7 — 2026-11-15

- Estimate agent: electric water heater range raised from $1,400-$2,200 to $2,000-$3,000 to match the Honolulu market (HomeBlue puts a standard 50 gal electric at $2,300-$3,100; Jake's EST1207 high-rise swap is $2,600). The website estimator (`higrade-site`, plugin copy of `higrade-homepage-template.php`) got the same range in the same pass.

## v1.85.6 — 2026-11-15

- Check-in calls can be played back (Jake: "i have no way to listen to that check in phone call"). The chat's reply now carries a listen link (`/?call=<vapi id>`, the same deep link the call email uses), and `placeCheckinCall()` writes the `vapi_calls` row the moment it dials (`recordCall()`), so the call is in the Calls tab as "Check-in line" and plays as soon as it ends instead of after the AI-OS check cron. The cron still merges in summary and transcript.

## v1.85.5 — 2026-11-15

- Bottom nav: the sliding indicator is now a rounded square (16px corners) instead of a full circle, Instagram-style. Same position/size math as v1.85.3, just the shape.

## v1.85.4 — 2026-11-15

- Yelp: only Lisa's first reply is signed ("Mahalo, / Lisa / HI Grade Plumbing LLC / 808-444-5450"). Follow-ups and the 2-minute nudge go out with no sign-off, like a running chat (Jake, Alexander's thread: "Mahalo, Lisa" at the end of every message is unrealistic). Code appended it, so the fix is in `polish()`, the prompt, and AI-OS `scripts/yelp_followup.py`.
- New `tests/lisa/yelp-format.mjs` (no model call), run first by `tests/lisa/run.sh --all`. `polish()` is exported for it.

## v1.85.3 — 2026-11-15

- **Hotfix: v1.85.2 crashed to a white screen for anyone already logged in.** The new nav-indicator hooks (`useRef`/`useState`/`useLayoutEffect`) were declared after the app's auth/loading early-returns, so an already-authenticated session called more hooks on the dashboard render than it did on the splash render before it — React's "rendered more hooks than previous render" crash, with nothing above the component to catch it. Moved the whole nav-items/indicator block above the early-return gates so the same hooks run in the same order on every render, logged in or not. Verified the login/splash path loads clean with no console errors; the sliding-indicator math itself is unchanged.

## v1.85.2 — 2026-11-15

- Bottom nav: fixed the sliding orange circle (v1.83.0) being too small and off-center. It was positioned by a percentage-of-nav-width guess, which didn't account for the nav's own padding and the gaps between buttons, so it drifted away from the icon it's supposed to sit behind. Now it measures the actual active button's position with refs (`offsetLeft`/`offsetTop`) and centers on it exactly, at a larger 46px (was 36px). Verified against all 6 tab positions including the end slots.

## v1.85.1 — 2026-11-15

- Check-in caller, from the first live call (#43, ServiceChannel, tracking 368567332). Keys were right: 1 for English, PIN with #, tracking, confirm. But it spoke ("Wait for the next prompt" twice, "Goodbye"), and on the retry it sent the PIN and the tracking number in one turn. ServiceChannel accepts spoken answers, so a stray word can count as one. The prompt now says text is spoken into the call and an empty reply is the way to wait, has a "one prompt, one entry" rule, ends after the same value is rejected twice, and never uses * or 0. The dtmf and endCall tools get blank request-start messages so endCall stops saying "Goodbye". Checked by creating the assistant on Vapi and deleting it (201, 200).

## v1.85.0 — 2026-11-15

- **Stripe rail, server side.** New `api/stripe-create-session.js` and `api/stripe-webhook.js`, both `runtime: 'edge'`, so the Stripe rail costs **zero** of the 12 Node function slots. Node count is unchanged at 12 of 12; routes went 22 to 24. PayPal is untouched and still live, so the two can run side by side while Stripe is proven.
- **Nothing is customer-facing yet.** The public viewer still shows only PayPal. These routes are inert until `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are set in the Vercel env.
- **ACH is recorded only when the money settles.** A bank debit can clear checkout and fail days later, so the webhook writes a payment row on `payment_intent.succeeded` only, never on `checkout.session.completed`. Checkout and failure events send a notification instead. The ledger must never show an invoice paid before the funds move, because that is the number used to decide whether to chase someone.
- **Webhook signatures are verified against the Web Crypto API** (`t` + `v1` HMAC-SHA256 over `t.rawBody`, 300 second replay window, non-`v1` schemes ignored so the check cannot be downgraded, constant-time compare). Eleven tests cover valid, tampered body, tampered signature, replayed, future-dated, wrong secret, `v0`-only, key rotation, missing and garbage headers, and uppercase hex. No Stripe SDK: it reaches for `node:https` and would not run on edge.
- Migration 128 adds `payments.stripe_session_id` and `payments.stripe_payment_intent_id`, with a partial unique index on the intent as the dedupe key. Applied and verified; a duplicate intent raises `unique_violation`, and the 061/064 trigger still canonicalizes a Stripe `card` to `Credit Card`.
- **New `api/_lib/invoice-money.js`, edge-safe on purpose**, now the single server implementation of what an invoice owes. `api/_lib/convert-estimate.js` re-exports `reconcileInvoiceStatus` from it instead of keeping a second copy, since that file imports `node:crypto` and cannot be used from an edge route. No behaviour change: all four of its exports still resolve.
- Stripe payment dates use `honoluluDate()`, not `toISOString()`. **Known bug left alone:** `api/paypal-capture-order.js` still dates payments in UTC, which is already tomorrow in Hawaii after 2pm. It is in the rail being retired, so it was not touched in this push.
- Invoices only for now. The PayPal estimate down-payment path, which auto-converts an estimate on deposit, is the only thing needing the Node-only conversion library, and it has never fired in production: zero rows in 12 months.
- Corrected in `CLAUDE.md`: the edge route count said six, it is twelve.

## v1.84.1 — 2026-11-15

- Fix: check-in calls never dialed. Vapi refused the one-off assistant ("assistant.voicemailDetection.property enabled should not exist"), so call #42 (tracking 368567332) failed before ringing. The voicemail setting is gone; voicemail detection stays off by default. The whole assistant was checked by creating it on Vapi and deleting it again (201, then 200).

## v1.84.0 — 2026-11-15

- **Online payment surcharge is now OFF.** Customers paying an invoice online are no longer charged the 3.49% + $0.49 processing fee. It was live from launch until today and was applied to 16 payments, $400.33 in all.
- Why: two of the three compliance conditions the code claimed to meet were not met. Visa caps a surcharge at 3% and we were at 3.49%, which is also above our own cost of acceptance (PayPal's card rate is 2.99%). And surcharging debit cards is barred nationwide, but nothing in `api/paypal-*.js` ever excluded debit, because the fee is set at order creation before the buyer picks how to pay. Disclosure, the third condition, was genuinely met.
- Turned off in three places so they cannot drift apart again: a `surcharge_enabled=false` row in `settings`, the frontend default in `src/App.jsx`, and the server default in `api/paypal-create-order.js`. The server default mattered because `api/public-invoice.js` does not return settings and RLS blocks anon reads, so the public viewer computes the fee from the frontend default while the server computes it from the database. Those two agreed only because both defaults read 3.49%.
- The surcharge machinery is kept, not deleted. It can be re-enabled from Settings, but not compliantly until debit detection is solved.
- Costs about $336/yr at current online volume. Stripe ACH work is underway, which bills 0.8% capped at $5 and removes most of the reason to surcharge at all.

## v1.83.0 — 2026-11-15

- Bottom nav: new active-tab style, a solid orange circle behind the icon that slides smoothly (spring easing) from tab to tab, Instagram-style, instead of the glow. The glow from v1.82.9/v1.82.10 is preserved in git history (tag: v1.82.10) if we want to go back to it.

## v1.82.10 — 2026-11-15

- Bottom nav glow: eased the halo blob and text glow down a notch from v1.82.9 (smaller spread, lower opacity) — confirmed visible, just a bit much.

## v1.82.9 — 2026-11-15

- Bottom nav glow: rebuilt it as an actual blurred orange halo blob behind the icon/label instead of stacking text-shadow and drop-shadow layers on thin icon strokes (which render faint on some WebKit builds, which is likely why v1.82.7/v1.82.8 looked unchanged even after a hard relaunch). Dramatically more visible now.

## v1.82.8 — 2026-11-15

- Bottom nav: went much bigger and brighter on the active-tab glow (v1.82.7's was still too subtle) — wider blur radii, higher opacity, and a hotter near-white core on both the icon and label.

## v1.82.7 — 2026-11-15

- Bottom nav: widened the active-tab glow further (bigger blur radii on both the icon drop-shadow and label text-shadow layers).

## v1.82.6 — 2026-11-15

- Lisa tests read the grader's verdict even when it reasons before its JSON (a live phone case was marked FAIL as "grader unreadable" while Lisa's answer was right). Test only.
- Live end-to-end check on a throwaway client (808-555-1188), all removed after: a phone move changed the calendar event and the estimate (9 AM to 1 PM); a 4 PM move was refused as outside hours; three texts in 2 s got one reply; a caption plus two photo texts got one reply that thanked them for the photos.

## v1.82.5 — 2026-11-15

- Check-in caller rewritten as a silent keypad (Jake: "lisa shouldn't talk at all just listen to the robot on the phone and enter the keys necessary when asked"). Every turn is a key press, end call, or nothing. It waits for the whole menu, maps each prompt (language, PIN, tracking, in/out, technicians, read-back confirmations) to a value, re-enters once on a rejected entry, and hangs up rather than guess. Silence timeout 30 to 45 s for hold music.
- `ivr_checkin` reads the numbers off the screenshot Jake attaches: new `phone`, `pin` and `extra` (store number, location code and the like) inputs. Saved settings are only the fallback now.

## v1.82.4 — 2026-11-15

- `tests/lisa/phone.mjs`: the transfer check flags only an offer ("let me see if I can get someone", "I can connect you"), not "I'm not able to connect you". Live phone prompt 6/6 twice. Test only.

## v1.82.3 — 2026-11-15

- `scripts/vapi-sync.mjs` ran: phone Lisa's live prompt is the generated one (19,360 characters, gpt-4.1, tools kept) and `rescheduleAppointment` points at `op: 'phone_move_visit'`. Replay against the live assistant: 6/6.
- `tests/lisa/phone.mjs`: `--model=claude-haiku-5-5` runs the cases on another model to compare (Vapi offers Claude up to Haiku 5.5, not Sonnet or Opus 5.5). Haiku scored 3/6 on 2026-11-15, partly because it tries to call the tools the test writes into the prompt, so phone Lisa stays on gpt-4.1 until a test call says otherwise. "I can't connect you" no longer counts as offering a transfer.

## v1.82.2 — 2026-11-15

- One Lisa on the phone too (Jake, 2026-11-14: "Lisa is true to the same memory for every interaction with customers"). Phone Lisa's Vapi prompt is now generated from `api/_lib/lisa-soul.js`, the rulebook text and Yelp use, by `scripts/phone-prompt.mjs` (date block + `lisaIdentity('phone')` + a phone-only section on voice, tools and call flow + `lisaSoul()`). `node scripts/vapi-sync.mjs` installs it (backs up the assistant first; `--dry` prints it). Run it after any change to `lisa-soul.js`.
  - Gone from the phone: "I will pencil you in and the team will confirm", "weekdays 9 to 5", "the team will confirm the quote", saying the owner's name on a transfer, and asking texting customers for text consent.
- Phone Lisa moves a visit herself, like text. New `_lib/visit-move.js` `lisaMoveVisit()` (hours check, calendar check, calendar event and app moved, one Telegram) used by text Lisa and by the new secret-only `op: 'phone_move_visit'` in `sms-inbound.js` (caller found from caller ID, never a name). The Vapi `rescheduleAppointment` tool points at it; it used to only file a request.
- `tests/lisa/phone.mjs` (`tests/lisa/run.sh --phone`, `--all` for both): phone cases through Vapi's chat API on gpt-4.1 with tool results in the prompt; nothing is dialled or filed. The old live prompt failed 4 of 6, the new one passes 6/6 three runs in a row. Text cases 7/7.

## v1.82.1 — 2026-11-15

- One reply per burst of texts. Alana, 2026-11-14: "Just in case" plus two photo texts, six seconds apart, each started its own reply; all three read the thread before any reply existed, so she got three texts in seven seconds. `autoReply()` now takes the logged `messageId`, waits `BURST_WAIT_MS` (8 s) and stands down if a newer text from that number has arrived (`newerInbound()`); the newest text answers with the whole burst in front of it.
- `api/sms-inbound.js` answers Twilio as soon as the text is logged, photos attached and Jake emailed; Lisa's part runs under `waitUntil`, so the wait plus the model call never hits Twilio's 15 s webhook limit.
- Lisa sees photos. A picture-only text was dropped from her thread (`asMessages()` filtered "(no text)"), so she asked Alana "what did you want to check?". Now a text with pictures reads "[sent 2 photos]".
- `tests/lisa/`: new case for Alana; the Neil 3 PM case no longer depends on what day "tomorrow" is. 7/7 pass.

## v1.82.0 — 2026-11-15

- Check in / check out from the AI chat (Jake: "if it's wired in to lisa i should be able to do it from my app"). Say "call to check in, tracking 12345678" or "call to check out" and the new `ivr_checkin` tool dials the commercial contractor's check-in robot line straight away. A one-off Vapi assistant presses the keys: English, Jake's IVR PIN, the tracking number, in or out, and 1 technician. A check-out with no tracking number reuses today's check-in.
  - Server half in `api/_lib/ivr-checkin.js`, reached through `/api/sms-inbound` `op: 'ivr_checkin'` (admin session). Number and PIN come from settings `checkin_ivr_phone` / `checkin_ivr_pin` and never reach the phone.
  - No approval link, calling hours or outbound switch: it never talks to a customer. The `call_queue` row is filed as `calling` with `queued_by 'checkin'`, so the runner never dials or redials it. The result is emailed by AI-OS `outbound_call.py check` like every outbound call.

## v1.81.8 — 2026-11-14

- One memory for every Lisa (Jake: "the phone and text and yelp Lisa always need to share the same memory for everything ... Lisa is true to the same memory for every interaction with customers"). Migration 127:
  - `lookup_client_by_phone()`, what phone Lisa calls first on every call, returns the whole history in `recent_contact` (every channel, up to 300 items, 1200 characters each) instead of 10 items from 30 days at 200 characters, plus `phones`.
  - Its `appointments` include visits booked by text or Yelp (`gcal_date`). Marianne called to confirm her 4:30 on EST1211 and was told it "isn't on the live schedule".
  - `client_timeline_internal()` (behind text, Yelp and phone Lisa) matches every number on the client record, so texts logged before the client existed are found from any of their numbers (Hannahs: 18 of 36 items from Neil's number before, 36 now).
- Phone Lisa's Vapi prompt ([Recent contact]) now says it is the same memory as text and Yelp, that a visit in `appointments` is real even if booked by text, and to ask which of a couple is calling. Edited through the Vapi API; tools and model unchanged.

## v1.81.7 — 2026-11-14

- Lisa remembers every conversation ever had with a customer (Jake: "There shouldn't be any time limit, Lisa should have the entire context of every conversation ever had with the customer").
  - `_lib/client-history.js`: `otherChannelsBlock()` now gives the whole timeline (texts, calls, Yelp, documents sent), every number on the client record, no day limit (300-row safety cap; the biggest client has 37 texts). Only the conversation being answered is left out, because it is the turns. New `clientFactsBlock()`: name (a couple flagged "both names or none"), phones, email, service addresses, "never ask for these again". Text Lisa gets both; Yelp Lisa gets the full history for a phone or verified match (never a name-only guess). The 12-message `earlierBlock` slice is gone.
- No more blind templates to customers on file:
  - `_lib/sms-reply-capture.js` no longer captures addresses or answers "Our team will confirm your time"; address replies go to Lisa. The email capture stays, only for a reply that is just an email.
  - `api/vapi-call-ended.js`: a caller who is already a client gets no "send your address and photos" kickoff and no drip (a booked one also gets no new lead, v1.81.3). New callers unchanged.
  - `AI-OS/scripts/sms_drip.py` (outside this repo) stops a drip when the number has booked or got a new estimate since the call.
- `tests/lisa/`: replay test of real conversations Lisa got wrong (Marianne, Neil, Zoe, Michael, a returning customer), run through the real `draftReply` with hard checks plus a grader. Sends nothing. `tests/lisa/run.sh` before any push that touches Lisa; 6/6 pass. `draftReply` takes `testHistory` and `testVisits` for it.

## v1.81.6 — 2026-11-14

- Client data from Lisa (Marianne / Neil Hannahs, EST1211 and EST1213):
  - A reply to "what's your service address?" is captured only when it is just an address and the map lookup verifies it, and it is saved split (street, unit, city, zip) with `updated_at` bumped. "4545A Sierra Dr. Low water pressure in upstairs bathroom faucets." had gone on file whole as the street, because `_lib/sms-reply-capture.js` skipped the v1.78.0 lookup and the v1.79.3 split. Anything else falls through to Lisa.
  - Migration 126: couples get first and last name ("Neil & Mariane Hannahs" -> "Neil & Mariane" / "Hannahs"). Migration 125 skipped any name with "&", so the edit form showed blank First and Last.
  - Lisa's soul: a couple's name means both names or none, never one (Marianne was called "Neil" twice); never say a second contact number was "noted", it goes in the note for the office.

## v1.81.5 — 2026-11-14

- Bottom nav: brightened the active-tab glow (added a hot inner layer and raised the outer layers' opacity), since v1.81.4's glow read too subtle.

## v1.81.4 — 2026-11-14

- Bottom nav: the active tab no longer turns solid orange. It stays white/readable and gets an orange glow around the icon and label instead (drop-shadow on the icon, matching text-shadow on the label).

## v1.81.3 — 2026-11-13

- Phone Lisa: a caller who already has a visit booked (today onward) no longer gets a new estimate, the "send your address and photos" text or the follow-up drip after the call. The call links to the booked job and the call record email still goes out. Marianne called to confirm her 4:30 and got all three (EST1213).

## v1.81.2 — 2026-11-12

- Estimate agent: drive time is checked for the visit time, or the next weekday at 8 AM when there is none yet, not the moment the customer writes (a 9 PM question priced Kailua at 22 min, in-town).

## v1.81.1 — 2026-11-12

- Estimate agent: a `drive_time` tool, so a customer who only names a town or neighborhood ("I'm in Kailua") gets real Google drive time in traffic instead of a zone guess. Called in the same turn as past_jobs and parts_cost, so no extra wait. Found on the first live preview of v1.81.0 (Kailua toilet: $750 to $1,000, 16s end to end, travel guessed).

## v1.81.0 — 2026-11-12

- The estimate agent (Jake: "I want Lisa to be smarter and actually give an accurate estimate"). `_lib/estimate-agent.js` `estimateJob({job, address, when, photos, deadlineMs})` is a Claude tool loop (Opus 5.5, effort low) that prices like the website's AI estimator (Honolulu market, the same reference ranges, which Jake prefers because they run higher) and checks: `past_jobs` (billed or accepted line items, trashed docs excluded), `parts_cost` (Jake's Ferguson unit costs, 1.35x markup minimum), and up to two web searches. A past charge below market never pulls the quote down; it is reported to Jake as underpricing. Travel is Google drive time in traffic from Ward/Kakaako: under 30 min nothing, 30+ min +$150, 60+ min +$300, rolled in. Commercial and high-rise lean high; special-order parts add a $185 second trip. Returns low/high, confidence, line items, assumptions, `notes_for_jake`, `auto_send` (high <= $1,000 and not low confidence).
- Lisa (text and Yelp) calls it when the customer asks about price, and Yelp on every first reply, in parallel with the rest of her context, 15s deadline. Her prompt gets an ESTIMATE block (`estimatePrompt`): the range to quote, or "no price, needs the owner" for anything over $1,000 or that must be seen. The price book is no longer a price source (Jake: "forget about the price book"); its names stay only for `services` when filing.
- `checkPrices()` (every channel) now allows only this turn's estimate numbers; a lone low number becomes the estimate's range; `MAX_AUTO_QUOTE` is the $1,000 auto-send line. The `BIG_JOB` catalog gate is gone from both agents (the estimator decides).
- One Telegram per estimator run (`estimateNote`): the range, whether Lisa quoted it, line items, drive time and the underpricing notes. Folded into the held-draft Telegram when a draft is held.
- `sms-inbound` `maxDuration` 30 -> 60 for the extra estimator time.
- Dry runs: toilet $650 to $900, kitchen drain $295 to $425, disposal $525 to $725 (each quoted with two open times, 15s end to end); 50-gal gas heater in Ewa Beach $2,150 to $2,950 held, Lisa gave no price and asked for a photo.

## v1.80.2 — 2026-11-12

- Lisa gives rough estimates again (Jake: "I still wanted Lisa to give Yelp responses rough estimates and let the customer know it could be more or less when we see it in person"). v1.80.1's "never offer an estimate" line overrode the price book, so a toilet replacement got "a real number once we see it". `serviceFeeRule()` now only bans quoting on a phone call or sending them to call for a price; a price-book job always gets its range in the conversation. `lisa-soul` PRICES says so explicitly.
- The line after every quote is now "That's a rough estimate, it could be more or less once we see it in person." (`DISCLAIMER` in lisa-guards, every channel).
- Text Lisa's price book was names only, no prices, so she could never quote. It now carries `name - $price` like Yelp's. Dry runs: kitchen sink $350 to $395, toilet $395 to $750, disposal $295 to $375, each with the more-or-less line and two open times.

## v1.80.1 — 2026-11-12

- Lisa no longer offers a rough estimate over the phone (Jake: "we don't give estimates over the phone"). `serviceFeeRule()` (every channel, via lisa-soul) now says: having us come take a look is a minimum of the service call fee, credited back on any repair; never offer a phone estimate or send them to call for a price. Replaces the 2026-11-11 wording. Dry run: "Can you give me a quote over the phone?" now gets "we'll give you a real number once we see it" plus the fee and two open times.

## v1.80.0 — 2026-11-12

- One Lisa on every channel (Jake: "when I adjust Lisa, she stays consistent and her soul or personality and reasoning stays the same"). Text and Yelp had drifted into different rules: text refused prices, sent reschedules to the office, booked any hour and named "Jacob"; Yelp quoted ranges, moved visits herself, booked 8 to 3 and never named the owner.
  - `_lib/lisa-soul.js`: `lisaIdentity(channel)` and `lisaSoul({channel, fees})`, the single copy of who she is and every customer rule (goal, booking flow, hours, address, estimates, visits on the books, prices, the one useful question, voice, never naming the owner, promises, safety). Both prompts are built from it and keep only their format and JSON. Decisions: price-book ranges everywhere; Lisa moves visits herself; visits start weekdays 8 AM to 3 PM; always "we"; estimates never need approval before scheduling.
  - `_lib/lisa-guards.js`: the after-reply checks, moved out of Yelp's `polish()` so text runs the same ones (`cleanStyle`, `checkPrices`, `scrubOwner`, `styleFlags`, `guardBody`). Yelp's `polish()` now only adds its opener and sign-off (6 of 8 sample replies byte-identical; the 2 differences are "Someone from our team will" for the owner's name and a capitalised first word). `scrubOwner` also catches "Jacob".
  - Text Lisa gains what Yelp had: real open times by name (`openSlots`), the 8 to 3 window, alternatives from `openSlots` when a time is taken, price ranges with the sight-unseen line, held replies to Jake by Telegram instead of sent, and `action` reschedule / cancel / where_is_tech (moves via `moveVisit`).
  - `upcomingVisits()` and `moveVisit()` now see visits Lisa booked herself (`gcal_date` with no `visits[]` entry, e.g. EST1211): Yelp could neither list nor move them before.
  - `draftReply()` takes `testRows` for dry runs.

## v1.79.8 — 2026-11-12

- Lisa (text and Yelp) never asks a customer to approve an estimate before scheduling it (Jake: "the estimate doesn't need to be approved before scheduling"). Zoe was told "The estimate just needs your approval at the link first" when she asked for tomorrow. Approval is not mentioned at all now; she just books it on the estimate.

## v1.79.7 — 2026-11-12

- Yelp Lisa books work from an estimate already sent, the same as text Lisa (v1.79.6). New `_lib/estimate-booking.js`: `sentEstimates({clientId, phone})` (last 60 days, sent / pending / approved, with line items), `sentEstimatesPrompt()`, `bookOnEstimate()` (sets `gcal_date` + `updated_at` only while it is still empty, then `push_invoice_to_calendar`). Yelp's prompt gets the estimates (phone or a verified match, never a name-only guess); with `estimate_id` + `ready_to_book` and a time the calendar cleared, the visit lands on that estimate instead of a new lead, and needs no phone or address from the thread. A failed booking is a Telegram.

## v1.79.6 — 2026-11-12

- Text Lisa books work from an estimate already sent, herself (Jake: "Lisa should book it automatically"). Asked "when can you come install it?", she agrees a time like any booking and returns `estimate_id`; once the calendar clears the time, `bookOnEstimate()` sets that estimate's `gcal_date` (with `updated_at`) and calls `push_invoice_to_calendar`. No new lead is filed. If it is not approved yet she mentions the link once. A failed booking is a Telegram. Visits on `sent` / `pending` / `approved` estimates now count as the customer's own for the "never taken" and "booked time only" guards (v1.79.4), not just `outstanding` ones. Replaces the v1.79.5 hand-off to Jake.

## v1.79.5 — 2026-11-12

- Text Lisa keeps the thread's context across a long break (Zoe: asked about a recessed ice maker box, got EST1209, and 21 hours later "When are you available to come and install it?" got "What is it you'd like us to install?"). The 12-hour conversation cut still decides what she is answering, but the 12 messages before it ride along as an EARLIER IN THIS TEXT THREAD block.
- She also sees every estimate sent to that phone in the last 60 days (`sent` / `pending` / `approved`): number, date, approved or not, scheduled or not, line items and notes. "It" means that work. Asked to schedule it, she says the estimate needs approval at the link first (if it is not approved) and that Jacob will set the time, sets no appointment, and flags Jake (`needs_human` Telegram), so the visit lands on that estimate instead of a duplicate lead.

## v1.79.4 — 2026-11-12

- Text Lisa no longer talks a customer out of their own booking (Neil Hannahs: booked for Friday 3 PM, his next text got "That time's taken, we do have 4:30", then "You're firmly booked for 4:30" while EST1211 stayed at 3 PM). Three fixes in `_lib/sms-agent.js`:
  - The open-visit lookup falls back to the job's phone (`client_info->>phone`) when the thread's client record does not have it (Neil also had an October record under another number), so the "already scheduled, do not rebook" rule applies.
  - `ownVisits(phone)`: a time the model echoes that matches an outstanding job for this phone is theirs, never checked against the calendar as "taken".
  - With a visit booked, a reply naming any other clock time is replaced with "You're set for <booked time>. If you need to change it, give us a call at 808-444-5450."

## v1.79.3 — 2026-11-12

- Lisa's leads no longer land with the whole address in the street box (Jake: Dan Miyamoto's client showed "2344 Ahaiki St, Pearl City, HI 96782" on one line, City / ST / ZIP empty). Every channel files through `create_estimate_from_lead` / `capture_abandoned_call` with one address string, and the parts the v1.78.0 lookup produced were gone by the booking turn. New `_lib/address-split.js`: `splitAddress()` splits "street, unit, city, HI zip" locally (Oahu town list, glued "StHonolulu", `#`/Apt/Unit/Ste units), and `fixFiledAddress(estimateId)` runs right after every filing (Yelp `bookVisit`, text, web form, end of a phone call) and fixes the estimate's `job_address` (with `updated_at` bumped) and the client's flat fields and `addresses[]`. The fallback when there are no verified parts now splits too instead of saving one line.

## v1.79.2 — 2026-11-12

- Fixed Dan's name not showing in his message thread (showed his phone number instead). Checked the data directly: client_messages.client_id was correctly linked to his client record the whole time, and the matching code (groupConversations in Messages.jsx) was already correct too — client_id is matched before falling back to phone digits. The real gap: data.clients only loads once per app launch (db.loadAll) or an explicit pull-to-refresh, while the Messages tab refetches its own message rows every time it's opened or the app comes back to the foreground. A client created or linked to a thread after the app was last launched would keep showing its phone number in Messages — not a bad match, a stale client list — until a relaunch or manual pull-to-refresh caught it up. Added db.loadClients() and have the Messages tab refresh just the clients table on open and on every foreground, the same way its own messages already do.

## v1.79.1 — 2026-11-12

- Nav pill: fixed contrast and moved down more, per feedback that white text was hard to read over the light invoice-list background. v1.79.0's brightness(1.15) filter plus a thin 0.30 opacity tint washed the pill out to near-white once the content behind it was light, not dark like Instagram's video feed — so the light label text lost its contrast. Dropped the brightness boost, raised background opacity (0.30 -> 0.58), eased saturate (180% -> 150%), brightened the inactive label color slightly (#e4e8f2 -> #f0f2f8), and added a text-shadow under every label/icon so it stays legible regardless of what's behind it. Verified with the same mockup-screenshot comparison before shipping — pill now stays readably dark over light content while still showing content ghosting through it. Also dropped the extra +4px bottom clearance (now flush to env(safe-area-inset-bottom) alone) so it sits a bit lower.

## v1.79.0 — 2026-11-12

- Bottom nav redesigned to actually look like Instagram's floating pill, per side-by-side reference screenshots (Instagram vs. the app) and another headless-Chrome mockup comparison before shipping. Dropped the solid orange chip behind the active tab — Instagram just recolors the icon/text, no background box. Shifted the glass from a navy tint to a neutral near-black (opacity 0.42 -> 0.30), eased the blur (34px -> 26px blur, 220% -> 180% saturate, brightness 1.08 -> 1.15) so content ghosts through more clearly, brightened inactive icon/text color for contrast against the lighter tint (#c3cbdc -> #e4e8f2), and rounded the pill into a true stadium shape (radius 26 -> 30, height 60 -> 54) to match Instagram's fully-rounded ends. Kept text labels (6 tabs here vs Instagram's 5 universal icons) per a quick check-in.

## v1.78.4 — 2026-11-12

- Tapping a Yelp notification in the bell opens that customer's Yelp thread (Messages tab, Yelp switched on), instead of just closing the panel. A lead too new to be in the list yet reloads it once. Text notifications now also switch the Messages tab back to Texts if Yelp was showing.

## v1.78.3 — 2026-11-11

- Bottom nav pill: actually more glass now. Verified in a headless-Chrome screenshot of an exact CSS replica (not the live app, which needs a login this session can't do) side by side with the old look before shipping — lower background opacity (0.72 -> 0.42), stronger blur (20px -> 34px) plus saturate/brightness, a brighter rim border and an inset top highlight so it reads as translucent instead of a flat dark pill; content now visibly shows through it. Also moved down closer to the bottom edge (10px less clearance above the home indicator).

## v1.78.2 — 2026-11-11

- Yelp messages ring the app's bell. Texts have written a `notifications` row since migration 051; Yelp never did, so a new Yelp lead (Andriana, 9:22 PM) reached only the Yelp tab. `draftYelpReply()` now calls `notifyAll()` (type `yelp`, `{ lead_id, client_id, channel }`) for every customer message after the duplicate check, so a Zapier retry rings once. Phone push goes out too once APNs is configured.

## v1.78.1 — 2026-11-11

- Address check accepts high-rises. Google pins a tower to its center (`GEOMETRIC_CENTER`), so 988 Halekauwila St came back "unsure" and Lisa would have asked Alexander to confirm a correct address. That now verifies when the house number and the street name both match what they typed.

## v1.78.0 — 2026-11-11

- Every service address is looked up before it is recorded (Jake: "it should always lookup and verify an address"). `_lib/address-verify.js` `verifyAddress()` runs the typed address through Google's geocoder, biased to Oahu, after stripping HTML, chatter ("My appointment was for today at 9am.") and labels ("Tenant: ..."), and keeping the unit (`Apt1113` -> `Apt 1113`, `#B`). Only a precise street-address match with the same house number, on Oahu, counts as verified, and is recorded in Google's clean form.
- Text and Yelp Lisa: a verified address replaces what they typed. A close match gets "Just to make sure we have it right, is the service address <match>?"; nothing found gets "I couldn't find ... on the map. Could you double-check ...". Either way nothing books that turn. A suggestion already put to them counts as confirmed once the model carries it, so a half-matched condo is asked about once. A failed lookup keeps the typed address and says so.
- Verified addresses land in their own fields: the estimate's `job_address` gets street / unit / city / zip, the client gets `address1` / `address_unit` / `address2` ("City HI") / `address3` (zip), the same shape the client editor writes.
- Website form: a verified address is filed clean; one that does not check out is filed as typed with a note on the job and a Telegram, so the lead is never lost.
- Phone calls: once a call ends, the address Lisa heard is looked up. Verified replaces it on the estimate (with `updated_at` bumped, so an open form cannot save the old one back) and on the client when the client held the same heard text; not found is a Telegram.
- `GET /api/geocode?mode=verify&address=...` returns the same check.

## v1.77.0 — 2026-11-11

- Bottom nav redesigned as a floating glass pill (inset from the edges, blurred translucent background, rounded on all sides) instead of a flat bar flush to the screen edge.
- Bottom nav now stays mounted everywhere — including while an invoice/estimate is open for editing and while editing a client — not just on the main list tabs. Tapping a tab while a form is open backs out of the form first. Everything that used to sit right above the old flush bar (the `+` new-document button, the client search pill, the change-order action bar, the "Undone" toast) shifted up to clear the new floating pill.

## v1.76.0 — 2026-11-11

- Text Lisa answers again. `systemPrompt()` in `sms-agent.js` read `openEstimateDate`, `openEstimateProblem` and `openEstimateUrgency` without them being passed in, so every draft threw a ReferenceError from v1.50.0 (2026-11-03) on and no inbound text got a reply (Riley's "did you contact Ally yet?", Zoe's follow-up). They are parameters now. The scheduled-visit line also kept its minutes ("at 10:00", not "at 10").
- Text Lisa runs `claude-opus-5-5`, the same model as Yelp Lisa (was `claude-opus-5`).
- Text Lisa never overrides a booking with "We're booked up". A customer with a visit on the books had their "thanks", "ok" or email answered with their own time echoed back, the calendar check found their own visit and replaced the reply (Michael, Hideki, Kate on 2026-11-03). A scheduled customer's appointment is cleared before the check, the same fix Yelp got in v1.73.1.
- Text prompt no longer contradicts itself: "pencil it in, the team confirms" is gone, booked means booked.
- Service call fee, both channels (Jake, 2026-11-11). Asked what it costs to come out, the diagnostic fee or the hourly rate, Lisa offers a rough estimate over the phone first, then says a visit is a minimum of the $185 service call fee ($325 high-rise), always credited back if they go ahead with any repair. Amounts come from the price book by name (`_lib/service-fees.js`). On Yelp a fee mention is not a job quote: no range, no sight-unseen line.
- Promises reach Jake. A reply that commits us to a call, a text or a follow-up ("we'll call Ally today", "someone will call you shortly") sends one Telegram with the sentence, read from the words sent (`_lib/promises.js`). Text `needs_human` now Telegrams too; before it only reached the log.
- Yelp Lisa asks for everything still missing in one message: a day with no time gets two times for that day plus the address and phone in the same reply. Alexander took six messages to book.
- An unanswered outbound call's first follow-up text says "We just tried to give you a call", not "Sorry we got cut off".

## v1.75.2 — 2026-11-11

- Messages tab: clicking a client's name at the top of an open thread (texts or Yelp) now jumps straight to their client profile, same shortcut `onOpenClient` already gives Calls and the AI chat cards.

## v1.75.1 — 2026-11-11

- Lisa on Yelp reads a phone number typed with no spaces or dashes. `extractContact()` used `\b` before the area code, so "+18084291919" matched nothing: Alexander's phone was never saved, the booking step skipped, and he was told he was booked with nothing filed. Digit lookarounds replace `\b`. Booked by hand as EST1207 (Fri Nov 20, 10 AM).
- Lisa never says "booked" when the booking cannot be filed. If the time is clear but the thread still has no phone or service address, the reply asks for the missing piece instead of confirming.

## v1.75.0 — 2026-11-11

- New clients get First / Last name filled in. Lisa's leads were saved with only `name`, so Dan (EST1204) showed "Dan" but blank First and Last in the edit form. Migration 125 adds a trigger that splits a person-looking name on insert or name change when first, last and company are all empty, and backfilled the five clients created since migration 109.
- Lisa on Yelp fills in the client profile. Once a visit is booked (or the customer is verified by phone or address), she asks for whatever the profile is missing: full name, email, phone, service address, once, in the confirmation. What they send is saved by `saveClientContact()` (`yelp-booking.js`): empty fields only, a second email to the secondary email, a full name to first / last when the first name agrees. The model's JSON now carries `email`. The booking's own client is used, never a name-only match.
- Lisa's `moveVisit()` bumps `invoices.updated_at`, the app's stale-save lock. Without it, an estimate left open in the app saved its old visit back over the move (EST1204 went back to Tue 4 PM while the calendar said Thu 9 AM).
- Availability checks only the business calendar (`google_credentials.calendar_id`, higradeplumbing@gmail.com). Jake's personal and Work calendars no longer block Lisa's bookings on phone, text, Yelp or the web form: the apprentice takes jobs while Jake is busy.

## v1.74.0 — 2026-11-11

- Lisa books and moves Yelp visits herself (Jake: "don't pass it to the team, just book it"). A reschedule on Yelp to a time that is in business hours (weekday, start 8 AM to 3 PM, at least an hour out) and clear on the calendar is applied before her reply goes out: `moveVisit()` in `yelp-booking.js` patches the Google event through the stored grant (`_lib/gcal.js`, write calendar first, then the read calendars), then `invoices.visits`, then an `invoice_events` row `visit_moved` `{ from, to, via: 'lisa_yelp' }`. Jake gets a one-line Telegram FYI. A taken or out-of-hours time gets real open alternatives instead; a failed move tells the customer she is updating it and Telegrams Jake. Cancels are still recorded for Jake (`request_visit_change`).
- New bookings: Lisa confirms them outright ("you're all set for ...") instead of "penciled in, the team will confirm", on Yelp and by text. Yelp bookings also enforce the same business-hours window. When Jake offers a time in the thread and the customer accepts, Lisa acts on it.

## v1.73.1 — 2026-11-11

- "Polish with AI" reads the conversation. It now sends the last 20 messages of that thread (texts or Yelp) with the draft, so the rewrite fits as the next message: no fresh "Aloha" mid-conversation, nothing repeated, every time, date and price in the draft kept as written. The Yelp tab polishes for Yelp (Mahalo, Lisa sign-off), the texts tab for SMS length. The AI header's polish rule now reads the thread first too (`get_messages` / `yelp_threads`).

## v1.73.0 — 2026-11-11

- Reply on Yelp from the app. The Messages > Yelp tab has a reply box, and the AI header has a `send_yelp` tool: "reply to Dan on Yelp ..." puts an editable draft card in the chat that posts only when Jake taps Send. Both go through `op: 'yelp_send'` (admin session only), which posts via the same Zapier catch hook as the 2-minute nudge (`settings.yelp_bump_hook_url`) and saves the message as `by: 'owner', via: 'app'`. Counting it as Jake's reply means `AI-OS/scripts/yelp_followup.py` never nudges or calls after it, and the log Zap's echo is skipped by the words match. Shown as "You (from the app)".

## v1.72.5 — 2026-11-11

- Yelp ops on `/api/sms-inbound` also accept Zapier's field names: `yelp_lead_id` for `lead_id` and `content` for `message`. `yelp_reply` and `yelp_bump` answers carry the draft as `content` as well as `reply`. Either naming now works.

## v1.72.4 — 2026-11-11

- A reschedule or cancel request Lisa takes on Yelp no longer says "<name> called Lisa". The notification, email and history now say "<name> asked on Yelp to MOVE/CANCEL their visit" (history `via: lisa_yelp`); phone requests are unchanged. Migration 124 patches `request_visit_change()` on its live definition and corrects the Yelp notifications already written (Dan, 2026-11-11, which had no call recording because there was no call).

## v1.72.3 — 2026-11-11

- Header AI: a visit it booked on a document it had just created no longer drops off the calendar. The "Created" card's Open button opened the copy saved in the chat at creation time, before the visit; editing that copy put it back into the app's memory without the visit, so the calendar drew the Google event as a grey "Other" block. Open now takes the live document by number. The database kept the visit, so a reload restores bookings already affected.
- Test: `SCENARIO=aiopen` in `test/e2e/estimate-co.mjs`.

## v1.72.2 — 2026-11-09

- **New op `yelp_phone`** on `POST /api/sms-inbound` (`{ op: 'yelp_phone', lead_id, phone }`, webhook secret only): stores the phone Yelp has for a lead (`setYelpPhone()`), filling an empty `yelp_threads.phone` only. The nudge Zap calls it after posting the nudge (Yelp Get Lead Details, `temporary_phone_number`), so the follow-up call has a number even when the customer never replied. Jojo's lead arrived with no phone because only the New Lead Zap passed one.

## v1.72.1 — 2026-11-09

- **Lisa no longer sends the online scheduling link on Yelp.** Jake: the point of Lisa is that customers never fill out a form; she takes the time, address and phone by message. The prompt's fallback ("offer the online scheduler") is gone, and `polish()` drops any sentence that carries a URL as a backstop (flag `dropped a link`). Jojo got the link on 2026-11-09 from that fallback.

## v1.72.0 — 2026-11-09

**Yelp conversations in the app, with photos.**

- **Messages tab: Texts | Yelp switch.** The Yelp side lists every Lisa Yelp thread, newest first, with a status (Waiting on us, Booked EST…, Held for you, Nudged, Followed up) and a photo count. Opening one shows the whole conversation with who wrote each message (customer, Lisa, Lisa's follow-up, or you from the Yelp app), the quote form, the address, and the photos (tap to enlarge). Read-only: replies happen in the Yelp app and show up here through the "Yelp business messages" Zap.
- **Yelp photos are saved.** Yelp's attachment links die after 24 hours, so Lisa now copies each photo into the `job-photos` bucket (`yelp/<lead>/…`) as it arrives, in parallel with drafting the reply, and stores them on the customer's message as `media` (same shape as texted photos). Photos sent before this show as a note; their links have already expired.

## v1.71.0 — 2026-11-09

**One brain per client.** Every conversation Lisa has, on any channel, now sits on the client and every Lisa reads it.

- **Auto-linking (migration 122).** Calls, texts and Yelp threads get their `client_id` from the phone number on insert (`client_id_for_phone()`, unique matches only). Backfill took calls from 1 of 30 linked to 25, texts from 193 to 220 of 231.
- **`client_timeline()`**: texts, calls (with Lisa's summary), Yelp messages and documents sent, newest first, for a client id and/or a phone. Admins and the service role only; anon is refused.
- **Texting Lisa and Yelp Lisa read the other channels** (`api/_lib/client-history.js`, `otherChannelsBlock()`): a dated "THIS CUSTOMER ON OTHER CHANNELS" block in the prompt, own channel excluded. Texting Lisa's "only this conversation" rule now allows that block.
- **Phone Lisa** (migration 123): `lookup_client_by_phone()` returns `recent_contact`, the last 10 items from 30 days, for saved clients and for numbers not saved yet. Both Vapi assistants (receptionist and outbound) got a "[Recent contact]" section telling them to use it.
- **AI header**: new tool `client_history`, the whole timeline for a client or a phone.

## v1.70.0 — 2026-11-09

- **The AI header can read Lisa's Yelp conversations.** New read-only tool `yelp_threads`: every message from the customer, from Lisa, her follow-up nudge and Jake's own Yelp-app replies, plus the quote form, contact details, what it booked, and when the nudge and follow-up call step happened. Ask "show me the Yelp thread with Dan" or "any new Yelp leads". Migration 121 gives admins read access to `yelp_threads`; writes stay service-role only.

## v1.69.0 — 2026-11-09

**Lisa on Yelp: a "thanks" after booking gets a friendly close, not "that day is booked up".**

- **The Dan bug.** After Dan booked Tuesday 4 PM he wrote "Thanks"; the model echoed his time back, the calendar check found his own visit there, and Lisa told him the day was booked. Now a thread that already booked (or a time that is one of the customer's own visits) skips the time check entirely. New prompt rule: once booked, a thanks gets one warm line ("No problem, looking forward to seeing you Tuesday at 4 PM."), and a "thanks, I'll get back to you" before booking gets a short door-open line without re-offering times.
- **"That time is taken" offers real slots.** The fallback used the calendar's next gap, which ignored the 8 AM to 3 PM start window (it offered Dan 4 PM). It now offers up to two times from `openSlots()` for that day.
- **No 8-reply ceiling.** The hard anti-loop stop is 30. Past 8 replies with no price given, no phone or address and no booking, Jake gets one Telegram (migration 120, `yelp_threads.progress_alert_at`).

## v1.68.2 — 2026-11-09

**Fix: a client's phone number could look like it had vanished when editing.** Diane M's number appeared blank in the client edit form; Jake had to retype it.

- **Cause:** phone numbers live in one of two columns, `mobile` or `phone`, depending on how the client was created (Lisa/lead intake writes `mobile`; a manual quick-add writes `phone`). Every other part of the app falls back from one to the other when displaying a number, but the client edit form only ever showed and edited `phone` — so a client whose number lived only in `mobile` (215 of them, checked 2026-11-09) looked empty on edit even though the number was never touched.
- **Fix:** both places that open the client editor (`ClientsTab.startEdit`, the invoice's inline "Edit Client") now seed the Phone box with `phone || mobile`, matching the fallback used everywhere else. No data was lost or changed; this only fixes what the form shows. Saving now also converges the two columns for any record touched this way.

## v1.68.1 — 2026-11-09

- **Fix: Lisa's bookings no longer double up on the calendar.** Each Lisa booking (Yelp, text, phone) sent two calendar pushes at once, and both got through before Google's answer came back, so the job showed twice (Dan, EST1204). Migration 119: `push_invoice_to_calendar()` now claims the job first and skips a second push while one is in flight; the insert trigger fires at commit, so the event carries the real job title and scope instead of "Plumbing". App-scheduled visits were not affected.

## v1.68.0 — 2026-11-09

**Lisa on Yelp: a sharper first reply, and a follow-up bump.**

- **First reply asks the one useful question.** On a thread's first reply only, Lisa's prompt (`systemPrompt()` in `api/_lib/yelp-agent.js`) gets a "FIRST REPLY: DIAGNOSTIC QUESTIONS" section: one diagnostic question by job type (drain, water heater, faucet, low pressure, running toilet, disposal, leak), skipped when the quote form or message already answers it. When the form names the job clearly and it matches the price book, she leads with the range and offers a time instead of asking anything.
- **New op `yelp_bump`** on `POST /api/sms-inbound` (`{ op: 'yelp_bump', lead_id }`, webhook secret only): `generateYelpBump()` drafts a 1 to 2 sentence follow-up for a lead who has not answered, without repeating what was already sent, no greeting or sign-off. Returns `{ ok, reply, lead_id }`, 404 when there is no thread or no reply from us yet. Sends nothing.
- `saveBumpSent(leadId, serviceSummary)` stamps `yelp_threads.second_message_sent_at` and `service_summary` (migration 116_yelp_followup_tracking). Exported for the follow-up script; no route calls it yet.

## v1.66.0 — 2026-11-09

**An off switch for Lisa, in the app's AI header.** Say "Lisa off", "pause Lisa on Yelp", "turn Lisa back on" or "is Lisa on?".

- New header tool `lisa_switch` (`src/aiAgent.js`, schema in `api/_lib/agent-tools.js`): turns Lisa's automatic replies off or on for Yelp, texts, or both, and reports status. Phone calls are not covered: Vapi answers 808-444-5450 regardless, and the tool says so.
- New setting `yelp_autoreply_enabled` (missing reads as on). While off, `yelp_reply` still records the customer's message in `yelp_threads` and returns `should_send: false`, so nothing posts and Lisa has the full thread when switched back on. Texts use the existing `sms_autoreply_enabled`.
- Verified: switched off, a Yelp message was recorded and not answered; switched back on.

## v1.65.0 — 2026-11-09

**Lisa on Yelp: scheduling first, reads the whole conversation, sounds like a person.** Prompted by Dan M.: he asked to schedule and was asked what his pressure was, after telling us 90-100 psi on the form and again by message; his next reply was held and he got nothing.

- **Scheduling first.** Lisa is handed real open times (`openSlots()` in `_lib/yelp-booking.js`, from `/api/availability`: weekdays, starts 8 AM to 3 PM, one morning and one afternoon per day). A customer who asks to schedule gets two of them by name plus the address question in one message; picking a time gets the address and phone in one ask; then it books. A day the customer names ("Thursday", "tomorrow", "11/13") is checked against the calendar directly (`requestedDates()`), and Lisa is told never to call an unchecked day unavailable.
- **Reads everything.** The Yelp quote form is kept on the thread (migration 117, `yelp_threads.form`) and given to every reply, not just the first. New op `yelp_log` records messages the business posts on Yelp (Zapier "New Business Message"), so Jake's own replies from the Yelp app are part of the thread; Lisa's own replies coming back the same way are skipped.
- **Voice.** New prompt built around Jake's real reply to Dan as the style to match: name the likely fix plainly, one ask, straight to estimate and schedule. Never re-ask what the form or thread already says, never repeat a sentence, no plumbing lectures, no filler openers. Effort raised from low to medium.
- **No more silent holds for wording.** The "stated a cause / implied a visit" check was a hold and left Dan unanswered; it is a flag now. Holds remain for prices not in the book, the owner's name, transfer offers, hourly/trip fees and empty drafts.

## v1.64.1 — 2026-11-09

- Change orders can be deleted: an x on each one in the Change orders card (draft, sent, approved or declined), after a confirm. Deleting an approved one also takes its lines off the invoice. History logs it (`change_order_deleted`).
- A line added, edited or removed on a converted estimate now makes the same change on its invoice, without a change order. Only that change is applied, so the invoice's own lines and change order lines stay. A paid invoice that gains work goes to Partial. One way only: invoice edits do not change the estimate. Works from the form and the header AI.
- Tests: `SCENARIO=codel` and `SCENARIO=estsync` in `test/e2e/estimate-co.mjs`.

## v1.64.0 — 2026-11-09

- Invoices from a signed estimate are no longer locked. Every line can be edited or deleted, and +, Price Book and both AI chats add lines straight to the invoice again (for a verbal OK). Lines keep their labels: From estimate, Change order, Not on the estimate.
- Change orders are now optional: use + Change order on the invoice when the customer should approve in writing. The signed estimate itself stays as the customer approved it.
- Removed the "Make it a change order" banner and the lock messages. The line editor's delete button has a label.
- Tests: `SCENARIO=lock` and `SCENARIO=globaladd` in `test/e2e/estimate-co.mjs` now check free editing.

## v1.63.3 — 2026-11-09

**Yelp first replies come through Zapier too (the Gmail path is being retired).**

- `yelp_reply` takes the New Lead trigger's fields: `new_lead`, `survey` (Project Survey Answers Formatted), `dates`, and `phone` (Yelp's opt-in Phone Number), alongside `job`, `timing`, `location`, `attachment_urls`. A New Lead with a blank "Any additional information?" is still answered from the form answers.
- A thread's first reply is now simply "nothing from us yet", from either trigger.
- New Lead and New Consumer Message can fire for the same first message at once. A new thread is now claimed with an insert-if-absent that stores the message, so the losing call sees it and stops as a duplicate. Verified with both calls fired concurrently: one reply.

## v1.63.2 — 2026-11-09

- Get Signature on an estimate works again. The signature pad was drawn inside the scrolled form, so it opened above the screen and the app looked frozen behind it. It now opens on top of everything, like the change order signature.
- Signing with a sideways finger stroke no longer counts as a swipe between the form's tabs (both signature pads).
- Test: `SCENARIO=estsign test/e2e/estimate-co.mjs`.

## v1.63.1 — 2026-11-09

**Lisa reads photos on Yelp and can quote from them on the very first message.** Jake's call: when a customer sends pictures and enough detail, the estimate should go out on the first reply.

- `yelp_reply` takes `attachment_urls` (Zapier's "Attachment URLs": comma or space separated, or an array). Up to four `https` links go to the model as images on the turn they arrive; Yelp's links expire after 24 hours, so they are never re-sent later. A photo-only message is accepted.
- When the photos and description make a simple price-book job clear, Lisa gives the range in that reply. Same price rules as v1.62: book prices only, always a range, the sight-unseen line, big jobs never quoted.
- A link the API cannot open no longer fails the reply: Lisa answers from the text and asks for the photo by text to 808-444-5450, and the draft is flagged.

## v1.63.0 — 2026-11-09

**Lisa on Yelp knows who she is talking to, sees their appointments, and books visits.** Same booking rules as texting.

- **Who:** `api/_lib/yelp-booking.js` matches a Yelp thread to a client by the phone number they type (verified), the service address they give (verified), or their Yelp name ("Javier D.") when exactly one client with that name has a visit coming up (name only: Lisa may confirm a day and time, reveals nothing else on file, and verifies before requesting a change). The link is kept in `yelp_threads` (migration 116).
- **Appointments:** Lisa sees the client's next visits and can confirm them. If the visit time has passed or they say we are late, Jake gets an URGENT Telegram and Lisa says she is checking with the tech, never inventing an ETA. A same-day "On My Way" text is visible to her.
- **Booking:** Lisa collects the address, a phone number (Yelp never gives one) and a time; the calendar is checked before anything is penciled, and a taken time gets the next opening. Booking goes through `create_estimate_from_lead()` with `lead_channel 'yelp'`, plus the calendar push, same as a text lead. One booking per thread.
- **Reschedule / cancel:** recorded through `request_visit_change()` (114) when the customer is verified, otherwise sent to Jake. Lisa never says a change is confirmed.
- Model moved from `claude-haiku-4-5` to `claude-opus-5-5` (effort low, no temperature) for reliable structured output, with server-side refusal fallback on. Reply is JSON parsed the same way as `sms-agent.js`.
- Fixed: a reply opening "Mahalo, Sam." was held as empty; a closing "Mahalo, see you tomorrow." doubled the sign-off; "call or text" is no longer appended after a question.

## v1.62.2 — 2026-11-09

*(Pushed as "v1.60.3" by a parallel session that had not seen v1.61 to v1.62.1; renumbered here. src/version.js was not bumped on that push, which failed the release check.)*

**Fix: a duplicated estimate linked back to the original's invoice.** EST1202, a copy of EST1200, opened INV1200 instead of converting.

- **Cause.** Duplicate copied the original's conversion link (and, because it cleared the wrong field names, the customer's signature), so the copy looked already converted.
- **Now:** a duplicate starts as a fresh draft: no conversion link, no signature, no decline, no completion date.
- **Copies made before this fix repair themselves:** opening one clears the link (and a signature copied with it) and sets it back to Draft, so it converts as its own job. EST1202 is fixed the first time you open it.
- An invoice claimed by both an estimate and a stale copy now always goes with its own-numbered estimate (INV1200 with EST1200), for the locked lines and change orders.
- Test: `test/e2e/estimate-co.mjs` (scenario `dup`).

## v1.62.1 — 2026-11-09

**Yelp quotes are always a range, and Zapier messages are treated as follow-ups.**

- A single price-book price is expanded in code to "P to H" (H = P plus 25%, rounded up to the next $25). Several matching lines still give lowest to highest. The low end is always the book price.
- `yelp_reply` is "continuing" by default: no Aloha opener and a short sign-off, because the Zapier New Consumer Message trigger fires for follow-ups. Pass `new_lead: true` for the full first-reply format.
- Left as is on purpose: the scheduling link is still offered once. Jake wants to see whether Yelp renders it clickable before changing it.

## v1.62.0 — 2026-11-09

**Lisa quotes simple jobs on Yelp, and says "call or text".** Jake's call: leads close more when they get a number fast. Applies to the Zapier path (`yelp_reply`); the Gmail first-reply path still quotes nothing.

- Quotes come only from the price book (`saved_items`), at the book's exact dollar amounts, as a range when several lines fit. Code re-checks every `$` figure and holds any number that is not in the book.
- "Estimates sight unseen can't be confirmed until we're on the job site in person." is appended by code to every quote.
- Repipes, sewer, slab, remodel, gas, tankless and commercial work never see the price book. Any quote over $2,500 is held for Jake. Hourly rates, trip fees, deposits and discounts are still held.
- "Call us" becomes "call or text us" everywhere, and a quote always closes with "Call or text 808-444-5450 when you are ready to schedule."
- Jake gets a one-line Telegram FYI for each quote.
- Fixed grammar from the banned-phrase rewrites ("Mahalo for get in touch").

## v1.61.1 — 2026-11-09

**Yelp reply: fixed an empty-message bug caught on the first Zapier test.** When the model wrote "Aloha Andrew. We can handle it." on one line, the opener cleanup deleted the whole line and the draft came back as greeting plus sign-off with `should_send: true`.

- The opener strip now removes only the greeting. A draft with no real message in it is held for Jake instead of marked sendable.
- The question-mark fixer no longer turns a "When you are ready..." statement into a question.
- Same bug fixed in `AI-OS/infra/n8n/code/build-reply.js`, the Gmail first-reply path.

## v1.61.0 — 2026-11-09

**Lisa can hold a Yelp conversation, not just answer the first message.** New `op: 'yelp_reply'` on `/api/sms-inbound` for the Zapier Yelp Leads Zap. Nothing in the app UI changes.

- `api/_lib/yelp-agent.js` drafts Lisa's reply to one Yelp message with the whole thread as context. It sends nothing; the Zap's Create Message step posts it.
- Migration 115: `yelp_threads`, one row per Yelp lead, service role only.
- Same voice rules as the Gmail first-reply path. Held for Jake on Telegram instead of sent: a price, a decided fix or stated cause, the owner's name, an offer to transfer to the owner, a cut-off draft, an API failure, or the 8-reply ceiling per thread. A customer who types a phone number triggers a Telegram heads-up.
- Retries are deduped (same text within 10 minutes).

## v1.60.3 — 2026-11-09

**Client form: one less way to enter a name.** The client editor had Name, First name (optional), and Last name (optional) all at once — three overlapping fields for the same thing.

- Dropped the raw Name box. First name is now required (blocked at save with an alert); last name stays optional but no longer says so.
- `client.name` is still set automatically from first + last under the hood, since invoices match clients by name string and client creation depends on it being non-empty — nothing downstream changes.
- Existing clients that predate the first/last split (name only, no first name) are grandfathered: editing one to change something else doesn't force a first-name backfill first.

## v1.60.2 — 2026-11-09

**Change orders: get the customer's signature in person.** Review & send on a change order now offers three ways to approve it: send it (email and/or text), **Get signature now (in person)**, or Add to invoice without approval.

- The signature screen shows the change order's lines and total with tax, the printed name (prefilled with the client, editable) and a signature box. Approve puts the lines on the invoice at once, recorded as approved by signature with the signer's name and signature, the same as signing on the link.
- History: "INV####-CO# signed in person (Name), added to invoice". The estimate and the customer link show it as approved by that name.
- Test: `test/e2e/estimate-co.mjs` (scenario `sign`).

## v1.60.1 — 2026-11-09

**Fix: a new document could be saved on top of an existing one.** EST1201 was converted onto INV1200, which already existed, instead of becoming INV1201.

- **Cause.** Converting keeps the number (EST1201 becomes INV1201) only after checking INV1201 is free. When that check fails, as it can on poor signal, the app takes a fresh number from the counter. If the counter is behind and hands back a number already in use, the save quietly overwrote that document, because saving a document updates whatever row already has its number.
- **Now:** the counter skips any number an estimate or invoice already uses (including ones in Recently Deleted), and every new-document save refuses to land on a number that exists. Both guards would have stopped the INV1200 case.
- The header AI's "email this invoice" saved the existing invoice as if it were new; it now saves it as the existing document it is.
- Test: `test/e2e/estimate-co.mjs` (scenario `collide`: the free-check fails and the counter returns a used number; the conversion lands on the next free number and the existing invoice keeps its lines).

## v1.60.0 — 2026-11-09

**Every estimate and invoice now records how it was made.** History's first row says it in words, and the header AI can answer "how was INV1201 made?".

- **Origins:** created in the app by hand (and by whom), by the invoice AI chat, by the AI assistant, from the Price Book, converted or duplicated from another document (named), created when the customer signed the estimate or paid its deposit, created by Lisa from a phone call, text, the website form or Yelp, or created outside the app (Lani, Hermes or a script).
- The database fills this in for every new document, so even writers outside the app (Lisa, Lani, scripts) are covered; the app and the signing/deposit routes then record the exact path.
- Older documents: Lisa's leads and conversions are filled in from what the records prove; anything else reads "created (before origin tracking)".
- **Deleting and restoring are in History too** (deleted from the list, deleted by the AI, restored), so a document that goes missing can be explained.
- **Needs migration 113.** Until it is applied everything works as before, and History reads "before origin tracking".
- Tests: `test/e2e/new-doc.mjs` (new documents stamped), `test/e2e/estimate-co.mjs` (scenario `invoice`); migration 113 run on a local Postgres 16 (backfill, trigger for each kind of writer, safe to re-run).

## v1.59.4 — 2026-11-09

**Fix: lines could still be added straight to an invoice from a signed estimate.** The invoice screen's +, Price Book and AI chat already made a change order, but two ways around it remained:

- **The header AI** ("add a shower valve to INV1199") wrote the line straight onto the invoice. It now refuses and drafts a change order instead.
- **The invoice AI chat naming another document** did the same. It now puts the lines into that job's change order draft.
- One rule now decides "this invoice came from a signed estimate" everywhere (the estimate's conversion link, else the same number), and it also counts an estimate that was signed but whose conversion link is missing.
- Test: `test/e2e/estimate-co.mjs` (scenario `globaladd`).

## v1.59.3 — 2026-11-09

**Fix: History said "Invoice" for things that happened to the estimate.** An invoice's History also lists its estimate's events, but every row was named after the document on screen, so the estimate's text read "Invoice opened by client (EST1056)".

- Each History row now names the document it belongs to: "Estimate texted to ... (EST1056)", "Estimate opened by client (EST1056)", "Invoice emailed to ...". Sends now say emailed or texted.
- **Change orders are in History too:** "INV1056-CO1 emailed to ... and texted to ...", declined by the customer, approved by signature or text, or added without customer approval. A change order send is never counted as the invoice being sent.
- Tests: `test/change-order.test.mjs`, `test/e2e/estimate-co.mjs` (scenario `invoice`).

## v1.59.2 — 2026-11-09

**Fix: a sent estimate still said Draft.** Only the email path moved an estimate from Draft to Sent. Sending by text, from an AI chat, or by Lani/Lisa outside the app logged the send in History but left the label on Draft.

- Sending an estimate by text now marks it Sent, the same as email.
- Any estimate whose History has a send shows **Sent** in the list, on the form and on its Status buttons, whoever sent it. Approved, declined, converted and expired estimates are unaffected.
- Test: `test/e2e/estimate-co.mjs` (scenario `estsent`).

## v1.59.1 — 2026-11-09

**Invoice dates: three, not four.** The invoice date and Job started were the same thing, and so were Job completed and the due date.

- **Job Started** is now the invoice date (one field).
- **Job Completed**: set it, tap Done today, or it fills in the first time the invoice is sent.
- **Due Date follows Job Completed** (due on completion). Pick **Net 30** and it moves to 30 days after completion; switch back and it follows completion again. Type your own due date and it stays put ("Custom due date"), with a one-tap **Use completion date** to go back.
- Preview, PDF and the customer link show Job started and Job completed, and Due only when it differs from completion (Net 30 or custom).
- The separate `job_started_on` column from migration 112 is no longer used; the invoice date holds the start.

## v1.59.0 — 2026-11-09

**An invoice from a signed estimate: the estimate's lines are locked, and anything added becomes a change order.** So the estimate and invoice can no longer drift apart (the INV1199 case).

- **Locked lines.** On an invoice that came from a signed estimate, the estimate's lines (marked "Estimate · locked") and lines from approved change orders ("Change order · locked") cannot be edited or deleted. Tapping one says why. The AI chat cannot change them either.
- **Adding a line starts a change order.** +, Price Book and the AI chat all put the new line into a change order (the draft already in progress, else a new one) instead of straight onto the invoice. It shows on the estimate too.
- **Send it, or add it without approval.** Review & send now also has **Add to invoice without approval**, for extra work that needs no customer sign-off. The lines go on the invoice at once, still recorded as a change order ("added without approval"; on the estimate and customer link it reads "Added <date>").
- **Lines already added straight to the invoice** (before this version) are flagged "Not on the estimate" with a **Make it a change order** button that moves them into one. Open INV1199 to fix it.
- Test: `test/e2e/estimate-co.mjs` (scenario `lock`).

## v1.58.0 — 2026-11-08

**Change orders on the estimate too, and the dates each document marks.** The sign-and-convert flow is unchanged.

- **One set of change orders per job.** A converted estimate now has the same Change orders card as its invoice, saying it is shared with INV####. You can write, build (with the Price Book, + and AI) and send a change order from either one; both show the same list and status. Approved lines still go onto the invoice automatically.
- **The estimate's own lines stay as the customer signed them.** Its Preview, PDF and the customer's estimate link list the approved change orders underneath as separate add-ons (each with its approval date and who approved it), then Original estimate, Approved change orders and a Job total. Change orders still waiting on the customer show in the app as "awaiting approval", outside the total.
- **The AI chat on an approved estimate** makes change orders for the job instead of editing the signed lines. The header AI's draft change order works from the estimate number too. An estimate not yet approved still has no change orders.
- **Estimate dates:** Sent (the first time it went out) and Approved (when the customer signed) show under the estimate date, in the Preview, the PDF and the customer link.
- **Invoice dates:** new Job Started and Job Completed fields. Job started shows the first scheduled visit until you set it. Job completed fills in the first time the invoice is sent (sending it means the work is done), or tap Done today. Both show on the Preview, the PDF and the customer link.
- **Needs migration 112** (two date columns on invoices) before the job dates save; until then the fields say so and nothing else is affected.
- Tests: `test/e2e/estimate-co.mjs`, `test/public-estimate.test.mjs`.

## v1.57.5 — 2026-11-08

**Fix: AI chat and Price Book placement with the keyboard was hit and miss.** Phones report the keyboard in several ways, and v1.57.4 only handled one. Tested each way from the top, middle and bottom of a long invoice: the old build failed 21 of 50 checks, the new one passes all 50, three runs in a row.

- **The invoice AI chat** only moved into place when the phone announced the keyboard straight away. It now re-measures on every screen change and on a few timers after you tap in, so it also lands right when the keyboard is reported late or not at all, when the app's own screen shrinks for the keyboard, and when Safari shifts the page to the cursor (that shift is undone, so the invoice header stays visible). It jumps into place instead of a smooth scroll, which iOS can cut off while the keyboard slides in.
- **The Price Book** shrank to fit its results, so with only a few results or none its top dropped to the bottom of the screen. It now keeps a fixed height, so the search box stays near the top whatever the search finds, and it re-measures for the keyboard the same way as the chat.
- Test: `test/e2e/keyboard.mjs`.

## v1.57.4 — 2026-11-08

**Fix: Price Book and the invoice AI chat scrolling and position.** Tested at phone size on a long, scrolled invoice, with the keyboard simulated. The old app failed 5 of 8 checks; the new one passes all 8.

- **Price Book** opened in the middle of a scrolled invoice with its bottom cut off, because it was drawn inside the invoice's scrolling panel. It now opens over the whole screen, sits on the bottom edge, and stays above the keyboard while you search. Scrolling its list no longer drags the invoice behind it.
- **The AI chat** on an invoice tried to scroll the page to put the typing box above the keyboard, but on the invoice only its own panel scrolls, so nothing moved the right way. It now scrolls that panel and, while the keyboard is up, shrinks to fit between the header and the keyboard, so the top of the chat is not hidden under the header. Scrolling the messages no longer drags the invoice behind them.
- Test: `test/e2e/pb-ai-scroll.mjs`.

## v1.57.3 — 2026-11-08

**Fix: screens ending up shifted left or right.** Tested by recreating each case at phone size. Three of them left the old app misaligned; the new one ends exactly on a tab every time.

- **The Invoices and Estimates lists** (the All / Outstanding / Unsent / Paid swipe) relied on the phone to snap to a tab, and iPhones do not always finish that snap. Three ways the list was left stuck between tabs:
  - a swipe that stopped slightly off the tab you were on;
  - a change of screen width (rotation, split screen), which left the old app almost two tabs over;
  - tapping a tab two or three over (All to Paid) landed on the wrong tab, because the old code mistook the glide on the way for a swipe.
- Now, once a swipe or tap finishes and your finger is off the screen, the list squares itself to the nearest tab; a tapped tab is always where it ends up. It re-pins after a width change or when you come back to the app.
- **The invoice's Edit / Preview / History / Photos tabs** now re-measure the screen width after the phone has finished laying out, not only when the window first reports a change; iPhones report it early. A stale width is what leaves those tabs offset.
- **The invoice screen can no longer be dragged sideways** when something on it is wider than the screen.
- Test: `test/e2e/sideways.mjs` (half swipe, slightly off a tab, width changes, tap to a far tab, Estimates, invoice tabs; the browser's own snapping is switched off for the swipe checks so only the app's fix can pass them).

## v1.57.2 — 2026-11-08

Change orders now move like the rest of the app. Each of these was measured on a phone-sized screen before and after.

- **Starting a change order** scrolls so its toolbar and orange banner sit just under the invoice header. Before, they ended up hidden behind the header.
- **A bar pinned to the bottom** while you build one shows the running total, whether the draft is saved, and Done for now / Review & send. Before, those buttons scrolled away once you had a few lines.
- **Each new line comes into view** above that bar, the way a list follows a new row, and editing a line never moves the screen.
- **Review & send now opens on screen** wherever you were scrolled. Before, once you had scrolled down it opened off the top and left a blank strip. The page behind it no longer scrolls along, and Preview email and text brings the preview up.
- **Done for now, or finishing a send,** lands you on the Change orders card, where the change order now shows.
- **The form can no longer get shifted sideways.** Testing showed the whole invoice could be cut off on the left after something on it was brought into view; the frame now snaps back.
- The shorter banner says what change-order mode does in two lines. The Price Book "+" buttons have labels for screen readers.
- Test: `test/e2e/co-scroll.mjs` (phone size, 7 invoice lines, 8 change order lines: positions under the header, above the bar, no sideways shift, sheet on screen, page behind locked, landing spot).

## v1.57.1 — 2026-11-08

- **The Change orders card moved under the invoice's line items** (it sat up by the Call / On My Way buttons). It now reads Line Items, then Change orders, then tax and discount, which is where the extra work belongs. While you build a change order the card hides, since the orange banner at the top of Line Items takes its place.

## v1.57.0 — 2026-11-08

- **Change orders are now built right on the invoice, with the same tools as the invoice.** Tap "+ Change order" on the invoice (or tap a draft or sent one on the card). The Line Items section turns orange and shows "Change order 1". The usual +, Price Book, line editor and AI chat now add to and edit the change order instead of the invoice. The invoice's own lines are hidden until you tap "Done for now". The change order is saved as a draft as you go. "Review & send" shows the lines, lets you add photos and a note, then shows the exact email and text; it goes out only when you tap Send, and the screen then shows what was sent. Approved and declined change orders still open read-only from the card.
- **Fix: the AI said it "drafted" a change order and nothing was there.** Two causes. The invoice AI chat's check for "claimed to do something without doing it" did not recognise the word "drafted", so the empty claim went through; it now catches it and makes the AI actually do it. The header AI had no way to make a change order at all; it now can (`draft_change_order`), with the same draft-before-send card.
- Tests: `test/e2e/change-order.mjs` scenarios `mode` (Price Book line goes on the change order, invoice untouched, review, send), `modeai` (the AI adds to the change order, not the invoice), `ghost` (a "drafted" claim is caught and redone), `globalco` (header AI).

## v1.56.0 — 2026-11-08

- **The AI chats always show a draft before sending anything to a customer.** In the invoice's AI chat and the header AI, asking for a text now puts a draft in the chat: the number and the message, which you can edit, with Send and Cancel. Nothing goes out until you tap Send. Cancel sends nothing. A change order the chat makes is saved first, then shown as a draft with the exact email (as the customer will see it) and the exact text, with Email/Text choices; it goes out only on Send. Before this, the AI chats texted the moment the model asked to.
- **"Email this invoice" in the invoice's AI chat now works:** it opens the normal send screen, which shows the email and recipients and sends only when you confirm. Before, the chat accepted the request and nothing happened.
- Tests: `test/e2e/change-order.mjs` scenarios `aisms` (edited text is what gets sent), `aicancel`, `aiemail`, `globalsms`, and `ai` / `aiphoto` now check nothing is sent before Send; `test/change-order.test.mjs` checks the preview sends nothing.

## v1.55.0 — 2026-11-08

- **Photos on change orders.** In the change order screen, "Add photos" takes new pictures (camera or library) and "From job photos" picks ones already on the job, from the invoice or its estimate. New ones also land in the job's Photos tab, labelled with the change order. The customer sees them on the approval page (tap for full size) and in the email (up to 6, the rest on the page); the text says the photos are on the link. In the invoice AI chat, attach photos to your message ("change order for this, send it to them") and they go on the change order it makes. Removing a photo from a change order never deletes it from the job.
- Migration 111 (still not applied) gains a `photos` column. Tests: server (page gets https URLs only, email shows them, text mentions them), browser scenarios `photos`, `aiphoto`, and `page` now checks the photo shows.

## v1.54.0 — 2026-11-08

- **Change orders by email.** The change order screen now has Email and Text choices; the customer's email and mobile fill in from the client, and email is picked by default when there is one. The email matches your invoice emails: the lines, the total and a "Review & Approve" button to the same sign page, and it says nothing is due now. Approving still adds the lines to the invoice automatically. Texting YES only works when it was texted. If one channel fails (say texting is switched off) the other still goes, and the screen says which went out.
- **The invoice AI chat does change orders.** Ask it things like "change order for two angle stops at 95 each, send it to them" and it writes the change order and emails and/or texts it, using the contact on file. It can also save one as a draft, change one, or resend one. The chat reports what actually happened (for example "INV1300-CO1 ($198.95) emailed to ... and texted to ..."), and the Change orders card updates right away. It never adds those lines to the invoice itself; the customer's approval does that. On an estimate it tells you to convert first.
- **Fix: the invoice AI chat showed "Error: userMsg.trim is not a function" whenever it answered in plain words** instead of making a change. Broken since v1.43.1 (Nov 2).
- Migration 111 (not applied yet) gains a `sent_email` column. Tests: `test/change-order.test.mjs` (email only, email plus a failing text, bad address), `test/e2e/change-order.mjs` scenarios `email`, `ai`, `aiplain`.

## v1.53.0 — 2026-11-08

- **Change orders.** On an invoice, the new Change orders card lets you write extra work mid-job and text it to the customer. The text lists the lines and the total and says "Reply YES to approve," with a link to a page where they can review it and sign, or decline. It never says payment is due. The moment they approve, by signing or by replying YES, the lines are added to the invoice automatically. They are marked "Change order #1, approved Nov 8," so the customer sees where they came from, and you get a Telegram message. A paid invoice goes back to partially paid. Declined: nothing changes on the invoice. Each one shows on the card as Draft, Waiting on customer, Approved or Declined, and in the invoice's History. A YES text only counts when it is a short, plain yes and exactly one change order is waiting for that phone number; anything else goes to Lisa as usual. Needs database update 111 (Hermes) before the card works.
- **The estimate is frozen once it becomes an invoice.** Its line items, customer notes, tax and discount stay as the customer approved them; change orders go on the invoice only. Internal notes, photos and history are still shared between the two. (v1.52.0 copied items and notes both ways, which let an invoice change rewrite a signed estimate.)
- Tests: `test/change-order.test.mjs` (server: text and signature approval, double approval, decline, two open change orders), `test/e2e/change-order.mjs` (create and text one, an approval that lands while the invoice is open, the customer's page).

## v1.52.0 — 2026-11-08

- **A job's estimate and invoice are now linked.**
  - **Photos:** each document shows the photos from both. A photo added on the other document carries a small tag with that document's number (for example EST1300). New photos go on the document you are in. The PDF and the customer link include the photos from both documents.
  - **History:** each document's History tab shows the other document's activity and saved versions, marked with its number. Restoring a version from the other document brings back only its line items, notes, tax and discount; this document keeps its own number and type.
  - **Line items, customer notes, internal notes, tax and discount** stay the same on both. Every save of one document copies them to the other, read fresh from the database first, so the other document's payments, status, dates, signature, schedule and customer link are left as they are. This applies to estimate and invoice pairs made from this release on: an older pair whose invoice has change orders is never overwritten by its original estimate. A down-payment invoice keeps its own deposit line and is not synced.
  - The copy happens when you save in the app. A change made by Lani, Lisa or a script on one document is copied the next time either document is saved in the app.
- Test: `test/e2e/link-sync.mjs` (photo shown on both, note copied on a new pair, older pair untouched).

## v1.51.2 — 2026-11-08

- **Fix: every new estimate or invoice was saved twice.** Reproduced in a browser test against a fake database: one new estimate became EST1200 and EST1201 with the same contents. Since v1.38.5 (2026-10-28) the document screen is rebuilt whenever its document changes, and a new document "changes" the moment its first save gives it a number. The screen being replaced then ran its save-on-close, still without a number, and asked for a second one. On poor signal it could be three: a save that started before the first number came back asked for its own. Now the open screen keeps itself when its own new document gets its number, and a save that starts while the number is still on its way waits for it and updates that same document. Nothing typed in the meantime is lost. The extra copies already made are not removed automatically; delete them by hand (the higher number of each pair, same client and contents). Test: `test/e2e/new-doc.mjs` (one document per create, on normal and slow signal).

## v1.51.1 — 2026-11-06

- **"→ Estimate" on an invoice no longer deletes the invoice.** It now creates an estimate from the invoice and keeps the invoice exactly as it was, with its payments and schedule. The two are linked: the invoice shows "← EST####" and the estimate shows "→ INV####" (status Converted). The estimate reuses the job number when it is free (INV1174 makes EST1174); if that number is taken, for example by a deleted estimate, it gets a fresh number and is still linked. This had deleted the invoice since the button was added on 2026-04-30. The button only appears on an invoice with no live estimate linked or paired by number, which is what happened on INV1174: either it was made as an invoice directly, or EST1174 was deleted. Test: `test/e2e/convert-reverse.mjs`.

## v1.51.0 — 2026-11-05

- **Pick your navigation app.** Settings has a new "Navigation App" card for every user, not just admins: Phone default, Apple Maps, Google Maps or Waze. It decides what opens when you tap Navigate on a job (both the Preview-tab Navigate button and the On My Way card's). Each person picks their own, and the choice is saved to their login, so it follows them to any phone they sign in on. Phone default behaves exactly as before (Apple Maps on iPhone, Google Maps elsewhere), so nothing changes until someone picks.
- The two Navigate buttons had separate copies of the map-link code that disagreed slightly; both now use `src/navApp.js`.
- No database change: stored in the user's own auth `user_metadata.nav_app`, which every user may update for themselves. Signing out clears the cached copy, so a shared phone does not carry the last person's choice.
- Tested: link builder for every choice on iPhone and Android; and in a browser as a non-admin, picking Waze saves to the login and a second phone signing in shows Waze (`test/e2e/nav-app.mjs`).

## v1.50.0 — 2026-11-03

- **Inbound call capped at 5 minutes.** Calls over 5 min get cut off gracefully by Vapi — the purpose is name + problem + schedule, the text handles address/email/full name.
- **Inbound prompt rewritten:** Lisa collects only 3 things on the call (name, problem, appointment). No email, no "how did you hear about us" for existing clients, no duplicate photo-request line.
- **Outbound now checks calendar before booking.** `checkAvailability` tool was already attached but never instructed; added the CRITICAL rule to the outbound prompt.
- **SMS agent gets phone-call context.** When an open unscheduled estimate exists for the client, Lisa sees the problem description and urgency captured on the call — she does not re-ask. Focus shifts to address and appointment confirmation.


## v1.49.1 — 2026-11-03

- **Fix: SMS agent no longer confuses an existing unscheduled estimate with a completed booking.** `hasOpenEstimate` now splits into two states: (1) unscheduled — Lisa collects address and time and updates the existing estimate instead of creating a duplicate; (2) scheduled — Lisa tells the client the date and does not rebook. Fixes the root cause of the duplicate EST1181/1182 situation.


## v1.49.0 — 2026-11-03

- **Per-client Lisa auto-reply switch** (migration 110, applied). `clients.lisa_autoreply`, default on. An admin-only "Lisa" pill toggle sits in the thread header (Messages tab) and above the thread in the client profile and estimate/invoice Messages tab. Off means Lisa's SMS agent skips that client (`autoReply()` returns "lisa autoreply disabled for this client"); inbound texts are still logged. Flips instantly, reverts if the save fails.

## v1.48.1 — 2026-11-03

- **Fix: "See you tomorrow/Wednesday/then" now treated as a confirmation.** Lisa no longer responds to post-booking confirmations with a new availability check. Expanded isConfirmation regex to include "see you [day]", "that works", "that's fine".
- Soft-deleted duplicate EST1182 (created by the confused SMS rebooking loop).


## v1.48.0 — 2026-11-03

- **Clients now have first name, last name and company fields** (migration 109, applied). Optional inputs in the client editor; saved with the client. The client detail header shows first + last name when set, with the company as a second line; the client list shows the company under the name.
- **Email salutations use the first name.** Invoice and estimate emails say "Aloha Shannon," instead of the full name; company-looking names (LLC, Inc, Corp, Construction, Contracting, Services, Co., Company) keep the full name.
- **Lisa's SMS agent greets existing customers by first name**, with the full name still in her prompt.
- Backfill split existing personal names into first and last; three clients set by hand.

## v1.47.4 — 2026-11-03

- **Fix: Lisa no longer responds to contact info with a scheduling message.** When a customer shares their email, phone, or address without proposing a time, Lisa acknowledges it and moves on — no appointment check, no availability override.


## v1.47.3 — 2026-11-03

- **Fix: per-invoice AI chat bulk updates now actually apply.** Root causes: (1) max_tokens not bumped for bulk item edits so model ran out of output space; (2) retry message too vague. Now detects "all items"/"16 items" requests and bumps to 4096 tokens; retry explicitly tells the model how many JSON blocks it failed to emit and forces 8192 tokens. Added system prompt rule: emit all update_item blocks back-to-back in one response.


- **On My Way text uses first name only.** "Jake is on the way" instead of "Jacob Petersen is on the way".

# HI Grade Invoicing — Changelog

## v1.47.1 — 2026-11-03

- **Lisa now collects and saves email.** Added `email` field to SMS agent JSON schema. `saveProgressiveData` writes email, name, and address back to the client record on every reply — name replaces all-caps or single-word placeholders, email and address only fill blank fields.
- Sent outreach text to Hideki Kokorotei requesting address, full name, and email before Wednesday appointment.

## v1.46.1 — 2026-11-02

- **Fix: Lisa's busy-calendar responses sound less robotic.** Replaced "Sorry, that time is already taken. The next opening I have is…" with natural phrasing that names the blocked day and drops the double-sorry. Now: "We're booked up Wednesday — we do have Thursday at 3 PM open. Does that work for you?"

## v1.46.0 — 2026-11-02

- **New: Lisa dials immediately when Jake says yes in the AI chat.** The agent now confirms who it will call, their number, and the exact reason before acting. On yes, `place_call` queues the row then `approveLisaCall` fires the Vapi call instantly via `/api/approve-call` (admin session bypasses the `approval_asked_at` gate). The runner still handles manually queued calls. `api/approve-call.js` extended with `checkAdminSession`, `vapiPrivateKey`, and `dialNow`; `src/aiAgent.js` auto-dials after queuing; `src/lisaActions.js` sends the session token.

## v1.45.3 — 2026-11-02

- **Fix: agent confirms call details before queuing.** The global AI chat now stops before calling `place_call` and asks Jake to confirm who it's calling, their number, and the exact reason. It only queues after an explicit yes. Jake can also edit the reason before confirming.

## v1.45.2 — 2026-11-02

- **Fix: remove spurious "TELEGRAM_TOKEN missing on Vercel" message** from the call-queued confirmation in the AI chat. `lisaActions.js` no longer checks `telegram_sent`; queue confirmation now reads "Lisa will dial once the runner gets Jake's approval." No Telegram ping is sent at queue time (the runner handles approval at dial time as before).

## v1.45.0 — 2026-11-02

- **New: Calls tab (admin, in the More sheet).** `src/CallsTab.jsx` lists every `vapi_calls` row, linked to a client or document or not: direction badge, caller name (client record, else the outbound queue row's name, else the phone number), summary, Hawaii time, duration, and Client / Document chips. Tapping a row opens a sheet with the full summary, the transcript, and a Play Recording button (same `getRecordingUrl()` as the estimate's recordings).
- **Migration 108:** `vapi_calls.client_id` (uuid, no FK), `transcript` (text) and `call_queue_id` (bigint).
- `api/_lib/call-recording.js` `recordCall()` accepts `transcript`, `clientId` and `callQueueId`; `api/vapi-call-ended.js` now stores the transcript on all three `recordCall()` calls.
- AI-OS `outbound_call.py check` now writes `summary`, `transcript`, `call_queue_id` and a phone-matched `client_id` on the outbound `vapi_calls` row.
- New `phone` icon in `Icon`.

## v1.44.0 — 2026-11-02

- **Fix: Lisa's SMS bookings now actually save to the database.** Root cause: `_lib/sms-agent.js` passed `sms_webhook_secret` as `p_secret` to `create_estimate_from_lead()`, but that RPC validates against `lead_secret`. Since the two settings hold different values, every SMS booking attempt silently failed with FORBIDDEN inside the function while the reply ("You got it, see you at 4!") already went out to the customer. Confirmed by the Jennifer toilet-flooding case on 2026-11-02, where Jake had to manually create the client and estimate after Lisa told her the 4 PM appointment was booked. Fix: `leadSecret()` helper fetches `lead_secret` from settings and is now used for the `create_estimate_from_lead()` call.
- **New: SMS-booked estimates now get a Google Calendar event.** After `create_estimate_from_lead()` succeeds, `push_invoice_to_calendar()` is called synchronously as a belt-and-suspenders on top of the existing `trg_push_lead_appointment` trigger. Previously the trigger was the only path and its pg_net send is fire-and-forget.
- `_lib/sms-agent.js` added to CLAUDE.md Source layout; sharp-edge note added about `lead_secret` vs `sms_webhook_secret`.

## v1.43.1 — 2026-11-02

- **New: approve a queued call inline with one-word confirmation.** Jake can now type 'approve', 'ok', 'yes', 'yep', 'confirmed', 'go', or similar in the chat to immediately approve a queued outbound call, without tapping the approval link. The per-invoice chat auto-detects these approval words when a call is pending and emits the `approve_call` action, which posts to `/api/approve-call` (existing edge route from v1.43.0). Response shows inline: "Call approved, Lisa will dial shortly." This works in both per-invoice and global chats.
- System prompt updated with the new `approve_call` action definition; `lisaActions.js` gains `approveLisaCall()` function.

## v1.43.0 — 2026-11-02

- **New: approve an outbound call from a link.** Queuing a call from the AI chat now mints an approval link (`/approve-call?token=...`) and hands it back in the reply. The page shows who Lisa would call and why, with Approve and Cancel; the answer is written to the same `call_queue.approval` column the Telegram reply writes, so the dialer needs no change. A call can be answered once: tapping again, or the opposite button, shows the stored answer.
- The link only works once Lisa's approval gate has asked (`approval_asked_at` set). Before that the page says the call is not waiting for approval yet. The dialer script still needs to put the link in its Telegram request.
- Migration 107 (`call_queue.approval_token`, applied). New edge route `api/approve-call.js` (does not count against the 12-function cap).

## v1.42.5 — 2026-11-01

- **Fix: converting saved the link and then wiped it 0.6 seconds later.** Reproduced in a browser test against a fake database: after the conversion wrote the estimate as Converted and linked, a third save wrote it back as an unlinked Draft. Cause: since v1.38.5 the form is rebuilt whenever you switch documents (`FormBoundary` keyed on the document id), so opening the new invoice tore down the estimate form, and its save-on-close wrote its old copy over the conversion. This is why the "→ INV####" button would not stick and why tapping again offered to convert again. The form now pauses its own saves once Convert has saved it, for as long as the conversion runs, and stays paused if the conversion opened the other document. Cancelling, or a failure that stays on the estimate, resumes saving.
- Correction to v1.42.4: the network retry added there was a guess, not the cause. It stays, since it is harmless, but "Saving..." under the confirm box and the lost link were this bug.
- Verified with `test/e2e/convert.mjs` (new): finishing a half-done conversion, a fresh conversion, and cancelling. Each conversion now makes exactly two saves, and the link survives a full reload and leaving the screen.

## v1.42.4 — 2026-11-01

- Finishing a half-done conversion ("→ INV####" on an unlinked estimate) now retries up to three times when the network drops the request. iPhone Safari reported this as "Could not finish the conversion: TypeError: Load failed", typically when a save was still in flight around the confirmation box. The step only links two existing documents, so repeating it is safe.

## v1.42.3 — 2026-11-01

- **The estimate/invoice cross-link button is back on jobs whose link was never saved.** Conversions done in the app from v1.35.3 to v1.42.0 crashed before storing the link, so those estimates kept showing "→ Invoice" and their invoices showed "→ Estimate", which converts the invoice back to an estimate and deletes the invoice. Both sides now pair by number (EST1170 ↔ INV1170, numbers 1000 and up) when no link is stored:
  - the invoice shows "← EST1170" and switches to it;
  - the estimate shows "→ INV1170", and tapping it stores the missing link (marks the estimate converted, clears payments and visits only if the invoice already has them) and opens the invoice.
- Pairing only happens when nothing else claims the document, so a converted estimate never shows someone else's invoice.

## v1.42.2 — 2026-11-01

- Converting no longer sits on "Saving..." forever. Convert waits for the pending auto-save first; if that save has not answered within 10 seconds (a stalled connection, often after the phone backgrounded the app), it now stops and says to check signal and reopen the app, instead of hanging. It never converts without the save, which would risk putting the same payment on both documents.

## v1.42.1 — 2026-11-01

- **Fix: converting an estimate to an invoice in the app crashed halfway** with "Conversion saved locally but the cloud sync failed: Can't find variable: sourceUpdated". Broken since v1.35.3 (2026-10-28): the estimate's updated copy was declared inside one block and saved from another, so the new invoice was saved but the estimate was never marked converted, kept its payments and kept its calendar link. Approve & Sign and deposits on the customer link use the server path and were not affected.
- **Finishing the stuck ones.** Converting an estimate whose paired invoice (EST1070 -> INV1070) already exists and is linked to nothing now asks to link them and finish, instead of minting yet another invoice. The invoice keeps its contents; the estimate is marked converted, and its payments and visits are cleared only when the invoice already carries them. Retries after a refresh before this fix may have created extra invoices under new numbers; those need deleting by hand.

## v1.42.0 — 2026-10-30

- **A default apprentice for each lead.** Settings > Default Apprentice now has one row per lead (you, plus every Service Tech and Journeyman), each with its own apprentice picker. When Kaulana becomes a Service Tech, set his row and yours to the same new apprentice and both of your new jobs start with them. Only people at the Apprentice tier are offered, and nobody can be their own apprentice.
- **Migration 106** teaches the database's new-job trigger to read each owner's own default first, then (for you only) the original single default, so nothing changes until you set a second row. Lisa's leads are owned by you, so they follow your row. **Written and tested locally; not yet applied** (see the Hermes prompt in the session). Until it is applied, rows other than yours save but do nothing.
- Editing a job's apprentice afterwards still sticks: the trigger only runs when a job is first created.

## v1.41.9 — 2026-10-30

- **The apprentice on a job can be changed or cleared.** The Default Apprentice from Settings was stamped onto every new estimate and invoice by the database and shown only as read-only text under Assigned Tech, so it could not be undone. It is now a dropdown, "Apprentice on this job", that starts on the default and saves on change (None clears it).
- **Converting keeps your choice.** Converting an estimate (in the app, or by the customer approving on their link or paying a deposit) used to stamp the default again on the new invoice. Both paths now carry the estimate's apprentice across, including "none".
- The commission picker was also labelled "Apprentice", which is what made the two look like one setting. It is now "Commission", with "Hourly only (no commission)" as the empty choice. It still decides pay, still starts at hourly only, and is not linked to the apprentice on the job.
- No migration: the database trigger only fills an empty apprentice on insert, so editing afterwards was always allowed.

## v1.41.8 — 2026-10-30

- Deleted invoices no longer flash in the list on app load. The invoice query already excluded `deleted_at` rows; the flash came from the localStorage cache painted before the fetch finished, which could still hold documents deleted since (on another device or by Lisa). The cache is now filtered on hydrate.

## v1.41.7 — 2026-10-30

- Service worker cache busting (`public/sw.js`): `activate` now deletes every cache, not only differently-named ones, and the file carries a `// vX.Y.Z` comment on line 1 that changes each release, so browsers (Android/Chrome in particular) see a new service worker on every deploy instead of serving old cached assets. `CACHE` stays `higrade-v2`; the name no longer matters because all caches are cleared.

## v1.41.6 — 2026-10-29

- Address suggestions no longer fail silently. When Google refuses the lookup (API key, billing, or the Places service switched off), the street field now says "Address suggestions unavailable (REASON). Type the address in full." and `/api/geocode` logs and returns Google's own error message. Before, a refusal looked exactly like "no suggestions", which is how the dropdown went dead everywhere with nothing to say why.

## v1.41.5 — 2026-10-29

- SMS agent (`api/_lib/sms-agent.js`): `saveProgressiveData()` now writes the problem description to `invoices.internal_notes` (office-only) instead of `notes` (customer-facing). The blank check reads `internal_notes`, trimmed.

## v1.41.4 — 2026-10-29

- SMS agent (`api/_lib/sms-agent.js`): new `saveProgressiveData()` runs every turn after the reply is sent and logged, before the `ready_to_file` check. A name replaces a blank or placeholder client name; an address fills a blank `job_address` and the problem fills blank `notes` on the client's newest estimate from the last 7 days (estimates only). Only-if-blank on every field, never throws. Not added: a separate `visits` write on filing, because `create_estimate_from_lead` already writes the visit (and overwriting it would drop the calendar `eventId`).

## v1.41.3 — 2026-10-29

- In-app AI: new `get_messages` tool (`api/_lib/agent-tools.js`, executor in `src/aiAgent.js`) reads a client's SMS thread by `client_id` or last 10 phone digits, newest N (default 30, max 100) returned oldest first, each line stamped in Hawaii time and labelled CUSTOMER / LISA / JAKE (outbound with a `related_call_id` is Lisa, without is Jake). `client_messages` added to the `query_database` description and to its table allowlist, so it is readable under the user's own RLS.

## v1.41.2 — 2026-10-29

- SMS agent (`api/_lib/sms-agent.js`): a customer's "Okay" 34 seconds after Lisa penciled in a time hit the 45 second reply cooldown and was dropped, so no estimate was filed. Cooldown cut to 15 seconds, and a short confirmation (Okay, Yes, Sounds good...) skips the cooldown when Lisa's last text mentioned a day or time. The prompt now tells her to set `ready_to_file` on that confirmation and carry the penciled appointment. `create_estimate_from_lead` verified: it exists (migrations 062/077) and the call's parameter names match.

## v1.41.1 — 2026-10-29

- Remove the Google review request feature from `src/App.jsx` (import, paid-status watcher that called `maybeSendReviewRequest`, Settings > Google Review Link field) because it caused constant page refresh. Deleted migration file 104; `src/reviewRequest.js` is left in place, unreferenced.

## v1.41.0 — 2026-10-29

- Fix blank invoices: the invoice form's autosave (`flushAutoSaveRef` in `src/App.jsx`) now refuses to save while the client name is empty, so opening "+ New" no longer mints a blank INV####/EST####. The local draft still keeps whatever was typed.
- Migration 105: `invoices_client_name_not_empty` check constraint, a database backstop. NULL is allowed; blank or whitespace is refused. Soft-deleted rows are exempt (62 blank ones already exist, all soft-deleted).

## v1.40.9 — 2026-10-29

- Google review request: when an invoice is seen changing to paid (any save path, admin session), the client gets one text with the review link from `settings.google_review_link`. Skipped for estimates, blacklisted clients, clients with no mobile, a blank or placeholder link, and any client who already has an outbound text mentioning "Google review". New `src/reviewRequest.js`.
- Settings: Google Review Link field (admin), above What's New.
- Migration 104 inserts the placeholder setting (applied).

## v1.40.8 — 2026-10-29

- Duplicate client detection: before a new client is inserted, `db.findDuplicateClient()` checks the database for a matching phone (last 10 digits) or email (either email field). Clients tab save warns and opens the existing record; the invoice form's quick-add uses the existing client; the AI chat's `create_client` returns the existing client flagged `duplicate` instead of creating a second. CSV import is unchanged. A failed lookup never blocks a save.

## v1.40.7 — 2026-10-29

- Client blacklist (migration 103): admin-only toggle and reason on the client edit screen; red "Blacklisted" banner on the client profile and at the top of an estimate/invoice for that client. Documents can still be created.
- `api/vapi-call-ended.js`: a call from a blacklisted client's number skips lead capture, the kickoff/confirmation text and the drip; the call id is still recorded. A failed lookup is treated as not blacklisted.

## v1.40.6 — 2026-10-29

- Global AI chat: new `query_business_data` tool (outstanding, overdue, revenue_month, revenue_week, top_clients, recent_jobs, client_lookup). Runs in the browser on the app's loaded data and `calcTotals`, so answers match the screen; read-only, no new route. Schema in `api/_lib/agent-tools.js`, executor in `src/aiAgent.js`.
- v1.40.5 was skipped: the Lisa visits fix it was meant for already shipped in migration 065.

## v1.40.4 — 2026-10-29

- Settings: new "What's New" card at the bottom of the Settings tab. `CHANGELOG.md` is imported as a raw string at build time (`?raw`), parsed into version blocks, and the five newest are shown in a scrollable list (max height 400px). Purely client-side; no new route.

## v1.40.3 — 2026-10-29

- Fix date bug: `today()` in `src/App.jsx` used `toISOString()` (UTC), so from 2pm to midnight Hawaii time it returned tomorrow's date. It now formats in `Pacific/Honolulu`. The Follow Up modal's default (+3 days) and its day presets had the same UTC bug; they use a new `hstDatePlus()` helper. `api/schedule-request.js` and `api/vapi-call-ended.js` were checked: neither derives a calendar date from `toISOString().slice(0,10)` (the only `toISOString()` uses are full timestamps), so no change there.

## v1.40.2 — 2026-10-28

- SMS agent now handles a reply to our address/email request. New `api/_lib/sms-reply-capture.js`, called from `api/sms-inbound.js` after the drip stop and before `autoReply()`. If our newest outbound text to the number (last 48 hours) asked for a "service address" or "email address", and the reply looks like one (address: a number plus words, not yes/no/stop, under 150 chars, no "?"; email: contains an address with "@"), it finds the newest non-deleted invoice from the last 7 days whose `client_info` phone matches and writes the answer to it: `job_address` as `{label, line1, line2, city, state: "HI", zip}` with the full text as `line1`, or `client_info.email`, plus `clients.addresses` (appended, or fills a blank entry; skipped if already there) or `clients.email`. Then sends "Perfect, got it! We have your address as [x]. See you [day] at [time]. Mahalo!" and logs it. The confirmation is skipped (data still saved) when `sms_outbound_enabled` is off. No match, no recent estimate, or a failed write falls through to the normal agent unchanged.

## v1.40.1 — 2026-10-28

- Post-call text now depends on whether a time was booked. In `api/vapi-call-ended.js`, when the call produced an estimate with a `gcal_date`, the customer gets one confirmation text instead of the generic kickoff: "Aloha [first name]! You're scheduled with HI Grade Plumbing on [day, date] at [time]. We'll see you at [address]. Mahalo!", plus "Could you reply with your service address?" if the job site is blank and "Also, what's your email address?" if there is no email on the estimate or client, then the STOP line. A "Missed call" or blank name drops the name. The estimate is the one `capture_abandoned_call` returned, else the newest invoice from the last 10 minutes matching the caller's phone in `client_info` (`invoices` has no phone or email column). No estimate, no time, or any lookup failure sends the kickoff unchanged. New `recentOutboundSms()` in `api/_lib/sms.js`: any outbound text to the number in the last 5 minutes skips the confirmation, so a Vapi retry cannot double-send. The 3-message drip is not queued after a confirmation.

## v1.39.9 — 2026-10-28

- No more junk "Missed call - no name given" leads. In `api/vapi-call-ended.js`, `capture_abandoned_call` is skipped for an inbound call when the customer said under 5 words (same count as `shouldQueueDrip()`, which is untouched) and `endedReason` is `customer-ended-call`; logs "Skipped lead: no engagement". Voicemail / no-answer and 5+ words still file the lead. A call where Lisa filed an estimate is never skipped, so its recording still links.

## v1.39.8 — 2026-10-28

- Inbound calls now get the drip too. After the kickoff text logic in `api/vapi-call-ended.js`, `shouldQueueDrip()` decides; if it approves, the kickoff counts as Message 1 and only Messages 2 and 3 are queued (24h, 48h). If the kickoff was not sent (`sms_outbound_enabled` false, or the send failed), all three are queued, Message 1 due immediately. If it declines, nothing is queued. Same templates as outbound (`dripMessages()`); queueing is now a shared `queueDrip()`. The result is returned as `drip` in the response.

## v1.39.7 — 2026-10-28

- Outbound drip trigger is now transcript-based (`shouldQueueDrip()` in `api/vapi-call-ended.js`) instead of "no estimate filed". No drip when an estimate was filed, the customer opted out ("not interested", "wrong number", "stop calling", ...), or said under 5 words (hang-up). Drip on voicemail / no answer, and on a real conversation that ended without a booking. The reason is logged and returned as `drip_reason`; `sms_drip_queue` is unchanged.
- `AI-OS/scripts/sms_drip.py` logs messages 2 and 3 to `client_messages` through `log_client_message` after Twilio accepts the send, so the whole drip shows in the Messages tab. The webhook secret is read once per run.

## v1.39.6 — 2026-10-28

- Outbound call drip: when an outbound Lisa call ends with no `createEstimate` tool call, `api/vapi-call-ended.js` texts message 1 at once (logged to the thread) and queues messages 2 and 3 in the new `sms_drip_queue` at +24h and +48h. With `sms_outbound_enabled` off, message 1 is skipped and 2 and 3 are still queued. A Vapi retry does not start a second drip (keyed on call id).
- `api/sms-inbound.js`: any inbound text stops that number's pending drip rows (`stop_reason = 'customer_replied'`) before normal handling.
- Migration 101: `sms_drip_queue`, RLS on with no policies (service role only). Sender is `AI-OS/scripts/sms_drip.py` (needs a cron entry).

## v1.39.5 — 2026-10-28

- Lisa now checks the calendar before booking by text or web form. New helper `api/_lib/availability-check.js` calls `/api/availability` (the same endpoint Vapi uses, both work and personal Google calendars) with the webhook secret.
- SMS agent: if the time the model proposes is not inside a free window of 90+ minutes, the appointment is dropped and the reply is replaced with "that time is taken, next opening is X" (or "that day is fully booked"). If the check fails, no appointment is set and the customer is asked for a callback window. The offered slot is not written as the appointment until the customer agrees. Prompt gained a note that availability is verified by the system.
- Web form: a busy or unverifiable preferred time is omitted from `p_appointment`; the lead is still filed and the preferred date/window stays in the problem text for Jake. Each path is logged.

## v1.39.4 — 2026-10-28

- Moved Undo button to bottom of Edit tab, above Done button.

## v1.39.3 — 2026-10-28

- Send Estimate/Invoice > Text Message no longer opens the native Messages app. It shows a preview with the message in an editable box and the destination number; "Send via Lisa" sends it from the business Twilio number through `/api/sms-inbound` (logged to `client_messages`, so it shows in the Messages thread). Failure shows the error in the modal and keeps it open. Success records the `sent` event (channel sms) and the `sms_sent` version snapshot.
- Sends with the signed-in admin session (same path as the AI chat's `send_sms`), not the webhook secret: the secret is unreadable to non-admins (migration 070) and should not be loaded into the browser. A non-admin gets the endpoint's refusal in the modal.

## v1.39.2 — 2026-10-28

- The ballpark text now carries a link to the full estimate (`/v/<view_token>`). `lead-estimate.js` reuses the row's `view_token`, or mints one (9 random bytes, base64url) and saves it only if still null. New layout: one line per item, total, the link, then the confirm-the-price sentence and the visit question. The Telegram approval shows the same text plus an "Estimate link in text" line. If the token cannot be saved the text goes without the link and Telegram says so.
- Known gap: the bot inserts the proposal's line items after the text is sent, so a customer who taps the link in the first seconds can still see the generic Service Call line.
- Not done: the Yelp responder (`AI-OS/scripts/yelp_autoresponder.py`) files no estimate and parses no phone, so there is no `invoice_id` to send to `propose_estimate`. Left unwired.

## v1.39.1 — 2026-10-28

- The AI ballpark now also runs for web-form leads. `api/schedule-request.js` calls `proposeInBackground()` after it has answered 200, only when the lead has a phone, agreed to texts, and `sms_outbound_enabled` is true. The form never waits on the model.
- New `op: 'propose_estimate'` on `/api/sms-inbound` (webhook-secret or admin session): `{ invoice_id, description }` queues `proposeLeadEstimate`. Not yet called by anything: the Yelp responder files no estimate and has no phone for the lead, so it has no `invoice_id` to send.
- The Telegram approval message now shows the exact draft SMS. The text is built once in `lead-estimate.js`, stored as `estimator_items.sms_body`, and sent verbatim by the manager bot on APPROVE (the bot falls back to its own wording for older proposals).

## v1.39.0 — 2026-10-28

- AI ballpark for web / SMS / Yelp leads, behind Jake's approval. When a text lead is filed (`sms-agent.js`), the estimator runs (price book first, no web search, 8s budget) and Jake gets a Telegram message: client, job, items, total range, `APPROVE EST####` / `DECLINE EST####`. Nothing goes to the customer until APPROVE. Phone leads never get one; the gate is `lead_channel`, since `source` is `ai_lead` for phone too. Skipped quietly (logged) when the estimator fails, the address or job description is missing, or the estimate already has real prices.
- On APPROVE the manager bot texts the customer the ballpark through `/api/sms-inbound` and replaces the generic Service Call line with the estimator's lines.
- Migration 100: `invoices.estimator_items` (jsonb) and `estimator_approval` (null | approved | declined).
- The estimator's prompt and model call moved to `api/_lib/estimator.js`; `/api/ai-estimator` behaves as before and gains `task: 'lead_estimate'`. No new route (still 12). Added `@vercel/functions` for `waitUntil`.

## v1.38.9 — 2026-10-28

- AI chat (per-invoice and global agent): asked to polish, rewrite or clean up a customer message, it now rewrites in Lisa's voice, shows it under "Polished message:", and uses send_sms (asking for the phone first if missing). Prompt change in `App.jsx` and `api/_lib/agent-tools.js`.
- Messages tab: the Polish button is now "Polish with AI", sits above the reply box with a helper line ("Rewrites your draft in Lisa's professional voice"). Send stays next to the textarea.

## v1.38.8 — 2026-10-28

- Inbound MMS: `rehostTwilioMedia` no longer returns an empty list when Twilio or service-role credentials are missing; every attachment now gets an entry (saved, or `failed` with its Twilio media sid), so a miss is visible instead of leaving `media` null.
- Re-host has a shared 7s budget and per-request timeouts, so a few large photos cannot run past Hobby's 10s limit and kill the function before the message is logged. `sms-inbound.js` also catches a throw from the re-host and still logs the message.
- Messages thread: tapping a photo opens it full screen (tap to close).

## v1.38.7 — 2026-10-28

- Opening a document from the Calendar tab now fetches its line items and payments (`db.loadInvoiceWithItems`) when the invoice in state lacks them, with a Loading overlay while it runs, instead of relying on the v1.38.6 null guards alone.

## v1.38.6 — 2026-10-28

- Fixed the crash "undefined is not an object (evaluating 'e.items.reduce')" when opening a document from the Calendar tab. `calcTotals` was the only `.reduce` over line items and assumed `items` was always an array. A document opened from the Calendar (or the notification bell) is now normalized to have `items` and `payments` arrays, the form normalizes them on init, and `calcTotals` tolerates a missing list.

## v1.38.5 — 2026-10-28

- The invoice/estimate form is wrapped in an error boundary: a render crash now shows the error message and a Close button instead of a white screen.
- Schedule card in the form no longer assumes every visit has a string `start`/`label`; malformed visits are skipped instead of throwing. Aimed at the white screen when opening an estimate from the Calendar tab. If it still happens, the boundary now shows the actual error to report.

## v1.38.4 — 2026-10-28

- Phone kickoff text reworded (Aloha greeting, free ballpark estimate from a photo). It no longer carries "HELP for help".
- Web leads from `/schedule` now get a follow-up text asking for the service address and photos. Sent only when the form's text-consent box was ticked, `sms_outbound_enabled` is true and the number is valid; otherwise skipped with a log line. Logged via `log_client_message` and snapshotted as `sms_sent` on the estimate.
- Both texts are guarded against double sends: a row with the same body already in `client_messages` for that phone (last 10 digits) skips the send. The check fails closed.
- Helpers `alreadySentMessage()` and `recordSmsSnapshot()` added to `api/_lib/sms.js`.

## v1.38.3 — 2026-10-28

- `/api/sms-inbound` send op also accepts the webhook secret as the Bearer token (Lani on Telegram), so her texts are sent and logged like the reply box's. The `sms_outbound_enabled` kill switch still applies, and `place_call` stays session-only. An optional `invoice_id` in the body writes an `sms_sent` snapshot on that document's History.

## v1.38.2 — 2026-10-28

- Quick View As switcher: admins tap the header subtitle (a "Viewing as [name]" chip when active, "View as..." otherwise) to open a bottom sheet listing every user with their tier, plus a "View as myself" reset. Reuses `allUsers` and `setViewAsUserId`, so it stays in step with the Settings picker.

## v1.38.1 — 2026-10-28

- On My Way message simplified: now reads "Aloha [name], Jake is on the way and will arrive in approximately X minutes. Mahalo!" — removed the "HI Grade Plumbing technician" prefix.

All changes to the app are logged here. Most recent version at the top.
Each entry is tagged with its version number and date so incidents can be traced to an exact release.
## v1.38.0 — 2026-10-28

- Lisa in the AI chat. Tell the chat "text John and say X" and it sends the text from Lisa's Twilio number at once, logged in that client's Messages thread (and as a "Text sent (Lisa)" entry in the document's History when a saved estimate or invoice is in context). Tell it "call Maria about the heater estimate" and it queues an outbound call in `call_queue`. It never dials: the AI-OS runner still needs Jake's APPROVE on Telegram, sent by the runner at dial time. A Telegram heads-up goes out when the call is queued, and the chat says plainly if outbound calls are switched off or the heads-up could not be sent. A repeat of the same queued call is not added twice.
- Both the global chat agent (new `send_sms` and `place_call` tools) and the per-invoice chat (new `send_sms` and `place_call` JSON actions) do this, through the new `src/lisaActions.js`. The system prompts tell the model to write texts in Lisa's voice (warm, brief, Aloha/Mahalo, no pricing unless Jake gave one) and to word the call's `about` as a one-sentence brief.
- Messages tab: a Polish button next to Send rewrites the draft in Lisa's voice through `/api/ai` and puts it back in the box. Nothing is sent until Jake taps Send.
- `api/sms-inbound.js` gains `op: 'place_call'` on its existing admin POST, and the same POST now accepts a bare 10-digit `to`. No new route; still 12 functions.

## v1.37.3 — 2026-10-28

- Tapping a notification now opens what it is about. A text notification opens that client's thread in Messages; any notification with an invoice or estimate (lead, payment, signed, opened) opens it; one with only a client opens the client profile. A notification with no target just closes the panel. The off-site clock alert is an SMS only and writes no notification row, so it has nothing to open yet.

## v1.37.2 — 2026-10-28

- Admin-only Undo button at the top of the Edit tab. Shown when the document has at least two saved versions and is not deleted. Tap, confirm "Undo last change?", and the form is restored to the version just before the latest one, using the same restore as the History tab's Restore button (one step only). A brief "Undone" toast confirms; the normal auto-save then persists it.

## v1.37.1 — 2026-10-28

- Non-admin users (apprentice, service tech) no longer see any GPS or activity wording: the activity category badge is gone from the clock banner and the Time Clock card, as are the on-site/off-site chips, the "N off site" weekly count, the location disclaimer under Clock in, and the "Getting your location" progress text. The "On the clock" timer, Clock in/out and Start/End Day are unchanged.
- Live Activity and Team Map in Reports confirmed admin-only. GPS polling (`activity.js`) still runs for everyone, so no data is lost.

## v1.37.0 — 2026-10-28

- Address autocomplete: the street field now suggests Hawaii-biased addresses from Google Places as you type (300 ms debounce, 3+ characters, up to 5 suggestions; arrow keys, Enter, Escape, tap outside to dismiss). Picking one fills the street line and the city, state and ZIP.
- Applies to the property street address and billing street address in the client editor (which is also the Bill To editor on an estimate or invoice), the new-client modal (job site and billing) and the Add Property form.
- `api/geocode.js` gains `?mode=autocomplete&input=...&sessiontoken=...`, returning the predictions array. Same file, still edge, no new function. New component `src/AddressAutocomplete.jsx`.
- Job-site coordinates are not saved at pick time; they are still geocoded and cached on first clock-in (migration 072).

## v1.36.1 — 2026-10-28

- Deleting an invoice or estimate now deletes its Google Calendar event(s). Migration 099 adds a database trigger on `invoices.deleted_at`, so it applies to every writer (app, chat agent, API, SQL), not just the Delete button. It collects `gcal_event_id` and every visit's event id, asks `/api/gcal` to delete them, then clears `gcal_event_id`, `gcal_date`, `gcal_duration_minutes` and `visits` on the row.
- An event still used by another live document is kept. Converting an invoice to an estimate moves the visits to the new estimate and then deletes the old invoice; without this check that would have removed the job's only calendar entry.
- `api/gcal.js` accepts the webhook secret as Bearer for the `delete` op only (all other ops still need a signed-in user). No new route; still 12 functions.
- Restoring a deleted document does not bring the calendar event back. Delete is fire-and-forget: if Google is disconnected at that moment the event is left in place.

## v1.36.0 — 2026-10-28

- Estimates now have their own status words: Draft (gray-blue), Sent (blue), Approved (green), Declined (red), Expired (gray), Converted (green). "Outstanding" never shows on an estimate: the list pill, the form header, the desktop preview badge and the Edit tab's status buttons (Draft / Sent / Approved) all use `estimateDisplay()`. New estimates are created as `draft`, sending one by email sets `sent` (never walks back approved, declined or converted), and a manual conversion marks the estimate `converted`. Expired is computed from age (30 days), not stored. Estimates saved before this carry `outstanding` and read as Draft, since nothing on the row says whether they were sent.
- Fix: approving and signing an estimate on the customer link never converted it. `api/submit-signature.js` only set `status = approved`; conversion existed only inside the PayPal deposit path. It now converts the estimate to an invoice (same number, status from its payments, `outstanding` if none), marks the estimate `converted` with `converted_to_id`, moves the visits and Google event ids to the invoice (kind `job`) and any deposits already recorded on the estimate, and texts Jake on Telegram. If conversion fails the signature is still saved and Jake gets a Telegram message saying to convert by hand.
- The conversion moved out of `api/paypal-capture-order.js` into `api/_lib/convert-estimate.js` so both paths share it (a helper, not a route; still 12 functions). PayPal deposits on an estimate already converted; they now also carry visits and deposits and send the Telegram message. Also fixes `require('node:crypto')` in an ES module, which would have thrown when minting the invoice's view token.
- Needs `TELEGRAM_TOKEN` in the Vercel env (the HI Grade Manager bot's token; `TELEGRAM_CHAT_ID` optional, defaults to Jake's). Without it the conversion still happens and the message is skipped with a log line. No migration.

## v1.35.4 — 2026-10-28

- Fix: "permission denied for table users" when converting an estimate to an invoice (and on any new admin-owned document). Not caused by v1.35.3: migration 094's `default_assigned_tech()` trigger checked the default apprentice with `select ... from auth.users`, which the signed-in role cannot read, so the invoice INSERT failed and only the local copy survived. Migration 098 checks `public.profiles` instead. Applied and exercised as Jake in a rolled-back insert: the row saves and `apprentice_id` is still stamped.

## v1.35.3 — 2026-10-28

- Fix: converting an estimate to an invoice no longer leaves two Google Calendar events. `convertInvoice` used to blank `visits`, `gcalDate` and `gcalEventId` on the new invoice (so a fresh event got pushed) while the estimate kept its own. Now the invoice takes over the estimate's visits and event ids with each visit's `kind` set to `job`, the estimate's schedule is cleared so two rows never share an event, and the existing Google event is PATCHed in place: colour flips to the job colour and the title drops the estimate label. The description is rewritten only for events the app built (`builtBy: "app"`); Lisa's bookings keep the caller's words but still get the new title and colour. Invoice to estimate is unchanged. No migration.

## v1.35.2 — 2026-10-28

- Fix: the Calendar tab showed a tech or apprentice all of Jake's calendar. The invoice list was already limited by RLS (owner, assigned, commission, apprentice), but `CalendarTab` also drew every unlinked Google event on the shared Work calendar as a grey "Other" block. That loop now runs for the admin only, including when the admin uses View-as, so a viewed tech sees what the tech sees. Job blocks still come from the user's own invoices. No migration.

## v1.35.1 — 2026-10-28

- Fix: `/api/vapi-call-ended` treated outbound calls as abandoned inbound calls. `capture_abandoned_call` ran on every end-of-call report, so a call we placed to a customer with no estimate filed created a new lead (a duplicate estimate). Outbound is now detected from `call.type === 'outboundPhoneCall'` or `call.direction === 'outbound'`. For outbound calls the lead capture and the kickoff SMS are skipped; the call is still logged to `vapi_calls` with direction `outbound` (phone from `call.customer.number`) and the call archive email is still sent. No migration.

## v1.35.0 — 2026-10-27

- New: admin-only Team Map card in Reports (below Live Activity). Tap Show to open a Leaflet / OpenStreetMap map centered on Honolulu, zoom 11. Leaflet loads from unpkg the first time the card is opened. One marker per clocked-in tech, green On Job, blue Driving, yellow Parts Run, gray Shop / Stationary. Tap a marker for name, category, job and client (On Job only) and last-updated time. Refreshes every 60 seconds while open. Anyone not clocked in does not appear.
- Data: the request's SQL named columns that do not exist (`start_time`, `location_lat` on `time_entries`). The map instead reads every open `time_entries` row (`clock_out_at` null) and takes position and category from that tech's open `time_activity` segment (migration 097); before the first 5-minute reading it falls back to the clock-in position, shown as Stationary. New `db.loadTeamPositions()`. No migration.
- Same limit as v1.34.0: positions only update while the tech's app is open.

## v1.34.0 — 2026-10-27

- New: automatic GPS activity tracking while clocked in. Every 5 minutes the phone's position is read and categorized: On Job (within 200 m of a job site assigned to the tech with a visit today, or the job the shift is clocked to), Parts Run (Ferguson Honolulu, Home Depot Pearl City, Home Depot Kapolei), Driving (over 10 mph since the last reading), Shop (within 200 m of `settings.home_base_lat/lng`, blank until set), otherwise Stationary. Haversine distance. Logic in `src/activity.js`.
- New: the tech sees a category badge in the clock banner and on the Time Clock card, updating every 5 minutes. Labels are text, not emoji.
- New: admin Live Activity card in Reports, above Hours: each tech's current category, last-seen time, and today's hours on job / driving / parts run / shop. Refreshes every minute.
- Migration 097: `time_activity` (segments inside a clock session, RLS self-or-admin, one open segment per tech). Not `time_entries`, which already exists as the payroll clock (072, 092) with a different schema; paid hours are unchanged.
- iOS: added NSLocationWhenInUseUsageDescription and NSLocationAlwaysAndWhenInUseUsageDescription to Info.plist.
- Limit: polling runs in the web view, so it pauses when the app is backgrounded or the phone is locked and catches up on return. True background tracking needs a native background-geolocation plugin.

## v1.33.0 — 2026-10-27

- New: Communications tab on the client profile (admin). One newest-first timeline of every text and call with that client. Texts are iMessage-style bubbles (outbound blue on the right, inbound gray on the left); calls show Incoming / Outgoing, duration, the call summary and a Play button.
- New: `GET /api/call-recording?id=<call id>` streams a call's audio through the server (admin session, call must be in `vapi_calls`, Range forwarded for seeking). Edge runtime, so the Hobby 12-function count stays at 12.
- Fixed: outbound calls. `vapi-call-ended` now reads the customer number from `call.customer.number` for outbound calls, so the recording links to the right client, and stores the call direction (from `call.type`) and the Vapi summary in `vapi_calls`.
- Migration 096: `vapi_calls.summary` (direction already existed from 093).

## v1.32.3 — 2026-10-27

- Fixed (for real): the clock-in banners still covered the top of some tabs. The header height was measured by an effect that ran once at mount, before the header existed (the splash and loading screens return first), so it never measured anything and the page offset stayed at the 64px default. The header is now tracked with a callback ref, so its real height, banner included, is observed and applied to the single root wrapper that every tab and the invoice form sit under.

## v1.32.2 — 2026-10-27

- Fixed: On My Way turned the screen gray and sent nothing. The confirmation modal (a fixed overlay inside the slide-animated form) could come up as an empty backdrop. The modal is gone: one tap now locks the button immediately (synchronous ref, so no double send), reads GPS if available, and sends. No GPS means the "arrive shortly" text; with GPS the server works out the ETA. Any failure shows as red text under the button instead of breaking the screen.

## v1.32.1 — 2026-10-27

- Fixed: a job's apprentice (`invoices.apprentice_id`) now sees that job in their job list and on their calendar. Before, only the assigned tech and commission tech did.
- Migration 095: `invoices_select` also admits `apprentice_id = auth.uid()` on non-deleted jobs. SELECT only; no edit rights, and line items, payments and the client record are unchanged.
- View-as filter in `App()` mirrors the new policy.

## v1.32.0 — 2026-10-27

- Added Default Apprentice. Settings (admin) has a Default Apprentice dropdown of all non-admin users; it saves `settings.default_apprentice_id`. Every new invoice or estimate owned by an admin gets `invoices.apprentice_id` filled from it automatically, with no extra step. The invoice form shows a small "Apprentice: name" line under Assigned Tech.
- Migration 094: `invoices.apprentice_id` (nullable, display only, grants no access), `default_assigned_tech()` extended to stamp it (covers the receptionist and every other writer), and the setting seeded to Kaulana Makaula.

## v1.31.0 — 2026-10-27

- Added Change Password to Settings (Account card) for non-admin users. A modal asks for a new password and confirmation (8 characters minimum, must match) and calls `supabase.auth.updateUser`. Admins do not see it; they manage passwords in the Supabase dashboard.

## v1.30.3 — 2026-10-27

- Fixed the clock-in banner overlapping content. The invoice/estimate form was pinned 64px from the top regardless of the header, so the "On the clock" and "Day started" banners covered its top. It now sits below the measured header height, so the banner pushes content down the same way on every screen.

## v1.30.2 — 2026-10-27

- On My Way can no longer double-send: it asks first, and after a successful send the button locks to "Sent" and cannot be tapped again.
- New confirm modal before sending: reads your GPS, gets the drive time from `/api/eta`, and shows "~X min away" (or "ETA unavailable") with the exact text the customer will receive. Nothing is sent until you tap Send.
- `api/on-my-way.js` now uses the `eta_minutes` the modal showed (0-600), so the text matches what was confirmed. Without it, behaviour is unchanged.
- Button row is now Call | On My Way | Navigate. Call dials the client's mobile, else phone, and says "No phone number on file" when there is none. Navigate opens Apple Maps on iPhone/Mac, Google Maps elsewhere.

## v1.30.1 — 2026-10-27

- Migration 093: `vapi_calls.direction` ('inbound' default, 'outbound'), and `call_queue.approval`, `approval_asked_at`, `notified`.
- Call recordings on an estimate now carry an Inbound / Outbound label. Outbound calls placed by `AI-OS/scripts/outbound_call.py` are filed in `vapi_calls` when `check` sees them end.
- Outbound runner (AI-OS repo): every live dial waits for a Telegram APPROVE, a call-summary email goes to the business inbox when a call finishes. The manager bot records the APPROVE/CANCEL reply.

## v1.30.0 — 2026-10-27

- Lisa no longer books blind. New edge route `api/availability.js` (`GET ?date=YYYY-MM-DD` or POST `{date}`) returns Jake's busy blocks for a Hawaii day and the free windows of 90+ minutes between 8am and 6pm. Busy time is read from every invoice's `gcal_date` and `visits[]` plus every Google calendar in `google_credentials` (personal and Work), so an appointment that is on no invoice still blocks.
- Fails closed: if Google cannot be read the route answers 502 and tells Lisa to promise a callback, never a partial list.
- Authenticated with the existing webhook secret (`SMS_WEBHOOK_SECRET` / `settings.sms_webhook_secret`); the service-role key never leaves the server. Edge runtime, so the Node function count stays at 12.
- Lisa's Vapi assistant gets a `checkAvailability` tool and a CRITICAL RULE in its prompt (applied through the Vapi API, not in this repo).

## v1.29.2 — 2026-10-27

- Removed the AI pill from the invoice/estimate form header (the AI tab is still in the tab bar).
- Removed the delete (trash) button from the form header, where it sat next to Done and was easy to hit by accident.
- Deleting a document is now long-press (500ms) on its card in Invoices or Estimates, then Delete in the sheet, then the existing confirm. The Delete entry is admin-only; other users still get the rest of the sheet.

## v1.29.1 — 2026-10-27

- Ghost-action guard broadened: if the AI says it did something ("I've added", "Done!", an action name, etc.) but emitted no JSON, the invoice/estimate chat retries once forcing JSON, then shows a warning. Previously only update_item phrasing was covered.
- Global AI assistant gets the same guard: a completion claim with no write tool called triggers one forced retry, then a warning.
- Per-invoice chat system prompt: stronger rules that every action must carry its JSON block.
- New "AI" pill in the invoice/estimate header opens the AI chat from any tab.

## v1.29.0 — 2026-10-27

- Day clock: a Start Day / End Day button at the top of the More sheet. It tracks the whole workday (drive time included) with no job attached, separate from the per-job clock. Both can be open at once.
- Non-admin users see a "Day started · Xh Ym" banner while their day clock runs; tapping it opens the Time Clock tab.
- Admin Hours tracker: each day cell shows day-clock hours, job hours and, when positive, the drive/other difference. Expanding a worker shows Day, Jobs and Drive/other totals for the range. A date with no day clock is paid on its job entries alone, as before.
- Paid hours are counted once: Payroll, the Time Clock "This week" total and the Hours tracker use the day clock for a date when one exists, instead of adding day and job time together.
- Migration 092: `time_entries.kind` accepts `day`, a day entry cannot carry an invoice, and the one-open-shift index is now one open day plus one open job-type shift per person.

## v1.28.9 — 2026-10-27

- On My Way now texts the client directly instead of opening the Messages app. The button reads the tech's GPS, works out the drive time, and sends "Aloha [first name], your HI Grade Plumbing technician [name] is on the way and will arrive in approximately [X] minutes" from the business Twilio number.
- New `api/on-my-way.js` (edge runtime, so it does not count against the 12-function cap). ETA uses Google Distance Matrix when a Maps key exists, otherwise OSRM; the job's `job_lat`/`job_lng` are used before geocoding the address.
- GPS denied: sends the "will arrive shortly" wording with no ETA. `settings.sms_outbound_enabled` off: the button shows "SMS disabled — enable in Settings" and nothing is sent.
- A successful send is logged to the client's Messages thread and records the `sms_sent` version snapshot.


---

## v1.28.8 — 2026-10-27

- **Admin hours tracker** in Reports, under Payroll (admin only). One row per worker with the week's total hours and a Mon-Sun daily breakdown; defaults to the current week.
- Prev/next arrows step by the range length; two date pickers jump to any custom range (daily columns show for ranges of 7 days or less).
- Tap a worker to list their clock entries (date, start, end, duration, job number or shift kind). Tap an entry to edit start and end; the saved row comes back from the database, so the corrected duration is the trigger's own. Blank end leaves the shift open.
- Open shifts show green with ACTIVE and live elapsed time. Entries corrected by an admin carry a pencil icon.
- New `src/HoursTracker.jsx` and `db.updateTimeEntryTimes()`. No migration: migration 072 already lets an admin update and flags `edited_by_admin`.

## v1.28.7 — 2026-10-27

- History tab: version snapshots now record the event that caused them. Four new tagged snapshots: line item added, line item deleted, email sent, text sent (manual text or On My Way). Each stores who did it (id, display name, tier).
- Migration 091: `invoice_versions.event_type`, `triggered_by`, `triggered_by_name`, `triggered_by_tier` (nullable, additive). Applied.
- `db.recordInvoiceVersion()` takes an optional event type; all snapshots still go through that one function.
- History cards show a readable label ("Line item added", "Email sent", "Text sent") with the actor. Email and text events draw in blue.
- History card dates read `sent_at` (the cards read a `created_at` column that does not exist).

## v1.28.6 — 2026-10-27

- **Clock in/out strip now shows for everyone.** It was gated on `!isAdmin`, so Jake never saw it. Any saved, non-deleted job shows it.
- **Commission techs can edit the job** (migration 090). Line items, pricing, history and photos on any job where the tech is assigned or named as commission tech, not just solo jobs. The commission-only view-only lock and hidden Edit tab are gone.
- **Apprentice limits (UI):** no delete, no Record Payment / Down Payment, no signature controls. Assigned Tech and Apprentice dropdowns were already admin-only. The database still allows payment writes because `save_invoice_with_items` rewrites the set on every save.
- **Tracked edits.** When a non-admin saves a change to line items, `db.upsertInvoice` logs an `items_edited` row in `invoice_events` (editor, tier, add / edit / delete with old and new values). The History tab shows it in purple with an "Edited by apprentice" badge.
- Migration 090: `is_my_assigned_job` / `is_my_assigned_client` also match `commission_tech_id`, `invoices_update_commission` policy, `guard_invoice_assignment` trigger pins `assigned_tech_id` for a commission-only editor. Applied and exercised as the commission apprentice in a rolled-back transaction: edit allowed; reassign (pinned), trash (refused), delete (0 rows), commission change (pinned), other jobs (0 rows).

---

## v1.28.5 — 2026-10-27

- Removed `ApprenticeJobView` and the apprentice-only layout. Every tier now uses the standard invoice/estimate form.
- Permissions live in the form: the assigned tech (apprentices included) and admin edit fully; a commission-only tech gets no Edit tab, no delete, no payment controls, no signature, no version restore. View-as follows the viewed person.
- Call / On My Way / Navigate moved to a compact row at the top of the Preview tab, for non-admin users.
- New clock in / clock out button under the tabs for non-admin users: Clock In, a green Clock Out with elapsed time on this job, or "Clocked in elsewhere" when the open shift is on another job. Uses new `startShift` / `endShift` in `timeclock.js`, which the Time Clock tab now shares.
- Removed the apprentice AI tab.

## v1.28.4 — 2026-10-27

- Apprentice who is the assigned tech on a job is solo: full Edit tab and line items. Commission-only apprentice stays read-only.
- Fixed Messages tab white screen on estimates/invoices: InvoiceForm referenced `clientRecord`, which only exists in another component (ReferenceError outside the error boundary). Now uses the form's selected client.
- Fixed AI tab doing nothing in the apprentice view: tab panels were positioned by a fixed index, so with the Messages tab present (View-as) the AI panel was collapsed. Messages is no longer part of the apprentice tab set.

## v1.28.3 — 2026-10-27

- Apprentice job header is a slim strip: client name with a small status chip, address and phone/time on one line each, and Call / On My Way / Navigate as a single row of compact pills. Internal notes keep their own small card.
- Messages tab on an estimate/invoice no longer risks a white screen. The thread scrolled itself with `scrollIntoView`, which also scrolls the form's overflow-hidden tab track and slides the panel out of view; it now scrolls its own box only. Added null guards on messages and media, and an error boundary so a render error shows a message instead of blanking the app.
- Session persistence: the Supabase client states `persistSession`, `autoRefreshToken` and a storage wrapper that cannot throw, keeping the default storage key so existing sessions survive. The app no longer drops a held session on any auth event except an explicit sign-out, and retries `getSession()` once before showing the login screen after a failed first read.

---

## v1.28.2 — 2026-10-27

- Apprentice job screen is the full read-only invoice again. It opens the normal Preview (line items, prices, totals, customer notes) with a block above it: status, client and address, scheduled time, internal job notes, and the Call / On My Way / Navigate buttons.
- Apprentice tabs are Preview, Photos and AI. Edit and History are hidden (History carries Restore and payment recording), Delete is hidden, Done just closes, and the auto-save flush is skipped so leaving the screen writes nothing.
- AI tab for apprentices is read-only: `AIChatPanel` takes a `readOnly` prop that tells the model not to emit actions and never runs any.
- `ApprenticeJobView.jsx` is now just the header block, rendered inside `InvoiceForm`; the separate full-screen apprentice component is gone from the `App()` render.

---

## v1.28.1 — 2026-10-27

- Texted photos and videos now reach the job. Root cause found by checking the live database: `job_photos_type_check` only allowed `before | after | other`, so `attach_media_to_recent_estimate()` (which inserts `photo` / `video`) failed on every attachment and `sms-inbound` logged and swallowed the error. Migration 089 widens the check. The `job-photos` bucket already had no size or MIME limit, so it needed no change.
- `rehostTwilioMedia()` (`api/_lib/sms.js`): attachments are fetched and uploaded in parallel (`Promise.all`), each retried once, extensions mapped properly (`video/quicktime` to `.mov`, `video/3gpp` to `.3gp`, `jpeg` to `.jpg`), and entries now carry `{ url, type, bytes, twilio_media_sid }`. After two failures the entry is `{ failed: true, twilio_url, type, twilio_media_sid }` instead of being dropped, so a later job can re-fetch it from Twilio. Failed entries are skipped by the estimate attach and the alert email, and the Messages thread shows "Attachment could not be saved".
- `JobPhotos.jsx`: videos render as a `<video>` tile with a play badge in the grid and a `<video controls>` in the full-size viewer; `photo` and `video` get badge colours.
- This does not recover quality lost before Twilio received the file (carrier MMS compression). Re-hosting stores exactly the bytes Twilio served.

## v1.28.0 — 2026-10-27

- Messages tab (admin only) in the bottom bar between Calendar and Clients, with an unread badge. Conversation list from `client_messages` (client name, last-message preview, relative time, unread dot, newest first); tap for an iMessage-style thread: Lisa/outbound blue on the right, client/inbound gray on the left, a time stamp whenever the gap is over an hour, images inline and videos in a `<video controls>`. Opening a thread marks its inbound messages read.
- Reply box in the thread. It posts to `/api/sms-inbound` with the admin session token (no new function, still at the 12 cap): the route checks `profiles.role = 'admin'`, honours `settings.sms_outbound_enabled`, sends through Twilio and logs the row.
- The same thread component (`src/Messages.jsx`) is now a Messages section in the client profile and a Messages tab on estimates/invoices (both admin only; the document tab shows the linked saved client's thread).
- Messages match a client by `client_id`, else by the last 10 digits of the phone, so rows logged before the client existed still show.
- Migration 088: `client_messages.read_at`, existing rows backfilled as read, partial index on unread inbound.

## v1.27.6 — 2026-10-27

- Simplified job screen for apprentices (`src/ApprenticeJobView.jsx`). When the effective user's tier is `apprentice` (the signed-in user, or the person an admin is viewing as), tapping a job shows job title + status, client name, tappable address and phone, scheduled time, job notes, and three buttons: Call, On My Way, Navigate. No line items, pricing, totals, tax, payments, signature or edit controls. Admins and other tiers still get the full form. Deleted-document previews are unaffected.
- On My Way opens the phone's Messages app with the pre-written text (`sms:` link, same pattern as `OnMyWay.jsx` and the send-by-text flow), not Twilio: outbound Twilio SMS is gated off pending A2P 10DLC and would fail silently. The buttons are plain text labels (no emoji, per house rules).

## v1.27.5 — 2026-10-27

- Apprentice on the Google Calendar event. Setting the Apprentice dropdown on a job that has a `gcal_event_id` adds his email as an attendee, so Google sends him the standard invite. Clearing or changing it removes the previous apprentice (Google sends the cancellation). Best effort: a failure is logged and never blocks the save.
- `updateCalendarAttendee(invoiceId, techEmail, prevEmail)` in `src/db.js`, called from `setInvoiceCommissionTech`. Two new named ops in the existing `/api/gcal` route (no new function, still at the cap): `attendee` reads the event's current attendees, adds/removes one, PATCHes with `sendUpdates=all`; `tech_email` looks the email up in auth (not on `profiles`, which is world-readable). Both admin only.
- Only the job's first event (`gcal_event_id`) is updated; later entries in `visits` are not.

## v1.27.4 — 2026-10-27

- View-as fix: it is a UI filter on already-loaded data (the queries still run as the admin), and it matched `ownerId` only. Jobs Jake created and assigned to Kaulana are owned by Jake, so "view as Kaulana" showed an empty list. It now mirrors `invoices_select`: owned, assigned (`assignedTechId`), or commission job (`commissionTechId`, non-deleted). Clients follow the assigned jobs. Migration 086 was confirmed live in `pg_policies`; the policy was never the problem.
- Tiered weekly commission in Payroll (reads `tech_commission_tiers`, migration 080). New "This Week" (Mon-Sun) period. Each week's collected total on the tech's commission jobs picks one rate for the whole week; commission is that rate times collected minus parts cost. Month and year sum per-week results. A tech with no tier rows falls back to the flat `tech_pay.commission_pct`. Card shows collected, tier hit, hourly, commission.

## v1.27.3 — 2026-10-27

- Apprentice visibility (migration 086): `invoices_select` now admits `commission_tech_id = auth.uid()` on non-deleted jobs. Verified as Kaulana in a rolled-back transaction: sees his 3 commission jobs and no others, sees no line items (081 unchanged), and an UPDATE touches 0 rows. The form opens view-only for him (Preview tab, Edit disabled, no auto-save, no delete, Done just closes).
- Material cost is now a list of entries (description + amount) with a running total and "+ Add material". New `invoices.material_entries` jsonb (migration 087); `material_cost` is written as their sum, so commission is unchanged. `guard_invoice_commission` pins the new column against non-admins.
- Removed the Saved button and panel from Line Items. It listed the same `savedItems` the Price Book already shows, so nothing was lost.
- Settings: the per-user commission field is relabelled "Base Rate % (flat fallback, overridden by tiers)". The note says plainly that the pay report still reads only this rate; `tech_commission_tiers` is not wired into it yet.

## v1.27.2 — 2026-10-27

- Edit tab: the commission dropdown is now labelled **Apprentice** and shows on any document that has an id (it also checks `form.id`, not just the prop and the auto-save id). Assigned Tech no longer requires more than one user.
- Apprentice lists only `apprentice` tier profiles; Assigned Tech lists `service_tech`, `journeyman` and `admin`. A value already set stays visible even if its tier no longer matches.
- Migration 085: Kaulana filed as `apprentice`.

## v1.27.1 — 2026-10-27

- Merged the `technician` tier into `service_tech` (migration 084). Settings, the roster and the scorecard fallbacks now use `service_tech`; `setUserTier` no longer accepts `technician`.
- Migrations 083 (new logins start as `pending`) and 078 (apprentice $25/hr) applied.

## v1.27.0 — 2026-10-27

### Employee onboarding page and the Journeyman tier (migrations 082, 083)

- **`/welcome`.** The invite email now links to the app, not raw Supabase. The page opens the invite
  with `verifyOtp`, asks for full name, phone and a password, then signs the person in. The link skips
  Supabase's `/verify` so email scanners cannot use up the one-time token. Template text to paste into
  the dashboard is in `docs/invite-email-template.md`.
- **Pending setup screen.** A new login is filed as tier `pending` (083) and sees only "Your account is
  being configured" until Jake picks a tier in Settings. The screen re-checks on focus and every 30s.
  Settings marks such people "Needs a role".
- **New tier values (082).** `journeyman`, `service_tech` and `pending` are accepted by `profiles.tier`.
  Settings gets a Journeyman button. No permissions change: the tier plan is written up in `CLAUDE.md`
  under "Employee tiers", and nothing enforces it yet.
- Migration 083 is written and dry-run but not applied; apply it when this build deploys.

---

## v1.26.0 — 2026-10-26

### Commission is a per-job call Jake makes, with pay rates kept private (migration 075)

- **One flag per invoice, not an automated rule.** Jake's own framing: "I can say which job he
  should get paid commission for." `commission_tech_id` names who earns it; `NULL` means
  hourly only. The three-part test he described — solo, he sold it, he collected it — is the
  checklist Jake runs before setting the flag, not three new tracked signals. "On the job"
  already has a field: a job assigned to Jake is a job Jake is on, by construction.
  "Collected it" is enforced by *when* commission counts, not a new column: it's realized only
  once the invoice is actually `paid`.
- **Material cost is a field Jake fills in per job**, by his own choice over auto-summing
  receipts. Commission pays on `calcTotals(invoice).total` minus this — the one function this
  app already uses everywhere else for a total, not a new copy of it.
- **Both fields are pinned at the database, not just hidden in the UI.** A trigger reverts any
  non-admin attempt to touch either one, even inside an otherwise-ordinary save of a job
  assigned to him. Verified by attacking it as the apprentice: stealing the flag for himself,
  zeroing the material cost, both while legitimately saving his own assigned job. Pinned to
  whatever Jake had set; Jake's own changes still go through.
- **Pay rates live in their own table, not on `profiles`.** `profiles` is deliberately world
  readable — every picker needs every display name — which would have made an hourly rate
  readable by anyone who can log in. `tech_pay` is self-or-admin only. Verified: the apprentice
  can read his own rate, reads zero rows of Jake's, and an attempt to raise his own rate is
  silently filtered to nothing.
- **A Payroll card in Reports**, This Month / This Year, hourly minutes from the time clock
  times the rate plus commission from paid, flagged jobs minus material cost times the
  percentage. Admin sees everyone; a tech sees only himself — reusing the same
  `users`-is-admin-only-populated workaround `TechScorecard` already needed, which a first pass
  missed and would have rendered nothing for a non-admin at all.
- Settings gets a $/hr and Commission % box next to each person's tier buttons, synced to the
  async-loaded rate via a keyed remount — a plain `defaultValue` would have shown blank even
  with a rate already on file, since it only applies on first mount.

## v1.25.0 — 2026-10-26

### Clock in and clock out on a job, with GPS at both ends (migrations 071, 072, 073)

- **A Time Clock tab.** One button. Pick a job — today's work sorts to the top — or clock on
  to Driving, a Supply run, Shop time or Other, because drive and shop hours are paid hours and
  a timesheet that can't hold them is one Jake fixes by hand every week. An open shift shows a
  running total in the header from every tab, so a forgotten clock-out can't quietly become a
  week-old argument.
- **The phone supplies its position and nothing else.** Distance to the job, whether that
  counts as on site, and how many minutes a shift ran are all computed by a database trigger.
  Proven by sending a deliberately false payload — 480 minutes and 0 metres on an off-site
  clock-in — and watching every value get recomputed and discarded.
- **Off site clocks in anyway, and texts Jake immediately.** Jake's call: a bad GPS fix in a
  crawlspace must not lock a man out of his own timesheet. The entry is stamped with the
  distance, flagged for review, and the database texts Jake through Twilio.
- **No GPS fix reads as unknown, never as off site.** Three states, not two. An unknown
  location raises no alert and accuses nobody.
- **What a tech cannot do:** be on the clock twice at once, reopen a closed shift, backdate his
  own start, log hours against anyone else, or delete a shift. Each one attempted as a
  non-admin and refused. Jake can edit any entry; an edited one is marked as edited.
- **The geofence centre is the geocoded job address,** cached on first use so a clock-in in a
  dead zone needs no network. A tech may fill it in when it's empty and cannot move one that's
  already set. A weak geocode is rejected rather than stored — Google answers an unrecognised
  address with the middle of a zip code, and a geofence that size would call everywhere on site.
  `/api/geocode` now returns coordinates; no new Vercel function, so the 12-function cap holds.
- **Radius is `settings.geofence_radius_m`, default 150m,** so the first long driveway or condo
  tower that throws a false flag is a one-line fix, not a migration.

### The database can text Jake (migration 073)

- **`send_owner_sms()` sends through Twilio from Postgres,** using the `http` extension, since
  Twilio needs form-encoded parameters that pg_net cannot produce and no API route here relays
  SMS. SECURITY DEFINER: an apprentice triggers the text but cannot read the credentials that
  send it, which migration 070 had just taken away from him.
- **It records Twilio's own message SID and status rather than assuming.**
  `references/a2p-10dlc.md` warned that Twilio answers 201 on a message a carrier later drops —
  exactly how the old error-30034 failures looked like successes for a week.
- **First real send verified 2026-10-26.** Twilio's record came back `delivered`, no error code.
  That also closes the open item in `a2p-10dlc.md`: the app's own send path had never sent
  anything until now.

### An apprentice fills out his own skill sheet (migration 071)

- **Two numbers per skill, not one.** `level` is Jake's sign-off and is still the only thing the
  graduation gate reads. `self_level` is the apprentice's own claim, which he writes himself.
  They're useful exactly where they disagree: claims Solo but signed at Assisted means check
  him; signed at Solo but claims Watched means he doesn't know he's trusted yet. Jake's view
  flags only a claim that runs *ahead* of the sign-off.
- **Enforced by a trigger, not a policy or a grant.** RLS can't restrict which columns an UPDATE
  touches, and column grants are per-role — the owner is the same `authenticated` role as the
  apprentice, so revoking table UPDATE to grant the self columns would have stopped Jake
  writing `level` too.
- **Verified by attacking it as the apprentice:** raising one level, raising all sixty at once,
  raising one through an upsert, creating a brand-new row pre-signed at Solo, forging the
  sign-off trail, and deleting a row to erase a sign-off. All refused or neutralised; only the
  claim lands. Jake's sign-off still works and still stamps who signed it.
- Commission is no longer described as starting at Service Technician — it's a per-job test now
  (solo, sold it, collected it), so the copy that said otherwise was wrong.

## v1.24.0 — 2026-10-26

### An apprentice can actually work a job you assign him (migrations 069, 070)

- **The gap.** Migration 053 let an assigned tech *see* the invoice row and stopped there.
  Checked against production by assuming a non-admin account's identity: the line items, the
  client record, the payments and every write were all still gated on `owner_id`. Assigning a
  job to an apprentice gave him a client name, an address and a calendar slot — no scope of
  work, a $0 total, no phone number, and no way to save anything.
- **Access to a job's parts now follows the job, not whoever typed them in.** Line items,
  payments, photos, history and the client's contact record are reached through the parent
  invoice via two new linkage helpers, `is_my_assigned_job()` and `is_my_assigned_client()`.
  `owner_id` on a child row is set by a trigger to whoever inserted it, which makes it
  useless as an access key the moment two people touch one job.
- **He can:** read and edit the jobs assigned to him, including pricing and payments, update
  that client's contact details, add photos, and create his own documents under his own name.
- **He cannot:** trash a job, restore one, reassign it, unassign himself, or see any job that
  is not his — verified by attempting each one as a non-admin and being refused.
- **Read without write would have been worse than nothing.** `save_invoice_with_items` does a
  DELETE-then-INSERT of the whole payment set on every save, and RLS silently filters a DELETE
  to zero rows instead of erroring. A tech who could read payments but not delete them would
  have inserted a duplicate payment row on every single save.
- **A save no longer transfers ownership of the document.** The RPC ended with
  `owner_id = excluded.owner_id`, which is whoever saved last — migration 053's own header
  called this out. Harmless while only the owner could write; with an assigned tech who can
  write, Jake's job would have changed hands the first time the apprentice saved it.

### The settings table is no longer readable by anyone who can log in (migration 070)

- **`settings` had one policy: `for all using (true)` to every authenticated user.** Confirmed
  against production that a non-admin account could read `twilio_sid`, `twilio_token`,
  `vapi_private_key` and `lead_secret`, and could have flipped `outbound_calls_enabled`.
  Theoretical while Jake was the only login; not theoretical once an employee has one.
- **Credentials, webhook secrets, kill switches and the alert destinations are admin-only now.**
  A deny-list, not an allow-list, so a new piece of ordinary business config keeps working for
  a tech without a migration — a new *secret* is the thing that has to be named.
- **The document counters are carved out and that carve-out is load-bearing.**
  `save_invoice_with_items` is SECURITY INVOKER and ends by upserting `next_num`, so without
  the exception a non-admin creating any document at all would have failed on the last
  statement of the save. Exercised for real: a non-admin new-invoice save now completes.
- **The four shop-config cards in Settings are admin-only in the UI to match.** Writes to those
  keys fail *silently* (RLS filters the row rather than erroring), so a tech would have seen a
  successful save that did nothing.
- **Job photos are scoped to the jobs you can see.** Was 222 photos of every customer's house
  to any account that could log in. The public estimate page is unaffected — it reads
  server-side under its own key.

## v1.23.0 — 2026-10-27

### Play Lisa's call recordings in the app (migration 067)

- **"Call recordings · Lisa" on the estimate.** Under Internal Notes, admins see every call
  linked to the job with its time and length, and a Play button. Shows on the converted
  invoice too. Nothing appears on a job with no calls.
- **The Call record email's "Listen" button now opens the app's player** (`/?call=<id>`),
  with the Vapi dashboard kept as a secondary link.
- **How it works.** `/api/vapi-call-ended` now saves each call's Vapi id against its estimate
  in the new `vapi_calls` table. Pressing Play asks the same route (`GET ?recording=<id>`,
  admin session required) for a short-lived link from Vapi's recording endpoint. No audio
  is stored by us, and no new function was added, so the 12-function cap still holds.
- **Older calls:** only abandoned calls had their call id saved, so those are linked by the
  migration. Calls Lisa completed before today stay reachable from their Call record email.

## v1.22.4 — 2026-10-27

### Lisa back on the shared document counter (migration 066)

- 065 was meant to move `create_estimate_from_lead` onto `allocate_doc_number()` and
  skipped it: its exact-text match missed the live function. Checked live afterwards, Lisa
  still minted from `next_estimate_num`, so an estimate she filed could take a number whose
  paired `INV` already existed, and conversion would then give it a different number.
- 066 finds the block by its first and last lines and must match exactly once, or nothing
  changes. The visit and Hawaii-time changes from 065 are verified live and untouched.

## v1.22.3 — 2026-10-27

- Migration 065 now stops, changing nothing, if more than one `create_estimate_from_lead`
  signature exists, instead of patching whichever one Postgres lists first. Not yet applied,
  so nothing to re-run.

## v1.22.2 — 2026-10-27

### Lisa's bookings now land as a real visit (migration 065)

- **`create_estimate_from_lead` writes `visits`.** An appointment Lisa books used to be
  stored only in `gcal_date`, which since migration 044 is derived from `visits`. So the
  manager bot, the chat agent and the app's calendar sync could not see or move her jobs.
  The visit is written in the same insert, so the Google push is unchanged, and the
  calendar callback (047) already writes the event id into that visit.
- **Two regressions restored in the same function.** Migrations 062 and 063 were written
  from an old copy of it, which dropped the Hawaii time fix (049: calls after 2pm were
  dated tomorrow) and the shared document counter. 065 restores both, only where missing.
- SQL only. No app code changed.

## v1.22.1 — 2026-10-27

### Calendar: a job no longer shows twice (blue Job plus grey "Other")

**What was happening.** The calendar already hides `gcal_date` when a job has `visits`,
so the grey block was not `gcal_date`. It was a second Google event. When a writer
outside the app (Lani) stored a visit with no `eventId` while a Google event for that
booking already existed, the sync created a fresh event for the visit. The original was
then linked to nothing and drew as grey "Other" next to the blue job.

- **The sync adopts the existing event instead of creating a duplicate.** A visit with no
  `eventId` first looks for an unclaimed Google event that names its document number,
  at the same start time (or the only one on that day). The link is saved to the visit.
- **The calendar folds that event into the job** even before the sync has saved the link.
- **Duplicates made before this fix stop drawing.** An unlinked event naming a document
  that already has a job block at the same minute is hidden. It still exists in Google
  Calendar until deleted there.

## v1.22.0 — 2026-10-24

### Unblock deploys: back under Vercel's 12-function limit

**The site had been serving a five-day-old build since 2026-10-18.** Every deploy since
then failed, and the failure was close to invisible: the build succeeded, `vite build`
passed locally and in CI, the release check went green, and the deployment just read
`status ● Error` at "Deploying outputs…" with no message in the build log.

The cause was Vercel's **Hobby limit of 12 nodejs functions per deployment**. The project
had been sitting on exactly 12 and `api/schedule-request.js` made it 13. Nothing was wrong
with the code, which is why nothing found in the code fixed it.

- **The client extractor moved to `api/_lib/extract-client.js`** and is reached through
  `POST /api/ai-estimator` with `{ task: 'extract_client' }`. Files under `api/_lib/` are not
  deployed as routes, so this frees the slot. It cost nothing: its only caller has always
  been `public/estimator-test.html`, never the app, so it never needed a public endpoint.
- Six routes are already `runtime: 'edge'` and do not count toward the limit. That is the
  other way to add one safely.
- **`CLAUDE.md` now carries the ceiling, the count command and the symptom**, because the
  expensive part of this was not the fix but the five days of looking in the wrong place.

Also worth knowing: `ai-estimator.js` asks for `maxDuration: 90` and has been silently
clamped to **10s** the whole time it has been on Hobby.

## v1.21.4 — 2026-10-23

### Long-pressing a client's name no longer selects it as text

The actual bug behind the long-standing "iPhone customer-info text-selection"
report, which two sessions had been chasing as a page-drag problem.

- **The client list row and the client detail header had no selection guard.**
  `InvoiceListCard` and `EstimateListCard` have carried
  `userSelect` / `WebkitUserSelect` / `WebkitTouchCallout: none` since bug #6;
  the client cards were missed. Both are whole-card buttons that open the
  client, so a long-press could only ever produce an iOS selection and callout
  over a name nobody wanted to copy.
- **Only the non-editable displays changed.** `ClientEditFields` keeps its
  inputs fully selectable, since you cannot edit a name you cannot put a caret
  in, and the client detail **body** stays selectable on purpose — copying an
  address or a phone number out of it is useful on a job.
- **The v1.21.1 touch guard stays.** It fixed a real and separate defect:
  pull-to-refresh and edge-swipe-back both armed inside text inputs. Jake
  testing it on live v1.21.1 and seeing no change is what told the two defects
  apart.

## v1.21.3 — 2026-10-21

### Renumber the canonicalizer fix to 064, and document the two migrations that were missing

Bookkeeping only. No schema change, no app change.

- **The blank-handling fix shipped as a second `062`.** `062_lead_channel_attribution.sql`
  and `063_lead_owner_and_local_appointment.sql` had already landed, but neither was added
  to the migrations list in `CLAUDE.md`, so the list still said 062 was next. Renamed to
  `064_canonical_method_trims_blank.sql`. The SQL was already applied under the old name and
  is `create or replace`, so this is naming only.
- **062 and 063 are now in the migrations list**, which is what would have prevented this.
  The list has now been behind the directory twice — it is also how there came to be two
  `059` files — so the "next migration" note says to check `ls supabase/migrations/` first.

## v1.21.2 — 2026-10-20

### Migrations 061 and 064 applied, and the canonicalizer now matches the app exactly

The v1.21.0 trigger finally ran, and testing it against the JS turned up one
real divergence, fixed in 062.

- **061 applied and verified.** `trg_payments_canonical_method` is present in
  `pg_trigger`, and it was proven to actually fire rather than merely exist: an
  `update` setting a method to `'  cHeCk  '` inside a rolled-back transaction
  came back as `'Check'`. Its repair `update` touched 0 rows, as expected.
- **064 fixes a blank-handling bug in 061.** (Written as 062, renumbered: 062 and 063
  had already landed from another session without reaching the migrations list in
  `CLAUDE.md`, so the list said 062 was free when it was not.)
  `canonical_payment_method('   ')` returned `'   '`, where the JS returns `''`.
  061 detected the blank correctly and then returned its argument instead of
  the trimmed value. Three spaces is strictly worse to store than an empty
  string: it is falsy in neither SQL nor JS, so it survives every `<> ''` guard
  while rendering as nothing at all.
- **Parity is now proven, not asserted.** All 28 inputs — the eight labels, the
  three aliases, the uppercase legacy spellings, the pass-through values, blank
  and whitespace-only — produce byte-identical output from
  `canonical_payment_method()` and `canonicalMethod()`. `null` still comes back
  as `null` from SQL and `''` from JS, which is deliberate: the column stays
  honestly null while the app hands callers a string to apply their own
  fallback wording to.
- No app code changed. The version moves because `supabase/migrations/` is in
  the release-check path set.

## v1.21.1 — 2026-10-18

### Pull-to-refresh and edge-swipe no longer arm inside a text field

Likely the long-standing "iPhone customer-info text-selection drags the page"
bug, open and unreproduced since 2026-08-26. **Not confirmed on a device** —
see the caveat below — but correct on its own merits either way.

- **Two document-level, non-passive touch handlers had no text-field guard.**
  Pull-to-refresh (`onStart`) armed on any single-finger touch while the page
  was at scroll top in the list view, checking only for modals and nested
  scrollers. Clients > a client > Edit is the one screen where customer-info
  inputs are plain page content, at scroll top, with `view` still `'list'` —
  `ClientsTab` is mounted ungated, so editing a client never changes `view`.
  A long-press in Name/Email/Phone and any downward drag past 8px therefore
  locked the gesture, ran `preventDefault()` on every subsequent move, and
  pulled the refresh spinner down while the user was trying to extend a
  selection.
- **The same guard was added to the edge-swipe-back handler**, which arms
  within 22px of the left edge. The edit page's inputs start at x=16, so a
  touch in an input's left padding could arm it, and a rightward drag fires
  app-back, which `ClientsTab` handles by clearing the draft. Less likely to
  trigger, worse when it does.
- **This is not a new idea.** Commit `404696e` ("Fix iPhone text-selection drag
  in inputs", bug #6) added exactly this guard to the tab swiper in May, after
  the same behaviour was seen on a real device shoving the chat box around. It
  was never applied to these two handlers. The code added here is that guard.

**Caveat, stated plainly.** No device was available, so this was found by
reading. The arming conditions, the missing guard and the field positions are
all verified in the source, but two things are inferred: whether iOS keeps
dispatching cancelable `touchmove` through a long-press selection rather than
firing `touchcancel`, and the report's literal wording — the handler moves the
fixed spinner and cancels the native gesture rather than translating page
content. To confirm or kill it: long-press the Name field in Clients > a client
> Edit at scroll top and drag down. The bug stays open in `CLAUDE.md` until
that is done.

## v1.21.0 — 2026-10-18

### One spelling per payment method, everywhere (migration 061)

`payments.method` is plain text with no constraint, and until 2026-10-16 the
table held fifteen spellings of eight methods — "CHECK" on 207 rows, "Check"
on 41, "check" on 1, plus "PAYPAL", "CASH", "OTHER", "CREDIT CARD" and three
labels inherited from the old app. Those rows were repaired on 2026-10-16, but
every reader in the app was still case-sensitive, so the defect was latent
rather than gone: one free-text write and the same mess came back.

- **New `src/paymentMethods.js`** — one canonical vocabulary, one
  `canonicalMethod()`, one colour-and-glyph table. Two rules, in order: fold
  case against the eight methods, then leave an unrecognised value alone.
  Passing an unknown value through is deliberate — relabelling a method we do
  not recognise would quietly rewrite what was actually recorded, and a
  payment is money. The case-insensitive match that v1.16.1 added inside the
  payment modal is now the shared rule instead of a local one.
- **Revenue by Method was splitting one method across several rows.** The
  Reports tab grouped on the raw stored string, so "CHECK", "Check" and
  "check" were three rows that each understated their total and their
  percentage, and the chart's ordering was wrong. Replayed against the
  pre-repair snapshot, the fix collapses 15 rows to 10 and consolidates Check
  from three rows into one, with the overall total unchanged.
- **Three colour palettes collapsed into one.** The invoice form, the Payments
  tab and the Reports tab each carried a near-duplicate map. This changes no
  pixel — only the Reports copy had an explicit `Other` key, but the other two
  fell through to the same grey and the same glyph — so it is a
  one-place-to-add-a-method change, not a rendering fix.
- **The AI chat was being told to write an invalid value.** The
  `record_payment` tool described its method as "Cash, Check, Venmo, Zelle,
  Card, PayPal, ..." — and "Card" is not a method the app knows. It is now an
  enum of the eight real ones, which was the only method vocabulary any model
  ever saw. `recordPayment` canonicalizes what comes back regardless.
- **Normalized at the chokepoints**, not at each render: both payment mappings
  in `db.js`, and the public-viewer mapping that feeds the customer-facing
  PAYMENT HISTORY block in both the desktop and mobile layouts. The paid-in-full
  receipt email no longer says "Paid by CHECK".
- **A backup restore can no longer undo the repair.** `importBackup` upserts
  raw snapshot rows straight past `db.js` and the save RPC, and the pre-repair
  snapshots are still on disk — one restore would have put all fifteen
  spellings back. It canonicalizes payment rows on the way in now.
- **Migration 061 makes it durable below the app**: a `before insert or update`
  trigger on `payments` mirroring `canonicalMethod()` exactly, so the Telegram
  manager, a REST write and a restore all land canonical. A trigger rather than
  a check constraint, so an unrecognised label is kept rather than rejected.
  Deliberately not `initcap()`, which turns 'PAYPAL' into 'Paypal'.
- Also fixed: the invoice history timeline rendered "undefined payment
  received" for a payment with no method.

## v1.20.0 — 2026-10-12

### AI chat prices estimates from the book, then checks the market
- The chat agent can search the web (`web_search`, server-side, up to 4
  searches per call, located in Honolulu). It uses it to check what Oahu
  plumbers charge for a job with no saved price over about $500, for any
  multi-line job, and when asked whether a price is right.
- Pricing rules in `AGENT_SYSTEM`: price book first and always wins; then
  materials plus 35% or the labor floor ($185 / $400 / $800); travel zones
  rolled in; then a market check. Target is the upper part of the Honolulu
  range, never below the middle and never the cheapest. A saved price that
  looks low against the market is kept but flagged to Jake.
- Bigger jobs get one line item per distinct piece of work instead of a
  single flat line. Simple jobs stay one line. Assumptions go in the reply,
  not on the customer's document.
- `search_price_book` matches on any word, best match first, instead of
  requiring every word. "toilet angle stop" now finds "Toilet Repair".
- The agent loop resumes a `pause_turn` from the server-side search.

---

## v1.19.2 — 2026-10-12

### AI chat bookings show on the job right away
- When the assistant booked a visit and made another change to the same
  document in the same step (set the job site, for one), the second change
  started from a copy taken before the booking and put the document back
  into the app without its visit. The Calendar tab then showed the Google
  event as "Other" instead of on the estimate until the next reload. The
  database had the visit the whole time. `handleGlobalAIAction` now updates
  `dataRef` the moment it writes, so each step sees the one before it.
- A full save of a document no longer drops a visit's `kind`, `builtBy` or
  `pending` (`upsertInvoice` in `src/db.js`). An Emergency visit kept its
  colour only until the next edit.

---

## v1.19.1 — 2026-10-07

### Unsent tab on the estimate list
- Estimates get the same **Unsent** tab, between Open and Closed, using the
  same rules as the invoice list (`unsentIdsFor`). An estimate whose converted
  invoice was sent does not show. The year filter still applies.

---

## v1.19.0 — 2026-10-07

### Unsent tab on the invoice list
- New **Unsent** tab between Outstanding and Paid: invoices never sent to the
  client. Same rules as the SQL Jake uses: no `sent` row in `invoice_events`,
  not paid or void, no payments, not converted from an estimate, and (for an
  estimate) its converted invoice was not sent.
- `loadAll` reads the ids of every sent document once, separately from the
  main load so a failure only empties this tab. Sending a document removes it
  from Unsent right away, no reload needed.

---

## v1.18.1 — 2026-10-07

### Fix: GE number label read "GE GE-..."
- The GE half tax line printed the label and the number's own prefix back to
  back. It now reads "Tax ID GE-187-330-7136-01" on the preview, customer link
  and PDF.

---

## v1.18.0 — 2026-10-07

### GE half tax per client
- New **GE half tax (0.5%)** switch on the client edit screen, for general
  contractors we sub for. Needs migration 059 (`clients.ge_half_tax`); until it
  runs, client saves still work and the switch just doesn't stick.
- Picking a GE client on a new invoice sets tax to 0.5%. Moving to a non-GE
  client puts 4.712% back. Turning the switch on or off while editing the
  client from inside an invoice applies to that invoice too.
- The invoice form shows a **GE half tax** toggle under Tax % when the client
  has it on (or the invoice is already at 0.5%), so one invoice can go back to
  4.712%.
- A 0.5% invoice prints the GE license number (GE-187-330-7136-01, labelled "Tax ID") on the
  in-app preview, the customer link (both layouts) and the PDF.
- AI-created documents for a GE client default to 0.5% too.
- No invoice column: an invoice is GE half tax exactly when its rate is 0.5
  (`src/geTax.js`).

---

## v1.17.2 — 2026-10-02

### Fix: job photos missing from the customer link on desktop
- `PublicViewerPage` has two layouts. The mobile one renders through `PDFPreview` and
  showed photos; the desktop one (900px and wider) builds its own sheet and had no photo
  section at all, so a customer opening their link on a computer never saw them.
- The desktop sheet now has a Job Photos section after Notes: Before and After side by
  side, everything else under Additional Photos in a two-column grid. Untyped photos are
  shown there rather than dropped.

---

## v1.17.1 — 2026-10-02

### Fix: opening an invoice blanked the whole app
- The Clear billing address button added in v1.17.0 read `bill`, a variable that only
  exists in `PDFPreview`, not in `InvoiceForm`. Opening any document whose client has
  at least one property threw a ReferenceError on render and React unmounted the app,
  leaving a white screen. `InvoiceForm` now resolves its own billing lines
  (`formBill`, via `resolveBillTo`). The build did not catch it because esbuild does not
  scope-check; an eslint `no-undef` pass over `src/App.jsx` now comes back clean.

---

## v1.17.0 — 2026-10-02

### Document numbers are issued by the database, not the browser (migration 060)
- **`mintDocId` now calls `allocate_doc_number()`** instead of incrementing a counter
  seeded from the snapshot loaded at app start. That counter was only ever right for
  a single tab, and the app is not the only writer: a second device, the Telegram
  manager bot, the AI receptionist and direct SQL all create documents. Whoever read
  it second issued a number the first had already taken.
- **The damage was to estimate/invoice pairing, not to ids.** `convertInvoice` reuses
  the estimate's number, so EST1040 becomes INV1040 — but only while INV1040 is free.
  Once an unrelated job holds it, conversion mints a fresh number and that pair is
  mismatched for good. EST1035 (took 1035, already held by INV1035) and EST1040
  (re-issued to another client the next day) are both exactly this. Neither can be
  repaired: INV1035, INV1036 and INV1040 have all been sent and opened.
- **The allocator takes a row lock on `settings.next_doc_num`**, so callers queue
  instead of each reading the same value, and it is clamped to one above the highest
  number in use — soft-deleted rows included — so a stale or hand-edited counter
  cannot re-issue a number already printed on something a customer has seen.
  `SECURITY DEFINER` with a pinned `search_path`, and `EXECUTE` revoked from `anon`,
  which Supabase grants by default and `REVOKE FROM PUBLIC` does not take back.
- **Falls back to the local counter if the call fails.** A plumber under a house with
  no signal still has to be able to write an invoice, and a rare collision beats a
  blocked job. The local ref is advanced past whatever the server issued.
- Still outstanding: `create_estimate_from_lead` mints by scanning `max(id)` rather
  than calling the allocator, so the AI receptionist remains an independent writer.

### Fix: a billing address that only restates the job site is no longer kept
- A client created with the complex **name** in `billing_address` ("Makani Kai") had
  it inherited onto a document by the autosave, and the PDF then split in two and
  printed "Billing Address: Makani Kai" — a building name, not somewhere a cheque can
  go. The lines differ as strings, so the old equality check for "same place typed
  twice" never caught it. `isJobSiteEcho()` now recognises both shapes.
- Applied at save, so one is never written onto a document again, **and** at render,
  so documents already carrying one stop printing the block without anyone having to
  go repair the data. A real billing address at a different street still splits.
- **New "Clear billing address" button** next to the Show billing address checkbox.
  The checkbox only ever hid the block while the value stayed on the document and in
  the client record, so a wrong billing address could not be removed from that screen
  at all — which is how EST1040 got fixed by hand in SQL five times, each one
  overwritten by the open form's next autosave.

### Fix: saving a document no longer drops internal notes (migration 059)
- `internal_notes` has been a column on `invoices` for a while but was never in
  `save_invoice_with_items`'s insert column list, so every caller that passed it lost
  the value with no error and no warning. Found while writing EST1040: the
  assumptions behind a ballpark quote went in, the RPC returned success, and the
  field came back null.
- An absent key preserves, an explicit empty string clears. The app's editor sends
  the whole document so it can still clear the field by saving an empty box; the
  manager bot patches a few fields at a time and must not wipe notes typed on the
  phone.

### Competency catalog wording
- A skill label no longer carries an owner's name. The apprentice sees this catalog
  in the app, and the hire-facing docs are written in company voice.

## v1.16.2 — 2026-10-02

### New documents default the assigned tech to whoever created them (migration 058)
- A new invoice or estimate opens with the Assigned Tech set to you instead of
  Unassigned. Documents made by the chat agent show it right away too.
- Lisa's leads and the PayPal down-payment invoice used to land Unassigned,
  because they bypass the app's save. A new database trigger fills a missing
  assigned tech from the document's owner on insert, so they now default to
  Jake. A plumber's own documents default to that plumber.
- The PayPal down-payment invoice carries the estimate's assigned tech.
- Existing jobs are untouched; one set to Unassigned on purpose stays that way.

## v1.16.1 — 2026-10-01

### Fix: editing a payment always showed Cash
- The payment edit modal now pre-selects the saved method. Payments written by the
  AI agent or outside writers can store the method in a different case (`"check"`),
  which matched none of the select's options, so it fell back to Cash and a save
  would have overwritten the real method. The match is now case-insensitive, and
  an unrecognised method shows as its own option instead of being replaced.

## v1.16.0 — 2026-09-30

### Estimates can be marked declined (migration 056)
- **"Customer declined" on the estimate long-press menu**, with a reason picker
  (too expensive, went with someone else, job cancelled, never heard back,
  doing it themselves, or skip). A declined estimate drops off the open list and
  shows a red "Declined" pill. The same menu item becomes "Put back in play" to
  undo it. Until now the only way to stop chasing an estimate was to type a
  phrase into the notes for the follow-up script to grep.
- **Declined does not count as closed-won.** The Close Rate and Closed figures
  on the estimates KPI strip now use won (approved or converted) rather than
  closed, so turning a job down can no longer raise the close rate.
- **Written through a narrow RPC, `set_estimate_declined`, not
  `save_invoice_with_items`.** That function enumerates and overwrites its
  columns on every save, which is how `owner_id` ends up restamped to whoever
  saved last. A dedicated RPC means an ordinary edit to a declined estimate
  cannot silently revive it. It refuses an invoice, a missing id, and an
  estimate already converted to an invoice.

### Estimates expire after 30 days
- **New `estimate_valid_days` setting, 30 by default.** Past that window an
  estimate shows an orange "Expired" pill instead of "Open", because the price
  is stale and the job wants redoing or repricing rather than another nudge.
- The daily follow-up briefing in the AI-OS repo reads the same setting, so the
  app and the morning list can never disagree about what has gone cold.

## v1.15.2 — 2026-09-30

### Database: invoice reminders (migration 055)
- **New `invoice_reminders` table** for the automated overdue-invoice
  reminders, which run as a daily script in the AI-OS repo rather than in the
  app. One row per invoice per tier (1, 7, 14, 30 days past due); a tier can
  only be recorded as sent once, so a double run cannot double-text anyone.
- **New `invoice_followup_live` setting**, `false` by default. Until it is
  flipped, the script sends Jake a Telegram preview of every message and
  nothing reaches a customer.
- No app code changed. Docs note that the script mirrors `calcTotals` and
  `calcLateFee`, so the two must stay in step.

## v1.15.1 — 2026-09-30

### Chat agent: screenshots
- **A screenshot stays readable for the next few messages.** Before, the chat
  saw an image only on the message it came with, so answering its follow-up
  question ("which address?", "yes, book it") left it working from memory of
  the picture. Up to 4 recent images now ride along for 6 messages.
- **Screenshot playbook in the prompt.** Reads name, phone, address, the work
  and the agreed time (latest time both sides agreed to, not one only
  proposed); looks the person up by phone first, then name. A screenshot with
  instructions is acted on directly. A screenshot on its own gets a one-line
  summary and proposed actions to confirm with a yes. Cut-off or unreadable
  details are called out instead of guessed.

---

## v1.15.0 — 2026-09-30

### Chat agent: job sites and scheduling onto the job
- **Add a job site from chat.** "Add 742 Kapahulu Ave to Karen as the
  Kapahulu rental" saves a property on the client, same format as Add
  Property in the app. Refuses to add the same street twice.
- **New documents get a job site.** Estimates and invoices created from chat
  used to have no job address or client link, so they printed without one and
  a booking on them had no calendar location. They now take the named job site
  (by name, nickname or street), or the client's first one, like the form. If
  a name matches two properties it asks which.
- **Move a document to another job site** from chat.
- **Booking attaches to the job.** Scheduling used to drop a bare Google event
  that no estimate or invoice knew about, so it never showed on the job and
  could not be moved from the app. With a document it now adds a visit to that
  job, exactly like the Schedule button: shows in the app's schedule, uses the
  job site as the location, several visits per job allowed. An appointment Lisa
  booked is kept, not overwritten. If Google Calendar is not reachable the
  visit is still saved and syncs later, and the chat says so instead of
  calling it booked.

---

## v1.14.0 — 2026-09-30

### The app-wide AI chat is now a real agent
The chat behind the header's AI button now works the way the Telegram agent
does: it calls tools, sees what came back, and keeps going until the job is
done. Before, it was one model call that had to type its "action" as JSON in
its reply, looking at a pasted snapshot of 20 invoices; it could not look
anything up, never learned whether an action worked, and could not chain
steps.

- **Looks things up before answering.** Search documents, read any document in
  full, find a client (name, phone or email) with their open balance, search
  the price book, read the schedule, and add up invoiced / collected / unpaid
  for any date range. A live read-only database query covers the rest, e.g. a
  lead the receptionist filed since the app loaded.
- **Multi-step requests in one message.** "New client Mike Tanaka, 808-555-1234,
  estimate for a water heater swap, book him Thursday 9am" runs find, create
  client, price-book check, create estimate and schedule in a row.
- **Honest results.** A failed save now reaches the model as an error (the
  handler used to log and carry on), so it cannot report success on a write
  that did not land. A document open in the editor is refused rather than
  written and then overwritten by the form.
- **Remembers what it did.** Each reply stores a one-line trace of its writes
  (EST1043, $402.12), replayed on later messages.
- **New:** edit or remove a line item by number, change status / notes /
  discount / due date, record a payment, delete one document (with a confirm
  dialog). Sending an email still stops at the Confirm Send card.
- **Model:** `claude-sonnet-5-5` at medium effort, with server-side fallback so a
  false-positive safety decline is retried on another model instead of
  returning nothing. The per-invoice chat is unchanged (Haiku).
- Shows what it is doing while it works ("Looking up Karen...").
- Replies keep their line breaks.
- Dates in the agent use Hawaii time, not UTC.

Files: `src/aiAgent.js` (new), `api/_lib/agent-tools.js` (new), `api/ai.js`,
`src/App.jsx`, `src/supabase.js`. No migration.

---

## v1.13.0 — 2026-09-29

### Apprentice competency tracker
The revenue scorecard shipped in v1.12.0 measures things an apprentice does
not control: billed, avg ticket, close rate. Scoring a learner at zero against
the owner is the wrong instrument, so an apprentice now gets a different board
entirely.

- **`profiles.tier`** (migration 054) — `apprentice` | `technician` | `admin`.
  Deliberately separate from `profiles.role`, which drives `is_admin()` and
  every RLS policy in the database; overloading `role` with a pay band would
  quietly change authorization. Tier is presentation and pay band only.
- **`tech_competencies`** — one row per (tech, skill), level 0 to 4. Admin-only
  writes: a tech grading themselves would make the graduation gate meaningless.
  A tech can read their own record.
- **`src/competencies.js`** — the catalog: 60 skills across 12 domains (safety,
  truck and materials, copper, PEX, DWV, fixtures, water heaters, gas, sewer,
  code and permits, customer, paperwork). It is code rather than a table so it
  is versioned and reviewable. Skill `key` strings are permanent; renaming one
  silently resets that skill for everyone who had it signed off.
- **Graduation gate** — 21 of the 60 are gate skills that must reach Solo
  before anyone runs their own van, plus 80% of the whole catalog at Supervised
  or better. Both bars must clear. Reports shows what is still open.
- **Apprentice Progress card** in Reports, above the revenue scorecard, with a
  per-domain breakdown and a tap-through editor. Levels save optimistically and
  roll back on failure — tapping through sixty skills against a round trip each
  would be unusable on a phone.
- **Tier selector** in Settings → Users. Flipping someone from Apprentice to
  Service Tech is the graduation, and it is the moment they move onto the
  revenue scorecard and commission.
- Apprentices are filtered out of the revenue scorecard so they no longer drag
  the team average they cannot yet contribute to.

Colors stay keyed to a tech's stable roster position, so adding an apprentice
above someone in the list does not repaint them.

**Safe to deploy before migration 054 runs.** `getMyProfile` and `listAllUsers`
ask for `tier` and fall back to the pre-054 column set if the database does not
have it yet. Without that fallback PostgREST 400s on the unknown column, the
profile resolves to null and the admin loses admin in the UI — push is deploy on
this project, so the app must not be hostage to migration ordering for a purely
additive column. Until 054 runs, the tier selector and the apprentice card are
simply inert.

---

## v1.12.0 — 2026-09-29

### Per-tech KPI scorecard (Reports tab)
First piece of the 2026 scale plan — the tech scorecard the apprentice hire
depends on.

- **New `invoices.assigned_tech_id`** (migration 053) — who actually *ran* the
  job. This is a new column rather than a reuse of `owner_id` on purpose:
  `owner_id` records who created the row, and `save_invoice_with_items`
  restamps it to whoever saved last, so an admin editing a plumber's invoice
  silently takes ownership. Paying a bonus off `owner_id` would credit the
  wrong person. Backfilled from `owner_id`, so all existing history is intact.
- **Tech Scorecard card in Reports** — per tech: billed, collected, avg ticket,
  paid rate, estimate close rate, jobs count. MTD / YTD toggle. An "Unassigned"
  row surfaces jobs with no tech set so they cannot quietly vanish from the
  board.
- **Relative score (100 = team average)** — weights are billed 40%, avg ticket
  20%, jobs 20%, paid rate 20%, defined in one place (`SCORE_WEIGHTS` in
  `src/App.jsx`). Deliberately relative rather than against fixed dollar
  targets, which go stale the first time pricing moves. Shows `—` until two
  techs have jobs, because a team average of one is not a comparison.
- **Assigned Tech picker on the job form** — admin-only, appears once there is
  more than one profile. A plumber cannot reassign their own jobs.
- **`invoices_select` RLS widened** to `assigned_tech_id = auth.uid()` so a
  tech can see the jobs assigned to them and their own scorecard. SELECT only;
  write access for an assigned tech is a separate decision and was not granted.
- Scorecard reads the unfiltered invoice set, not the View-as-filtered one —
  narrowing to a single user would collapse the board to one row and make
  every comparison meaningless.

Two measures (billed and collected) share one dollar axis; series color keys to
the tech's stable roster position, not their rank, so climbing the board does
not repaint anyone.

---

## v1.11.2 — 2026-09-14

### Changes
- **The receptionist's Apps Script is now mirrored in `apps-script/`.** It ran in a Google Apps Script web app in Jake's Google account and existed nowhere else — lose the account and Lisa's calendar booking could not be rebuilt. The folder holds `Code.gs`, the `appsscript.json` manifest and a README covering where the live project is, the deploy steps (an edit does nothing until the existing deployment is redeployed as a new version), and how to test with `select push_invoice_to_calendar('EST0807');` instead of placing a real call. Credentials are placeholders because this repo is public; the README names where each real value lives. It is a mirror, not the source of truth — change one side and change the other.

---

## v1.11.1 — 2026-09-14

### Changes
- **The app colours Lisa's bookings itself, so the Apps Script needs no edit.** v1.11.0 sent a `colorId` in the webhook payload, which meant the Apps Script behind `settings.gcal_webhook_url` had to be changed to use it — a web app that exists only in Jake's Google account, with a redeploy step, for one line. The calendar reconciliation now compares each linked event's colour against its visit's kind and patches it when they differ. One write per event, once, rather than on every sweep. The `colorId` in the webhook payload stays: harmless, and it saves the repair trip if the Apps Script is ever updated.

---

## v1.11.0 — 2026-09-14

### Changes
- **One calendar event format, used by every writer.** Five places created Google Calendar events and each built its own body, so an appointment read differently depending on whether the schedule modal, the sync sweep, the AI assistant, the follow-up modal or Lisa's server-side push had made it. `buildCalendarEvent()` in `src/App.jsx` is now the only builder on the app side, and migration `052` rewrites `push_invoice_to_calendar()` to match it field for field.
- **New event title: `Work · Client · Document`.** Was `Client - ID - label`. The work leads because that is what a week has to be read for — spotting every water heater at a glance is what makes one parts run instead of three. The work description falls back from the visit label, to the first line item's name, to "Plumbing", so a title is never just a name and a number. Long item names are cut at their spec dash and capped at 30 characters.
- **The job site is no longer truncated.** The Location field got `job_address.line1` alone, dropping the unit, city and zip — right street number, potentially the wrong block when tapped for directions. It now carries line1, line2 and line3.
- **Line items in the event body.** A `SCOPE` block lists up to six line-item names, then `…and N more`. Names only: the per-item description is the customer-facing scope of work and far too long for a calendar entry.
- **Estimates pushed from the server are no longer all labelled "Estimate".** `push_invoice_to_calendar()` hardcoded the word regardless of `invoices.type`, so invoices read as estimates. It reads the document now.
- **Job / Estimate / Emergency per visit.** A picker at the top of each visit in the Schedule Job modal, stored as `visits[].kind`. Defaults from the document type, so nothing needs backfilling and `visits` being jsonb means no schema change. Emergency had no representation anywhere before this.
- **Colour coding, matched between the app and Google.** Job is Peacock, Estimate Tangerine, Emergency Tomato, Follow-up Banana, everything else Graphite. The app's hex values are the colours Google actually draws for those palette ids, so the key means one thing in both places.
- **A key on the Calendar tab, and tapping a chip filters that kind** out of every view including the month dots. The choice persists.
- **New Agenda view.** A rolling list of everything scheduled from today forward, in date order, with no grid above it — the first job is the first thing on screen. Days with nothing on them are skipped.
- **Swipe left and right to change period**, on every view but the agenda. A swipe has to be decisive and mostly horizontal so a flick down the hour grid does not jump the week.
- **Pinch to resize the grid.** Scales the hour rows in the time views and the cell height in the month view, between 0.6x and 2.2x. Persists.
- **Month cells start shorter** (36px, was 46) so the day list below them clears the fold on a phone.
- **Editing a job now reaches its calendar event.** A reschedule patched times and title only, so changing the notes or the line items never showed up on the calendar. Events this app created are stamped `builtBy`, and only those get their text patched — a booking from Lisa still keeps the caller's own words, which was the reason for the blanket rule.

### Migration
- `052_calendar_event_format.sql` — rewrites `push_invoice_to_calendar()` to match the app. Also sends a `colorId`; the Apps Script behind `settings.gcal_webhook_url` needs `if (p.colorId) event.setColor(p.colorId);` for that half to take effect, and ignores the field harmlessly until then.

---

## v1.10.4 — 2026-09-11

### Changes
- **Hard rule 13 is now enforced by CI.** `.github/workflows/release-check.yml` fails any push to `main` that changes `src/`, `api/` or `supabase/migrations/` without bumping `src/version.js`, and any version with no matching `CHANGELOG.md` section. It deliberately does not block the deploy — Vercel builds the same push regardless, so a red check is a note to go back, never a reason the business is down. `src/App.jsx.bak` is exempt so rule 11's standalone backup push stays clean.
- **The 2026-09-02 to 2026-09-07 gap is recorded** as an unversioned changelog section, reconstructed from commit history. Fifteen commits shipped there with no version bump, so the app reported 1.10.1 while the server-side OAuth rewrite, migrations 045–051 and the SMS compliance work all went live. Those releases are not renumbered — rewriting version numbers that already shipped to a phone would be worse than recording the gap honestly.
- **CLAUDE.md brought current**: schema through migration 051, the `google_credentials` table, migrations 045–051 in the list, the next migration number, and `api/gcal.js` and `api/_lib/gcal.js` in the source layout.

---

## v1.10.3 — 2026-09-11

### Bug Fixes
- **A document could open showing a different document's contents.** EST1022 opened with INV1021's client and line items while the header still read EST1022. The app keeps a per-document draft in the browser so a reload doesn't lose unsaved edits, but the draft's key is built from the invoice being opened while its contents come from form state — and those two are a render apart during a document switch. A draft could therefore be filed under the wrong document's key, and was then restored into it on every open, surviving reloads. Drafts now carry their own id and are only restored into the document they came from; a mismatched one is deleted rather than left to resurface. The same check applies on write, so one can't be misfiled in the first place.
  - The stored data was never affected — EST1022's own client and items were intact throughout. The v1.10.2 guard is what kept it that way, since backing out of the form runs the auto-save flush.
  - The iOS backgrounding flush now reads its key from a ref. Its listener is registered once at mount, so it had been writing under whatever document was open at the time.

---

## v1.10.2 — 2026-09-11

### Bug Fixes
- **A form showing the wrong document can no longer overwrite the right one.** All three save paths — the auto-save flush, Done, and the partial save — now refuse to write when the form's own `id` differs from the row being targeted. Previously only the id *prefix* was checked against the document type, which catches an invoice's contents landing on an `EST` row but is blind to two documents of the same type. This matters more than it sounds: backing out of the form runs the auto-save flush on unmount, so a document that merely *displayed* wrong became a corrupted row just by being closed.

### Note
This is a containment fix, not the root cause. It stops the wrong contents being written; it does not yet explain why the form shows a stale document in the first place. That investigation is ongoing.

---

## Unversioned — 2026-09-02 to 2026-09-07

**Fifteen commits shipped here without a version bump or a changelog entry.**
The app reported `1.10.1` throughout, so anything that went wrong in this window
cannot be traced to a release. Reconstructed from commit history on 2026-09-11
and left unversioned deliberately — renumbering releases that already shipped to
a phone would be worse than recording the gap honestly. A CI check now fails any
push that changes app code without bumping the version, so this cannot recur.

### 2026-09-02 — Google Calendar moved to server-side OAuth
- Google Calendar now holds a **server-side refresh token** in `google_credentials` rather than a browser access token, ending the disconnect-every-hour behaviour that v1.5.0 could only soften. `src/googleCalendar.js` became a thin client for `/api/gcal` and holds no Google credential of its own. Migration 045.
- The OAuth callback was folded into `api/gcal.js` instead of getting its own route — the project is at the Hobby plan's 12 Node function cap, and a thirteenth makes every deploy fail at `Deploying outputs...` with no error line in the log.
- Google client credentials are read from the env vars Vercel already had.
- **Both calendar writers now target the same calendar.** The app's write target (`google_credentials.calendar_id`) must equal the one the receptionist's Apps Script uses — the shared Work calendar. While they disagreed everything appeared to work, but reconciliation compared unrelated calendars and never saw a booking Lisa made. Migration 046.
- **The calendar callback was losing every event id it was handed.** `set_invoice_gcal_event()` wrote `gcal_event_id` directly, and the `invoices_sync_first_visit` trigger rewrites that column from `visits` on every update — so the write was undone inside the same statement, with no error. It now writes into the visit the trigger derives from. Migration 047.
- **`save_invoice_with_items` was stamping `gcal_date` as UTC.** `gcal_date` is local wall-clock text with no offset and the database runs UTC, so a `::timestamptz` cast restamped a 6pm job as 6pm UTC — 8am Hawaii. It hid well: three of the four consumers cancelled the error out. Migration 048.
- **Lead timestamps were stamped in the server's UTC, not Hawaii time.** For the ten hours between 2pm and midnight local — exactly when an after-hours receptionist matters — the server is already on tomorrow's date. A 10:07pm Sep 2 call was logged "Sep 03, 08:07 AM" and its estimate dated a day ahead. Migration 049, with 050 correcting the ten lead rows already written.
- A call record with the full transcript is now emailed after every receptionist call, with the summary at the top.

### 2026-09-05 — SMS compliance
- The first SMS a customer receives discloses STOP and HELP.
- Outbound SMS uses the business's legal name rather than the name Lisa speaks on the phone.

### 2026-09-07 — Inbound texts
- Inbound customer texts are surfaced in the app, and photos customers send are kept rather than discarded. Migration 051.
- Caption-less photos were being dropped by the route as well as the RPC; both now keep them.

---

## v1.10.1 — 2026-08-27

### Bug Fixes
- **Connecting Google Calendar after scheduling created every event twice** — introduced in v1.10.0. Connecting flips `gcalAuthed`, which fires both reconciliation callers at once: the startup sweep and the Calendar tab's own fetch. Both read the same visit with no event id, and both created before either had saved a result. Three guards, because one alone wasn't enough: only one reconciliation runs at a time, invoices are read from a ref rather than a stale closure, and each visit's key is claimed *before* the create is awaited so the loser of a race skips instead of duplicating. A failed push releases its claim so a later sweep can retry.

---

## v1.10.0 — 2026-08-27

### New Features
- **Calendar changes now flow both ways.** Move a job in Google Calendar and the app picks it up; move it in the app and Google updates immediately, as before. Reconciliation runs whenever the Calendar tab fetches events — no extra API call, it uses the events already in hand — and once on app load across a wider window (30 days back, 90 forward) so a job moved three weeks out isn't missed just because you were looking at this week.
  - **A change made while Google was disconnected is never overwritten.** Those visits are marked pending, and the sweep pushes them to Google rather than reading Google's older time back over them. Local intent wins; Google wins everywhere else.
  - **A visit that never reached Google is now created automatically** instead of needing you to open Edit and save. Nothing server-side would ever do it: `push_invoice_to_calendar()` is create-only and skips any invoice that already has an event id, so a second visit would have stayed missing indefinitely.
  - A visit whose Google event has been deleted is deliberately left alone — absence from a range query isn't proof of deletion, and both guesses (recreate, or unschedule) would be wrong. A later edit self-heals it.

### Changes
- The event body is now built in one place, `buildCalendarEvent()`, shared by the schedule modal and the reconciliation. Two copies would have meant the calendar looking different depending on which one happened to write last.

### Known limitation
This is not live sync. Nothing pushes from Google to the app, so a job moved in Google won't reach anything server-side — Lisa's alert emails, the webhook — until the app has been opened. Making it live needs a Google push channel and a server endpoint to receive it.

---

## v1.9.3 — 2026-08-27

### Changes
- **Appointments booked in the app now look identical to ones Lisa books** — same title (`Client - EST1004`), the job address as the event location, and contact details plus internal notes in the body. The app previously used a different template entirely: `Client – Job Title`, the line-item text, and no location at all, which is why the two never matched. `eventFor()` now mirrors `push_invoice_to_calendar()`. Instant confirmation is unchanged — this is all still done directly from the app.
- **A visit that never reached Google Calendar now says so** on the invoice's schedule card, with what to do about it. This happens when a visit is added while Google is disconnected, and nothing fixes it on its own: the server-side function is create-only and skips any invoice that already has an event id, so it will never repair a missed visit. Opening Edit and saving adds it.

---

## v1.9.2 — 2026-08-27

### Bug Fixes
- **Rescheduling a job Lisa booked destroyed its calendar event** — changing the date in the app didn't move the Google Calendar event, it deleted it and created a new one. Events booked by the AI receptionist come from the Apps Script webhook with a proper title, the caller's own notes in the description and the job address as the location; recreating them threw all of that away and replaced it with the app's bare template, which is why the title changed and the details vanished. The app now sends a partial update that moves the times and leaves everything else alone.
  - The title is only rewritten if you actually edited the visit's label.
  - The description is never overwritten on an existing event — on a receptionist booking it holds the caller's own words, which are worth more than the line-item text the app would put there.
  - If the event has since been deleted in Google, or lives on a calendar the app can't reach, it falls back to creating a replacement rather than losing the booking silently. Both failure paths now log instead of being swallowed.

---

## v1.9.1 — 2026-08-27

### Bug Fixes
- **The schedule card went blank after saving visits** — introduced in v1.9.0. The card read `form.gcalDate`, but the modal only sends `visits` now; the database trigger fills `gcal_date` in from those, so the form didn't learn about it until a reload and the job looked unscheduled. The card is built from `visits` directly, and the modal also mirrors the earliest visit locally using the same rule the trigger uses, so the two agree straight away.

### New Features
- **Every visit is listed on the invoice**, numbered, with its label underneath — so you can see how many trips a job takes with the invoice open, without going to the calendar.
- **Tap a visit to jump to that day on the calendar.** It opens the Calendar tab focused on that date with the day selected.
- **Visit labels can run to several lines.** The first line becomes the Google Calendar event title (Google strips newlines from a title) and the whole label goes into the event description, where it stays readable. Calendar blocks show the first line.

---

## v1.9.0 — 2026-08-27

### New Features
- **A job can be scheduled across several visits** — for work that takes more than one trip. Schedule Job is now a list: add as many visits as the job needs, each with its own date, time, duration and label ("Rough-in", "Fixtures", "Final"). Each visit becomes its own Google Calendar event titled with its label, and each appears separately on the calendar. Removing a visit removes its Google event. Requires migration 044.
  - Adding a visit defaults to 9am the day after the last one, which is usually what a multi-day job wants.
  - Saving only touches Google for visits that actually changed, so re-saving doesn't churn the calendar or reissue event ids for appointments nobody edited.
  - Existing scheduled jobs are backfilled as one-visit jobs, so nothing looks unscheduled after the migration.
  - `visits` is the source of truth; `gcal_date`, `gcal_event_id` and `gcal_duration_minutes` are now *derived* from the earliest visit by a trigger. They stay because `push_invoice_to_calendar()`, the webhook trigger and `create_estimate_from_lead` all read `gcal_date` — every existing reader keeps working and sees the first appointment.

### Bug Fixes
- **Duplicating an invoice cloned its Google Calendar event** — the copy carried the original's `gcal_event_id`, so two documents pointed at the same appointment and unscheduling either one deleted the other's event. This existed before visits and would have got worse with them. A duplicate now starts unscheduled, as does a converted document.

---

## v1.8.0 — 2026-08-27

### New Features
- **Tap a calendar event to open its document** — works on the blocks in the Day/3 Day/Week grid, on follow-up reminders in the all-day strip, and on the rows in the agenda list underneath. Scheduled jobs open their invoice or estimate; follow-up reminders open the document they belong to. Google Calendar events that aren't tied to a document stay unclickable, as there's nothing to open.
  - The agenda rows now show the document number (`INV1004`), so it's clear at a glance which entries lead somewhere.
  - Opening from the calendar deliberately leaves the tab alone, so backing out of the document returns you to the calendar rather than dropping you on the Invoices list.
  - A document that has since been deleted says so instead of opening a blank form.

---

## v1.7.2 — 2026-08-27

### Bug Fixes
- **The calendar grid now covers the full 24 hours** — it was cropping to roughly 7am–7pm. The window was sized to fit whatever was already booked, with a 7am–7pm floor, which meant any hour with nothing in it was simply not drawn: you could not scroll to 5am to look at it, because 5am did not exist on the grid. Emergency call-outs don't keep office hours. It runs midnight to midnight now.
- The grid still opens scrolled to the working day rather than to midnight, and if something is booked earlier than that it opens there instead so it isn't off-screen.

---

## v1.7.1 — 2026-08-27

### Bug Fixes
- **Scroll down, then unable to scroll back up** — in the calendar and in modals. Pull-to-refresh listens on `document` and called `preventDefault()` on any downward drag, which cancels the scroll the finger was about to perform rather than merely suppressing the browser's own gesture. Its only guard was that the *page* sat at scroll-top — but on a screen whose content fits, such as the calendar, `window.scrollY` is permanently 0, so the guard was always satisfied. Scrolling a nested area down and dragging back up read as a pull-to-refresh every time. It now stands down when the touch begins inside a modal or anything with its own scrollbar. This was not a calendar bug; it affected every modal with a scrollable sheet.
- **Edge-swipe-back could fire from inside a modal**, navigating the app backwards while a sheet was open.
- A flick that reaches the end of the calendar grid no longer continues into the page behind it.

---

## v1.7.0 — 2026-08-27

### New Features
- **One shared price book** — every plumber now reads the admin's saved items, and only the owner of an item can change or delete it. Previously `saved_items` was scoped per user and the price book was seeded to Jake's uuid alone, so a journeyman signing in got an empty Saved Items tab and an empty Price Book picker, and would have typed prices by hand. Requires migration 043.
  - The AI receptionist already worked this way: `create_estimate_from_lead` hardcodes the admin's uuid and prices every lead from his book whoever is on shift. This makes the app agree with what the business already does.
  - Plumbers can still save their own personal items. Those carry their own `owner_id` and stay private.
  - Reads widen, writes do not. The migration adds a SELECT policy alongside the existing ones rather than replacing anything — migration 017 set up the current policies and its file is not in the repo, so nothing here drops a policy it cannot see.

### Bug Fixes
- **The Saved Items tab offered a delete button on items you cannot delete** — every row had a ×, with no ownership check. With a shared book that would have let a journeyman try to delete the price book, failing silently against RLS. The button now appears only on your own items, and shared ones are labelled as such.
- **The AI "save item" action could try to edit somebody else's item** — it matched purely on name, so a shared admin item with the same name would have been updated, which the owner-scoped write policy rejects. It now only ever updates an item you own.
- **View-as showed an empty price book** — the filter narrowed saved items to the viewed user alone, which no longer reflects what that plumber actually sees. It now shows their own items plus the shared book.

---

## v1.6.1 — 2026-08-27

### Bug Fixes
- **A scheduled job's duration is now saved** — `ScheduleJobModal` asked how long a job would take, used it to build the Google Calendar event, then discarded it. `invoices` had `gcal_date` and `gcal_event_id` and nowhere to record a length, so the only copy lived inside Google. Any job booked while disconnected — including during the hour-long token gap fixed in v1.5.0 — had no duration recorded anywhere. Requires migration 042.
- **The app and the AI receptionist no longer disagree about job length** — the modal defaulted to 2 hours while the receptionist's `gcal_default_minutes` was 90, so the same unrecorded job was drawn at two different lengths depending on who booked it. Both now read the same setting. Duration options are in minutes rather than whole hours, since 90 could not be expressed before.

### Changes
- The calendar picks a job's length in this order: what was saved on the invoice, then the length of its Google event, then `settings.gcal_default_minutes`. Jobs booked before this migration have no stored value and fall back, exactly as they did.

---

## v1.6.0 — 2026-08-27

### New Features
- **Calendar time-slot views: Day, 3 Day, Week, Month** — a Google-style grid with hour rows down the side and one column per day. Events are drawn as blocks positioned and sized by their real start and end rather than listed as text. The chosen view is remembered between sessions, there's a Today button, and the arrows step by the length of the view rather than always by a month.
  - Overlapping events sit side by side, and the split is worked out per cluster of overlapping events — a lone 4pm job stays full width even if two others collide at 9am.
  - A red line marks the current time, on today's column only.
  - Follow-up reminders and Google all-day events get their own strip above the grid instead of being forced to a time.
  - The grid opens scrolled to the working day, and the visible hours stretch to fit anything scheduled early or late.
  - Google events are now fetched for the range on screen rather than always a whole month.

### Bug Fixes
- **A scheduled job appeared twice** — once from the invoice and again from the Google Calendar event it created. As dots on a month grid that was invisible; as blocks it would have drawn two bars on top of each other. The two are now matched on `gcalEventId` and merged, keeping the invoice's label and taking the real start and end from the Google copy.
- **Google event times are read in Hawaii time** rather than the device's timezone, so an event can't land on the wrong day or hour when the phone is travelling.

### Known limitation
A job that never synced to Google has no stored duration — `ScheduleJobModal` asks for one but only uses it to build the Google event, then discards it. Those blocks are drawn as 2 hours, matching that modal's own default. Jobs that did sync show their true length. Storing the duration on the invoice would need a new column.

---

## v1.5.1 — 2026-08-27

### Changes
- **Calendar moved into the bottom bar, Expenses moved into More** — the bottom row is now Invoices · Estimates · Calendar · Clients. Expenses keeps everything it had, including the floating **+** to add a receipt; it is now reached through More rather than the bottom bar.

---

## v1.5.0 — 2026-08-27

### Bug Fixes
- **Google Calendar stopped logging itself out** — the connection dropped after about an hour, or whenever the app was closed and reopened, and had to be reconnected by hand. Google's implicit OAuth flow returns an access token that expires in one hour and no refresh token, and `gcalAuthed` was initialised straight from that stored token, so an expired one put the Connect button back. Consent is remembered by Google, so the app now asks for a fresh token silently on startup — no prompt, no popup, nothing on screen. If there is no Google session it falls back to the Connect button exactly as before.
- **The Connect button could do nothing, forever** — Google's sign-in script was loaded with an `onload` handler and no `onerror`, so a blocked or failed script left the promise pending with no error anywhere and the button simply did not respond.
- **Sign-in popup was blocked on iOS** — `requestToken` awaited the script load before calling `requestAccessToken`, which breaks the user-gesture chain that Safari requires to allow a popup. When the client is already warm the request now goes straight through with nothing awaited in front of it.
- **A rejected token had no way back** — a revoked or clock-skewed token surfaced as a bare "Invalid Credentials" until the browser's storage was cleared. A 401 from Google now clears the stored token and retries once through the silent refresh.
- Sign-in failures now report something useful (cancelled, unreachable, unavailable) instead of a raw error object.

---

## v1.4.4 — 2026-08-27

### Changes
- **Split the two handoff docs so nothing is documented twice, and added hard rule 14 to keep them current.** `CLAUDE.md` now owns the schema, migrations, numbering, invariants and sharp edges; `HANDOFF.md` owns architecture patterns, the writers-outside-the-app table, and service/native setup. Neither repeats the other.
- **Corrected HANDOFF.md, which was worse off than CLAUDE.md.** Its schema section still described the single-tenant database from before migration 017 — no `owner_id`, no `profiles`, no `job_photos` or `client_versions` — so it has been replaced with a pointer plus the material that lives nowhere else (optimistic locking, the unique indexes, the Realtime publication, and why a migration file is not proof of what is live). Also fixed: the claim that AI runs on OpenAI, `OPENAI_API_KEY` in the env list, and App.jsx at 7,500 lines.
- **Replaced two sections that were guaranteed to rot** — the App.jsx line-number table (every entry stale after ~2,800 lines of growth) is now a grep recipe and a component list, and the roadmap's "pending setup" list no longer asserts things the repo cannot verify.
- **Hard rule 14**: a change to the schema, a migration, numbering, an invariant, an endpoint or an AI model id is not finished until the doc is updated in the same commit. This is the rule that was missing — `version.js` and `CHANGELOG.md` never drifted because rule 13 forces them.

---

## v1.4.3 — 2026-08-26

### Changes
- **CLAUDE.md brought current** — it had drifted to roughly migration 018 while the repo moved to 041. Corrected: App.jsx size (8,500 → 10,300 lines), the AI providers (it claimed OpenAI/gpt-4o-mini; every AI call is Anthropic, with the four model ids now listed per endpoint), the full source and API layout, the schema through 041, the migration history including that 017's file is missing from the repo, the connector and env-var list, and the UI specs. Adds sections on shared document numbering, the AI receptionist, and the fact that the app is not the only writer to `invoices`. The commit list was replaced with a short summary of the current state, since a hardcoded list goes stale the moment it is written. Hard rules and the queued bugs list were left untouched. No app changes.

---

## v1.4.2 — 2026-08-26

### Bug Fixes
- **Line item editor snapped back to the top, putting Done out of reach** — with a long description the edit sheet jumped to the top every time you tried to scroll down, so the Done button could not be reached and changes could not be saved. The description's auto-grow ran as an inline `ref={el => ...}` callback, which React re-invokes on *every* render because the arrow function is a new identity each time. Each pass set the height to `auto` before measuring, momentarily collapsing a tall textarea to a single row — the sheet's scrollable height collapsed with it and the browser clamped `scrollTop` to the new maximum. Restoring the height did not restore the scroll position. The resize now runs in a layout effect keyed on the description text, with the sheet's scroll position captured and restored around the measurement. The duplicate per-keystroke resizing in `onChange` and `onInput` is gone; one place owns it.

---

## v1.4.1 — 2026-08-26

### Changes
- **Handoff doc: queued bugs list rewritten against the code** — six of the eight listed bugs were already fixed and were sending agents to chase work that no longer existed (secondary email, job site nickname on the PDF and on screen, the property selector gate, client and per-property notes, and the version history UI — all verified present in the source). Two remain genuinely open: the saved-items sharing model, which is a product decision rather than a defect, and the iPhone text-selection drag, which needs reproducing on a device before anyone writes code. Also records the states that must not be "fixed" (EST0767's deliberate mismatch, legacy documents having no paired numbers) and the one blind spot the id/type guards cannot cover. No app changes.

---

## v1.4.0 — 2026-08-26

### New Features
- **Estimates and invoices now share one number** — a converted estimate keeps its number instead of taking a new one, so EST1000 becomes INV1000. Both types draw from a single sequence, which is what makes the pairing collision-proof: a number is handed out once, to a job, so the invoice side can never land on one the estimate side already issued. Requires migration 040 (see below).
  - **Invoice numbers are no longer contiguous.** Three estimates then an invoice gives EST1000, EST1001, EST1002, INV1003. Gaps are normal for GET filing; this was an explicit trade-off for a rule with no exceptions.
  - **Documents below 1000 are unaffected.** The old scheme ran two independent sequences, so INV0767 and EST0767 are both real, unrelated documents. Reusing a legacy number would collide with something already sent to a customer, so conversion checks whether the paired id is free and falls back to a fresh number when it isn't. Those pairs stay linked by the cross-link button, which never depended on matching numbers.
  - The starting line is computed from the data (`greatest(1000, highest number in use + 1)`) rather than hardcoded, so a document neither old counter knew about still can't cause a number to be reissued.
  - The online down-payment conversion in `/api/paypal-capture-order` follows the same rule.

### Bug Fixes
- **Converting an already-converted estimate is now blocked** — it would have minted a second invoice for the same job, and under shared numbering asked for a number already taken. It now opens the existing invoice instead.
- **AI bulk-create could crash on a failed write** — the rollback path in `handleGlobalAIAction` still referenced the old per-type counter, which no longer exists. It builds cleanly and throws only when a database write fails, so it would have surfaced as a mystery error during a bulk create.

### Changes
- **Migration 040** — seeds the shared counter and adds `bump_doc_num()`, an advance-only helper called after each new document is saved. Deliberately a separate function rather than an edit to `save_invoice_with_items`: that function has been redefined by seven migrations and may carry changes made directly in the SQL editor, so rewriting it wholesale to add four lines risks silently reverting one. Must be applied by hand in the Supabase SQL editor.
- `next_num` and `next_estimate_num` are retired but left in place as the record of where the old sequences stopped. Nothing mints from them.

---

## v1.3.5 — 2026-08-26

### Bug Fixes
- **An in-flight save could drag a new document onto the previous one's row** — auto-save is async, and its completion block writes `autoSavedId` and the optimistic-lock token. A save started just before you tapped **+** resolved *after* the form had already reset, re-pointing the fresh document at the id of the one you just left and handing it a stale lock token. That is the v1.3.2 fix defeated by timing alone. The form now carries an epoch that bumps whenever it switches documents; a save that resolves against a stale epoch still counts as saved, but its bookkeeping is discarded.
- **The last edits before tapping + were silently dropped** — auto-save debounces for 800ms and the reset cleared the pending timer, so anything typed in that window never reached the database. The outgoing document is now flushed before the form is wiped.
- **An abandoned new-document draft could restore into the wrong kind of document** — every unsaved new document shared the draft key `new`, so a half-written invoice would reappear inside the next new estimate. The draft key is now scoped by type. This is the same state-bleed that produced EST0767, and notably one the id/type guards cannot catch: the minted id matches the wrong type it was handed, so the row looks perfectly consistent.

---

## v1.3.4 — 2026-08-26

### Changes
- **Handoff doc: SQL hand-off rules** — one query per code block, always include the Supabase SQL editor link, and a note that the editor only returns the last statement's result in a multi-statement batch. No app changes.

---

## v1.3.3 — 2026-08-26

### Changes
- **Migration 039 — the id/type rule is now enforced by the database** — an `EST####` row is an estimate and an `INV####` row is an invoice, held by a trigger on the `invoices` table. The v1.3.2 guards were client-side only, so the PayPal endpoints, the AI receptionist RPCs, the SQL editor and any future code path all bypassed them. A trigger is the only place that catches every writer. It blocks a write only when it would *introduce* a mismatch: rows that are already inconsistent (EST0767) stay editable, and setting one back to its correct type is always allowed. Must be applied by hand in the Supabase SQL editor.
- **Rejected writes now explain themselves** — `db.upsertInvoice` refuses outright to create a new row whose id contradicts its type, and translates the trigger's exception into a typed `ID_TYPE_MISMATCH` error. The invoice form turns that into a plain-language message instead of a raw Postgres exception.

---

## v1.3.2 — 2026-08-26

### Bug Fixes
- **A new document could overwrite the one you just left** — the invoice form stays mounted for 300ms after you leave it so the slide-out animation can finish. Tapping **+** inside that window reused the previous document's state, including the id auto-save writes to, so the new document's fields were saved onto the previous document's row. Because the save RPC upserts on id with `type = excluded.type`, that rewrote what the old document *was*: EST0767 became an invoice while keeping its estimate number, and was then emailed to a customer that way. The form now resets whenever **+** asks for a new document, tracked by a counter so two new documents in a row still reset. Backing out to the list deliberately does not reset — that path would blank the form mid-animation and mint an empty document on the way out.
- **Guard against id and type ever disagreeing again** — an `EST####` row is an estimate and an `INV####` row is an invoice. Auto-save now refuses to write anything that contradicts the id's own prefix, so no future bug can silently change what an existing document is. Rows already mismatched stay editable so they can be repaired.

---

## v1.3.1 — 2026-08-25

### Changes
- **Migration 037 — backfill orphaned down-payment invoices** — repairs the invoices already created with `owner_id` NULL before the v1.3.0 fix landed. Each one is claimed by the owner of the estimate it came from, with a sweep for any whose estimate is also orphaned or deleted. Includes a preview query to run first and a verification query to run last. Must be applied by hand in the Supabase SQL editor.

---

## v1.3.0 — 2026-08-25

### New Features
- **Estimate ↔ invoice cross-link button** — once an estimate has been converted, the "→ Invoice" button on the form turns into a jump button showing the counterpart's number (e.g. `→ INV0456`). Open that invoice and the same button reads `← EST0123` and takes you straight back. Works for both conversion paths: the in-app Convert button and the automatic conversion that fires when a customer pays a down payment online. Any pending edit is auto-saved before the form swaps over.

### Bug Fixes
- **Down-payment invoice was invisible after an online payment** — when a customer paid a down payment through the estimate link, `/api/paypal-capture-order` created the new INV#### row using the service-role key. `auth.uid()` is NULL there, so the `set_owner_id` trigger left `owner_id` NULL and RLS hid the row. The invoice existed in the database but never appeared in the app, so the estimate looked like it had never converted. The new invoice now inherits the estimate's `owner_id` (plus a PATCH backfill in case the insert trigger clobbers it).
- **Auto-created invoice lost the job site and internal notes** — the same server-side conversion never copied `job_address`, `billing_address`, `show_billing_address`, `internal_notes`, or `source`, so the resulting invoice printed with no address and dropped every private note the estimate carried. All of them now carry across.
- **Converted invoice inherited the estimate's down-payment settings** — `convertInvoice` copied `downPaymentPct` and `downPaymentInvoiceId` onto the new document, so a freshly converted invoice still thought a deposit was outstanding and pointed at another invoice. Both are now reset on the invoice side.

---

## v1.2.13 — 2026-08-17

### Bug Fixes
- **Keyboard auto-opens on line item edit modal** — removed `autoFocus` from the item name field so the keyboard no longer pops up automatically when the modal opens on mobile.

---

## v1.2.12 — 2026-08-17

### Bug Fixes
- **Line item description box too small** — textarea now starts at 100px (~5 lines) and auto-grows as you type. No more scrolling through the text.

---

## v1.2.11 — 2026-08-17

### New Features
- **"Show billing address" toggle** — a checkbox appears below the client info card on the invoice edit form whenever a client has job site properties. Checked by default. Unchecking hides the billing address from the on-screen preview and printed/downloaded PDF. The setting is saved with the invoice. Requires migration 019 (see below).

---

## v1.2.10 — 2026-08-17

### Bug Fixes
- **Phone/email position on invoice** — client phone and email now appear directly below the client name in the on-screen preview, public viewer, and printed PDF. Previously they appeared after the address block.

---

## v1.2.9 — 2026-08-17

### Changes
- **Job site UI cleanup** — on the invoice edit form, the client info card no longer shows the address when a client has job site properties (the address is already shown via the job site dropdown). For homeowner clients with no properties, the address still appears in the client info card as before. The job site section is hidden entirely when a client has no properties. The preview card below the dropdown has been removed; the internal nickname now appears as a single small italic line directly below the dropdown (admin-only).

---

## v1.2.8 — 2026-08-08

### Reverted
- Removed nickname from the invoice Preview tab bill-to section (v1.2.6). Nickname stays admin-only in the edit form job site card only.

---

## v1.2.7 — 2026-08-08

### New Features
- **Job site preview card on invoice edit form** — selecting a job site from the dropdown now shows a small card below it with the full address details: property name in bold, internal nickname in muted italic (admin only), and all three address lines. Makes it easy to confirm you have the right property selected without switching to the Preview tab.

---

## v1.2.6 — 2026-08-08

### Bug Fixes
- **Job site nickname missing from invoice preview** — the internal nickname was not appearing in the on-screen bill-to preview. Now shows in muted italic below the property name in both split and single address modes. Does not affect the printed PDF or customer-facing public viewer (nickname stays admin-only there).

---

## v1.2.5 — 2026-08-08

### New Features
- **Multi-recipient email send** — the Send modal now lets you add unlimited email addresses. Client saved emails (email + email2) appear as toggleable chips. Below them an "Add another email…" input + "+" button lets you add any extra addresses on the fly; added addresses show with a × to remove them. First recipient is "TO", all others are "CC".
- **Admin copy toggle** — a blue "Send me a copy" checkbox in the Send modal controls whether higradeplumbing@gmail.com is BCC'd. Checked by default (same as previous behavior); uncheck to send without a copy to admin on that specific send.

---

## v1.2.4 — 2026-08-08

### Bug Fixes
- **Job site defaulting to first address on reopen** — `jobAddressId` is a session-only field that is never stored in the database; only the full `jobAddress` JSON snapshot is persisted. On reopen, `jobAddressId` was always `undefined`, causing the dropdown, `resolvedJobAddress`, and autosave to all fall through to `clientAddresses[0]` instead of the saved address. Fixed by computing `effectiveJobId = jobAddressId || jobAddress?.id` and using it everywhere the ID is needed, so the snapshot's embedded id is honored without requiring a separate DB column.

---

## v1.2.3 — 2026-08-08

### New Features
- **Property internal nickname** — each job-site property now has two name fields: "Name" (shown on invoices — what was previously called "Nickname") and "Internal Nickname" (admin-only, dashed border, never printed on invoices). Both are saved to the addresses[] JSON. The internal nickname appears in both the full client-edit modal and the quick "Add Property" form on invoices.

---

## v1.2.2 — 2026-08-08

### Bug Fixes
- **Billing Address / Job Site split incorrect for property managers** — when a client had no explicit billing address, `resolveBillTo` was falling back to the legacy `address1/2/3` flat fields and treating that old job-site address as the billing address. For any client with addresses in those flat fields plus a different job site selected, this caused a false split showing the flat-field address labeled "Billing Address". Fixed by removing the flat-field fallback from the split-decision path. The flat fields are still used as a last-resort for the *single* address display (homeowner clients who pre-date the addresses[] system), but they no longer trigger a split.

---

## v1.2.1 — 2026-08-08

### New Features
- **Job site nickname on invoices** — when a property has a nickname (e.g. "Rental Unit B"), it now appears in bold above the address lines on the on-screen invoice preview, the printed/downloaded PDF, and the customer-facing public viewer link.

---

## v1.2.0 — 2026-08-08

### New Features
- **Job photos: batch select / relabel / delete** — tap "Select" in the Photos tab to enter select mode. Circle checkboxes appear on each photo. Tap to select, then use the action bar at the bottom to relabel all selected photos as Before / After / Other, or delete them all at once.
- **Job photos: multi-upload** — file picker now accepts multiple photos at once. Button shows "Uploading X / Y..." progress when uploading a batch.
- **Job photos: relabel after upload** — tapping a photo opens a full-size view; below the image are Before / After / Other buttons. Tapping one saves the new label to the database immediately.
- **Version tracking system** — `src/version.js` is the single source of truth for the version; `CHANGELOG.md` logs every change. Both are updated by the agent before every push to main.

### Bug Fixes
- **Photo modal clipped by tab swipe transform** — full-size photo viewer was being cut off by the tab container's CSS transform. Fixed by rendering the modal via a React portal directly on `document.body`.
- **Notifications dropdown hidden behind modals** — the bell panel was rendering at z-index 201 inside the page stacking context, placing it behind the invoice form and other overlays. Fixed by rendering via portal at z-index 9001 so it always floats on top of everything.
- **Duplicate address on invoice** — entering a single address caused it to appear as both "Billing Address" and "Job Site Address". Root cause: `normAddr()` in `billTo.js` joined address lines with `|` so the same address in two different formats compared as unequal. Fixed by joining with a space.

### Other
- **App version display** — Settings tab footer now shows version + build date (e.g. `HI GRADE INVOICING v1.2.0 · 2026-08-08`).

---

## v1.1.0 — 2026-07-07

### New Features
- **Job photos: multi-upload + relabel** (initial implementation, superseded by v1.2.0 batch editing).

### Bug Fixes
- **AI `create_client` drops address** — AI claimed to add an address but left `address1` blank in the JSON. Fixed with tightened system prompt CRITICAL rules and a guard in the GlobalAI handler that shows a warning when the AI summary mentions an address but the JSON has none.
- **AI refuses `update_client`** — AI sometimes said "I cannot go back and update the client." Added explicit CRITICAL rule to prompt.
- **Geocoding wrong Hawaii city names** — Nominatim returned "East Honolulu 96828" instead of "Honolulu HI 96815". Switched to Google Maps Geocoding API via a new Vercel Edge function (`/api/geocode.js`).
- **Quick-add client address vanishes after refresh** — `handleSaveNew` was not building the `addresses[]` array. Fixed.
- **Stale localStorage draft overwrites new address fields** — old draft keys were being restored over new field names. Fixed by migrating keys in the `useDraftPersistence` restore callback.
- **`addresses[0]` with empty city/state/zip blocks flat column fallback** — `toClient()` in `db.js` was not backfilling from flat columns when `addresses[]` existed but had empty location fields. Fixed.

### Other
- Separate city / state / zip inputs added across all client entry forms.
- Street address field auto-geocodes city/state/zip on blur.
- `address_unit` column added to `clients` table (migration 022).

---

## v1.0.x — 2026-06-06 through 2026-06-25

### Features Added
- **Text zoom** — global header button cycles through 1x, 1.3x, 1.6x text sizes.
- **Split Billing Address / Job Site** on invoice preview and printed PDF.
- **Line item discount strikethrough** — original price shown crossed out when a discount is applied.
- **Client edits propagate to all invoices** — editing a client's name or address now updates all outstanding invoice snapshots.
- **AI scheduling improvement** — `schedule_job` no longer asks for a job-site address when one is already on file; address is placed in the calendar event's location field.
- **Global AI chat full-screen** — modal opens full-screen for easier use on mobile.
- **Auto-save failure alerts** — visible alert shown when an auto-save fails silently.

### Bug Fixes
- **Invoice owner_id not set after global AI create** — `claimInvoiceOwner` RPC called after GlobalAI creates an invoice. Migration 020 also fixed a broken estimate counter and orphaned `owner_id` rows.
- **Navigate button opens blank tab on iOS** — changed `window.open` to `window.location.href` for the Google Maps navigation link.
- **Client address mixing** — client snapshot at invoice-select time was pulling the wrong address fields.
- **Job-site addresses not shown to scheduling AI** — `clientInfo` passed to the AI prompt now includes all stored addresses.

---

## v0.x — Prior to 2026-06-06

Initial development: Supabase schema, auth, invoice/estimate CRUD, PDF generation, AI chat panel, AI estimator, screenshot extractor, On My Way / ETA, Google Calendar sync, multi-user with admin role, `ai_chat_history` server-side persistence, job photos (initial implementation), daily Google Drive backup.

---

> **For Claude Code agents:** Before every `git push origin main`, bump `src/version.js` (patch for fixes, minor for features, major for architecture) and prepend a new `## vX.Y.Z — YYYY-MM-DD` section to this file describing what changed.
