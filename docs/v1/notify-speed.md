# Speed of notifications

The time to deliver a notification, in the Go code and in the TypeScript code. The runs were on 2026-12-23. "Before" is the commit `f215a8ea`. "After" is `363c2d05`. One later change makes a delivery slower: see "Reads that a large row cannot stop". The other later changes are only for the case of a failure.

## Result

| Target | Result |
|---|---|
| 1,000 users in at most 10 s | **Met for the notification in the app.** With the pushes it is 2.4 s, but no user of the benchmark has a device. **Not met for the push to real devices:** with the default setting, the server sends to at most 600 devices in a minute |
| At most 2 times the Go time of `DeliverToUser` for each user | **Met in a group of 40:** 0.13 ms. **Missed for one user:** 0.82 ms is 3.4 times the 0.24 ms of Go |

| Case | Runs of each | Before: median (lowest to highest) | After: median (lowest to highest) | Load |
|---|---|---|---|---|
| The delivery to one user | 30 of 50 users | 0.84 ms (0.74 to 0.9) | 0.82 ms (0.74 to 0.9) | 30 to 34 |
| The delivery to a group of 40, for each user | 30 | 0.13 ms (0.10 to at most 0.15) | 0.13 ms (0.10 to at most 0.23) | 25 to 27 |
| One user, from the HTTP call to the last job | 30 | 90 ms (88 to 92) | 91 ms (90 to 93) | 31 to 33 |
| 1,000 users, from the HTTP call to the last job | 5 | 0.8 s (0.6 to 0.9), without the pushes | 2.4 s (2.3 to 3.8), with the pushes | 25 to 53 |
| A route that does nothing | 30 of 10 calls | 28.7 ms (28 to 30) | 29.0 ms (28 to 30) | 33 to 46 |

- **Go, one user:** 0.24 ms (median of 12 runs of 1,000, 0.22 to 0.33), directly before and after the runs for one user. The load was 28 to 53. At a higher load, 12 other runs gave 0.42 ms.
- The clock of the server code has steps of 1 ms. That is 0.02 ms for each user in the runs for one user, and 0.025 ms in a group of 40.
- The change costs no time that we can see. Before it, the pushes of the last group of 1,000 users started 24 s after the call.
- The write of the caller does not wait for this work: `notifyUsers` only puts a job in the transaction.

## One user

Earlier versions of this page gave 10.9 ms, and then 3.5 and 5.6 ms, for one user. **The first number was not the time of a delivery:** the benchmark made 50 deliveries in one job, and each one waited for the start of the push job of the one before. A real job makes one delivery and ends. The other two came from runs one after the other on a very busy machine.

**A transaction with one `jobs.enqueue`.** With a job that starts later it takes 0.4 ms, and an empty one 0.2 ms. With a job that starts at once it takes 11 ms in the same run. So `enqueue` is fast, and the start of the job is slow.

**The steps of a delivery to one user.** This is one run of the code before, at a load of 41. Each number is the step without its transaction:

| Step | Time |
|---|---|
| The transaction | 0.20 ms |
| Look for a row that is there | 0.06 ms |
| Read the user and the preferences, and decide | 0.26 ms |
| Write the row | 0.18 ms |
| Put the push job in the transaction | 0.18 ms |
| **Sum** | **0.88 ms** |

The target is 0.48 ms. The transaction, the row and the job alone take 0.56 ms. Our own reads are 0.32 ms, and a delivery without them would still be near the target, not clearly below it. We did not try it.

## Reads that a large row cannot stop

Since 2026-12-24, core does not read whole rows of `users`, `core/user_preferences` and `core/notifications`, because one large row ends the job of a group. It asks aggregates for ids and short texts. That is more reads: one for the users, up to one for each role, and one for the switches.

"Before" is the commit `b7fba5b4d`. The two servers got each call in turn. The numbers are for the whole call, without the start of the job and without `jobs.enqueue`. No user has a device. The load was 15 to 30:

