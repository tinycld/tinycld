# Speed of a form save

These are measurements. No test checks them.

The form has 200 fields, `f0` to `f199`, on one page. `f0` to `f9` are tables with the columns `c0` to `c19`, each `{ "key": "c0", "kind": "number", "label": "Column" }`, with no other property. The other 190 are text fields. Each field is `{ "key": "f10", "kind": "text", "page": "main", "label": "Text", "width": "full", "required": false, "hidden": false }`; a table field has the kind `table` and also `columns`. The form has one page `{ "key": "main", "title": "Order" }`, `version` 1, empty `rules` and `defaults`, and `submit.required` empty. The JSON text of the definition has 30,435 characters. The time of a save is measured at the client, from the write to its answer.

| Date | Load average (1 min) | Median of 20 saves | Largest | `hook_timeout` answers |
|---|---|---|---|---|
| 2026-12-23 | 420 | 30 ms | 51 ms | 0 |

The hooks of one record have 100 ms of wall time. Most of the time of a hook is the zod parse of the definition. On a machine with more work than it can do, a save can pass the limit. The client then sends the write again.
