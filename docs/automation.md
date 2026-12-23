# Automation: writing triggers and actions for your package

**This describes the old server.** On Ferrobase, a package gives its triggers and actions with `provideAutomation`: see "Registry registration" in `CONVERSION.md`.

How a package plugs into the workflow-rules system: declare **triggers**
(events users can build rules on) and **actions** (things rules can do) as
pure data, and core does the rest — the engine listens, evaluates each
user's rules, executes actions, and logs every run to `rule_runs`; the
builder UI renders your catalog with zero package-side UI code.

Reference implementation: mail (`mail/tinycld/mail/automation.ts`,
`mail/server/automation.go`). User-facing docs live in the in-app help
(`core:rules`, `mail:rules`); this document is for package authors.

## The one-file declaration

1. Point the manifest at a definitions module:

   ```ts
   automation: { definitions: 'automation' },
   ```

2. Add the matching exports-map entry in `package.json`:

   ```json
   "./automation": "./tinycld/<slug>/automation.ts",
   ```

3. Write `tinycld/<slug>/automation.ts` — a default-exported, **pure-data**
   object, typed against your generated schema:

   ```ts
   import type { AutomationDefinitions } from '@tinycld/core/lib/automation/types'
   // Relative, NOT the ~/ self-alias: this module is config-reachable
   // (imported by the generated tinycld.config.ts under the app shell's
   // tsconfig, where your self-alias doesn't resolve) — same reason
   // collections.ts imports './types'.
   import type { MailSchema } from './types'

   const automation = {
       triggers: [
           {
               id: 'message-received',
               label: 'A message arrives',
               collection: 'mail_messages',
               on: 'create',
               fields: ['subject', { key: 'sender_email', label: 'Sender' }],
           },
       ],
       actions: [ /* … */ ],
   } satisfies AutomationDefinitions<MailSchema>

   export default automation
   ```

The schema generic makes collection and column references compile-checked —
a typo'd field name fails your package's typecheck. The generator
additionally validates every definition structurally at generate time
(kebab-case ids, unique ids, param references, no synthetic triggers outside
core) and **fails the build** on violations, then materializes the merged
definitions to `server/automation_defs.json` for the Go engine. `import
type` only; the module must stay JSON-serializable data.

Everything is referenced by qualified ref: `<slug>:<id>`, e.g.
`mail:message-received`, `core:apply-label`.

## Triggers

A record trigger names a collection and an operation:

| Field | Meaning |
|---|---|
| `id`, `label` | kebab-case id; the human sentence ("A message arrives"). |
| `collection`, `on` | Which collection, and `create` \| `update` \| `delete`. |
| `watch` | Update triggers only: fire only when one of these columns changed. |
| `fields` | Curated allowlist of columns exposed to conditions, templates, and run summaries. Entries are bare keys or `{ key, label }` overrides (labels default to humanized column names). **Omit to expose every column** (plus `created`/`updated`). |
| `ownerField` | Overrides owner auto-detection (see *Personal-rule scoping*). |

Exposure is a **security surface**: hidden and system columns are filtered
out everywhere (templates, summaries, condition evaluation, the client
catalog) even if you name them explicitly — autodate timestamps are the one
sanctioned system exception. Columns with no condition operators (`json`,
`file`) are skipped automatically. Conditions on non-exposed fields fail
closed at evaluation time, so curate `fields` freely.

Synthetic triggers (`core:schedule`, `core:manual`) are core-only; the
generator rejects them in feature packages.

### Trigger filters: when a row is not an event

If your collection carries rows the trigger's *semantics* exclude, register
a filter from your Go `Register(app)` — it gates the event for **all** rule
scopes (org and personal):

```go
automation.RegisterTriggerFilter("mail:message-received", func(app core.App, record *core.Record) bool {
    return messageIsInbound(record) // drafts and outbound sends are not "received"
})
```

Without one, every matching create/update/delete dispatches. Mail's filter
exists because `mail_messages` rows include drafts and outbound sends —
"a message arrives" must not fire on them.

### Personal-rule scoping (owner resolution)

