# ATUW Planner validation roadmap

Updated 2026-12-29 on `assisted/minor-fix`. Guest verification started from
`5edee9a`; the cooperative handoff follow-up starts from `114266b`.
The themed confirmation/expiry follow-up starts from `3c1137e`, retaining the
existing uncommitted legacy-recovery visibility work.

Implementation milestones in README do not waive the pre-merge safety gates below.
Real Google login, authenticated browser integration and live Supabase policy
verification are intentionally postponed, not completed.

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
  without reloading, polling or another focus event. Observed handoff was about 80 ms;
  the regression allows 3.5 seconds. The same document retains fresh data and saves edits.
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
failures; no writer-lock implementation was changed in this follow-up.

## Ownership diagnostics, themed handoff and dated conflicts

- [x] Repeated isolated launches replay ten read-only task/note edit/navigation
  scenarios each, followed by writer-reload and confirmed-handoff controls.
  Traces record document/navigation IDs, actual button clicks, native writer
  acquisition/release, client IDs, native owner snapshots and collection writes.
  Each diagnostic launch recorded 34 writes, 14 writer grants and 25 navigations.
  Four passing diagnostic launches (one before and three after the themed handoff
  change) covered 40 blocked edit/navigation replays, 136 writes, 56 writer grants
  and 100 navigations in total, plus the legitimate-transfer controls.
  Every recorded write held the native writer lock; native grant snapshots in
  the expanded instrumentation show exactly one owner. Blocked edits never save.
- [x] Reproduced the initially-read-only-then-saved symptom through legitimate
  transfer: a writer reload releases its lock to a queued reader, and confirmed
  cooperative handoff does the same without closing either tab. Diagnostics
  verify the reader's native ownership before allowing the test's successful edit.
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

Validation results for the current working tree:

| Command | Result |
| --- | --- |
| `npm test` | 134 passed; includes confirmation/cancellation, account/reset safety, legacy visibility, import/streak preservation, sync, handoff, expiry and dated conflicts |
| `npm run test:browser:guest` | Final uninterrupted expanded run: 41 checks passed in five parent tests (46 TAP tests), Chrome 159. Focused themed handoff/overnight run also passed all 11 TAP tests |
| New-file and handoff/browser ESLint | Passed |
| `npm run lint` | Three pre-existing errors: BranchEditor unused prop, TaskModal existing state-in-effect, ThemeContext mixed exports. TaskModal's conflict changes do not alter its existing initialization effect |
| `npm run build` | Passed; existing >500 kB bundle warning remains |
| `git diff --check` | Passed |

Browser command: install Chrome/Chromium or set `CHROME_PATH` to its executable,
then run `npm run test:browser:guest` (`npm.cmd` in PowerShell if npm.ps1 is blocked).
The browser may need execution outside a restricted process sandbox. It never
uses the installed browser's normal profile. No new package dependency is needed.

## Required before merging the data-safety branch

Use disposable, explicitly authorized test accounts/data. None of the following
is established by signed-out browser tests or existing in-memory mocks.

- [ ] **Real authentication:** Google OAuth for new and returning users, redirect
  handling, reload/session restoration, sign-out, token refresh and session expiry.
  Confirm auth failure never becomes an unintended guest reset/import.
- [ ] **Account isolation:** switch guest → A → B → guest with tasks, notes,
  completions/streaks, snapshots and preferences. Exercise delayed requests,
  pending uploads/deletes, open editors/dialogs, multiple tabs and reloads. Prove
  no stale response, restoration or upload crosses ownership boundaries.
  Exercise cooperative handoff during authenticated uploads, reset and account
  changes; signed-out handoff results do not verify those real-auth transitions.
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
  is covered locally; these real-device behaviors remain unverified.
- [ ] Resolve the existing repository lint failures, or explicitly agree on their
  baseline treatment before merge. Review the remaining bundle-size warning.

## Later product work

- [ ] PWA/service-worker support for offline cold starts/reloads. Loaded-page
  offline editing is verified; offline application delivery is not implemented.
- [ ] AI scheduling remains a separate roadmap phase and was not changed here.
