## What we know

Lists with **200+ rows** take several seconds to first paint.
Profile `useVisibleRows` and the initial render before changing anything.

### Suspects

- The six queries that feed the tree
- Structural sharing missing a field, so every column re-renders
- Name and owner lookups resolving per row

| List size | First paint |
| --------- | ----------- |
| 50 rows   | fine        |
| 200 rows  | \~2s        |
| 500 rows  | \~6s        |

> Measure first. The last two "obvious" fixes here made it slower.

See [the query notes](https://example.com/notes).
