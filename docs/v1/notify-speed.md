# Speed of notifications

The time to deliver a notification, in the Go code and in the TypeScript code. The runs were on 2026-12-23. "Before" is the commit `f215a8ea`. "After" is `1cfdb2f0`.

## Result

| Target | Result |
|---|---|
| 1,000 users in at most 10 s | **Met,** now also for the push: 2.5 s to the last call of `push.send` (median of 6). Before, the pushes of the last group started 24 s after the call |
| At most 2 times the Go time of `DeliverToUser` for each user | **Met in a group of 40** (0.31 ms and 0.30 ms). **Missed for one user:** 3 to 5 times the Go time in the calmest runs. Our code cannot reach it: see "One user" |

| Case | Runs | Before: median (lowest to highest) | After: median (lowest to highest) |
|---|---|---|---|
| Go: `DeliverToUser`, one user | 9 of 1,000 | 0.30 ms (0.24 to 1.80) | the same runs |
| The delivery to a group of 40, for each user | 6 of 200 users | 0.49 ms (0.11 to 4.07) | 0.31 ms (0.12 to 0.43) |
| The delivery to one user | 6 of 50 users | 3.5 ms (0.82 to 11.5) | 5.6 ms (1.14 to 11.4) |
| One user, from the HTTP call to the last job | 6 of 20 calls | 126 ms (98 to 346) | 148 ms (114 to 181) |
| 1,000 users, from the HTTP call to the last job | 6 | 1.0 s (0.6 to 4.0), without the pushes | 2.5 s (1.6 to 4.2), with the pushes |
| A route that does nothing | 6 of 50 calls | 39 ms (31 to 285) | 51 ms (30 to 70) |

The load (1 minute, 14 cores) was 39 to 76 before and 39 to 61 after. The Go runs had 45 to 91. The spread is larger than the difference for one user, so we do not know if the change costs time there. The empty route has no code of the change, and it is also slower in the runs "after".

**What the miss means.** The write of the caller does not wait for this work: `notifyUsers` only puts a job in the transaction.

## One user

An earlier version of this page gave 10.9 ms for one user. **That number was not the time of a delivery.** The benchmark made 50 deliveries in one job. Each one waited for the start of the push job of the one before. A real job makes one delivery and ends.

The benchmark now has the same case with a push job that starts later:

| 50 deliveries in one job | Before: median | After: median |
|---|---|---|
| The push job starts at once | 30.4 ms | 36.7 ms |
| The push job starts later: the delivery alone | 3.5 ms | 5.6 ms |

**A transaction with one `jobs.enqueue`.** With a job that starts later it takes 0.4 ms, and an empty one 0.2 ms (a run at a load of 41). With a job that starts at once it takes 11 ms in the same run. So `enqueue` is fast, and the start of the job is slow.

**The steps of a delivery to one user,** from the same run. Each number is the step without its transaction:

| Step | Time |
|---|---|
| The transaction | 0.20 ms |
| Look for a row that is there | 0.06 ms |
| Read the user and the preferences, and decide | 0.26 ms |
| Write the row | 0.18 ms |
| Put the push job in the transaction | 0.18 ms |
| **Sum** | **0.88 ms** |

The target is 0.49 ms (2 times 0.244 ms). The transaction, the row and the job alone need 0.56 ms. So no change of our code reaches it.

## The start of a call

Each job, route and `after` hook gets a new runtime of QuickJS, which loads the server code again. Ferrobase keeps no runtime (`idle_runtimes: 0`), and an app cannot set this. The calls share a quarter of the cores: 3 threads here. While one call loads, the other calls of its thread wait.

A sample of 3 s of a server that answers an empty route shows where these threads work (2,418 samples with work):

| Part | Samples | Share |
|---|---|---|
| The load of the server code | 2,024 | 84% |
| In it: the parse of the source | 1,467 | 61% |
| In it: the run of the modules | 553 | 23% |

The server code of core is 578 KB in this workspace. `zod` is 28% of it, and the notifications are 3%. So the time of a small job is the time of this load, and only Ferrobase can make it faster.

## The push of a crowd

One job sends the pushes of up to 40 users, with at most 8 open at one time. The server sends to 16 devices at one time, and with the default setting to at most 600 in a minute. A run starts no send after 1.5 s, and gives the rest to a new job. A push that finds the server busy comes later, for up to one hour.

Before, the pushes of each group started one second after those of the group before, because a push with no answer in 8 s was lost. Now core sends it again, so this delay is gone.

With the default setting, pushes to 1,000 devices need more than one minute.

## A delivery that fails

A delivery whose first run fails comes later: Ferrobase runs the job again after 10 s, then 20, 40 and 80 s after each failure. The causes are a limit of time on a busy server, or an error in the access function of a package. At its second run, a group makes a new job for each of its users, with 5 tries of its own. So one user with an error does not stop the others.

So a user can get a notification 10 s late, and its push also. That is right for this case: the server is busy, and a run at once would make it worse. After the fifth try the notification is lost. The user gets an empty row, and the administrators get a notification. See "Notification of the server" in `CONVERSION.md`.

## Four choices from these times

- **One job for a group of 40 users.** With one job for each user, 1,000 users took 18 to 28 s (3 runs, load 28 to 41). When a group fails, each of its users gets a job.
- **One job for a call.** `notifyUsers` puts one job for up to 5,000 users in the transaction, and this job makes the groups. Before, it put one for each group, which was 26 for 1,001 users.
- **One read for the values of a group.** For each user of a group, the work took 1.2 and 1.8 ms (2 runs). With a read for each user it took 4.2, 4.5, 5.2 and 34 ms (4 runs). The runs were in turn, with a load of 59 to 73.
- **The withdraw is a job.** Directly in a transaction, 1,000 rows took 25 to 104 ms (14 runs, load 13 to 152), and all `beforeCommit` hooks of a collection have 100 ms together. In a hook, the delete of a record with 5,000 rows failed. As a job, 1,000 rows took 102 ms from the HTTP call to its end (median of 6, load 17 to 24).

## Machine

Apple M4 Pro, 14 cores, 48 GB, macOS 27.2.1. Go 1.27.1. The Go code is `main` of `tinycld/tinycld` at `f70f5a8d1251ab4c54b8cfb64666ad1244cb9003`. Ferrobase is the pin `b2088dee`. Other programs used the machine in all runs. One of them was an earlier benchmark that did not end: its test server used about 20% of one core in each run, before and after.

## The cases

The benchmark files are not in a repository. Three rounds ran one after the other. Each round had 3 Go runs, then 2 runs of the code before, then 2 of the code after.

- **Go.** `go test ./notify -run xxx -bench DeliverToUser -benchtime=1000x -count=3` in `core/server`. A test app of PocketBase on disk, with the collections and indexes that the delivery reads. 50 users in turn. No user has a device or stored preferences.
- **TypeScript.** `ferrobase test-server` with a copy of the app and 1,000 guests. A test server does not wait for the disk. The type is `automation`, which has no question about a record. No user has a device or stored preferences. "The delivery" is the time in the function `deliver`, without the start of the job.

**The two sides are not the same work.** The Go time has no job. The TypeScript code also checks that the user is active, looks for a row that is there, and makes the push job. The Go code reads the devices in the same call.

**Not measured:** a kind with `canRead`, users with devices, and a server on Linux.

**Only here, and in no test:** the time in a hook, which has 100 ms. `deliver.test.ts` runs with no such limit and only counts the jobs that a hook makes.
