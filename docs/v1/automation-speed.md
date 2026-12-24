# Speed of automation

The times of the Go code and of the TypeScript code.

## Result of the TypeScript code at `6fcd7676`

The run was on 2026-12-24, at a load of 8 to 14 on 14 cores. Emulators of phones used some of the cores. The code was that of `v1` at `cfb1afde`, before the shorter events and the bound of a large write. The numbers were not measured again: by reading, these two change almost nothing for a write of one record, as in each case here. The two forms are in turns. "New runtime" and "kept runtime" are explained in the next part.

| Target | New runtime | 3 kept runtimes |
|---|---|---|
| A write with no rule: the hook adds at most 1 ms | **Met:** 0.40 ms | **Met:** 0.40 ms |
| 10 rules, to the end of the last run: at most 25 ms | **Missed:** 74 ms | **Met:** 6.8 ms |
| One delivery: at most 25 ms | **Missed:** 35 ms | **Met:** 1.2 ms |

Each number is the median of the rounds, with the lowest and the highest. The Go times are from directly before and after, at a load of 12 to 7: the median of 3 counts each.

| Case | Go | New runtime: 3 rounds, load 8 to 14 | 3 kept runtimes: 2 rounds, load 9 to 12 |
|---|---|---|---|
| A write with no rule: what the hook adds | 0.013 and 0.011 ms | 0.40 ms (0.39 to 0.40) | 0.40 ms (0.39 to 0.41) |
| 10 rules: to the end of the last run | 3.5 and 3.3 ms | 74.0 ms (73.1 to 76.9) | 6.8 ms (6.6 to 7.1) |
| 10 rules: to the notification | In the time above | 107 ms (106 to 111) | 7.7 ms (7.3 to 8.1) |
| 100 rules: to the end of the last run | Not measured | 581 ms (573 to 598) | 82 ms (75 to 88) |
| One delivery: to the answer | 1.06 and 1.08 ms | 35.0 ms (34.3 to 35.7) | 1.2 ms (1.2 to 1.3) |
| An empty route | Not measured | 33.5 ms (32.4 to 34.0) | 0.38 ms (0.33 to 0.43) |

The run was for 5 rounds. It stopped in round 3: a call of the script to its server got `EADDRNOTAVAIL`, so the machine gave it no free port. The cause is not known.

## Result of the TypeScript code at `b2088dee`

These numbers are for the comparison. The runs were on 2026-12-23, on the machine in "Machine" below, which was busy. The commit of the app was not written down at the runs. By the time of each run and the log of git, the first run was at `dcde176d`, and the second at `9defbb6c`. Each number names its form:

- **New runtime:** each call of a route or a job starts in a new runtime. This is the default at `b2088dee`.
- **Kept runtime:** a shared thread keeps idle runtimes for the next call (`FERROBASE_SERVER_CODE_SHARED_IDLE_RUNTIMES`).

| Target | New runtime | Kept runtime |
|---|---|---|
| A write with no rule: the hook adds at most 1 ms | **Met:** 0.80 ms | Not decided: 0.37 and 1.64 ms |
| 10 rules, to the end of the last run: at most 25 ms | **Missed:** 72 ms | **Met** at a load of 10 to 40: 7.7 and 8.4 ms. Missed at a load of 111: 37 ms |
| One delivery: at most 25 ms | **Missed:** 33 ms | **Met:** 1.7 ms, and 8.1 ms at a load of 94 |

The first run had one form after the other. The number is the median of the rounds. The Go times are from directly before and after it, at a load of 108 to 118 and of 10 to 13.

| Case | Go | New runtime: 5 rounds, load 118 to 13 | 1 kept runtime: 3 rounds, load 10 to 11 |
|---|---|---|---|
| A write with no rule: what the hook adds | 0.15 and 0.01 ms | 0.80 ms (0.38 to 1.25) | Not measured |
| 10 rules: to the end of the last run | 9.2 and 3.4 ms | 71.5 ms (66.3 to 81.0) | 7.7 ms (7.7 to 7.7) |
| 10 rules: to the notification | In the time above | 103 ms (96 to 115) | 8.6 ms (8.6 to 8.6) |
| One delivery: to the answer | 1.8 and 1.0 ms | 33.3 ms (31.5 to 34.0) | 1.7 ms (1.3 to 1.8) |
| An empty route | Not measured | 31.3 ms (30.2 to 51.9) | 0.30 ms (0.26 to 0.34) |