| Case | Runs of each | Before: median (lowest to highest) | After: median (lowest to highest) |
|---|---|---|---|
| The delivery to one user | 12 of 25 calls | 2.0 ms (1.0 to 5.1) | 2.5 ms (1.6 to 9.1) |
| The delivery to a group of 40 | 12 of 25 calls | 9.0 ms (6.1 to 27.6) | 10.1 ms (7.3 to 27.6) |
| The push job of 8 users | 24 of 25 calls | 9.3 ms (4.9 to 25.5) | 14.7 ms (8.8 to 27.5) |

- At a load of up to 65, 20 other rounds gave 4.8 and 6.6 ms, 15.0 and 19.6 ms, and 14.9 and 26.4 ms. The highest number was 39 ms.
- No call is near its limit: 1 s for a transaction, and 10 s for a job.
- These times are not to compare with the tables above: the users, the calls and the load are not the same. The comparison with Go was not made again.
- With at most 100 ids, core does not count the users first, and it stops when it has the role of each one. With the count and all roles, one user took 2.9 ms, and 0.9 ms before (load 15 to 17).

## The start of a call

This is gap G105. By default, each job, route and `after` hook gets a new runtime of QuickJS, which loads the server code again. An app cannot change this. An operator can keep runtimes with `--shared-idle-runtimes` (the default is 0, or 1 when a package has the `listen` grant). Production will keep runtimes: see "Kept runtimes" in `CONVERSION.md`. These times were not measured with them. The calls share a quarter of the cores: 3 threads here. While one call loads, the other calls of its thread wait.

A sample of 3 s of a server that answers an empty route shows where these threads work (2,418 samples with work):

| Part | Samples | Share |
|---|---|---|
| The load of the server code | 2,024 | 84% |
| In it: the parse of the source | 1,467 | 61% |
| In it: the run of the modules | 553 | 23% |

So the time of a small job is mostly the time of this load. Only Ferrobase can avoid it. A smaller bundle makes it shorter.

**Without `zod`.** In a copy, an empty stand-in took the place of `zod`. No schema was made then, so the run of the modules is shorter too. The runs were in turn with those of the table above:

| Case | With `zod` | Without `zod` |
|---|---|---|
| The server code of core | 578 KB | 388 KB |
| A route that does nothing | 29.0 ms | 17.0 ms |
| One user, from the HTTP call to the last job | 91 ms | 54 ms |
| The CPU time of the server for it | 97 ms | 58 ms |
| 1,000 users, from the HTTP call to the last job | 2.4 s | 1.8 s |
| The delivery to one user, without the start of the job | 0.82 ms | 0.82 ms |

So `zod` costs about 12 ms in each call of server code: 41%.

## The push of a crowd

One job sends the pushes of up to 8 users, all at one time. 8 is the most sends that a call can have open. The server sends to 16 devices at one time. A push that finds the server busy comes later, for up to one hour.

Before, the pushes of each group started one second after those of the group before, because a push with no answer in 8 s was lost. Now core sends it again, so this delay is gone.

**When a push service gives no answer, other jobs wait.** Each push job then holds its place for 8 s. A server with 14 cores has 12 places for jobs, for all packages. In a test with 120 users and no answer, 12 push jobs ran and 3 waited. The delivery to another user waited too. It came after the pushes ended, so it was late and not lost. The test held the pushes open, so it does not show how long the wait is. By calculation, 1,000 users make 125 push jobs, and that is about 80 s for each of the 5 tries.

Core has no limit for it, because each one that we found is worse:

- Ferrobase has no limit for one kind of job (G111 in `FERROBASE-GAPS.md`). `jobs.define` takes only `attempts`. A `key` allows one job that waits, and does not count one that runs.
- With a lock in the database, a job must start to see that it is not its turn. Each start costs about 30 ms of CPU.
- With one job after the other, the users with an answer wait for those with none.
- With a delay between the jobs, each crowd waits, also on a good day.

An operator can give more places with `--job-concurrency`.

## A delivery that fails