A personal rule fires only on events that belong to its owner. The engine
resolves owners by, in order: a registered resolver, the trigger's declared
`ownerField`, then auto-detection (the first of `user`/`owner`/`author`
that is a relation to `users`). If none resolves, **personal rules never
fire for that trigger** (org rules are unaffected).

Collections without a direct user FK (e.g. mail's shared mailboxes) register
a resolver from `Register(app)`:

```go
automation.RegisterOwnerResolver("mail:message-received", func(app core.App, record *core.Record) []string {
    return mailboxMemberIDs(app, record) // thread → mailbox → members; nil on malformed data, never an error
})
```

Return every user id the event belongs to; the engine set-matches rule
owners against it. Returning the wrong owner fires other users' personal
rules on this data — treat resolvers as security code.

## Actions

Two kinds. **Record-ops** are declarative database writes the core engine
executes itself — no handler to register, though a relation param still
needs its authorizer (see **Record-level authorization** below):

```ts
{
    id: 'move-to-folder',
    label: 'Move to folder',
    kind: 'record-op',
    collection: 'mail_messages',
    op: { type: 'update', target: 'trigger-record', set: { folder: { param: 'folder' } } },
    params: [{ key: 'folder', field: 'folder' }],
}
```

- `op.type`: `create` (a new record in `collection`), or `update`/`delete`
  with `target: 'trigger-record'`. Trigger-record ops are only offered for
  triggers on the same collection — cross-package compatibility is
  structural, never enumerated.
- `op.set` values: `{ param: '<key>' }` (rule author supplies it),
  `{ context: 'record-id' | 'collection' | 'owner' }` (engine-provided), or
  a literal.
- Params with `field: '<column>'` inherit the column's type, relation
  target, and select options; novel params declare `type` (`text`,
  `number`, `boolean`, `date`, `select`, `relation`). A novel `relation`
  param must also declare `relationTarget: '<collection>'` — the generator
  rejects one without it (there is no column to inherit a target from, and
  a targetless relation param renders a picker over nothing). Every text
  param accepts `{{field}}` placeholders filled from the trigger's exposed
  fields — no opt-in flag; relation params are never template-substituted
  (ids are picker-chosen, and letting trigger content pick the id would be
  an injection channel). A placeholder for a relation field renders the
  name of the record it points at, not its id — the same name the record
  picker shows (see **The catalog** below), and a multi relation renders
  every name, comma-separated. A record that is gone, or that the rule
  owner's view rule refuses, renders its id. The generator copies every
  manifest's `recordLabels` into `automation_defs.json` for this. The ids
  stay in the `core:post-webhook` payload.

**Native actions** dispatch to a Go handler you register in `Register(app)`
(mirrors `$`-binding registration — must run before hooks load):

```ts
{ id: 'send-message', label: 'Send a message', kind: 'native',
  params: [{ key: 'to', type: 'text' }, { key: 'subject', type: 'text' }] }
```

```go
automation.RegisterAction("mail:send-message", func(app core.App, req automation.ActionRequest) error {
    // req.Params are template-substituted strings; req.Record is the trigger
    // record (nil for scheduled/manual rules); req.OwnerID is the rule's owner.
    return sendFrom(app, req.OwnerID, req.Params)
})
```

Native-action caveats:

- **Available wherever your package's Go is linked.** Every deployment
  shape links feature Go — a managed deployment builds a per-org artifact
  from exactly that org's package set, so your handler exists wherever
  your package is installed. The catalog marks an
  action whose handler is absent (package removed / not installed)
  unavailable and the UI greys it out ("needs <pkg>") —
  declared-but-unregistered is a supported state, not an error.
- **Handlers self-enforce access** — see **Record-level authorization**
  below for what the engine gates for you (relation params, trigger-record
  writes) and what stays your job (everything else).
- **A write to a trigger-bound collection must go through
  `MarkEngineWrite`** or your handler's own output re-fires the trigger that
  invoked it, with no depth to terminate on. See **Record-level
  authorization** below.
- Returning an error records the action as failed in `rule_runs` and
  continues to the rule's later actions (mail-filter semantics).
- Returning `automation.Skip(reason)` (wrapped or not) records the action as
  `skipped` with the reason, for an action that chose not to act. Run
  history shows "Skipped" and the reason; a skip is not a failure, so it does
  not count toward auto-disable.

## The two actions of core that leave the server

This section describes the server on Ferrobase.

**`core:send-email`** (`to`, `subject`, `body`) sends one plain text to one
address.

- The recipient is one bare address after the placeholders have their values.
  A list, a name in front of the address and a line end are errors.
- In the subject, each line end and each hidden character becomes a space. An
  empty subject becomes "(no subject)".
- Before the send, core asks `sendGuards.<address>` of each package that has
  one for the collection of the trigger record. A text is the reason why the
  email is skipped. When the function throws, or when the record is gone, the
  email is not sent. A package whose collection has mail that a machine can
  write gives such a function, so that a rule does not answer it.
- A rule sends at most 20 emails in one hour. All the personal rules of one
  person together send at most 60. The next one is skipped. A rule that is
  deleted and made again does not start a new hour for the person. A rule of
  the organization has only its own limit.
- **An email of a rule has no `Auto-Submitted` header until G14 closes,**
  because `mail.send` takes no headers. So the automatic reply of another
  server can answer it, and can start the rule again. Until then, the limit of
  20 emails is what stops such a loop. `automaticHeaders()` in
  `packages/core/server/internal/automation/automatic-headers.ts` has the
  headers for that time.

**`core:post-webhook`** (`url`, `secret`) sends one `POST` with a JSON body:

```json
{
    "collection": "widgets/orders",
    "record": { "title": "A new order", "customer": "<id>" },
    "rule": { "id": "<id>", "name": "Tell the shop" }
}
```

- `record` has the fields that the rule may see, by the names of the fields. A
  relation is an id, and a date is a number: milliseconds since 1970 UTC. An
  extra field of the trigger has its key, `fields.<key>`. A run with no record
  has only `rule`.
- With a secret, the header `X-TinyCld-Signature-256: sha256=<hex>` has the
  HMAC of the bytes of the body. The receiver calculates it again and compares.
  The secret is nowhere else in the request.
- The address starts with `https://` or `http://`, and has no user name. A
  placeholder can be in the path, the query or the fragment, and not in the
  host. Each value is escaped with `encodeURIComponent`, so it cannot add a part
  to the address.
- The server refuses a private address, also when a name has one. The exception
  is a range that the operator opens with `fetch.allowCidr`: each member can
  then post to the addresses in it with a rule. The server follows no redirect.
  Each failure of the network has the text "The address did not
  answer.", and a status outside 2xx is an error with its number. The history
  never shows the answer.
- A rule posts at most 60 times in one hour. All the personal rules of one
  person together post at most 300 times. The next one is skipped. A rule of the
  organization has only its own limit.

**Each of the two sends one time at most.** When the server stops during the
send, nobody knows if the message left. So the run shows "The server stopped
during this action. It was not repeated.", and the rule goes on with its next
action.

**A demo account must send nothing outside.** The two actions do not check this
yet. Each one gets the check when G10 closes.

## Record-level authorization

The engine runs actions with system authority: record-ops write with a
superuser `Save`, and native handlers receive a superuser-powered `app`.
PocketBase collection rules therefore do NOT protect anything on this path —
whatever check a write needs has to happen in engine or package Go. The
division of labor:

**The engine gates two things: relation params, and writes to the trigger
record.** Everything else is the handler's job.

### Relation params

A relation param's value is a caller-supplied record id (the rule JSON is
client-authored; the picker is a convenience, not a boundary). Before an
action of either kind runs, every non-empty relation param passes two
fail-closed layers:

1. **The floor (engine-owned, generic):** the rule owner must pass the
   target collection's own `viewRule` for the referenced record, evaluated
   as the owner (`CanAccessRecord`). Missing record, failed rule, or a
   locked (nil) rule refuses the action. This proves the owner may *see*
   the record — nothing more. Rule branches needing request context beyond
   auth (e.g. a share-link token header) correctly evaluate false:
   automation acts as the rule owner, never as an anonymous link holder.
2. **Your registered `RelationAuthorizer` (required):** the write-level
   question — may this rule file into that folder, assign that user, move
   to that list — is package semantics the engine cannot know. Declaring a
   relation param without registering its authorizer is refused at
   execution and greys the action out in the catalog, so the question gets
   answered in code, not assumed:

   ```go
   automation.RegisterRelationAuthorizer("drive:move-to-folder", "parent",
       func(app core.App, req automation.ActionRequest, id string) error {
           return destinationWritableBy(app, req.OwnerID, id)
       })
   ```

   A deliberate pass is fine when the collection's own model is org-wide —
   core's `apply-label` authorizer returns nil with a comment saying why
   (labels are org-wide by design). The point is that the decision is
   written down where review can see it.

### Trigger-record writes

A record-op with `target: 'trigger-record'` mutates or deletes the record the
trigger fired on. The record wasn't chosen by the rule author, but the write is
still a superuser one, so the engine applies its own floor: **the rule owner
must pass the collection's `updateRule` (or `deleteRule`) for that record.** A
nil rule means superuser-only in PocketBase and is refused rather than waved
through.

