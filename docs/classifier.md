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
an hour. The key and the text of the records go to this address. Only core calls
it, so a package names no host in its manifest. For an address on the same
machine, start the server with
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
- Users of one record who have the same labels and may read the same texts share
  each request. A mail in a mailbox of 20 people costs one request, and not 20.
  Core compares the bytes of the requests, so no user gets a result that comes
  from a text that this user may not read.
- "Verify" in the settings makes one small request. It runs at most 10 times in
  an hour. It also runs when the budget is used.
- A job that stops in the middle of a request, or in the short write directly after
  it, makes the request again. Both requests count. The save of the results is a
  job of its own, and it makes no request when it runs again.

**The cost of a shared request counts one time** in the budget and in the spend of
the month. In the rows of `core/classifications`, `cost_usd` is an equal part for
each user. So the sum of the rows is the cost, and no user pays more than another.
A request whose users all lost their access has its cost only in the spend of the
month.

**The limit of a person** is 200 classifications in an hour and 1,000 in a day.
The numbers are in `packages/core/server/internal/classifier/limits.ts`. Each user
that a request serves counts one, also when many users share the request. The
reason: an incoming mail has no person who caused it. So the limit is of the
person who gets the result, and nobody can use up the limit of another person. A
user above the limit gets the result `too_many`, with no request, and the others
are served. A classification counts one time, also when it needs two requests or its
job runs again. It does not count when no request was made, such as when the budget
has no room.

**The limit of the labels** is 12 in one app for the organization, and 12 more for
each person. A request for 50 persons reads the labels of all of them in one job,
and more labels do not fit in its memory. The number is in
`packages/core/shared/internal/lib/classifier-limits.ts`.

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

The module is `@tinycld/core/server/classifier`. The package asks for a
classification, gives the texts, and gets the result. Core makes the requests in
its own job, keeps the budget and saves the result. `CONVERSION.md`, "The
classifier", has a full example.

1. **`provideClassification(app, source)`** at the top of the server entry gives
   core the functions of the package. A second source of one package, a wrong name
   and a call after the load are errors.
2. **`requestClassification(tx, { app, collection, recordId, users })`** asks for
   a result for each of the users, 1 to 50. The collection must be one of the
   package. It writes in the transaction of the package, so a transaction that is
   undone starts nothing. Give all the users of a record in one call: only they can
   share a request. A record with more than 50 users needs a call, and so a request,
   for each 50. Call it from one of these places:
   - A `beforeCommit` hook, or a `before` hook, with the `db` of the hook. The hooks
     have 100 ms: a `before` hook for one record, and the `beforeCommit` hooks of a
     collection for all the records of a write together. So a write that asks in a
     hook has 20 records at most.
   - `db.transaction` in a job or an `after` hook, and `ctx.admin.db.transaction` in
     a route. A transaction has 1 s.
3. Core calls `source.options(user)` and `source.evidence(…)` before each request
   to the provider.
4. Core saves a row in `core/classifications` for each user, and then calls
   `source.onResult(…)` for each user.

The steps of core:

- **The texts are in no payload, no row and no log.** Core asks for them again
  before each request. A user for whom `evidence` then gives no text, because the
  user may not read the record any more, gets no more requests and no result, and
  the others go on. When nobody is left, core makes no request.
- **A text must not be `null`.** An empty text is not sent. A `null` or a number in
  `metadata` is an error of `evidence`. Only `body` can be `null`.
- **The groups.** `evidence` gives the users who have the same texts together.
  Core joins groups with the same texts, and splits them by the labels. When the
  users of a job need different requests, each group goes on in its own job.
- **The labels** are the rows of the user, else those of the organization when the
  user has none. With `options`, the source can say `labels: 'personal'` or
  `labels: 'org'`. With fewer than two labels there is no request and no result.
- **`needsFull: true`** in `options` is for a user for whom the package acts by
  itself. The second request, with the `body`, then also comes when the first
  answer is a label with `autoAction` and its confidence is below
  `autoActionThreshold(db)`. The default is false: the second request comes only
  when the confidence is below the setting `full_evidence_threshold`.
- **A request that waits.** A second request for the same record and user starts
  nothing: the user gets one result. A request with no `preview` changes a preview
  that waits into a real one. After a day, a new request replaces one that waits.