The second run had the two forms in turns, with 3 kept runtimes and `FERROBASE_SERVER_CODE_AFTER_HOOK_CONCURRENCY=6`. A defect of the script stopped it in its second round, so it has one or two rounds. The load is in parentheses.

| Case | New runtime | 3 kept runtimes |
|---|---|---|
| A write with no rule: what the hook adds | 0.84 ms (162), 0.89 ms (73) | 1.64 ms (116), 0.37 ms (40) |
| 10 rules: to the end of the last run | 180 ms (163), 71 ms (65) | 37 ms (111), 8.4 ms (40) |
| 10 rules: to the notification | 235 ms (163), 102 ms (65) | 55 ms (111), 9.3 ms (40) |
| One delivery: to the answer | 87 ms (107), 39 ms (49) | 8.1 ms (94) |
| An empty route | 36 ms (152), 59 ms (87) | 2.8 ms (103), 0.52 ms (49) |

**The hook of a write does not use the setting.** It runs in a write runtime, which Ferrobase always keeps. So the two forms of the first case differ only by the load.

**The setting has its effect.** A probe route adds 1 to a counter in a module. With new runtimes, each call gives 1. With kept runtimes, the number goes up. In the second run, the script checked this before each case. For the first run, it was a run of its own.

**Where the time goes.** A new runtime loads all the server code of core, 630 KB. With only the probe in the bundle, an empty route took 22 to 23 ms and not 50 to 52 ms, in the same minutes (load not recorded). An event with 10 rules needs three jobs one after the other.

**100 rules.** All 100 rules of an event run, and no job failed: 523 ms to the end of the last run with new runtimes (load 118 to 13), and 139 ms with 1 kept runtime (load 10 to 11). At a load of 101, with 3 kept runtimes, it took 558 ms.

**What a user sees.** The write does not wait for the rules: its answer came after 1.0 ms with 10 rules and with 100 rules (first run, new runtimes, load 118 to 13). So a miss of the second target makes a notification late, and no screen slow.

## The save of a rule

The hooks of `core/rules` read the rules of the owner. This is the save of rule 100, with 99 rules there, in the first run at `b2088dee`. The times are wall time, from the log of the server, for 5 rounds with new runtimes at a load of 118 to 13. All the hooks of one kind are added for each save.

| Hooks | Limit | Median | Longest in a round: median (highest) |
|---|---|---|---|
| `before` | 100 ms | 0.48 ms | 2.1 ms (10.3 ms) |
| `beforeCommit` | 100 ms | 0.65 ms | 3.6 ms (8.9 ms) |

**On a very busy machine the server refuses some saves.** At a load of 408 to 464 on 14 cores, it refused 29 of 1,621 writes of rules with `hook_timeout` (28 creates and 1 delete, with 13 to 100 rules). The client sent each of them again, and no rule was lost.

- In 27 of the 29, the hooks of the save took all of the time. In the other 2, there was a wait whose cause we do not know.

**At `6fcd7676`, the limit counts CPU time.** The server refused none of 1,592 writes of rules, with 0 and with 3 kept runtimes in turns. The load was 210 to 354, so it was less than in the run above.

The log has no CPU time, so these runs had a lower limit, at a load of 25 to 49. Each run has 199 writes or more, with up to 100 rules:

- `before`: with a limit of 1 ms, the server refused none. So the hooks of a save use about 1 ms or less, of 100 ms.
- `beforeCommit`: with a limit of 2 ms, it refused none. With 1 ms, it refused some, with 99 rules. So these hooks use 1 to 2 ms at most, of 100 ms.

## Measure again

```sh
node scripts/bench-automation.mjs                # all cases, 5 rounds, with 0 and with 3 kept runtimes in turns
node scripts/bench-automation.mjs --only save    # only the save of rule 100
```

Do it when no other build runs, with a load below 30. The script prints the load.

## Result of the Go code

The Go code is on `main` of `tinycld/tinycld`, at commit `f70f5a8d1251ab4c54b8cfb64666ad1244cb9003` (2026-12-15). The run was on 2026-12-23.