This is what stops a rule owner who can merely *see* a record from moving or
deleting it through automation when the same edit through the UI is refused —
a trigger fires for a whole audience (an org rule, a shared mailbox, a team
board), so "the owner may write this package" is not the same question.
`checkPersonalAccess` does not cover it: that is a package-level `pkgaccess`
floor, never a per-record one.

Register a `TriggerRecordAuthorizer` when the collection's own rules are looser
than its write semantics — it runs after the floor:

```go
automation.RegisterTriggerRecordAuthorizer("boards:move-card",
    func(app core.App, req automation.ActionRequest, record *core.Record) error {
        return cardMovableBy(app, req.OwnerID, record)
    })
```

Unlike a relation param's authorizer this one is optional: the floor is
meaningful on its own here, because the record came from the trigger rather
than from client-authored rule JSON.

### Native handlers that write trigger-bound collections

A record-op's writes are stamped with provenance automatically, which is how a
rule's own output stops re-firing the rule that produced it (`maxChainDepth`).
The engine cannot do that for a native handler — it hands you an `app` and
never sees your `Save` — so an unstamped write reads as an ordinary user edit
and re-fires the trigger with depth 0, forever.

**If your handler writes to a collection any installed trigger watches, perform
that write through `MarkEngineWrite`:**

```go
record.Set("id", core.GenerateDefaultRandomId()) // the sentinel is keyed by id
return automation.MarkEngineWrite(req, record.Id, func() error {
    return app.Save(record)
})
```

It stamps `req`'s rule id and depth, runs the write, and removes the stamp
again if the write fails (so a failed attempt can't suppress the next genuine
user edit of that record). `calendar/server/automation.go`'s
`actionCreateEvent` is the reference: `calendar:event-added` watches
`calendar_events`, the very collection it creates into.

**Everything else stays the handler's job.** The floor+authorizer pair
covers ids the *engine* hands you; records your handler looks up itself,
text params that name things (recipients, addresses), and who an action
acts *as* are still yours to check — `checkPersonalAccess` applies
`pkgaccess` to personal-rule record-ops only, deliberately: it is a
package-level floor that answers "may this user write to this package at
all", never *which record*, and every real bug this system has produced
was a which-record bug. Reference implementations worth copying:

