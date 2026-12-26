# Memory of a call

## Since the pin `c3f57962b`: the load does not count against a call

The pin has G125. The limit of a call is the loaded size plus the call memory. A call without memory ends with `out_of_memory`, whatever its code catches or returns. A job and a hook have this code. **A route still answers 500 with the code `server_error`,** so a client cannot see the cause; only the log says "ran out of memory". The text below this part is from before.

Measured on a Mac, in the app of the check:

| Pin | Free for the data of a call (KiB) | Room left for the load (KiB) |
|---|---|---|
| `9a1fb8ef0` | 9,426 | not measured |
| `c3f57962b` | 16,344 | 8,384 |


### The limit of the load

As Ferrobase states it for this pin:

- The server code of **all packages together** must load in the call memory (`--shared-call-memory-mb`, 16 MiB). It is the sum of the packages. Above that, the server does not start.
- A chunk that a call loads with `import()` counts against that call.
- **G148** (`FERROBASE-GAPS.md`) makes the limit of the load its own setting, with a default that fits core and nine packages.

### The check

`packages/core/server/call-memory.test.ts` measures the room that the load leaves: 16 MiB less the load of the server code of core, with one small package. It fails below `FLOOR`: **6,000 KiB. The number is interim, the owner decides it.** It is in `packages/core/server/internal/call-memory.ts` with `roomAtLoad()`. The measurement is the largest buffer that a module can also make when it loads, in steps of 16 KiB. No number is measured on Linux, where the engine takes more.

`CALL_MEMORY_PARTS=1` prints what the load of each import of `server/index.ts` takes. "The check" further down, with the floor of 8,500 KiB, is the old form.

### Tests of large data

`codeToFloor()` is removed. Its buffer was made at load, so it took no memory from a call. These tests run with the 16 MiB of an installation:

| Test | What it proves now |
|---|---|
| `internal/automation/long-text.test.ts` | The long texts of a record fit in a call of 16 MiB. |
| `internal/reports/export/size.test.ts` | The largest export files fit in a call of 16 MiB. |
| `internal/reports/run-size.test.ts` | The listed sizes of a report run in a call of 16 MiB. |

They do not prove a margin below 16 MiB.

A call of the server (a route, a job, an rpc function) has 16 MiB (16,384 KiB). This is the default. A package can give the calls of its routes and rpc functions another value with `routeMemoryMb` in its manifest. By default each call starts a new runtime. That runtime loads the server code of all packages, and the code counts against the 16 MiB. This page says what the code takes, and what we tried.

**All numbers are from a Mac**, on 2026-12-24, with one exception: the number of the check on Linux. On Linux the engine counts 8 bytes more for each allocation, so less memory is left there. We counted 70,920 allocations after the load. That is 554 KiB, most of the difference of 660 KiB.

| Code of `v1` | Free on a Mac (KiB) | Free on Linux x64, in CI (KiB) |
|---|---|---|
| `0cf18f2e0` | 10,223 | 9,563 |
| `d3ebdcda4`: with the audit log and the retention of forms | 10,174 | not measured; about 9,509 expected |
| `3fd2b3e91`: with the data layer of the reports | 10,118 | not measured; about 9,447 expected |
| `4653e795f`: with the routes that run a report | 9,925 | not measured; about 9,234 expected, which is below the floor of 9,263 |

The expected numbers use the ratio of the first line. There the code and the engine took 6,161 KiB on the Mac and 6,821 on Linux, so 1.107 times as much.

"What a call pays for" and "By import" are from `d3ebdcda4`. The other tables are from the code before it.

- **From the server:** the largest buffer that a call can hold in a real server, in steps of 1 KiB. The number was the same in 12 of 12 measurements, also on a busy machine.
- **From the bundle:** the built `core.js` in the same engine, with stubs for the functions of the server. The total was 1 % from the server. It is the only way to see one source file.

## What a call pays for

From the server, in the app of the check. It has core and one small package with one route:

| Part | KiB |
|---|---|
| The engine and the small package, measured without core | 1,117 |
| What core adds | 5,093 |
| Free | 10,174 |
| **Sum** | **16,384** |

A small package beside core takes 55 KiB: with the code before, an app with only core, and the same route in core, had 10,278 KiB free, and the app of the check had 10,223.

### By import of `server/index.ts`