- **A record that changes while its request waits** is not classified again, and the
  package gets no sign of it. The result can come from the texts before the change.
  When this is important, compare the record in `onResult`, and ask again from there.
- **No classification is lost with no word.** A step that stops five times gives
  `interrupted`. When the server cannot write this end too, a job at 3:57 (UTC) each
  day gives `interrupted` to each request of more than a day. `onResult` runs for it.
  After the server was off for a day, this can also end a request that still had a job.
- **The users.** A guest, and a user who is off or deleted, gets nothing. A demo user
  gets nothing too: visitors with no account share it, so no text of theirs goes to
  the provider.
- **The time.** `options` has 2 s, for all users of the step at one time. `options`
  and `evidence` have 5 s together, and `onResult` has 5 s. A slow `evidence` leaves
  less time for the provider: 1 s at least, and 7.5 s at most.
- **An error of `options` or `evidence`** is tried again after 10, 20, 40 and 80 s.
  An error of `options` is only for its user, and the others go on. An error of
  `evidence` is for all the users of the call. After the fifth error the result is
  `package_failed`. After an error in the second stage, the result is the first
  answer: core made that request with texts that the user could read then. The log
  has a line for each try, with the name of the package and the name of the error,
  never its text.
- **A `fetch` in the functions of the package** uses the grant of core, because a job
  of core runs them. This grant is each public host, and the manifest of the package
  does not show it. A job of the package uses the grant of the package.
- **`onResult` can run two times** for one result, so it must be safe to repeat.
  Give each `db.transaction` in it a key with the id of the record and of the user:
  see "What runs one time, and what can run again" in `docs/automation.md`. After an error it runs again, 5 times at most, and then the log has one line. An
  error for one user does not stop the others, and the saved result stays. When a
  newer result of the same record and user is saved, the older one is not given
  any more. A preview takes the row, but no real result away from the package: the
  last real result whose `onResult` waits for its next try still comes, and an older
  one does not. `applied_action` then stays empty, because the row is of the preview.
- **`applied_action`** of the row is what `onResult` gives: the name of what the
  package did by itself, at most 64 characters of `A-Z a-z 0-9 _ . : -`. A later
  run that gives nothing does not remove the name.
- **A row stays 90 days** after its last result. A daily job then deletes it, and
  the labels on the records stay. So a screen must work with no row for an old
  record. A new result for such a record makes a new row, not an update.
  So a rule on a created result can fire again for a record that is classified
  again after 90 days.
- **`argmaxMismatch`** is true when the model chose a label that does not have its
  highest probability. The answer contradicts itself, so a package must not act by
  itself then, also with a high confidence.
- **The result** has `error: null` and the label, or a code in `error`. When only
  the second request fails, the result is the first answer.
- **To classify many old records, go slowly.** A person gets 200 results in an
  hour, and a request above this limit is not repeated later: its result is
  `too_many`. So ask for fewer than 200 records of a user in each hour, and leave
  room for the new ones. Do it in a job, with a transaction for each record.
- **`classifierAvailable()`** says if there is a key and no pause. Without a check,
  each request ends with `unavailable`.
- **A client cannot ask.** No client reads or writes `core/classifier_requests`,
  and a user reads only the own results.
- **Core cannot know which package calls.** `app` is what the caller says, and the
  packages of an app trust each other. A package that gives the name of another one
  gets nothing: the functions and the result are those of the named package. But it
  uses the budget and the limits of the users.

The codes in `error`:

| Code | Reason |
|---|---|
| `unavailable` | No key, a wrong address, a pause, or a server that may not reach the provider |
| `too_many` | The user is above the limit of a person |
| `package_failed` | `options` or `evidence` of the package failed, took too long, or gave a wrong form, five times |
| `package_gone` | The package is not on this server any more |
| `interrupted` | No run of a job came to its end |
| `budget_exceeded` | The budget of the month has no room |
| `payload_too_large` | The labels and the metadata have more than 29,000 bytes |
| `authentication_failed`, `insufficient_credits`, `access_denied` | The status 401, 402 or 403. The classifier pauses |
| `provider_unavailable` | The status 408, 409, 425, 429 or 5xx, two times |
| `request_rejected` | Another status that is not 2xx |
| `transport_error` | No answer in the time, or no connection, two times |
| `invalid_json`, `missing_answer`, `invalid_choice`, `invalid_confidence`, `invalid_probabilities` | The answer has a wrong form |