A delivery whose first run fails comes later: Ferrobase runs the job again after 10 s, then 20, 40 and 80 s after each failure. The causes are a limit of time on a busy server, or an error in the access function of a package.

At its second run, a group does not deliver. It makes two jobs, one for each half. So a busy server gets two smaller jobs and not 40. When one user has an error, the half without that user gets its notifications after 10 s. The other half fails and goes on as two halves. The last users beside that one wait about one minute. A job with one user has 5 tries.

So a user can get a notification 10 s late, and its push also. That is right for this case: the server is busy, and a run at once would make it worse. After the fifth try the notification is lost. The user gets an empty row, and the administrators get a notification. See "Notification of the server" in `CONVERSION.md`.

## Four choices from these times

- **One job for a group of 40 users.** With one job for each user, 1,000 users took 18 to 28 s (3 runs, load 28 to 41).
- **One job for a call.** `notifyUsers` puts one job for up to 5,000 users in the transaction, and this job makes the groups. Before, it put one for each group, which was 26 for 1,001 users.
- **One read for the values of a group.** For each user of a group, the work took 1.2 and 1.8 ms (2 runs). With a read for each user it took 4.2, 4.5, 5.2 and 34 ms (4 runs). The runs were in turn, with a load of 59 to 73.
- **The withdraw is a job.** Directly in a transaction, 1,000 rows took 25 to 104 ms (14 runs, load 13 to 152), and all `beforeCommit` hooks of a collection have 100 ms together. In a hook, the delete of a record with 5,000 rows failed. As a job, 1,000 rows took 102 ms from the HTTP call to its end (median of 6, load 17 to 24).

## Machine

Apple M4 Pro, 14 cores, 48 GB, macOS 27.2.1. Go 1.27.1. The Go code is `main` of `tinycld/tinycld` at `f70f5a8d1251ab4c54b8cfb64666ad1244cb9003`. Ferrobase is the pin `b2088dee`. Other programs used the machine in all runs. The load is that of 1 minute.

## The cases

The benchmark files are not in a repository. Three test servers ran at one time: the code before, the code after, and the code after without `zod`. They got each call in turn, and the order changed each time. So the load is the same for all three.

- **Go.** `go test ./notify -run xxx -bench DeliverToUser -benchtime=1000x -count=6` in `core/server`. A test app of PocketBase on disk, with the collections and indexes that the delivery reads. 50 users in turn. No user has a device or stored preferences.
- **TypeScript.** `ferrobase test-server` with a copy of the app and 1,000 guests (50 for the delivery to one user). A test server does not wait for the disk. The type is `automation`, which has no question about a record. No user has a device or stored preferences. "The delivery" is the time in the function `deliver`, without the start of the job. The push job of these runs starts later.

**The two sides are not the same work.** The Go time has no job. The TypeScript code also checks that the user is active, looks for a row that is there, and makes the push job. The Go code reads the devices in the same call.

**Not measured:** a kind with `canRead`, users with devices, the length of the wait when a push service gives no answer, and a server on Linux.

**Only here, and in no test:** the time in a hook, which has 100 ms. `deliver.test.ts` runs with no such limit and only counts the jobs that a hook makes.

## The text and the compare of HTML

`diffHtml` of two texts of 500 blocks has a target of 300 ms in the server: **met on this Mac** (81 ms in the output below). In 19 runs on CI machines the middle one of seven times was from 144 to 346 ms. So no test has a limit for this time: `turns.test.ts` counts the work of the compare. A call has one second of JavaScript, and the limits of the two functions come from that and from its memory. The slowest input that we found takes about 490 ms in all. Both functions end their turn after 40 ms of work, at the end of a step. The longest step has 17 ms, so a turn has less than 60 ms. A CI machine with Linux takes 2 to 6 times as long as this Mac: there, `plainText` of the text that is all `&` had no end after one second, when it did its work in one turn. The parser of parse5 takes a text one character at a time; our parser takes the rest of a text in one step, which took the 500 blocks from 116 to 64 ms. Three limits hold this and the memory: one budget of table cells for each compare, one limit of 524,288 characters for the output, and the attributes of all elements together count to the limit of a text.