From the server, in the app of the check. These parts are the 5,093 KiB of core. The imports are added one after the other, in the order of the file. A module that two imports use counts for the first one.

| Part | KiB |
|---|---|
| No import in `index.ts`: only the seed loads modules | 2,262 |
| `automation` | 924 |
| `automation/rules-guard` | 27 |
| `branding` | 67 |
| `classifier` | 203 |
| `forms` | 923 |
| `notify` (`automation` already loads it) | 0 |
| `offboard` | 10 |
| `org` | 264 |
| `quota` | 165 |
| `setup` | 20 |
| `shell/public-config` | 43 |
| `terms` | 8 |
| `webhooks` | 22 |
| `rpc` | 147 |
| `shell/stored-size` | 8 |

To print this table again (45 seconds):

```sh
CALL_MEMORY_PARTS=1 pnpm exec vitest run packages/core/server/call-memory.test.ts
```

### By source file

From the bundle. The largest parts:

| Source | KiB |
|---|---|
| `shared/internal/lib/forms`, of which `definition-schema.ts` 868 | 1,107 |
| zod | 949 |
| `server/internal/automation` | 566 |
| `shared/internal/lib/automation`, of which `schemas.ts` 349 and `outgoing.ts` 125 | 528 |
| `shared/lib/forms/host.ts` | 432 |
| `server/internal/classifier` | 220 |
| `server/internal/forms` | 186 |
| `shared/internal/lib/sign-in-schemas.ts` | 172 |
| `server/internal/notify` | 161 |
| `shared/internal/lib/web-forms` | 105 |
| `server/ferrobase-fields.ts` | 95 |

The text is not the cost. A zod schema makes many objects when its module loads: `definition-schema.ts` has 15 KB in the bundle and takes 868 KiB.

### The seed

The server loads `packages/core/seed.ts` in each runtime. The seed imports the schema of a form, and that loads zod and the form schemas. From the server:

| App | Free (KiB) |
|---|---|
| As it is | 10,223 |
| An empty seed | 10,262 |
| No import in `index.ts` | 13,007 |
| No import in `index.ts`, and an empty seed | 15,212 |

So a runtime without the seed saves only 39 KiB now, because `forms` and `automation` load the same modules. When those load later, the seed alone keeps 2.2 MiB in each call.

## A read of many rows goes in pages

The rows that a call reads count too. These numbers are from the server, in steps of 64 KiB, before the check was there. A call that did nothing had 10.06 MiB free in that app.

| One read in a call | Free (MiB) |
|---|---|
| 1,000 whole notifications, with the answer | 8.50 |
| 2,500 | 6.31 |
| 5,000 | 2.31 |
| 1,000 small automation rules | 6.13 |
| 2,000 | 2.25 |
| 4,000 | the call ends |
| A withdraw of 50,000 notifications, which reads only ids, in pages | 9.56 |

- A test read 5,000 whole notifications in one call. With the code, that takes 13.7 of the 16 MiB on a Mac (16 less the 2.31 of the table). Lane 1c measured 14 to 15 MiB with another method. The test passed on a Mac and failed on Linux.
- A call without memory gives the status 500 "the server could not answer this request". Only the log says "out of memory".
- **A `catch` is no protection.** Most often no `catch` runs at the end of the memory. But a `catch` can run and get the value `null`, and then the call goes on. Measured: `automation-prune` with 300 runs of 75 results each logged `"error":"null"` and ended well, with no run deleted. With 50 and with 100 results, the job failed. Ferrobase corrects this with G125.
- **The rule until then:** a `catch` of a job that logs and goes on must throw again when the value is `null` or `undefined`. Do not do this around a function of a package. The helper is `rethrowIfMemoryEnded` in `packages/core/server/memory-ended.ts` (lane 1d, `prune-size`).
- So read many rows in pages, and only the fields that the call needs. Do not write a read without a limit for a collection that grows.

## Garbage in a cycle stays near the limit

The engine frees an object at once when nothing points at it. Objects that point at each other wait for a collection, and it sets the start of the next one to 1.5 times the size after the last. The server sets no lower start. So above two thirds of the limit (about 10.7 of 16 MiB) no collection starts any more, and a call can end with "out of memory" while it holds garbage.

