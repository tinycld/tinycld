# Automation: the triggers and actions of your package

A user makes rules: "when an order is added, send me a notification". Your
package gives **triggers** (the events of its records) and **actions** (what a
rule can do) to core. Core does the rest: it shows them in the rule builder,
finds the rules of an event, runs their actions and keeps the history.

While the app is turned off, or its terms are not accepted, the rule builder does
not offer its triggers and actions. This does not stop the rules that use them
already, so your server code must work for an app that is closed.

This document is for the author of a package. "Registry registration" in
[CONVERSION.md](../CONVERSION.md) has each detail, and the names of the old Go
functions. The help of the user is in `packages/core/help/rules.md`.

## A full example

The file is `server/automation.ts` of the package. `server/index.ts` has the line
`import './automation'`. This is the code of the package `automationstub` in
`tests/fixtures/packages/`, and the tests of core run it.

```ts
import { db, hooks, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
import type { AutomationDefinitions } from '@tinycld/core/shared/lib/automation/types'
import { shape } from './shape'

const GIZMOS = 'automationstub/gizmos'

const definitions: AutomationDefinitions = {
    triggers: [
        {
            id: 'gizmo-added',
            label: 'A gizmo is added',
            collection: GIZMOS,
            on: 'create',
            // The schema has a read rule for the note. A personal rule sees it only when its owner may read it
            fields: ['title', 'private_note'],
        },
        {
            id: 'gizmo-renamed',
            label: 'A gizmo gets another title',
            collection: GIZMOS,
            on: 'update',
            watch: ['title'],
            fields: ['title'],
        },
        {
            id: 'gizmo-deleted',
            label: 'A gizmo is deleted',
            collection: GIZMOS,
            on: 'delete',
            fields: ['title', 'private_note'],
        },
        {
            id: 'gizmo-paired',
            label: 'A gizmo gets a twin',
            collection: GIZMOS,
            on: 'update',
            watch: ['twin'],
            // A condition picks the twin among the gizmos that are not shared
            fields: ['title', { key: 'twin', label: 'Twin', relationMatch: { shared: false } }],
        },
    ],
    actions: [
        {
            id: 'add-gizmo',
            label: 'Add a gizmo',
            kind: 'record-op',
            collection: GIZMOS,
            op: { type: 'create', set: { title: { param: 'title' }, owner: { param: 'owner' } } },
            params: [
                { key: 'title', field: 'title' },
                { key: 'owner', field: 'owner' },
            ],
        },
        {
            id: 'rename-gizmo',
            label: 'Rename the gizmo',
            kind: 'native',
            params: [{ key: 'title', type: 'text', required: true }],
        },
        {
            id: 'follow-gizmo',
            label: 'Follow a gizmo',
            kind: 'native',
            params: [
                {
                    key: 'gizmo',
                    label: 'Gizmo',
                    type: 'relation',
                    relationTarget: GIZMOS,
                    relationMatch: { shared: false },
                },
            ],
        },
    ],
}

const isId = (value: unknown) => typeof value === 'string'

provideAutomation('automationstub', definitions, {
    server: { db, hooks, rpc },
    schema: shape,
    triggers: {
        // The two other triggers belong to the user in the field `owner`
        'gizmo-added': {
            ownerFields: ['watcher'],
            owners: ({ owner, watcher }) => [owner, watcher].filter(isId),
        },
    },
    actions: {
        // The create rule of the collection says for whom a user may add a gizmo
        'add-gizmo': { mayUseRecord: { owner: async () => true } },
        // Core asked first that the owner of the rule reads the gizmo. Nothing to do here
        'follow-gizmo': { run: async () => {}, mayUseRecord: { gizmo: async () => true } },
        'rename-gizmo': {
            async run({ params: { title = '' }, trigger, record, write, skip }) {
                if (record === null || trigger.collection !== GIZMOS) {
                    return skip('There is no gizmo.')
                }
                if (record.title === title) return skip('The gizmo has this title.')
                // `write` has the rules of the owner of the rule, so the update rule of the collection decides
                await write(tx => tx.update(GIZMOS, record.id, { title }))
            },
        },
    },
    sendGuards: {
        [GIZMOS]: ({ title }) => (title === 'automatic' ? 'A machine made this gizmo.' : null),
    },
    recordLabels: { [GIZMOS]: ({ title }) => `gizmo ${title}` },
})
```

The file `server/shape.ts` has the fields that the rules use, because server code
cannot import the value of `schema.ts`:

```ts
import type { SchemaShape } from '@tinycld/core/server/automation/registry'

/** The fields that the rules use. Server code cannot import the value of `schema.ts`, so a test compares the two. */
export const shape: SchemaShape = {
    'automationstub/gizmos': {
        fields: {
            title: { type: 'text' },
            private_note: { type: 'text', hasReadRule: true },
            owner: { type: 'relation', target: 'users' },
            watcher: { type: 'relation', target: 'users' },
            shared: { type: 'boolean' },
            twin: { type: 'relation', target: 'automationstub/gizmos' },
        },
    },
    users: { fields: { name: { type: 'text' } } },
}
```

## The definitions

They are plain data. A rule names a trigger or an action as `<package>:<id>`, so
do not change an `id` after a release: the rules that use it stop.

- **A trigger** is a create, an update or a delete of a record. `watch` limits an
  update to a change of these fields. `fields` are the fields that a rule sees.
- **A record action** (`kind: 'record-op'`) creates a record, or updates or
  deletes the record of the event. Core does it, and you write no code.
- **A native action** has the function `run`.
- **A param** has a `type`, or the type of a `field` of the collection. The user
  can put a field in the text of a param: `{{title}}`.

The types and their comments are in
`packages/core/shared/lib/automation/types.ts`.

## A record that a rule names

A param of the type `relation`, and a condition on a relation, hold the id of a
record. Core checks both at the save: the person who saves must be able to read
the record, and it must agree with `relationMatch` of the param or of the field.
A value that the save does not change is not checked again.

A run checks a param again, with the access of the owner of the rule, and also
asks `mayUseRecord`. A run does not check a condition: it only compares the id
with the one of the record of the event.

To show names in place of ids in the rule builder, give a picker for the
collection in the client slot `core.recordPickers`. The form is in
`packages/core/client/lib/automation/record-pickers.ts`. The example is
`tests/fixtures/packages/automationstub/client/record-pickers.ts`.

A picker can also show a record that cannot be chosen, with the reason:
`useReasons(ids, 'action' | 'condition')`. It is a help for the eye. The check
at the save is the boundary.

## The parts of `provideAutomation`

| Part | Use |
|---|---|
| `server` | Your own `db`, `hooks` and `rpc`. Core reads and writes your collections only through them |
| `schema` | The fields of each collection that the definitions name, and of the target of each relation. Mark a field with a read rule with `hasReadRule`: without the mark, a person can see a value of a deleted record, or a value from before that this person could never read. So write a test that compares it with `schema.ts`, as `package-entry.test.ts` does |
| `triggers.<id>.owners` | The users to whom an event belongs. Without it, the field `ownerField`, else `user`, `owner` or `author` |
| `triggers.<id>.accepts` | False when a record is not this event, such as a draft of a mail |
| `actions.<id>.run` | The code of a native action |
| `actions.<id>.mayUseRecord` | For each relation param: may the rule use this record? It is necessary, also when the answer is always yes |
| `sendGuards` | A reason to send no email for a record, such as a mail that a machine wrote |
| `files`, `recordLabels` | The files of a record, and its name in a text |

The other parts are in the comments of
`packages/core/server/internal/automation/parts.ts`. An error in an entry stops
the load of the server code, so you see it at the first start.

## Whose access a rule has

**A rule has the access of its owner, never more.**

- A personal rule runs only for an event that belongs to its owner. The owner
  must also be able to read the record. So `owners` cannot show a record to a
  person who may not see it, but a wrong answer starts rules for wrong events.
- A personal rule sees only the fields that its owner may read. This is true for
  the conditions, the placeholders, the history, a webhook and the test of the
  conditions.
- **The values are those of the event, and the right to read is of the time when
  the rule starts.** So a personal rule sees a field with a read rule only while
  its value is still the value of the event. When a person changed the field again
  before the rule started, the field counts as not there: the value from before
  can be one that the owner could never read. A field with no read rule has
  its value of the event for each person who can read the record now.
- An action writes with the rules of the owner. Put each check in the `create`,
  `update` and `delete` rules of the collection. In `run`, use `db` and `write` of
  the context, not `db` of `ferrobase:server`: that one has full authority.
- **Each read of the context asks for the owner again.** When the owner is
  deleted, disabled or without the role during the action, `db.get`, `db.find`,
  `files` and `write` throw, and the action ends with this reason.
- **A rule of the organization sees each field that the trigger names,** also a
  field with a read rule. So name such a field only when a rule needs it. Its
  actions have the access of the owner or admin who has the rule.
- For a deleted record, no personal rule sees a field with a read rule.
- When the access level of a person in your package is not full, the write guard of
  the package (`guardPackageWrites`) also refuses the actions of this person.

