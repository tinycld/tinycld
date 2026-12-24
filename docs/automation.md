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
fire for that trigger** (org rules are unaffected). On Ferrobase, the catalog
marks such a trigger `orgOnly`. The rule builder then hides it from a member,
and warns an owner or admin who picks it for a personal rule. The server refuses
such a personal rule at the save, and when it goes on (`trigger_org_only`).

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
- A rule has a limit of emails for one hour. All the personal rules of one
  person together have a second limit. The next email is skipped. A rule that
  is deleted and made again does not start a new hour for the person. A rule of
  the organization has only its own limit.
- **An email of a rule has no `Auto-Submitted` header until G14 closes,**
  because `mail.send` takes no headers. So the automatic reply of another
  server can answer it, and can start the rule again. Until then, the limit of
  the rule is what stops such a loop. `automaticHeaders()` in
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
- The post has our own webhook format: see "Receiving webhooks". So a webhook
  source of another TinyCld server takes it. `X-TinyCld-Delivery` has the id of
  the delivery, and `X-TinyCld-Timestamp` has the time in seconds since 1970.
  There is no `X-TinyCld-Event`. With a secret, `X-TinyCld-Signature-256` has the
  signature. The secret is nowhere else in the request. Without a secret there
  is no signature. "Check a post of a rule" below has an example with values.
- The address starts with `https://` or `http://`, and has no user name. A
  placeholder can be in the path, the query or the fragment, and not in the
  host. Each value is escaped with `encodeURIComponent`, so it cannot add a part
  to the address. The sign `%` of the rule itself must be `%25`.
- The server refuses a private address, also when a name has one. The exception
  is a range that the operator opens with `fetch.allowCidr`: each member can
  then post to the addresses in it with a rule. The server follows no redirect.
  Each failure of the network has the text "The address did not
  answer.", and a status outside 2xx is an error with its number. The history
  never shows the answer.
- The posts have the same two limits as the emails, with their own numbers.

### Check a post of a rule

A receiver on another server makes the same signature and compares. With the
secret `a-secret-of-the-rule`, core sends for example these headers and this
body:

```
X-TinyCld-Delivery: 0b7f4a52-6c1d-4e9b-9d3a-5f2e8c7a1b60-0
X-TinyCld-Timestamp: 1767225600
X-TinyCld-Signature-256: sha256=b9e04be24c4c3f38ddeeddf1b35adde27e12fe06847f55cd21a5f6f757bfe44c

{"collection":"widgets/orders","record":{"title":"A new order"},"rule":{"id":"rule-1","name":"Tell the shop"}}
```

The signed text has four lines, and then the bytes of the body: `v1`, the id, the
time and the event. A post of a rule has no event, so the fourth line is empty.
No line feed comes after the body.

```
v1
0b7f4a52-6c1d-4e9b-9d3a-5f2e8c7a1b60-0
1767225600

{"collection":"widgets/orders","record":{"title":"A new order"},"rule":{"id":"rule-1","name":"Tell the shop"}}
```

The signature is the HMAC-SHA-256 of this text with the secret as the key, in
hexadecimal. In JavaScript for Node:

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

