# ATUW Planner validation roadmap

Updated 2026-12-28 on `assisted/minor-fix`. Guest verification started from
`5edee9a`; the cooperative handoff follow-up starts from `114266b`.

Implementation milestones in README do not waive the pre-merge safety gates below.
Real Google login, authenticated browser integration and live Supabase policy
verification are intentionally postponed, not completed.

## Completed local guest verification

The browser suite runs the actual React application and signed-out Supabase SDK
in installed headless Chrome, using a fresh temporary profile and an isolated
browser context. Vite loads no `.env` files and uses an unreachable local test
endpoint/key. Page traffic to any other origin is blocked. No account sessions
are injected, no sign-ins are simulated and no existing browser storage is used.
Test records are created through the UI and removed with the temporary profile.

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

Validation results:

| Command | Result |
| --- | --- |
| `npm test` | 89 passed; includes mocked account/import/sync/reset, UI-render and cooperative handoff tests |
| `npm run test:browser:guest` | 17 browser checks passed in two parent tests (19 TAP tests) on Chrome 159 |
| Changed/new-file ESLint | Passed |
| `npm run lint` | Three existing errors in untouched files: BranchEditor unused prop, TaskModal state-in-effect, ThemeContext mixed exports |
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