## What runs one time, and what can run again

- **An action calls `write` one time.** Make all the writes of the action in its
  callback. A second call is an error, also in a `Promise.all`.
- **A call of `write` that failed counts too.** Do not catch its error and call
  `write` again. When a record can exist already, catch the `conflict` in the
  callback, or call `skip` after the error.
- **`write` happens one time,** also when the step runs again after a stop of the
  server. The callback does not run again then, and `write` gives its stored
  answer. So the answer must be JSON.
- **Other work in `run` can happen again,** such as a `fetch`. Make it safe to
  repeat.
- **A `db.transaction` of your own** in an action, in `onRun`, in `handle` of a
  webhook source and in `onResult` of a classifier source runs in a job. When the
  job runs again, the callback of a transaction with no key runs again, and the
  server compares its writes with those of the first run. When they are the same,
  nothing is written again. When they differ, they are new writes (the log has
  `job_replay_diverged`), so nothing is lost. But a callback that reads before it
  writes can then make a change a second time, such as a count that goes up again.
  Give such a transaction a key: it is not done again, and its callback does not
  run. The key must name exactly the ids that the transaction writes,
  `{ key: 'close-order-' + order.id }`: with a key that names less, other work is
  skipped with no error. It has 16 to 64 characters of `A-Z a-z 0-9 _ -`.
- **`onRun` runs at least one time.** A job makes the call, and it runs again
  after a stop of the server, an error of the function, or a call of more than
  2 s. So give each notification a key of its own, such as one with `runId`. A
  job has five attempts, and then the call is lost. A run that the server refused,
  or that it ended after 30 days with no end, makes no call: nobody waits for
  that event any more. So a missing call does not say that there was no run.
- **An email or a webhook of core leaves at most one time.**
- **Write all the records of one event in one transaction.** The rules start
  after its commit. With two transactions, an action can run between them, and
  your second write can then undo it.
- **A rule does not start itself.** Its writes through `write` can start other
  rules, to a depth of 3. A record that a hook of your package writes because of
  this write starts at depth 0: do not let it start the same rule again.

## Limits

| What | Limit |
|---|---|
| One `accepts` or `owners` | 2 s |
| The conditions of one rule for one record | 500 ms |
| The conditions of all the personal rules of one person for one event | 1 s. The rules share the lower-case copy of a long text. On a development Mac, one search through 3,490,000 characters of English took about 5 ms, so about 200 searches fit. A text that repeats the first letter of the search takes about 25 ms |
| One action | 8 s. Stop when `signal` aborts |
| One transaction | 1 s of CPU time, and 3 s of the clock, so keep `write` short |
| The texts of one record that starts rules | About 3,490,000 characters of ASCII, 1,490,000 when one of them is no ASCII, or 1,160,000 Chinese ones. Above that, no rule runs: see "An event that is slow" |
| The long texts of one action together, with the fields of the record that it does not use | 1,000,000 characters. Above that, it gets the start of a text |
| The records of one collection in one write that rules wait for. A record counts one time for each trigger that has a rule | 2,000. Write at most 1,000: see "A large write" in `CONVERSION.md` |
| One rule, with the config of its trigger, its conditions and all its actions | 100 actions, 1,500 JSON values and 65,536 characters of JSON. Each action is 4 values, and each param one more |
| The runs in the history of a rule | 200 |
| Failures in a row before a rule goes off | 20 |
| The `uid` of an action | 64 characters |
| The value of a `secret` param | 4,096 characters |
| A row of `core/labels` | `name`: 60 characters, `color`: 32 |
| A row of `core/label_assignments` | `record_id`: 26 characters, the length of an id. `collection`: 130 |

## The labels of the classifier

The classifier is a different registry: `provideClassification` and
`requestClassification` of `@tinycld/core/server/classifier`. The package asks for
a label for a record, and core calls `onResult` with it. `TaxonomyEditor` is the
screen for the labels. See "The classifier" in `CONVERSION.md`, and
`server/classify.ts` and `settings/taxonomy.tsx` of `automationstub`.

## Test your package

- Test on the server that a person never gets a record or a field of another
  person through a rule. `packages/core/server/automation/package-entry.test.ts`
  has these tests for `automationstub`. Copy them.
- A job starts the rules, and it takes the rules that are on when it runs. So a
  rule can also have a run for an event from just before the rule was made. In a
  test, find a run by its `record_id`, not only by its rule.
- In an e2e spec, make the rule in the rule builder and the event in your own
  screen. Then look for the effect that the user sees, not only for the line in
  the history. `tests/e2e/automation-package.spec.ts` is an example.