**A local function that calls itself is such a cycle,** also two local functions that call each other. It holds all that it uses from the function around it. Write it as a function of the module or as a method, with what it needs as arguments. It matters most in code that runs one time for each item of a large input.

Measured with a report, on 2026-12-25: the compiler made such a function for each cell of a layout, and each one held a compiled statement. Highest memory of the run, in a call with 64 MiB:

| Layout | With such functions (KiB) | Without (KiB) | And statements of 150 formula nodes (KiB) |
|---|---|---|---|
| 50 rows, 24 columns, no formula in a cell | 19,616 | 16,000 | 12,608 |
| 100 rows, 36 columns, a value in each cell | 29,184 | 16,992 | 14,688 |

The first number of the second row already has smaller statements, of 120 cells. A statement had 600 cells before.

**A row that stays must not hold a copy of a whole block.** Each section with no rows, or with computed rows in it, kept the cells of all computed rows, and not only its own. With 100 accounts and 36 months, the run needed more than 8,000 KiB for that reason, and now 6,750 or less.

The free memory that a run needs, on a Mac, in steps of 250 KiB:

| Layout | Need (KiB) |
|---|---|
| 50 rows, 24 columns, no formula in a cell | 6,750 or less |
| 130 rows, 36 columns, no formula in a cell | 7,500 |
| 150 rows, 36 columns, no formula in a cell | 7,750 |
| 160 rows, 36 columns, no formula in a cell | 8,250 |
| 60 rows, 36 columns, a value in each cell | 6,750 or less |
| 60 rows, 36 columns, a value in each cell, and a row of lookups | 7,500 |
| 100 rows, 36 columns, a value in each cell | 7,750 |
| 100 rows, 36 columns, a value in each cell, and a row of lookups | 8,250 |
| 36 rows, 20 columns, a sum of five values in each cell | 7,000 |
| 100 accounts in rows, 36 months in columns | 6,750 or less |
| 150 accounts in rows, 36 months in columns | 7,250 |

**At the pin `c3f57962b`** the same runs need more, and a call has 16,344 KiB for them. The filters of the read (see "A read rule that keeps the indexes" in `CONVERSION.md`) came at the same time, and nobody measured the two apart. In the steps 7,000, 7,750, 8,250, 8,750 and 9,250 KiB: 60 rows and 36 columns with values 7,750; 100 rows and 36 columns with values 8,750; the same with a row of lookups 9,250; 160 rows and 36 columns with no formula 9,250; 100 accounts and 36 months 7,750. So there is much more room than before.

**On Linux a run needs about 1.1 times as much,** as the code does. So with the floor of 8,500 KiB, the most that fits there is a need of about 7,700 on a Mac. In CI, the 100 rows and 36 columns with values ran, with little room. The same with a row of lookups failed, and so did the 100 accounts before the correction above. Do not take a size that only passes on a Mac.

A layout with lookups has larger statements, of 300 nodes, because each statement reads the rows of the lookups again. So it needs more memory.

These sizes are those of the engine. The interim limit of 10,000 names and values refuses some of them before a run: 100 rows and 36 columns with a value in each cell have 15,926.

`packages/core/server/internal/reports/run-size.test.ts` has its own higher limit, and keeps these sizes: 50 rows and 24 columns, 100 rows and 36 columns with values, 60 rows and 36 columns with values and lookups, 36 rows and 20 columns with sums, and 100 accounts with 36 months. So the routes of core stay at 16 MiB. `routeMemoryMb` would apply to each route and rpc function of core, and not only to a run of a report. Nobody measured the memory of a PDF.

## The check

`packages/core/server/call-memory.test.ts` fails when less than `FLOOR` is left: 8,500 KiB. **Nobody lowers the floor only to make CI green.** A floor that follows the code down is no alarm. When the check is red, first compare the table by import with the one of the base branch, and look for the part that grew. **Only CI is the real alarm:** a Mac has about 660 KiB more free than Linux, so a change can pass there and fail in CI. The test prints the number also when it passes. The one helper is `freeCallMemory()` in `packages/core/server/internal/call-memory.ts`, which has `FLOOR` too.

**A test of large data runs with the memory of the floor.** Else it goes red when core grows, before this check does, and on Linux before a Mac. `codeToFloor()` of the same file gives server code that takes all the memory above the floor. Example: `packages/core/server/internal/automation/long-text.test.ts`. So take a limit of the product from the floor, and not from what is free now.