// `body` has the bytes as they came. Do not parse and write the JSON again: one other space changes the signature.
export function isFromTinyCld(headers, body, secret, now = Date.now()) {
    const id = headers['x-tinycld-delivery'] ?? ''
    const time = headers['x-tinycld-timestamp'] ?? ''
    const event = headers['x-tinycld-event'] ?? ''
    // An old post that somebody sends again
    if (!(Math.abs(now / 1000 - Number(time)) <= 300)) return false
    const hmac = createHmac('sha256', secret)
    hmac.update(`v1\n${id}\n${time}\n${event}\n`).update(body)
    const expected = Buffer.from(`sha256=${hmac.digest('hex')}`)
    const given = Buffer.from(headers['x-tinycld-signature-256'] ?? '')
    return given.length === expected.length && timingSafeEqual(given, expected)
}
```

Keep the id of each post for a time, and ignore a post with an id that you have.

### The limits

**The numbers of these limits are in one file,**
`packages/core/server/internal/automation/limits.ts`. To change a limit, change
its number there. The text for the person and the tests use the same number.

**The file also has the number of rules of one person.** It is the number of
personal rules that are on for one trigger. A save refuses one more with the
code `too_many_rules`. The person must turn another rule off first. A rule that is
off is not counted, and a rule of the organization has no such limit. The reason
is that one transaction writes the runs of all the rules of a person for an
event. It has 1 s for this. Only after a failure does the server write them in
smaller parts.

**Each of the two sends one time at most.** When the server stops during the
send, nobody knows if the message left. So the run shows "The server stopped
during this action. It was not repeated.", and the rule goes on with its next
action.

**A demo account must send nothing outside.** The two actions do not check this
yet. Each one gets the check when G10 closes.

## The action that sends a notification

This section describes the server on Ferrobase.

**`core:notify`** (`title`, `body`, `url`) sends one notification of the type
`automation` to the owner of the rule, and to no other person.

- The placeholders give only the values that the owner could read at the event.
  A rule of the organization sees each field that the trigger declares. The
  step sends nothing when the owner is disabled now, or may not use such a rule
  any more.
- A title that is empty after the placeholders have their values is an error of
  the step. A title or a text that is too long loses its end.
- The link is optional. It is a page of the app, which starts with `/a/` or
  `/p/`. A placeholder can only be after that part, and its value is escaped
  with `encodeURIComponent`. The sign `%` of the rule itself must be `%25`. The
  save refuses each other text, and a link of more than 1,000 characters without
  its placeholders. When a value makes the link unsafe, such as `..` or a value
  with a `/` in the path, or too long, the step is an error.
- The notification has the record of the event as its subject, so a package that
  takes the access away can withdraw it. After a delete there is no subject.
- The step is skipped when the record is gone since the event. For a personal
  rule, it is also skipped when the owner of the rule cannot read the record
  now. The package withdrew its notifications before this step, so nothing would
  take this one away. A rule on a delete and a run with no record do not have
  this check.
- The step is done when the notification is in the queue. It is also done for a
  person who switched this type off, who gets nothing.
- A step that runs again sends no second notification. So this action has no
  limit for an hour.

## An event that is slow

This section describes the server on Ferrobase.

One job starts the rules for an event. It has five attempts, in about 150 s.

- **Each new attempt writes fewer runs.** The sizes are 100, 25, 6 and 1. A next
  job does the rest, and its size grows again when the writes are fast. The
  rules and their actions keep their order.
- **A slow record does not stop the others.** After a failure, each record of the
  job gets a job of its own. This needs one record for which `accepts` and
  `owners` work. If they fail for each record that the attempts ask for, these
  records end. The other records of the job get one more job, one time only.
- **The last attempt evaluates no rule.** It starts the rules that come next.
  The rule at which the attempts ended gets an error in its history:
  - "The server could not finish this rule in time." The evaluation of the rule
    ended the attempts. This counts as a failure of the rule.
  - "The server was too slow to run this rule. The rule did not cause this." The
    write of the run ended the attempts. This does not count.

  A rule that went off in this time gets no error, and the other rules go on.
- **`accepts` and `owners` have 2 s for each call.** The number is `PACKAGE_TIME`
  in `limits.ts`. A loop with no wait does not see this limit. The server ends
  it after 1 s.
- **An error of `accepts` or `owners` is no failure of a rule.** When all the
  attempts end in one of them, the events of the job end. The rules get the error
  "The server could not find out if this event is for this rule." It does not
  count. Each rule gets it one time in an hour at most.
  - A personal rule gets it only if `owners` works, and if its owner can read the
    record. If `owners` fails, only the log says it.
  - The owner and the admins of the organization get a notification of the type
    `automation_disabled`. It comes one time in a day at most for each trigger.
    It names the package and the trigger, and no record.
- **A run that no job can end gets an error after 30 days.** A job of each day
  does this. It does not count.

## A rule that goes off

This section describes the server on Ferrobase.

A rule that fails 20 times in a row goes off. The server then writes a line in
the log and sends a notification of the type `automation_disabled` to the owner
of the rule. The text has the name of the rule and says where to turn it on
again. It has no value of a record and no text of an error: those are in the
history of the rule. When a rule of the organization goes off, and its owner is
disabled or is no owner or admin of the organization any more, each
administrator gets the notification. A rule that goes off again later tells
again.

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

## Receiving webhooks

On Ferrobase, a package receives the webhooks of an outside server with
`provideWebhookSource`: see "Registry registration" in `CONVERSION.md`.

Core checks the signature, knows a repeat, limits the deliveries and starts the
job. It writes no record of a package. The package decides what a delivery
means, because it has the collections and their rules.

**Our own format** is the default. A sender gives these headers:

| Header | Value |
|---|---|
| `X-TinyCld-Delivery` | The id of the delivery |
| `X-TinyCld-Timestamp` | The time of the send, in seconds since 1970 |
| `X-TinyCld-Event` | The name of the event. Optional |
| `X-TinyCld-Signature-256` | `sha256=<hex>`, the HMAC-SHA-256 of the signed text |

The signed text is `v1`, the id, the time and the event, each with a line feed
after it, and then the bytes of the body. With no event, its line is empty. The
id and the event have only ASCII characters, and no space at the start or the
end. To send a delivery from a shell:

```sh
id='order-1234-closed'
time=$(date +%s)
event='order.closed'
body='{"order":"1234"}'
signature=$(printf 'v1\n%s\n%s\n%s\n%s' "$id" "$time" "$event" "$body" |
    openssl dgst -sha256 -hmac "$SECRET" -r | cut -d ' ' -f 1)
curl "https://<server>/api/core/webhooks/acme-orders" \
    -H "X-TinyCld-Delivery: $id" \
    -H "X-TinyCld-Timestamp: $time" \
    -H "X-TinyCld-Event: $event" \
    -H "X-TinyCld-Signature-256: sha256=$signature" \
    --data-binary "$body"
```

- **To repeat a delivery,** sign it again with the same id and a new time. The
  answer is then 200 with `duplicate: true`.
- **The time can differ from the clock of the server by 5 minutes at most.**
  Core deletes the id of a delivery after 7 days. Without the time, a person who
  has an old signed request could then send it again as a new one.
- A wrong signature and a wrong time give the same 403. The log of the server
  says which one it was.

**The format of an outside sender,** such as GitHub, is for a sender that cannot
use our own format. The source then has the part `external`. The signature is of
the body only, so it protects less: see `CONVERSION.md`.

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
