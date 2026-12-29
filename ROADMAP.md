# ATUW Planner validation roadmap

Phase 2 has been merged into `main` and deployed to [atuw.me](https://atuw.me).
This document separates shipped implementation, recorded local validation, and
outstanding technical verification. Release status does not mark unverified checks
complete.

Real Google login, authenticated browser integration, account isolation, guest
import/sync/reset behavior against real accounts, and live Supabase policies still
need the verification listed below. Local signed-out tests and isolated mocks do
not establish production or cross-device guarantees. The editor's overlap checks
inspect currently loaded tasks; they do not guarantee conflict-free concurrent
edits across devices.

## Completed local guest verification

The browser suite runs the actual React application and signed-out Supabase SDK
in installed headless Chrome, using a fresh temporary profile and an isolated
browser context. Vite loads no `.env` files and uses an unreachable local test
endpoint/key. Page traffic to any other origin is blocked. No account sessions
are injected, no sign-ins are simulated and no existing browser storage is used.
Test records are created through the UI or seeded as disposable storage fixtures
and removed with the temporary profile. Controlled clocks/time zones and injected
local-write failures affect only these isolated test pages.

- [x] Guest task creation, title/duration editing and persistence after reload.
- [x] Completion and undo, including reloading while completed and after undo.
- [x] Quick capture, note hubs/branches, title/content editing and reload persistence.
- [x] Offline task/note creation, editing and deletion in an already loaded app.
- [x] Offline completion/undo, followed by reconnect and reload with saved data intact.
- [x] Second-tab task/note/completion writes are rejected without changing stored data.
- [x] Reader tabs receive the writer's latest persisted title/content.
- [x] An already-active reader becomes writable automatically when the writer closes,
  without reloading, polling or another focus event. The regression allows 3.5
  seconds, including the current navigation-return grace of up to 1.5 seconds.
  The same document retains fresh data and saves edits.
- [x] Task, branch and hub deletions remain deleted after reload.
- [x] No guest-import dialog, authentication requests or uncaught browser errors.
- [x] Confirmed the offline cold-navigation limitation: no service worker is registered,
  navigation fails while offline, and stored guest data survives reconnecting.

Confirmed defect and narrow fix: writer acquisition previously used a one-off
`ifAvailable` Web Lock request. A reader already in front could stay read-only
until the 30-second timer after its writer closed. Readers now wait in the native
Web Lock queue, with cancellation on workspace changes/disposal. Status text and
unit/browser regressions describe and verify automatic transfer.

## Completed cooperative handoff verification

- [x] A clearly visible **Make this tab editable** action requests confirmation.
  Cancelling leaves the writer and all records unchanged. Both tabs can stay open.
- [x] The writer closes its edit gate before draining queued work. Pending local
  note edits/outboxes survive transfer. A controlled native data-lock barrier in
  the browser verifies that ownership is not released while work is outstanding.
- [x] The requester acquires the native writer lock and rereads the current local
  workspace under the shared data lock while still read-only. It cannot edit until
  this load finishes; no document reload is needed.
- [x] A frozen writer retains its native lock through a 15-second request timeout.
  The requester stays read-only and receives recovery instructions. Resuming the
  writer does not honor cancelled buffered requests; manually closing it still
  transfers editing automatically and preserves saved data.
- [x] Simultaneous requests from two readers leave exactly one editable tab.
- [x] A 390 × 844 mobile-sized Chromium viewport shows an on-screen action with
  at least a 44-pixel touch target. Transfer in both directions works while both
  tabs remain open; automatic handoff still works after a manual transfer.
- [x] Missing Web Locks and actual insecure local HTTP show distinct messages,
  without implying another tab owns a lock or offering an unusable takeover action.
- [x] Unit regressions cover failed local validation/loading, messaging failure,
  request cancellation on workspace changes, and a delayed mocked upload whose
  unacknowledged outbox remains durable for the next writer.

The native Web Lock remains the sole editing authority: no stealing, forced
release or website-driven tab closing is used. A separate native handoff lock
serializes requests. BroadcastChannel carries only coordination messages. An
ephemeral per-workspace intent record is checked against that native handoff
lock before pausing/releasing, preventing late buffered requests from transferring
ownership after timeout or abandonment. The intent carries no task/note payload.
If messaging or safe validation is unavailable, the existing lock is retained
and recovery remains explicit.

## Completed themed confirmation and expiry verification

- [x] **Recover older data**, **Clear Schedule** and **Factory Reset Data** use
  a shared ATUW-themed HTML `<dialog>`, preserving their existing warning
  text, action scope and explicit confirm/cancel requirement. Destructive actions
  have red styling. Guest import is unchanged; handoff now uses this same style
  as described in the follow-up below;
  no Clear Schedule shortcut was added.
- [x] Cancel is focused first; Escape cancels before work starts, Tab stays in
  the modal, and focus returns to the trigger when it still exists. Accessible
  title/description associations, busy state and inline errors are provided.
  Light/dark themes, 390 x 844 layout and >=44-pixel buttons are browser-tested.
- [x] Confirmation captures the destination account, auth generation and reset
  epoch. Stale actions after account changes/reset are rejected. Core writer
  guards also reject confirmation after a live tab handoff. Pending work disables
  confirmation/cancellation until settled, preventing duplicate submissions.
- [x] Recovery cancellation leaves originals untouched; confirmation copies once,
  hides the exhausted recovery option and preserves completion history. Existing
  unit regressions verify guest import visibility/behavior and repeat-import
  streak preservation. The earlier eligible-legacy-only visibility changes remain.
- [x] Guest Clear Schedule clears only tasks; guest Factory Reset clears that
  workspace's collections. Browser fixtures verify preserved raw legacy originals
  and another synthetic account's unsynced cache. A partial local-write failure
  stays visible and pauses the workspace; cancel/reopen/retry completes reset.
  Mocked account tests also exercise cloud failure and reset retry. No live account
  or real cloud reset is involved.
- [x] One-time tasks remain in the active weekly grid through their scheduled
  week, then leave the view without deleting stored records. An overnight task
  remains through the week in which its continuation ends, as explicitly chosen.
  Exact-midnight endpoints are exclusive and do not create an empty next-week
  continuation. Recurring tasks remain; Monday/Sunday week starts are unit-tested.
- [x] Fixed confirmed DST projection defects: fixed 24-hour day subtraction could
  hide a real spring-forward Monday continuation or leave a fall-back phantom in
  the next week. Projection now intersects actual start/end instants with local
  calendar days. Controlled UTC and America/New_York tests cover both defects.
- [x] Task expiry is view-only: no task deletion, queue mutation or history rewrite.
  Tests preserve stored tasks/completions byte-for-byte and compare actual heatmap
  and streak markup at a fixed date. The grid retains its existing minute timer.

The grid still has 24 wall-clock rows: it cannot depict a repeated DST hour twice.
Week membership and expiry use exact instants; this work does not redesign that
visual limitation or the dashboard's existing rolling daily agenda.

Browser-harness follow-up: physical clicks wait for layout frames with a bounded
fallback for background tabs, buttons must be enabled, and the suspended-writer
test waits for request start and durable saving after manual recovery. Protocol
responses from targets intentionally closed by the harness are excluded from
application errors; invalid interception IDs for canceled requests are retained
as separate diagnostics. Simultaneous requests dispatch both real button handlers
without racing two foreground pointer movements. These changes address test timing/teardown
failures at that checkpoint. The current writer-lifecycle changes are described below.

## Ownership diagnostics, themed handoff and dated conflicts

- [x] Repeated isolated launches replay ten read-only task/note edit/navigation
  scenarios each, followed by writer-reload and confirmed-handoff controls.
  Traces record document/navigation IDs, actual button clicks, native writer
  acquisition/release, client IDs, native owner snapshots and collection writes.
  Checkpoint diagnostic launches covered 40 blocked edit/navigation replays before
  the refresh-return follow-up. Current traces also cover same-tab refresh priority.
  Every recorded write held the native writer lock; native grant snapshots in
  the expanded instrumentation show exactly one owner. Blocked edits never save.
- [x] Confirmed explicit cooperative handoff transfers editing without closing
  either tab. The refreshed writer now regains editing through the scoped return
  protocol below. Diagnostics verify the actual native owner before successful edits.
- [x] Confirmed a flaw in the former test harness: it accepted every native
  confirmation, and its broad `includes('read-only')` alert assertion also matched
  the handoff warning's phrase "become read-only". It could therefore silently
  approve an unintended handoff. Unexpected native confirmations now default to
  rejection; read-only alerts use their exact message prefix. Handoff requires
  explicit themed-dialog confirmation. No production lock or write gate was
  weakened or bypassed.
- [x] **Make this tab editable** now reuses the themed dialog with the original
  warning. Cancel/Escape make no request. Account/auth/reset tickets are captured
  when opened and checked before confirmation; account changes remount the banner
  and close the prompt. Pending operations keep the workspace inert and controls
  disabled; the dialog explicitly retains focus while busy. Timeout and error
  recovery remain visible. Browser tests preserve drain/load barriers, concurrent
  requests, frozen writers, mobile sizing and automatic transfer on writer close.
- [x] Fixed a confirmed mixed routine/one-time conflict bug. On Monday 2026-12-28
  at 00:30 UTC, a one-time task from Sunday 2026-12-27 21:00 to Monday 06:00
  incorrectly blocked a new routine on Sunday 2027-01-03 at 22:00 because the old
  code compared repeated weekday offsets while that dated task was still running.
  Mixed conflicts now compare actual local-calendar occurrences and elapsed
  start/end instants. Hypothetical past routine occurrences do not block a new
  schedule; ongoing/future genuine overlaps still do. One-time pairs use exact
  dates; routine pairs retain weekly overlap checks and editing excludes only
  the edited record. The same computed destination date is saved and validated.
- [x] Unit and real signed-out browser tests allow both a routine and a one-time
  task at the following Sunday's 22:00, reject a genuine Monday 05:00 overlap,
  retain the old task's continuation through Sunday 2027-01-03, and hide it on
  Monday 2027-01-04. Originals, completion storage and the displayed two-day streak
  remain unchanged by creating the new task. Unit cases also cover half-open
  endpoints, recurring week wrap, long intervals and mixed DST collisions.

The original anomalous run has no ownership/navigation trace, so its initiating
event cannot be proven retrospectively. The instrumented reproduction establishes
legitimate transfer paths and found no write escaping a lock; it does not prove
what initiated that historical event or guarantee every browser lifecycle. These
diagnostics remain in the regression suite. All records were disposable and the
SDK stayed genuinely signed out; no real browser profile or cloud data was used.

## Recovery counts, refresh return, Notes state and greeting names

- [x] **Recover older data** shows the eligible, unimported task and note counts
  using the same labels as guest import. Counts update after a partial copy.
  Recovery visibility, source preservation, ledger-based duplicate prevention and
  the existing guest task/note import flow are unchanged. Cancellation/counts and
  a 390 x 844 dialog are covered by isolated UI/browser tests.
- [x] The writable tab records a scoped, epoch-bound navigation return ticket in
  its own session storage and shared coordination storage. A native per-tab
  identity lock prevents a live duplicated tab from inheriting return rights.
  A replacement waits up to 1.5 seconds while read-only for a quick refresh; after
  that it may edit normally. A matching returning tab requests the existing
  cooperative handoff, drains/preserves pending work and reloads current storage
  before editing. Tickets expire after five minutes. Explicit user handoff wins
  over return priority; focus and token refresh cannot create or repeat a return.
  A regression forces the native grant to occur during asynchronous handoff
  arbitration: the request rechecks ownership rather than stranding its own
  fresh-state load in a waiting phase.
- [x] Real desktop/mobile-sized Chromium refresh checks keep the original tab
  editable and preserve pending note records/outboxes. Genuine close still
  transfers automatically (allowing the bounded return grace). A local navigation
  stop, full-document return and an actual cached-document history return recover
  the preferred tab with the replacement's latest edits. A frozen replacement
  retains its native lock; automatic return times out and never bypasses it.
- [x] Departure closes the edit gate, invalidates old operation tickets, aborts
  cancellable requests, retry backoff and queued data-lock requests, and releases
  native writer/identity ownership even if a fresh-state load is pending. Durable
  records, outboxes, tombstones and reset markers are preserved. Returning cached
  documents hide the former account until the actual SDK session is revalidated.
  Concurrent auth changes cause bounded revalidation; stale, failed or timed-out
  restoration stays closed and offers Reload. Unit cases cover A -> B/guest,
  delayed/non-abortable responses, interrupted reset and a safe reset retry.
- [x] Neural Notes stays mounted across Dashboard, Schedule, Notes and Settings
  routes under an account-keyed provider. Desktop/mobile browser tests preserve
  the open hub/branch, offline content, editor DOM, cursor/selection, scroll,
  focus mode and an unsubmitted new-branch name. Hidden editors are inaccessible
  on other routes. Account changes/unresolved sessions remount the entire state
  tree; failed deletes no longer clear the selected location. The mobile read-only
  banner sits above bottom navigation, leaving the first Notes card reachable.
- [x] Greetings prefer saved account `displayName`, then an explicitly accepted
  account `carriedGuestName`, then the current authenticated Google metadata name.
  Unknown account settings do not trigger an early name-entry prompt. Guest name
  entry and Settings rename still use the original `displayName` setting.
- [x] As explicitly chosen for this follow-up, clicking Google sign-in with a
  guest-chosen name prepares a per-tab, expiring intent, not a copy. After account
  initialization, **Use my guest name for this account?** shows that name and the
  destination account. Accept saves only that account's carried name; Cancel
  keeps the account/Google fallback. Existing custom/carried names suppress the
  offer. The name dialog waits behind any task/note import prompt, without changing
  that import. Ordinary session restoration never infers consent from shared
  guest storage. Account changes, resets and stale offers cannot carry into B.

Limits: return priority needs working Web Locks, messaging and coordination storage;
missing/expired tickets or an unresponsive writer fall back to safe manual recovery.
Notes route/editor drafts are in memory, not a new durable draft backup: full reload,
account change or privacy suspension during full-document navigation resets that UI
state, while successfully saved content/outboxes survive. A non-abortable in-flight
operation retains its data lock until settled; no lock is forcibly released to
make a new writer editable. Unknown server outcomes and cross-device fencing remain
the outstanding technical limitations below. Actual Google login/re-login/redirect and
authenticated account switching are modeled in unit tests, not simulated in the
browser or verified against real accounts. Browser navigation tests stay signed out.

## Phase 2 UI/audio polish: local verification

- [x] Retained the `#020617` dark-blue background, light theme, all four accent
  colors and existing frosted-glass treatment. Added an original, static repeating
  ATUW logo-inspired geometric texture with separate light/dark opacity. Slightly
  increased surface/border contrast and added restrained card shadows and 18px
  rounding to the main dashboard and Notes panels. No animated texture or new
  refraction effects; the schedule grid remains clear.
- [x] Corrected the mobile selection pill's coordinate system to use the same
  padded width as the icons. Browser measurements put all four selected icons
  within one pixel of their pill centers. Link spacing, floating bar position,
  scrolling, AI controls and browser/status-bar chrome were not changed.
- [x] Long hub labels wrap instead of truncating. Branch previews allow two lines;
  hub/branch title inputs retain single-line editing and now have explicit width
  and shrink constraints so flex layout cannot compress or overflow their boxes.
- [x] Handoff dialog uses **Edit in this tab?**, the requested saved-changes/drafts
  explanation and **Cancel / Switch editing here**. Only its wording changed;
  lock authority, timeouts, cancellation and safe handoff remain unchanged.
- [x] Code inspection found a new, unmanaged AudioContext per sound and no resume
  handling. Sounds now share an interactive-latency context, resume before being
  scheduled, recreate a closed context and drop blocked sounds after 250ms rather
  than replaying a late burst. Existing frequencies, waveforms and envelopes stay
  unchanged. This is a likely contributor to the reported intermittence; physical
  device audio intermittence was not directly reproduced locally.
- [x] Opening Clear Schedule / Factory Reset restores the existing warning buzz.
  Recovery and guest import reuse the existing creation pop. Cancellation and
  import prompt updates do not replay sounds; audio settings remain respected.
  Guest import eligibility, ownership, copying and dismissal logic are unchanged.
- [x] Six new automated regressions cover resume timing, context reuse/recreation,
  blocked/rejected/unsupported audio, muted/repeated confirmation openings and
  duplicate-free import prompt audio. Existing account/reset/history tests pass.
- [x] Twenty new browser checks cover both themes, all four accents, 1440x1000
  desktop and 390x844 mobile layouts, four-tab alignment, long titles, first/repeat
  opening sounds, task creation/completion audio and silent undo, enabled/muted.
  Full ownership diagnostics still record 36 writes under the native writer lock.
- [x] Captured 24 screenshots with disposable signed-out data: eight matched
  before/after pairs across all four pages and both viewport sizes, plus eight
  after-only light/emerald previews. Review galleries are local, ignored artifacts
  and are not included in a fresh checkout. Capture script:
  `node tests/browser/capturePolish.mjs before` or `after`. Capture before editing;
  it records the current checkout, not a historical commit. Live clocks differ.

Audio validation observes actual Web Audio oscillator starts and context state in
headless Chromium, not human-perceived output latency or speaker volume. Physical
Android/iOS/Safari playback, mute/background behavior and automatic post-auth import
prompt audio remain outstanding verification checks. Browser autoplay policies may suppress an
automatic prompt sound before any trusted interaction; blocked sounds are dropped,
and the dialog/action still works. No browser policy is bypassed. Authenticated
guest import audio is covered by isolated component tests, not simulated sign-in.
Local verification used no real cloud data, simulated sign-ins, or live
configuration changes. The real-auth/account-isolation/sync/reset checks below
remain open.

Recorded local validation results (not rerun for this documentation update):

| Command | Result |
| --- | --- |
| `npm test` | 180 passed, including six new audio regressions and the existing account/data-safety suite |
| `npm run test:browser:guest` | Final uninterrupted run: 70 checks passed in seven parent tests (77 TAP tests), Chrome 159; includes UI/audio, handoff and actual cached-document restoration. Focused handoff/polish run: 29 TAP tests passed. An earlier run found one stale test button label; it was corrected and the complete suite rerun |
| `node --test --test-concurrency=1 tests/browser/scrollbars.browser.mjs` | Eight focused checks plus parent passed (9 TAP tests): both themes, desktop/mobile-sized layouts, native scrollbar dimensions, both grid axes, Notes, hover and dialog cancellation. This ran after the earlier full browser suite |
| `npm run lint` | Three pre-existing errors: BranchEditor unused prop, TaskModal existing state-in-effect, ThemeContext mixed exports. TaskModal's conflict changes do not alter its existing initialization effect |
| `npm run build` | Passed; 607.68 kB JavaScript bundle, existing >500 kB warning remains |
| `git diff --check` | Passed |

Browser command: install Chrome/Chromium or set `CHROME_PATH` to its executable,
then run `npm run test:browser:guest` (`npm.cmd` in PowerShell if npm.ps1 is blocked).
The browser may need execution outside a restricted process sandbox. It never
uses the installed browser's normal profile. No new package dependency is needed.

## Outstanding technical verification

Use disposable, explicitly authorized test accounts/data. None of the following
is established by signed-out browser tests or existing in-memory mocks.

- [ ] **Real authentication:** Google OAuth for new and returning users, redirect
  handling, reload/session restoration, sign-out, token refresh and session expiry.
  Confirm auth failure never becomes an unintended guest reset/import.
  Verify preferred-tab return through real Google redirects/re-login, long redirects
  exceeding the five-minute ticket, stale cached sessions and restoration failures.
- [ ] **Account isolation:** switch guest → A → B → guest with tasks, notes,
  completions/streaks, snapshots and preferences. Exercise delayed requests,
  pending uploads/deletes, open editors/dialogs, multiple tabs and reloads. Prove
  no stale response, restoration or upload crosses ownership boundaries.
  Exercise cooperative handoff during authenticated uploads, reset and account
  changes; signed-out handoff results do not verify those real-auth transitions.
  Verify Notes/draft remounting, custom/Google greeting precedence and the optional
  guest-name confirmation across A/B/guest, including delayed profile loads and reset.
- [ ] **Authenticated guest import:** verify the post-initialization prompt for
  new/returning users, account/count display, no automatic import, per-account/
  revision dismissals, returning with new guest content, manual import/recovery,
  repeat imports and originals. Switch accounts/reset during the prompt and
  import/upload. Compare destination history, heatmap and streaks before/after;
  guest completion credit must never be imported.
- [ ] **Authenticated synchronization:** verify offline edits/deletes and completion
  undo survive reload/reconnect for tasks, notes, history, snapshots and settings.
  Test real empty/stale/delayed responses, permanent/transient errors, bounded
  retries, auth expiry and independent-device concurrent edits/profile merges.
- [ ] **Clear/reset safety:** test schedule-only and full account reset, guest reset,
  pending/in-flight requests and writer handoff. Preserve other accounts' and
  guest unsynced data. Inject failure at each cloud table, reload while paused,
  retry, and verify both cloud deletion and local queue cleanup with no resurrection.
  Test unknown write outcomes after network abort and a second device/old app;
  browser locks alone cannot fence those writers. Server-side reset fencing and
  atomic profile merges remain unresolved requirements for stronger guarantees.
- [ ] **Live schema and policies:** on an isolated Supabase test project, verify
  unique `user_id`, text IDs and actual SELECT/UPSERT/DELETE ownership enforcement
  for every table, including wrong-account and unauthenticated negative tests.
  Do not change or test production policies using real user records.
- [ ] **Physical mobile/browser lifecycle:** verify handoff on actual supported
  Android/iOS browsers, including keyboard visibility, background suspension,
  process discard and messaging restrictions. A mobile-sized Chromium viewport
  is covered locally; these real-device behaviors remain unverified. Also verify
  scrollbar rendering, native overlays and forced-color preferences in Firefox,
  Safari and physical mobile browsers; Chromium emulation does not cover them.
- [ ] **Physical audio/autoplay:** check first/repeated creation, completion,
  warning and recovery/import sounds on actual Android/iOS and desktop browsers,
  including mute, background resume, headphones and automatic post-auth prompts.
  Instrumented Chromium playback is verified; audible device latency and Safari
  autoplay behavior are not. Respect browser policy and avoid deferred sound bursts.
- [ ] Resolve the existing repository lint failures, or explicitly agree on their
  baseline treatment for future releases. Review the remaining bundle-size warning.

## Phase release checklist

- [ ] At the end of every phase, review and update README.md to match shipped
  features, deployment status, local setup, offline limitations and the next
  planned phases. Keep detailed testing limitations and unresolved technical
  checks in ROADMAP.md; never mark unverified checks complete just because a
  phase has shipped.

## Later product work

- [ ] **Phase 3 - AI Engine:** implement AI schedule generation and planning logic.
  Existing AI controls currently display a planned-feature message.
- [ ] **Phase 4 - Full PWA support:** add service-worker delivery for offline cold
  starts/reloads and an installable experience on supported devices. Loaded-page
  offline editing is verified; offline application delivery is not implemented.