## The two actions of core that leave the server

**`core:send-email`** (`to`, `subject`, `body`) sends one plain text to one
address.

- The recipient is one bare address after the placeholders have their values.
  A list, a name in front of the address and a line end are errors. When the
  recipient has a placeholder of the record, the action is `skipped` instead.
- A send that the mail server refuses, or that fails, is an error. It counts as a
  failure of the rule only when `to`, `subject` and `body` have no placeholder of
  the record.
- In the subject, each line end and each hidden character becomes a space. An
  empty subject becomes "(no subject)".
- A text above 1 MiB of UTF-8 loses its end, with `…` there, and the email is
  sent. It is no error, because another person can choose the size of a value.
- Before the send, core asks `sendGuards.<address>` of each package that has
  one for the collection of the trigger record. A text is the reason why the
  email is skipped. When the function throws, or when the record is gone, the
  email is not sent. A package whose collection has mail that a machine can
  write gives such a function, so that a rule does not answer it.
- A rule has a limit of emails for one hour. All the personal rules of one
  person together have a second limit. The next email is skipped. A rule that
  is deleted and made again does not start a new hour for the person. A rule of
  the organization has only its own limit.
- So many events of other people, such as the submissions of a form, can use the
  hour of a person, and the other personal rules of that person then send no
  email. The history of each rule names the limit. For work of the organization,
  make a rule of the organization: `limitReached` of `onRun` tells its package.
- An email of a rule has the header `Auto-Submitted: auto-generated`, which
  `mail.send` writes by default. So a correct automatic reply of another server
  does not answer it. For a server that answers all the same, the limit of the
  rule stops the loop.
- A send that fails is final: nothing sends the email again. The history says
  if the mail server refused the email, did not take it, or did not confirm it.
  In the last case the email was possibly sent.
- A rule about a new user sends no email to the address of that user when the
  person was removed before the send. The email is skipped.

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
- An address that a value makes wrong, or whose path a value changes, is
  `skipped`.
- For a run with a record, some statuses are an error that does not count as a
  failure of the rule: 400, 413, 422 and 500; 414 and 431 when the address has a
  placeholder of the record; and 404, 409, 410 and a 3xx when the path has one.
  A placeholder only in the query or the fragment does not excuse the last four.
  401, 403, 502, 503, 504, no answer and a time limit count.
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

### The numbers of the limits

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

**A slow server can refuse a large rule that is inside the limits.** The app then
says that the server took too long, and the log has `hook_timeout`. The checks of
one save have 100 ms of CPU time. On a Mac, the largest rule needs 12 to 17 ms. On
such a server, the operator raises the setting `serverCode.hookLimitMs`: the flag
`--hook-limit-ms` of `serve`, or `FERROBASE_SERVER_CODE_HOOK_LIMIT_MS` in its
environment. A new order of very many rules has another limit,
`serverCode.beforeCommitLimitMs`.

**Each of the two sends one time at most.** When the server stops during the
send, nobody knows if the message left. So the run shows "The server stopped
during this action. It was not repeated.", and the rule goes on with its next
action.

**A rule of a demo user sends no email and calls no web address.** Visitors with
no account share such a user. The two actions are skipped, and the run shows "This
is a demo, so nothing was sent." It takes no place in the hour. A demo user gets a
notification in the app, and no push.

## The action that sends a notification

**`core:notify`** (`title`, `body`, `url`) sends one notification of the type
`automation` to the owner of the rule, and to no other person.

- The placeholders give the values of the event, and only of the fields that the
  owner may see: see "Whose access a rule has".
  A rule of the organization sees each field that the trigger declares. The
  step sends nothing when the owner is disabled now, or may not use such a rule
  any more.
- A title that is empty after the placeholders have their values becomes "(no
  title)". A title or a text that is too long loses its end.
- The link is optional. It is a page of the app, which starts with `/a/` or
  `/p/`. A placeholder can only be after that part, and its value is escaped
  with `encodeURIComponent`. The sign `%` of the rule itself must be `%25`. The
  save refuses each other text, and a link of more than 1,000 characters without
  its placeholders. When a value makes the link unsafe, such as `..` or a value
  with a `/` in the path, or too long, the step is `skipped`.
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

One job starts the rules for an event. It tries the rules in four attempts, and
the fifth one ends what they could not do, about 150 s after the first one. The
job has eight attempts: the last three only do the fifth one again, after a stop
of the server or a failed write in it. So up to three stops in that time lose no
rule. A fourth one, or writes that fail each time for about 20 minutes, end the
job: the rules after its place do not run, and only a failed write is in the
log. The error of the rule in the history is a write of its own, which the fifth
attempt makes first.