The raw output of `pnpm exec vitest run packages/core/server/text-runtime.test.ts`, on 2026-12-25, with a test server that has 13 of the 16 MiB for a call. The same machine as above, load 51 (of 1 minute). The time of a step is its shortest one of three calls. The test now writes the steps on lines of their own.

**Memory.** A server on Linux needs more memory than one on macOS for the same work: the engine adds 8 bytes to each allocation there. So the test gives a call 13 MiB on macOS and 15 MiB on Linux. On 2026-12-25 on macOS, each case had at least 2.6 MiB of 15 MiB free. A parsed tree is free part by part as its blocks are made, so a call does not hold a whole tree and all its blocks.

Ferrobase is the pin `6fcd7676`. The time is that of the function in a route, and each line after the first is one run:

```
diffHtml of 500 blocks, 44340 characters each, ms: 79,79,80,81,86,91,117
one text: 98304 characters, diffHtml 5 ms, longest step 1 ms, plainText 3 ms, longest step 2 ms
one block of words: 98303 characters, diffHtml 36 ms, longest step 17 ms, plainText 16 ms, longest step 13 ms
one block of words that all differ: 58897 characters, diffHtml 9 ms, longest step 4 ms, plainText 5 ms, longest step 3 ms
text that is not Latin: 98304 characters, diffHtml 2 ms, longest step 1 ms, plainText 1 ms, longest step 0 ms
text to escape: 98304 characters, diffHtml 480 ms, longest step 10 ms, plainText 232 ms, longest step 10 ms
the most nodes, as blocks: 64890 characters, diffHtml 117 ms, longest step 4 ms, plainText 41 ms, longest step 4 ms
the most nodes, as inline parts: 37884 characters, diffHtml 123 ms, longest step 17 ms, plainText 49 ms, longest step 6 ms
the most nodes, as list items: 73874 characters, diffHtml 180 ms, longest step 4 ms, plainText 71 ms, longest step 5 ms
the most nodes and the most text: 88869 characters, diffHtml 123 ms, longest step 3 ms, plainText 46 ms, longest step 4 ms
the largest table of blocks: 13290 characters, diffHtml 151 ms, longest step 5 ms, plainText 16 ms, longest step 5 ms
the most blocks with word marks: 16890 characters, diffHtml 184 ms, longest step 4 ms, plainText 18 ms, longest step 4 ms
the most work of all limits together: 98294 characters, diffHtml 359 ms, longest step 9 ms, plainText 171 ms, longest step 10 ms
the most work of a compare that is made: 98294 characters, diffHtml 493 ms, longest step 10 ms, plainText 169 ms, longest step 10 ms
many elements with attributes: 82380 characters, diffHtml 190 ms, longest step 3 ms, plainText 75 ms, longest step 4 ms
the most comments: 34886 characters, diffHtml 52 ms, longest step 4 ms, plainText 27 ms, longest step 4 ms
the deepest elements: 503 characters, diffHtml 2 ms, longest step 1 ms, plainText 1 ms, longest step 0 ms
blocks as deep as they can be: 32700 characters, diffHtml 71 ms, longest step 5 ms, plainText 34 ms, longest step 5 ms
one element with many attributes: 86899 characters, diffHtml 148 ms, longest step 13 ms, plainText 63 ms, longest step 4 ms
many blocks with many words each: 90530 characters, diffHtml 61 ms, longest step 1 ms, plainText 13 ms, longest step 11 ms
a list with a long attribute: 109918 characters out, diffHtml 193 ms
a list with many attributes: 50399 characters out, diffHtml 125 ms
a list that many removed blocks split: 89114 characters out, diffHtml 159 ms
the longest output of a split list: 510780 characters out, diffHtml 113 ms
the longest output of text to escape: 491585 characters out, diffHtml 9 ms
```

The only times of a server on Linux are those of the CI machine above. Not measured: the Go code.
