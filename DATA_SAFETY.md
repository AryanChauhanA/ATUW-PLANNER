# Data safety checkpoint follow-up

The data engine is dependency-injected. Unit tests use an in-memory Supabase
double and storage map. The separate signed-out browser suite runs the actual
application/SDK in a temporary Chrome profile/context against a local server with
`.env` loading disabled, dummy local endpoint values and non-local page traffic
blocked. It uses only isolated guest storage and never seeds authentication or
accesses existing browser/cloud data. See [results and pre-merge gates](ROADMAP.md).

## Ownership and migration

- `atuw:v2:user:<id>:*` belongs to that account; `atuw:v2:guest:*` belongs to the
  guest workspace. Signed-in resets do not clear guest or other account data.
- Checkpoint task/note caches already scoped by ID migrate with their pending
  edits/deletes. Originals are retained until an explicit reset of that scope.
- Unscoped legacy keys are ambiguous. Their exact raw values are copied to
  `atuw:v2:legacy-recovery` once, without modifying any originals. No account is
  assigned automatically. The old App garbage collector no longer alters them.
- Settings → Data Recovery & Import provides explicit task/note copy actions:
  **Import guest data** for the guest workspace, and **Recover older data** for
  records with unknown ownership.
  Imports generate fresh IDs, remap note parents, preserve guest/source data and
  record mappings atomically with each collection's outbox. A retry skips records
  already copied, including after reset. A failed import may have copied one
  collection; retry is safe. Both source collections are validated first.
- After authenticated account initialization succeeds, returning and new users
  may receive a guest import dialog showing the destination account and counts
  of unimported tasks/notes. This never imports automatically. Initialization
  failures, signed-out/read-only workspaces and incomplete resets suppress it.
- **Not now** remembers the displayed guest record revisions for that account.
  Removing records does not prompt again. New records or edits to still-unimported
  records can prompt again; already copied IDs remain excluded. A tab-session
  record prevents repeating the same offer on remount/reload or token refresh.
  Dismissal does not disable the manual import action in Settings.
- Guest imports copy only tasks and notes, give tasks fresh IDs and set them
  incomplete. Guest completion history is never copied, and destination history,
  heatmap and streak data are not changed. Import uploads touch only tasks/notes.
  Prompt actions validate the account/auth generation, reset epoch and displayed
  guest version. Switching accounts closes the dialog and invalidates old actions.
- Legacy history/settings/snapshots remain in recovery storage. They are not
  silently attributed to an account or uploaded. Import currently covers tasks
  and notes only; recovering the other ambiguous data requires an ownership decision.

## Sync and reset

- One envelope holds a collection's records, pending revision tokens, deletion
  tokens, and import mappings. Failed local writes do not acknowledge edits.
- A shared per-account queue serializes pulls, uploads, deletes and resets.
  Different accounts are independent. Web Locks coordinate requests across tabs.
- There is one writable tab per account/guest workspace, preventing localStorage
  mutation races. Other tabs read the scoped cache and receive storage events.
  Readers queue a cancellable Web Lock wait: closing the writer transfers editing
  automatically without focus, reload or polling, including to an already active
  reader. Ownership changes cancel stale waits. Browsers without
  Web Locks remain read-only instead of risking conflicting writes.
- A read-only tab can request a confirmed **Make this tab editable** handoff.
  The writer pauses edits, drains its existing queue and validates local data
  before releasing its native lock. In-flight responses that cannot be acknowledged
  after pausing retain their pending markers. The new holder reloads current local
  state under the shared data lock before editing is enabled. Tabs stay open.
- Requests use BroadcastChannel, an ephemeral per-workspace local intent record
  and a separate native handoff lock. The writer validates the active request
  against its native lock before yielding; buffered cancelled requests cannot
  transfer ownership after a frozen tab resumes. Competing requests are serialized.
  A 15-second timeout never steals or forcibly releases a lock. Recovery messages
  direct the user to the existing tab; automatic handoff on tab closure is preserved.
- Insecure HTTP, absent Web Locks and blocked messaging have separate explanations.
  Unsupported coordination never enables a second writer. This coordination works
  only between cooperating same-origin tabs, not independent devices/old app versions.
- Auth generations and persisted reset epochs reject stale operations. React
  editors/dialogs remount on account changes and mutations check their owner ticket.
- Requests have a 12-second abort timeout, at most three attempts per batch,
  and 250/500ms retry delays for network/transient failures. Permanent HTTP errors
  stop immediately. Online/focus events and a 30-second timer start later batches;
  duplicate queued operations are coalesced.
- Offline completion checks and unchecks are individual pending changes. Uploads
  merge dirty completion entries/settings fields into the latest cloud profile,
  preserving unrelated fields. Empty cloud results clear only clean local records.
- Reset immediately persists a gate and invalidates old requests. In-flight local
  operations settle before deletion, and no further sync/edit can pass the gate.
  Local caches/outboxes are cleared only after all requested cloud deletes succeed.
  Failure retains remaining local recovery data and a durable paused state across
  reloads. Retry reset in the same account; it is idempotent. A broader factory
  reset also completes any pending schedule-only reset.
- Reset deliberately preserves unassigned legacy recovery sources and import
  mappings. It does not delete the auth account, sign the user out, or delete
  another account's local changes. Clear Schedule affects tasks only.

## Validation and limits

Run `npm test`, `npm run test:browser:guest`, `npm run lint`, `npm run build` and
`git diff --check`. The browser suite needs an installed Chrome/Chromium executable
(optionally selected with `CHROME_PATH`).
PowerShell installations that disable npm.ps1 can use `npm.cmd`.

Before release, verify the actual Supabase schema and row-level security policies
with isolated accounts. The repository does not contain those policies or schema.
Profile writes assume a unique `user_id`; task/note/snapshot IDs must accept text.

This client implementation does not provide a transaction across cloud tables or
an atomic server-side merge of JSON profile fields. Simultaneous writers on
different devices can still overwrite the same record or race profile merges.
A remote device, an old application version, or a server write whose outcome is
unknown after a network abort cannot be fenced permanently by browser locks.
Server-side version checks/reset fencing and atomic profile merge RPCs are the
next step for guarantees across devices. Do not claim those guarantees from the
mocked tests. Do not exercise reset against real user data during verification.