| Case | Median of 5 | Lowest | Highest |
|---|---|---|---|
| `BenchmarkWriteNoRuleNoHook` (control) | 0.099 ms | 0.094 ms | 0.167 ms |
| `BenchmarkWriteNoRule` | 0.152 ms | 0.134 ms | 0.185 ms |
| `BenchmarkDispatch10` | 5.40 ms | 4.98 ms | 6.71 ms |
| `BenchmarkWebhookDelivery` | 2.45 ms | 2.10 ms | 2.97 ms |

By the two medians, the hook adds 0.052 ms to a write. This difference is smaller than the spread of each of the two cases, so it is not exact.

**The times are not exact.** Other builds used the machine during the run. The load was 152 at the start and 223 at the end (1 minute), for 14 cores. The highest of the 5 counts is 21 % to 68 % above the median. On a quiet machine the times are possibly lower. If a result is near a target, measure the Go code and the TypeScript code again, one directly after the other, on the same machine.

## Machine

- Apple M4 Pro, 14 cores, 48 GB, macOS 27.2.1.
- Go 1.27.5, `darwin/arm64`.

## Command

In `core/server` of a clone of `main`:

```sh
GOWORK=off go test -run '^$' -bench 'WriteNoRule|Dispatch10|WebhookDelivery' -benchtime 5s -count 5 ./automation ./webhookin
```

`-run '^$'` stops the unit tests of the two packages. The benchmark files are `automation/bench_test.go` and `webhookin/bench_test.go`. They are not in a repository.

## The cases

Each case uses a test app of PocketBase with a database on disk and the migrations of core. Each count has a new app. The app has only the hooks that the case names: it has no audit log and no other package.

The first three cases use a collection `tickets` with the fields `title`, `status`, `user` (a relation to `users`), `created` and `updated`. One trigger, `tickets:ticket-created`, starts at the create of a ticket. A write is one `app.Save` of a new ticket, in the process, with no HTTP request and no rule check. The ticket has the title `urgent: disk full`, the status `open` and one user as `user`.

**`BenchmarkWriteNoRuleNoHook`.** One write. No engine runs. This case is the control.

**`BenchmarkWriteNoRule`.** One write. The engine runs, and there is no rule. The time does not wait for the engine: its worker reads the rules of each event while the next write runs. The case checks that the hook ran one time for each write, and that there is no run.

**`BenchmarkDispatch10`.** The time is from the start of one write to the end of the tenth run that it starts. The next write starts after that.

- 10 rules of one owner, who is the user of the ticket: `scope` is `personal`, `order` is 0 to 9, `stop_processing` is false.
- Each rule has one group of 3 conditions, all of them necessary: `title` contains `urgent`, `status` equals `open`, and `title` contains a third text.
- The third text is `disk` in one rule (order 4) and is in no title in the other 9. So each rule reads all 3 conditions, and one rule matches.
- Each rule has one action, `core:notify`, with the title `Got {{title}}`. The user has no device for push messages, so no push goes out. In the Go code, the run writes the notification before it ends. In the TypeScript code, the run only puts the notification in a job, which writes it after that. So the two sides do not do the same work until the end of the last run. The result has a second time, to the notification.
- Each run writes one row of `rule_runs`. After 200 rows of a rule, each run also removes the oldest row. 200 events run before the timer starts, so each measured event removes rows.
- The case checks that each event has 10 runs with no error, one match whose action has the state `ok`, and one new notification.

**`BenchmarkWebhookDelivery`.** One `POST /api/webhooks/acme` over a loopback socket, one at a time, to the HTTP handler of PocketBase with its default middleware.

- The body is JSON of 10,240 bytes. It has one signature, HMAC-SHA256, in `X-TinyCld-Signature-256`.
- Each request has a new id of delivery. So each request writes one row of `webhook_deliveries` and reads for old rows. No row is old.
- The handler of the source does nothing.
- The limit of 300 deliveries in a minute is off: the limiter runs with a window of 1 ns.
- The case checks the status 200 with `ok`, and one call of the handler and one row for each request.

## Targets for the TypeScript code

| Case | Target | Why |
|---|---|---|
| A write with no rule | The hook adds at most 1 ms to the write | The write is in the path of each user |
| 10 rules (`Dispatch10`) | At most 25 ms | 2 times the Go time (10.8 ms) or 25 ms, the larger one |
| One delivery | At most 25 ms | 2 times the Go time (4.9 ms) or 25 ms, the larger one |

The reason for the factor: a job starts in a new runtime, and no user waits for it. The targets used about 5 ms for this start. The measured time is about 32 ms with the code of core.
