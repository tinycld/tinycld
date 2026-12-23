# The classifier

The classifier chooses one label for a record, such as a mail. A model at an
outside provider (OpenRouter) makes the choice. The labels and their conditions
are rows of `core/classifier_labels`. This page is for operators and for
developers of packages. It describes the server on Ferrobase.

## Turn it on

Set the API key of OpenRouter as a secret of the package `core`. Use one of
these:

- The environment variable `FERROBASE_PKG_CORE_CLASSIFIER_API_KEY`.
- `ferrobase config secret set pkg.core.classifierApiKey --value-stdin`

With no key, the classifier is off. The key is never in a setting, a row, a log
or an answer to a client.

To use another address, set `FERROBASE_PKG_CORE_CLASSIFIER_ENDPOINT`. It must be
`https`, or `http` on the same machine, and it must have no user name. With
another address the classifier is off, and the log names the setting one time in
an hour. The key and the text of the records go to this address. Each package
that classifies must also be permitted to reach its host (see below). For an
address on the same machine, start the server with
`--fetch-allow-cidr 127.0.0.1/32`: it refuses a request to a private address,
and each result is then `unavailable`.

A key that has a space, a line end or another wrong character in it is the same
as no key. The log then names the secret one time in an hour.

## What costs money

Each request to the provider has a cost.

- One classification makes one or two requests. The first one sends only the
  metadata of the record, such as the sender and the subject. The second one also
  sends the text of the record, and comes only when the first answer is not sure
  enough.
- A request that gets no answer, or the status 408, 409, 425, 429 or 5xx, is
  repeated one time. So a classification makes four requests at most.
- "Verify" in the settings makes one small request. It runs at most 10 times in
  an hour. It also runs when the budget is used.
- A job that stops in the middle of a request makes the request again.

The spend of each month (UTC) is in `core/classifier_usage`. Before a request,
the server adds its estimated cost, and it refuses the request when the sum is
above the budget. After the answer, it puts the real cost in the place of the
estimate. When no answer comes, the estimate stays. A cost of more than 100 times
the estimate counts too, and the log has a warning with both numbers: such a cost
can use the budget of the month.

An owner or an admin sets these numbers in Settings, AI classification. This page
also shows the state of the provider and the spend of the month. The numbers are
rows of `core/settings` with the `app` `core`. A wrong value gives the default.

| Name | Default | Values |
|---|---|---|
| `classifier.monthly_budget_usd` | 5 | 0 or more |
| `classifier.full_evidence_threshold` | 0.7 | 0 to 1 |
| `classifier.auto_action_threshold` | 0.9 | 0.5 to 1 |

## The pause

Some answers of the provider mean that each later request fails too. Then the
classifier pauses, and makes no request.

| Status | State | What to do |
|---|---|---|
| 401 | `auth_failed` | Set a correct key |
| 402 | `no_credits` | Add credits at the provider |
| 403 | `access_denied` | Give the key access to the model |

A pause has no end in time. Only a "Verify" that works ends it. A request that
started with the old key can still get its refusal after that "Verify", and the
pause starts again. Then verify again.

## Classify a record of a package

The module is `@tinycld/core/server/classifier`. One call of `classifyStep` makes
one request at most, because a job has only 10 s. So the job enqueues itself for
the next step.

First, permit the request in the manifest of the package. The server checks the
package of the job, and not core:

```ts
capabilities: { fetch: ['openrouter.ai'] },
```

Then define the job:

```ts
import { db, jobs } from 'ferrobase:server'
import {
    type ClassifyState,
    classifierAvailable,
    classifyStep,
    saveClassification,
    startClassify,
} from '@tinycld/core/server/classifier'

interface Payload {
    order: string
    user: string
    /** Not there in the first run. */
    state?: ClassifyState
}

async function startState(id: string, user: string): Promise<ClassifyState | null> {
    const order = await db.get('widgets/orders', id)
    const rows = await db.find('core/classifier_labels', {
        where: { app: { _eq: 'widgets' }, scope: { _eq: user } },
        orderBy: [{ field: 'position', direction: 'asc' }],
    })
    if (order === null || rows.length < 2) return null
    return startClassify({
        app: 'widgets',
        labels: rows.map(row => ({
            id: row.id,
            label: row.label,
            name: row.name,
            assignWhen: row.assign_when,
            autoAction: row.auto_action ?? false,
        })),
        metadata: { from: order.customer, subject: order.title },
        body: order.notes ?? '',
    })
}

jobs.define<Payload>('classify-order', async ({ payload }) => {
    const { order, user } = payload
    // For a user who is gone, the save fails, and each run of the job would ask again
    if ((await db.get('users', user)) === null) return
    const state = payload.state ?? (await startState(order, user))
    if (state === null) return
    const step = await classifyStep(state)
    if ('next' in step) {
        const next = { order, user, state: step.next }
        // With a key, a job that runs again after this line does not start a second chain
        await db.transaction(
            () => jobs.enqueue('classify-order', next, { delay: step.delayMs }),
            { key: 'classify-order-next' }
        )
        return
    }
    const input = { app: 'widgets', collection: 'widgets/orders', recordId: order, user }
    // Only some runs come here, so the write has its own key
    await db.transaction(tx => saveClassification(tx, { ...input, result: step.done }), {
        key: `classified-${order}`,
    })
})
```

Before you enqueue the first job, ask `classifierAvailable()`.

- **A run that fails after its request asks again.** A job has 5 runs, so a save
  that always fails costs up to 5 requests. Check before `classifyStep` what the
  save needs, such as the user.
- **The state** has the text of the record. Put it only in the payload of a job,
  and never in a row or a log. The server keeps the payload of a failed job for 7
  days, with this text.
- **`argmaxMismatch`** is true when the model chose a label that does not have its
  highest probability. The answer contradicts itself, so a package must not act by
  itself then, also with a high confidence.
- **`startClassify`** throws when there are fewer than two labels, or two labels
  with one name. It cuts each text to its limit: 512 bytes for a field, 1,200 for
  `snippet` and 5,000 for `body`.
- **`needsFull: true`** is for a package that acts by itself. The second request
  then also comes when the first answer is a label with `autoAction` and its
  confidence is below `autoActionThreshold(db)`.
- **The result** has `error: null` and the label, or a code in `error`. A problem
  of the provider, the key or the budget never throws. When only the second
  request fails, the result is the first answer.
- **`saveClassification`** writes one row for each record and user, and replaces
  an older one. When one result is for more users, give its `costUsd` to one of
  them, and 0 to the others.

The codes in `error`:

| Code | Reason |
|---|---|
| `unavailable` | No key, a wrong address, a pause, or no permission to reach the provider |
| `budget_exceeded` | The budget of the month has no room |
| `payload_too_large` | The labels and the metadata have more than 29,000 bytes |
| `authentication_failed`, `insufficient_credits`, `access_denied` | The status 401, 402 or 403. The classifier pauses |
| `provider_unavailable` | The status 408, 409, 425, 429 or 5xx, two times |
| `request_rejected` | Another status that is not 2xx |
| `transport_error` | No answer in 8 s, or no connection, two times |
| `invalid_json`, `missing_answer`, `invalid_choice`, `invalid_confidence`, `invalid_probabilities` | The answer has a wrong form |