The floor was 9,263 KiB, 300 below the first number of CI. The owner approved 9,000 on 2026-12-24, from what the largest calls need. The floor is now 8,500 KiB, by the owner's decision of 2026-12-25. This is interim, until Ferrobase gap G125 is in the pin. The largest need that the floor was made for is the list of persons: about 8,641 KiB, expected on Linux. So between 8,500 KiB and that need, the check no longer proves that this call fits: it only bounds the growth of the code. **Remove or raise it when the pin has G125.** The needs, measured on a Mac. The numbers for Linux are 1.107 times as much, and nobody measured them:

| Call | Mac (KiB) | Linux, expected (KiB) |
|---|---|---|
| The list of persons, 4,300 users with a long name and almost 16 KB of metadata | 7,805 | 8,641 |
| Submit of a form with a table of 4,900 rows | 6,685 | 7,400 |
| The same, and 990 KB of long texts in the definition | 8,333 | 9,225 |
| The same, and 250 KB of small fields in the definition | 8,461 | 9,366 |
| The same, and 250 KB of options in the definition | 9,373 | 10,376 |
| The same, and 500 KB of small fields in the definition | more than 9,933: the submit fails | more |

On Linux, the floor does not cover the list of persons or the last four. A form of the last four needs a limit on its size, not a higher floor.

## Tried and parked: schemas that are made at their first use

We made a proof for one file, `definition-schema.ts`. It is not merged, because Ferrobase will take the code out of the memory of a call (G125 in `FERROBASE-GAPS.md`). The proof is only in a local branch, `lane-1e-lazy-schemas` in the clone of lane 1e, so this page has all that you need to make it again: put each schema of the file in this helper.

```ts
/** Runs `make` at the first call and keeps its result. */
export function once<T>(make: () => T): () => T {
    let made: { value: T } | undefined
    return () => {
        made ??= { value: make() }
        return made.value
    }
}

/** A zod schema that is made at its first use. The result has the type of the schema and works as the schema. */
export function lazySchema<T extends object>(make: () => T): T {
    const schema = once(make)
    return new Proxy({} as T, {
        get: (_, key) => Reflect.get(schema(), key),
        set: (_, key, value) => Reflect.set(schema(), key, value),
        has: (_, key) => Reflect.has(schema(), key),
    })
}

export const pageSchema = lazySchema(() => z.object({ key: keySchema }))
```

From the server:

- **Change A:** the schemas of `definition-schema.ts` are made at their first use.
- **Change B:** `check-definition.ts` does not read `shape` when it loads.
- **Change C:** `hosts.ts` checks the hosts of core at the first read.

| Changes | Free (KiB) | Gain (KiB) |
|---|---|---|
| None | 10,223 | |
| A | 10,476 | 253 |
| A and B | 10,517 | 294 |
| A and C | 10,869 | 646 |
| A, B and C | 10,964 | 741 |

- The branch has only change A. The rows with B or C are from copies of the app.
- All callers stay the same: tsc is clean, and the 1,316 tests of the forms passed without a change.
- The first use takes 1 to 2 ms more than an empty call. We could not show that the load is faster.

The price:

- **One file alone gives a third.** A use when a module loads, such as `const { shape } = schema` or a `parse`, makes the schemas again.
- **A wrong form host fails at its first read,** and not when the server starts.
- **A package that registers a host makes the schemas at load again,** because `bindFormHost` returns the parsed host.
- **A lint rule can find a schema at the top level, but not a use at load.** The check finds both, but only when the number goes below the floor.

A dynamic `import()` is the other way. It is parked for the same reason. A module that registers a route, a job or a hook must load at the start, so only the rest can go behind it. We did not measure a kept runtime that already has such a module.

## What Ferrobase will change

Both come after the pin `6fcd7676`, and we did not measure them:

- **G125:** the code does not count against the memory of a call any more. A runtime that stays for the next call can have its loaded size and a growth of a quarter of the call memory.
- **G105:** by default, each thread keeps 2 idle runtimes. So not each call loads the code again.

## When to open this again

1. A real route or job needs more than the free memory, and it cannot read in pages.
2. G125 comes later than the start of the feature lanes.
3. The check goes red, and the cause cannot be removed.