**No job reads a record whose texts are too long for its memory**
(`MAX_ROW_READ` in `memory-cost.ts`), or that has more than 4 MiB for another
reason, such as a JSON value. Each rule gets a run with the error "This item is
too large, so no rule can use it. No action was done. This does not count as a
failure of the rule." This is also for a rule whose
conditions do not use the text. `accepts`, `owners`, `wantsRule` and `onRun` get
the record with the first 8 KiB of each text. It has a JSON value or files only in
a field that the trigger or `ownerFields` names. `onRun` has the names of these
texts in `cutFields`. A deleted record is different: its rules run, with the
first 8 KiB of each text. With many long texts or much JSON, each text is shorter,
so that all fit in one job. A JSON value below 4 MiB with very many small values can
still fill the memory, and ends the attempts as below.

- **Each new attempt writes fewer runs.** The sizes are 100, 25, 6 and 1. A next
  job does the rest, and its size grows again when the writes are fast. It stays
  below a size with which the server ended an attempt, as for its memory. The
  rules and their actions keep their order.
- **A slow record does not stop the others.** After a failure, each record of the
  job gets a job of its own. This needs one record for which `accepts` and
  `owners` work. If they fail for each record that the attempts ask for, these
  records end. The other records of the job get one more job, one time only.
- **The fifth attempt evaluates no rule.** It starts the rules that come next.
  The rule at which the attempts ended gets an error in its history:
  - "The server could not run this rule for this item. The item can be too large.
    This does not count as a failure of the rule." The evaluation of the rule
    ended the attempts, the rule is not larger than a save permits, and the record
    takes more than about 500,000 bytes of memory (`LARGE_RECORD`). That is a text
    of 250,000 characters, or a JSON value with about 2,000 numbers.
  - "The server could not finish this rule in time." The same, for a larger rule
    or a smaller record. For example, a function of the package does not end for
    this rule. This counts as a failure of the rule.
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
  - One job at a time writes these errors, and a next job goes on where it
    stopped. So each rule gets its error, also when very many people have a rule.
    `owners` gets one call for each record, and not one in each job. When a job
    can write no error in all its attempts, no next job comes, and the log says
    where it stopped.
  - The owner and the admins of the organization get a notification of the type
    `automation_disabled`. It comes one time in a day at most for each trigger.
    It names the package and the trigger, and no record.
- **A run that no attempt can go on with gets an error.** The sixth attempt of
  the job of an action ends the run. A stop of the server or a failed write can
  cut it, so the job has three more attempts that do the same. After a stop the
  next one starts at once. After a failed write it starts after some minutes.
- **A run that no job can end gets an error after 30 days.** A job of each day
  does this. It does not count.

## A rule that goes off

A rule that fails 20 times in a row goes off. The server then writes a line in
the log and sends a notification of the type `automation_disabled` to the owner
of the rule. The text has the name of the rule and says where to turn it on
again. It has no value of a record and no text of an error: those are in the
history of the rule. When a rule of the organization goes off, and its owner is
disabled or is no owner or admin of the organization any more, each
administrator gets the notification. A rule that goes off again later tells
again.

**A rule that is too large to run goes off at its first event.** No save takes
such a rule, so only a write past the server can make one. The engine reads the
field `size` of the rule before the rule itself, because a full rule can use all
the memory of a job, and that ends the job for the rules of all people. The most
is `RULE_COST` in `limits.ts`, and a rule with no `size` counts as too large. The
rule gets one run with the reason and no record, and its owner gets the same
notification. The owner can make it smaller or delete it. When the server cannot
turn it off, because the write of the row takes too long, the rule stays on and
does not run. Its owner hears it one time in a day at most. When the notification
fails each time, the rule is off all the same: the history of the rule and a line
in the log say it. A personal rule of a deleted person stays as it is, and no job
tries to turn it off for its size. A save that turns such a rule on again gets the
refusal `too_large`, if it does not also make the rule smaller. A save that turns
it off is permitted, and so is its delete. But with more than about 10,000
actions, these take longer than a hook has, and the server refuses them.

## Receiving webhooks

A package receives the webhooks of an outside server with
`provideWebhookSource`: see "Registry registration" in `CONVERSION.md`.
`server/webhooks.ts` of `automationstub` is a small example.

Core checks the signature, knows a repeat, limits the deliveries and starts the
job. It writes no record of a package. The package decides what a delivery
means, because it has the collections and their rules. `handle` can run two
times for one delivery, so it must be safe to repeat.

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
