# Speed of forms

These are measurements. No test checks them.

## Save of a form

The form has 200 fields, `f0` to `f199`, on one page. `f0` to `f9` are tables with the columns `c0` to `c19`, each `{ "key": "c0", "kind": "number", "label": "Column" }`, with no other property. The other 190 are text fields. Each field is `{ "key": "f10", "kind": "text", "page": "main", "label": "Text", "width": "full", "required": false, "hidden": false }`; a table field has the kind `table` and also `columns`. The form has one page `{ "key": "main", "title": "Order" }`, `version` 1, empty `rules` and `defaults`, and `submit.required` empty. The JSON text of the definition has 30,435 characters. The time of a save is measured at the client, from the write to its answer.

| Date | Load average (1 min) | Median of 20 saves | Largest | `hook_timeout` answers |
|---|---|---|---|---|
| 2026-12-23 | 420 | 30 ms | 51 ms | 0 |

A form has at most 32 KB now, an interim limit until G120 (`FERROBASE-GAPS.md`). The schema adds `hidden` and `required` to each column, so this form is above the limit. For a new measurement, make only `f0` to `f3` tables, as the test of a large form in `definition-hooks.test.ts` does.

The hooks of one record have 100 ms of CPU time. Most of the time of a hook is the zod parse of the definition. Until the pin `2e5c2431`, the limit was time of the clock, so a save could pass it on a machine with more work than it can do. The client then sends the write again.

**Owed test, lane 1b.** The load of the machine does not change the CPU time of a hook. So the time of a save can be a test again, in `packages/core/server/internal/forms/definition-hooks.test.ts`: with the form above and the default limit of 100 ms, one create and 20 updates each get `ok` as the first answer of the server. Read the `writeResult` frames for this, because the client sends a write with `hook_timeout` again.

## Check of a host record

The record has 40 custom fields (12 numbers, 12 texts, 11 selects and 5 formulas, each the product of two numbers) and 10 rules (one select requires one text). The write is an update that changes each custom value.

- Go: `validateHostRecord` of `main`, 1,000 runs in one test process.
- v1 check: the `update` of `formHostHooks`, 500 runs in one function of the server, with the read of the form. The clock of the server has a step of 1 ms.
- v1 write: 1,000 writes of the record, measured at the client, with the hook and the store of the record.

| Date | Load average (1 min) | Go median, p95 | v1 check median, p95, largest | v1 write median, p95, largest |
|---|---|---|---|---|
| 2026-12-23 | 610 | 0.23, 2.9 ms | 1, 21, 139 ms | - |
| 2026-12-23 | 667 | 0.22, 1.5 ms | 2, 10, 45 ms | 24, 35, 95 ms |
| 2026-12-23 | 222 to 340 | 0.22, 1.2 ms | 1, 8, 31 ms | 24, 36, 82 ms |

The target is at most 10 ms at the 95th percentile. Two runs of three meet it. The machine had far more work than it can do, so these runs do not show what an idle machine gives. Measure again there.