- `mail/server/automation_actions.go` — `actionAudience`/`applyToAudience`
  (org rules act on all mailbox members, personal rules only as a
  still-current member) and `ruleRecipient` (a rule may not mail the
  mailbox's own addresses — the self-feeding-loop check).
- `calendar/server/automation.go` — `ownedCalendarFor` +
  `writableCalendarRoles` (rule-created events land only on a calendar the
  owner can write, mirroring the collection's create rule the superuser
  path bypasses).
- `text/server/automation.go` / `calc/server/automation.go` — delegate to
  core's `driveshare.ParticipantIDs` rather than re-deriving sharing rules
  (a second copy would drift, and an over-reporting resolver fires other
  users' rules on documents they cannot see).
- `boards/server/automation.go` — `cardOwnerResolver` (project membership
  scopes which personal rules fire at all).

## Execution semantics you inherit

Package authors don't implement any of this, but should know it:

- Org rules run before personal rules, each ordered by the user's `order`;
  `stop_processing` halts downstream rules. Org rules execute with system
  authority (admin-authored); personal record-ops are pkgaccess-checked as
  the owner.
- Engine writes carry provenance: a rule never re-fires on its own write,
  and action→trigger cascades cap at depth 3 (logged as
  `chain-depth-exceeded`).
- Actions time out at 30s (abandoned, not killed — don't write handlers
  that hold locks past that).
- Every dispatch writes a `rule_runs` row (matched or not); runs are pruned
  to 200 per rule; ~20 consecutive fully-failed runs auto-disable the rule
  and notify its owner.
- Condition operators are typed (text ops case-insensitive; `is`/`is_not`
  match any element of multi-value fields; dates accept PB datetime, bare
  date, or RFC3339).

## Your ingress must finish before it fires a trigger

**If your package writes records around the one a trigger watches, wrap that
write path in `app.RunInTransaction`.** This is the one execution detail that
*is* your responsibility, and getting it wrong produces a rule that reports
success and does nothing visible.

Dispatch is bound to `OnRecordAfterCreateSuccess` (and the update/delete
equivalents). Outside a transaction that hook fires *the instant the record is
saved* — while the rest of your ingress function is still running. Rule actions
then execute on a worker goroutine, concurrently with your remaining writes.

Mail hit this. Its inbound path stored the message (firing the trigger), then
wrote each recipient's `mail_thread_state` with `folder: "inbox"`. A
`mail:move-to-folder` action archived the thread, and delivery's write landed
afterwards and put it back:

```go
storeMessage(app, thread.Id, stored)   // fires the trigger; actions start
...
ensureThreadState(app, thread.Id, userID, "inbox", false)  // clobbers the action
```

The run logged `matched: true` with `status: "ok"`. Nothing was red — no error,
no failed test — and the message simply stayed in the inbox.

The fix is structural, because `OnModelAfterCreateSuccess` is *"delayed and
executed only AFTER the transaction has been committed"* and is **not**
triggered on rollback:

```go
return app.RunInTransaction(func(txApp core.App) error {
    // every write for this delivery, using txApp
    return nil
})  // hook fires here, once, over settled state
```

Two properties you get for free: rules fire exactly once with all related rows
in place, and a failure partway through means rules never fire at all rather
than firing against a half-written record.

Reordering so the triggering save comes last also works, but leaves the
ordering load-bearing — the next person to add a write to that function
reintroduces the bug. Prefer the transaction.

Worth checking in your package: bulk importers that save in a loop (each
iteration is a dispatch), and any path that writes a parent/summary record
after the child rows.

## The catalog (how the UI learns about you)

At boot the engine resolves every declared trigger/action against live
collection metadata — field types, relation targets with display-field
heuristics, select options, native availability — and materializes rows
into the read-only `automation_catalog` collection. The builder UI
live-queries it; you never write catalog code. Consequences worth knowing:
relation params and relation-field conditions get a record picker
automatically. The picker, and a `{{placeholder}}` for a relation field,
names each record by the `recordLabels` entry the target's package declares
in its manifest (see [packages.md](packages.md#field-reference)); without
one, by a display field chosen from
`name`/`title`/`label`/`subject`/`display_name`/`email`/`username`, else the id;
an action on a collection that doesn't exist in the deployment shows as
unavailable rather than vanishing.

## Receiving webhooks (`webhookin`)

`core:post-webhook` is the outbound half of this story; `webhookin` is the
inbound half — a package that wants to *receive* a provider's callbacks
mounts nothing of its own. Core already exposes one route,
`POST /api/webhooks/{source}`, and a package claims a name under it from its
own `Register(app)` — the same inversion `oauth.RegisterPackage` and
`search.RegisterSources` use, so core still names no package:

```go
webhookin.Register("acme-tasks", webhookin.Source{
    Secret: func(app core.App, r *http.Request) (string, error) {
        return acmeWebhookSecret(app)
    },
    SignatureHeader: "X-Acme-Signature-256",
    EventHeader:     "X-Acme-Event",
    DeliveryID:      func(r *http.Request) string { return r.Header.Get("X-Acme-Delivery") },
    Handle:          handleAcmeDelivery,
})
```

`Secret` is a func rather than a string because the signing secret lives in
the database — per-deployment and rotatable — so it has to be read per
request, not captured at boot. `SignatureHeader` and `EventHeader` name the
provider's own header conventions (default `X-TinyCld-Signature-256` for the
signature); `DeliveryID` extracts the provider's per-delivery id, the replay
dedupe key; `Handle` interprets one verified delivery.

**The signature is the authentication**, not a bonus check on top of one.
The route carries no session and no OAuth token — a provider has neither —
so every request arrives looking identical to a forged one, and the HMAC is
the only thing that tells them apart. That is also why an unconfigured or
blank secret is *refused* rather than treated as "no secret configured, skip
the check": treating absence as permission would mean a package that forgot
to wire up its secret silently accepted unauthenticated writes instead of
loudly failing to receive anything.

`Delivery.Body` carries the raw request bytes, not a decoded struct, because
the signature is computed over those exact bytes — re-encoding a parsed
payload would not round-trip byte-for-byte and would invalidate any
signature a handler wanted to verify again downstream.

A repeated delivery id (a provider's own retry) returns `{"duplicate":
true}` with a 200 rather than reprocessing it — a retry of work already done
is success, and any other status just invites the provider to keep sending
it. A handler error, by contrast, returns 500 so a well-behaved provider
retries; the delivery id is already claimed by then, so that retry reads as
a duplicate, which is deliberate — a handler that failed halfway must
reconcile on its own terms rather than have the same payload replayed into
it.

**Transport only.** `webhookin` verifies, dedupes, meters and dispatches; it
writes no domain row and knows no collection name. Interpretation — "this
payload means link these two records" — belongs to the package that owns
the schema, because that is where the access rules live. A generic "any
webhook may write any collection" facility would route around those rules
entirely, which for a rule-first package is its whole authorization story.

## Verifying your declarations

- `pnpm exec tinycld-pkg typecheck` in your member catches bad
  collection/field refs; `pnpm run packages:generate` from `tinycld/` runs
  the structural validation and materializes the defs (inspect
  `server/automation_defs.json`).
- Go-side registrations (`RegisterAction`, `RegisterOwnerResolver`,
  `RegisterTriggerFilter`) are unit-testable against real migrations — see
  `mail/server/automation_test.go` and core's
  `core/server/automation/*_test.go` for the `rlstest` idiom.
- E2E: drive the builder UI and use your package's real ingress (mail uses
  its inbound webhook helper) — never raw PB writes. `mail/tests/rules.spec.ts`
  is the reference.
- **Assert the visible effect, not the run row.** `rule_runs` saying
  `matched: true` / `status: "ok"` only proves the action was called — it
  survives the ingress race above, and it survives an action that writes
  somewhere no view reads. Assert what the user would see: the row appears in
  the destination, and is gone from where it was.

## Gotchas

- `automation.ts` imports its own types **relatively** (`./types`), never
  via the `~/` self-alias — the module is loaded under the app shell's
  tsconfig.
- Never import another sibling from `automation.ts` (or anywhere) — the
  lean-shell rule applies; cross-package reach happens through record-ops
  on your own declared collections and core's built-ins.
- An action that writes rows some UI never reads is worse than no action:
  the rule "succeeds" and the user sees nothing. Verify the full loop
  (trigger → action → visible effect) before declaring — the known
  `core:apply-label`-on-`mail_messages` gap (message-scoped assignments vs
  mail's thread-scoped label views) is the cautionary tale.
- Definitions are data, not migrations — you may evolve them freely within
  a version, but renaming an `id` orphans existing rules (they surface as
  "needs <pkg>" / unknown-ref runs). Treat published trigger/action ids as
  API.
