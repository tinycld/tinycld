# Speed of notifications

The time to deliver a notification, in the Go code and in the TypeScript code. The runs were on 2026-12-23, with the code of commit `32ddf34e`.

## Result

| Target | Result |
|---|---|
| 1,000 users in at most 10 s | **Met for the notification in the app:** 0.46 s (median of 6). **Not met for the push:** the pushes of the last group start 24 s after the call. See "The push of a crowd" |
| At most 2 times the Go time of `DeliverToUser` for each user | **Missed.** 4 times in a group of 40 users, and 45 times for one user |

| Case | Count | Median | Lowest | Highest |
|---|---|---|---|---|
| Go: `DeliverToUser`, one user | 9 runs of 1,000 | 0.244 ms | 0.235 ms | 0.257 ms |
| TypeScript: the work of the job for a group of 40, for each user | 6 runs of 200 users | 0.97 ms | 0.71 ms | 2.05 ms |
| TypeScript: the work of the job for one user | 6 runs of 50 users | 10.9 ms | 8.8 ms | 26.0 ms |
| TypeScript: one user, from the HTTP call to the last job | 6 runs of 20 calls | 82 ms | 72 ms | 204 ms |
| TypeScript: 1,000 users, from the HTTP call to the last row | 6 | 0.46 s | 0.42 s | 1.63 s |
| TypeScript: `notifyUsers` for 1,000 users in a transaction | 6 | 5 ms | 3 ms | 9 ms |
| TypeScript: the withdraw of 1,000 rows, from the HTTP call to the end of the job | 6 | 102 ms | 84 ms | 198 ms |

**What the miss means.** The write of the caller does not wait for this work: `notifyUsers` only puts jobs in the transaction. So one user gets the notification about 80 ms after the write, and no user of the app waits for it.

**Where the time goes.** In a separate run (load 10 to 16), an empty transaction took 0.2 ms and one with three reads 0.4 ms. A transaction with one `jobs.enqueue` took 8 to 9 ms. A delivery makes one such transaction, because the push is a job of its own. We did not look for the cause in Ferrobase.

**The two sides are not the same work.** The Go time has no job. The TypeScript code also checks that the user is active, looks for a row that is there, and makes the push job. The Go code reads the devices in the same call.

## The push of a crowd

The server sends to 16 devices at one time, and with the default setting to at most 600 devices in a minute. When the pushes of a crowd start together, the last ones wait for the others and pass the limit of 8 s of core. Core does not send such a push again, because the first one can still reach the device. One that still waits for its turn is probably lost: this is from the code, not from a test. So the pushes of each group of 40 users start one second after those of the group before.

With the default setting, pushes to 1,000 devices need more than one minute, also without this delay.

## A delivery that fails

A delivery whose first run fails comes later: Ferrobase runs the job again after 10 s, then 20, 40 and 80 s after each failure, and at most 5 times. The causes are a limit of time on a busy server, or an error in the access function of a package. At its second run, a group makes a new job for each of its users, with 5 runs of its own. So one user with an error does not stop the others.

So a user can get a notification 10 s late, and its push also. That is right for this case: the server is busy, and a run at once would make it worse. After the fifth failure of the job of a user, the notification is lost, and the log has `job_failed`. A package can set only the number of runs, not the waits.

## Three choices from these times

- **One job for a group of 40 users.** With one job for each user, 1,000 users took 18 to 28 s (3 runs, load 28 to 41). Each run of a job starts the server code again. When a group fails, each of its users gets a job.
- **One read for the values of a group.** For each user of a group, the work took 1.2 and 1.8 ms (2 runs). With a read for each user it took 4.2, 4.5, 5.2 and 34 ms (4 runs). The runs were in turn, with a load of 59 to 73.
- **The withdraw is a job.** Directly in a transaction, 1,000 rows took 25 to 104 ms (14 runs, load 13 to 152), and all `beforeCommit` hooks of a collection have 100 ms together. In a hook, the delete of a record with 5,000 rows failed.

## The machine was busy

Other programs used the machine. The load (1 minute, 14 cores) was 17 to 24. The highest time of each TypeScript case is of the same run, at a load of 23. A run just before, with a load of 13 to 31, gave 0.75 ms for a user in a group and 8.6 ms for one user. That code differs only in the changes of `32ddf34e`. The spread is larger than the difference, so we do not know if these changes cost time.

## Machine

Apple M4 Pro, 14 cores, 48 GB, macOS 27.2.1. Go 1.27.1. The Go code is `main` of `tinycld/tinycld` at `f70f5a8d1251ab4c54b8cfb64666ad1244cb9003`. Ferrobase is the pin `b2088dee`.

## The cases

The benchmark files are not in a repository. Three rounds ran one after the other. Each round had 3 Go runs and then 2 TypeScript runs.

- **Go.** `go test ./notify -run xxx -bench DeliverToUser -benchtime=1000x -count=3` in `core/server`. A test app of PocketBase on disk, with the collections and indexes that the delivery reads. 50 users in turn. No user has a device or stored preferences.
- **TypeScript.** `ferrobase test-server` with a copy of the app and 1,000 guests. A test server does not wait for the disk. The type is `automation`, which has no question about a record. No user has a device or stored preferences. "The work of the job" is the time in the function `deliver`, without the start of the job.

**Not measured:** a kind with `canRead`, users with devices, and a server on Linux.

**Only here, and in no test:** the time in a hook, which has 100 ms. `deliver.test.ts` runs with no such limit and only counts the jobs that a hook makes.
