# Speed of a form save

These are measurements. No test checks them.

The form has 200 fields. 10 of them are tables with 20 columns. The JSON text of the definition has 30,435 characters. The time of a save is measured at the client, from the write to its answer.

| Date | Load average (1 min) | Median of 20 saves | Largest | `hook_timeout` answers |
|---|---|---|---|---|
| 2026-12-23 | 420 | 30 ms | 51 ms | 0 |

The hooks of one record have 100 ms of wall time. Most of the time of a hook is the zod parse of the definition. On a machine with more work than it can do, a save can pass the limit. The client then sends the write again.
