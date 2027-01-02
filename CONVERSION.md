# Conversion guide

This guide gives one recipe for each change that occurs again and again in the move from PocketBase to Ferrobase.

Rules:

1. Read this guide before you start each task.
2. If you solve a new kind of problem, add the recipe in the same PR as the first solution.
3. If a recipe is wrong, correct it. In the correction, name the lanes that used it.

The examples use a package `widgets` that does not exist. A `G` number is a gap of Ferrobase, in `docs/v1/gaps/`.

## Files of a feature

The place of a file in `packages/<name>/` gives its side:

| Files | Side |
|---|---|
| `server/`, `seed.ts`, `migrations/` | Server code |
| `shared/`, `schema.ts`, `schema/`, `manifest.ts` | Code for both sides |
| `tests/`, `scripts/` and the config files in the root | Only Node loads them |
| All other files, also `lib/`, `hooks/`, `components/`, `stores/` and `routes/` | Client code |
| `ferrobase-rpc.ts`, `ferrobase-slots.ts` (generated; never edit) | Only Node and the type check read them |

- Put pure code that both sides use in `shared/`.
- A file of `shared/` imports no client code, no server code and no module of Node.
- Server code, and thus also `seed.ts`, imports no file of `lib/` or of another folder of client code.
- A unit test is beside its module in `lib/`, `shared/` or `server/`. In other folders, Vitest does not run it, and `pnpm run check` fails.
- After a change, run `node scripts/core-layout.mjs` in the root of the app. It is fast, and it finds an import that goes to the wrong side.

Typical cases for `shared/`:

- A helper for a name or a format that a hook and a form use, and that server code also uses.
- The data of the seed that the app also uses.
- A zod schema that a form and a function use.

## Browser code

The iOS and Android app runs the client code, and it has no DOM. It has classes with the names `Element` and `HTMLElement`, so `typeof` and `instanceof` checks do not protect a DOM call: `element.addEventListener` then stops the screen. `scripts/native-globals.mjs` of `check` finds the globals of a browser that the phone does not have, and each read, write, reference and destructure of a DOM member.

It reads each file of client and shared code, also one that no route imports yet. It leaves out a `.web` file, the variant that the platform does not take, the script of a page in a WebView, a helper that imports `vitest` or `@testing-library`, and a file that only such files import. A test, a fixture and an `import type` do not count as importers.

Write browser code in one of these forms:

1. A `.web.ts` file with a `.native.ts` file beside it that has the same exports. Use it for a whole module.
2. A `Platform.OS === 'web'` branch. Use it for some lines of code that both apps use. The check also knows `if (Platform.OS !== 'web') return`, a `const` with such a value, `&&`, `||`, `? :` and `Platform.select`. It reads one function and the blocks around it, not the callers. So a function that only web code calls also has the line.

- A `typeof` check alone is not a guard.
- `Platform.OS === 'web'` stays permitted, because it is exact: the value is `ios` or `android` on a phone.
- The key event of a `TextInput` is not a DOM object on a phone: give it the type `PressedKey` of core, not `KeyboardEvent`.
- The check finds a member by the TypeScript type of its object. It does NOT find:
  - a member of a value of type `any`, also a parameter with no type;
  - a DOM object behind a type of your own, such as `{ focus?: () => void }` or a cast to it. Keep the DOM types of `lib.dom`;
  - a member by a computed name, such as `element['style']`, and a destructure in an assignment with no `const`;
  - a DOM object that code gives to a library;
  - a member that a spread or `Reflect.get` reads.
- Globals that the phone has, such as `fetch`, `URL`, `WebSocket` and timers, are in `NATIVE_GLOBALS` of the script, with the source of each. Add a name only with its source in React Native, Hermes or One.

## The first steps of a package lane

1. Make the empty package and its CI the first PR. Copy `docs/v1/feature-ci.yml` to `.github/workflows/ci.yml` of the feature repo, and set its values:

```yaml
env:
  PACKAGE: widgets
  PEERS: ''          # the repo names of the required peers
  HAS_E2E: 'true'    # 'false' only with no Playwright spec
```

2. See that the CI passes before you add code. See "The CI of a feature repo" in `docs/v1/workspace.md`.
3. Write the server tests with `@tinycld/core/server-test-helpers`: see "Server test of a package".
4. A test or a comment that names a gap needs the row of the gap on `v1` of core BEFORE the PR of the package. Without the row, the check "gap numbers" fails in the CI of the package. So merge the PR of core with the row first.
5. `lib/` of a feature is client code. Put code that both sides use in `shared/`, with its test beside it: see "Files of a feature".

## Names of collections and fields

Ferrobase refuses a SQLite keyword as the name of a collection or a field. This is a decision of Ferrobase, not a gap. Use these names, so that all packages use the same ones:

| Old | New |
|---|---|
| `key` | `name` |
| `order` | `position` |
| `group` | `group_id` |
| `from`, `to`, `end` | A name that tells what it is, such as `from_account`, `to_account`, `ends_at` |
| `action`, `trigger`, `update`, `values`, `row`, `rows`, `groups` | A name that tells what it is |

- A name has lower-case letters, digits and `_`, and starts with a letter.
- `drains` is not a name of a package: Ferrobase reserves it.
- Change the name in the schema, the queries, the forms, the seed and the specs in one PR.

## Schema

`packages/widgets/schema.ts`. The other examples of this guide use these collections:

```ts
import {
    and,
    collection,
    date,
    defineSchema,
    enumOf,
    eq,
    exists,
    file,
    inList,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])

const orders = collection({
    fields: {
        title: text({ required: true }),
        due: text({ required: true }),
        sent_at: date(),
        status: enumOf(['open', 'closed'], { required: true }),
        author: relation('users', { required: true, onDelete: 'restrict' }),
    },
    indexes: [{ fields: ['author'] }],
    rules: {
        read: notGuest,
        create: row => and(notGuest(), eq(row.author, user.id)),
        update: row => and(notGuest(), eq(row.author, user.id)),
        delete: row => and(notGuest(), eq(row.author, user.id)),
    },
})

const order_lines = collection({
    fields: {
        order_id: relation('orders', { required: true, onDelete: 'cascade' }),
        note: text(),
    },
    indexes: [{ fields: ['order_id'] }],
    rules: {
        read: notGuest,
        create: row =>
            and(
                notGuest(),
                exists(orders, o => and(eq(o.id, row.order_id), eq(o.author, user.id)))
            ),
    },
})

const photos = collection({
    fields: {
        title: text({ required: true }),
        image: file({ required: true, types: ['image/*'], maxBytes: 5_000_000 }),
    },
    // The create form needs `update` too: see "Mutation"
    rules: { read: notGuest, create: notGuest, update: notGuest },
})

export default defineSchema({ orders, order_lines, photos })
```

- An order line has no `update` and no `delete` rule, and a photo has no `delete` rule. No client can do what has no rule. Add the rules that your screen needs. The delete of an order also deletes its lines.
- **The delete of a row that many rows name** changes all of them in one transaction, which may have 256 MiB of changes (`write_too_large`). A relation with `onDelete: 'setNull'` can have `drain: true`: the server then empties the field in parts of `writes.drainChunkRows` rows (1,000 by default), and the row goes with the last part. A drain is not one transaction, and the client gets success when the server accepts the delete. A step that fails drops the delete: the row stays, and only the log says so (`drain_failed`). Put an index on the field. A delete of a user never drains.
- `due` is a day with no time, so it is a `text` field. `sent_at` is a moment, so it is a `date` field.
- Then generate the migration and the types: see "Schema and rules" in `CLAUDE.md`.

## PocketBase rule to rule expression

Example: `packages/core/schema/shell.ts`, with its test `packages/core/server/schema.test.ts`.

Old:

```js
const nonGuest = '@request.auth.id != "" && @request.auth.role != "guest"'
settings.listRule = nonGuest

preferences.listRule = 'user = @request.auth.id'
```

New:

```ts
const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])

// in the options of a collection
rules: { read: notGuest }
rules: { read: row => eq(row.user, user.id) }
```

| Old | New |
|---|---|
| `listRule` and `viewRule` | One `read` rule |
| `null` | Leave the rule out. A missing rule denies |
| `@request.auth.id != ""` in front of another condition | Leave it out. A connection always has a user |
| `@request.auth.id != ""` alone | `() => and()`: each signed-in user, also a guest |
| `@request.auth.role != "guest"` | `inList(user.role, ['owner', 'admin', 'member'])`: write the roles that pass |
| `order.author = @request.auth.id` (a field of a related row) | `row => exists(orders, o => and(eq(o.id, row.order_id), eq(o.author, user.id)))` |

- An update or a delete needs read access to the row. Without it the answer is `not_found`, not `rule_denied`.
- The server checks the update rule on the old row and on the new row. So `eq(row.user, user.id)` also stops a user who gives the row away.
- `exists` is one level deep: no `exists` inside an `exists`. Its condition is only `eq`, joined by `and`.
- A comparison with a null field denies. Test for null with `isNull(x)`.
- A schema file imports another schema file of its package by a relative path. Ferrobase refuses a package name there. For the rules of a peer, see "Rules on the collections of a peer".
- An `exists` on the own collection of the rule counts the new row at a create. So with `create: row => manages(row.widget)`, where `manages` asks the members, a user could add the own row as a manager: write `and(ne(row.user, user.id), manages(row.widget))`.
- Test each role and each action, also the ones that deny. Assert the `code` of the refusal: `unknown_collection` is a refusal too.
- In a rule test of core, use the helpers of `@tinycld/core/server/internal/schema-client`. They take the address of a collection, such as `core/settings` or `users`. A feature takes the same helpers from `@tinycld/core/server-test-helpers`: see "Server test of a package".
- A test of core must not depend on the packages that are installed. `startCoreServer` of `@tinycld/core/server/internal/test-server` gives a server with core only, also with features in `packages/`. The `startCoreServer` of `@tinycld/core/server-test-helpers` has each package.

**A copy row with less content,** for persons who may know that a record is there and may not see the whole of it. A field rule can hide a field and cannot give another text in its place, so make a second row:

```ts
// `widgets/items` also has `is_copy` and `copy_of` (relation to `items`, unique, cascade): fieldRules `{ write: () => or() }`
const COPIED = ['list', 'start', 'ends'] as const // a test fails for a new field of the schema that is not sorted

// in `beforeCommit` of `widgets/items`, for a private record `item` that is no copy
const values = Object.fromEntries(COPIED.map(name => [name, item[name]]))
await db.create('widgets/items', { ...values, title: 'Busy', is_copy: true, copy_of: item.id })
```

- The read rule gives the record to those who may see it, and the copy (`is_copy`) to the others. No client writes a copy.
- Update or delete the copy in the same hook when the record changes. The cascade deletes it with the record.
- A unique field of the copy gets a random value. A value that a user can guess lets the user block the write.
- The copy gets no audit entry: the entry of its record says what happened. Give `auditCollection` hooks that leave the copies out (`AuditHooks` of `@tinycld/core/server/audit`):

```ts
const withoutCopies: AuditHooks = {
    beforeCommit: (_address, run) =>
        hooks.beforeCommit('widgets/items', ({ changes, user, db }) =>
            run({ changes: changes.filter(({ record, old }) => !(record ?? old)?.is_copy), user, db })
        ),
}
auditCollection({ hooks: withoutCopies }, 'widgets/items', { redact: ['title'] })
```

**Access of a user or a group.** One table has the grants: `user` or `group_id` is set, and the other one is null. The old code also wrote a row for each member of a group. Do not make these rows: the rule finds the members with `through`.

```ts
import { throughGroup } from './schema/through-group'

const accessFields = {
    part: relation('parts', { required: true, onDelete: 'cascade' }),
    user: relation('users', { onDelete: 'cascade' }),
    group_id: relation('user_groups', { onDelete: 'cascade' }),
    role: enumOf(['editor', 'viewer'], { required: true }),
}

// The read rule of `parts`
read: row =>
    or(
        eq(row.owner, user.id),
        exists(part_access, access => and(eq(access.part, row.id), eq(access.user, user.id))),
        throughGroup(part_access, access => eq(access.part, row.id))
    ),

// The read rule of `part_access`, for a member of the group of the grant
read: row => or(eq(row.user, user.id), throughGroup(row.group_id)),
```

**The duty of each package with group shares: a guest gets nothing from a group.** Core refuses a guest as a new member, and deletes the memberships of a person who becomes a guest. But it deletes them after the change of the role, not in it (G135). Until then only your rules protect your data. So:

- Copy `packages/core/schema/through-group.ts` to `schema/through-group.ts` of your package, with no change. A schema cannot import a file of another package.
- Use `throughGroup` for each right that comes from a group. Never read `ferrobaseTables.group_members` yourself, in a schema or in a helper of one: `pnpm run check` refuses it, and a copy that is not the same as the one of core.
- Server code that gives a right through a group must also check the role of the user.
- Test it in a server test: a member is in a group that has an editor share of a row. A raw SQL write of a fixture app gives the person the role `guest`, so that no hook removes the membership. Then the person cannot read and cannot change the row, and a direct share still works. `packages/core/server/org-guest-groups.test.ts` shows the fixture.

- A rule can have 8 `exists`. One with `through`, also `throughGroup` with a table of grants, counts as 2.
- Make two unique indexes, `['part', 'user']` and `['part', 'group_id']`. Then a second grant is a `conflict`.
- When the rules of two collections name each other, give one of them a type: `const parts: CollectionDefinition<typeof partFields> = collection({ … })`. Else TypeScript cannot find the types.
- The full schema is `packages/core/client/internal/lib/groups/access-schema.fixture.ts`, with its test `packages/core/client/lib/groups/use-group-grants.test.ts`.
- For the screen, use `useGroupGrants` of `@tinycld/core/client/lib/groups/use-group-grants` and `GroupShareSection` of `@tinycld/core/client/components/groups/GroupShareSection`. `isForResource` is now a condition of the query, such as `grant => eq(grant.part, partId)`, and `queryKey` has each value that it uses: `[partId]`. Each change that fails shows a message. A load that failed gives `isError`, which the section needs: without it, the failure looks like "no group has access".
- A guest can read a grant of their own or of a row that they manage, but not the name or the members of a group.

## pbtsdb query to the Ferrobase adapter

```tsx
import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import schema from '../schema'

const orders = usePackage('widgets').collection(schema.orders)
const { data, isLoadingError, isCrashed } = useLiveQuery({
    queryKey: ['open-orders'],
    query: q => q.from({ order: orders }).where(({ order }) => eq(order.status, 'open')),
})
```

Give each live query a `queryKey` with its name and each value that it uses (`['orders-of', customerId]`), and no secret. Without it, each render builds the query again, and the lint rule `live-query-key` refuses it. With a value that is absent in the key, the screen keeps the old rows when the value changes.

| Old | New |
|---|---|
| `useStore('orders')` | `usePackage('widgets').collection(schema.orders)` |
| `useStore('users')` | `useUsers()` of `@tinycld/core/client/lib/use-users`. Never `ferrobaseSchema.users`: it does not have the fields of the app, and two handles for `users` disturb each other |
| `useMyLiveQuery((q, { userId }) => …)` | The same, from `@tinycld/core/client/lib/use-my-live-query`, with `{ queryKey }` as the second argument. The hook adds the user to the key |
| `useRecord(collection, id)` | The same, from `@tinycld/core/client/lib/use-record` |
| `materialize()` | The same |
| `.innerJoin()` | `materialize()` in the `select`. Use a `left` join only to filter or sort by the related row |
| `relations`, `alwaysFetchRelations` | `orders.fetchRelations('author')` in `q.from(...)` |
| `isError` of a live query | `isLoadingError \|\| isCrashed` |
| A new start after an error | See "A crashed collection" below |
| `collectionByName(name)` | `useCollectionByName('widgets/orders')` of `@ferrobase/client/react`, for a collection whose name is data. A collection of core is `'core/settings'`. Only a built-in collection of Ferrobase has no package: `'users'`. An unknown address gives `undefined`. The rules of the collection apply |
| `insertByName` | `insert` of that collection |
| A live query on a page with no user (`/p/...`) | Gone. The page reads from a public route |
| `accept`, `evict` and `reload` of `server-rows` | Nothing. A write of the server reaches each live query through the socket |

- The hooks that read records work only below `DataProvider`. Do not call them in a component above the sign-in. Make one component for a signed-in user, and one with the default values.
- The server refuses a query that matches more than 10,000 rows. Give a `where`, or an `orderBy` with a `limit` of 1000 or less.
- **A long list** reads in pages with `useLiveInfiniteQuery`, to about 90,000 rows. A list stops there with an error, and earlier when the connection has many other subscriptions: a list of R rows takes about R / 1000 + 6 of the 100. Put each filter in the server `where`: a filter of a loaded part on the client loses rows. Get the counts from `ferrobaseAggregate`. A list that still stops at 950 rows with a notice is from before this pin, and its lane removes the stop. A next page waits with no limit while the server is away, and no error comes: the end of the list shows the text of `useNextPageWait(isFetchingNextPage)` (`@tinycld/core/client/lib/use-next-page-wait`) in place of its spinner or button. A spec takes the server away with `serverSwitch(page)` of `@tinycld/core/e2e-helpers`: call it before the page loads the app, then `start()` and `stop()`.
- **A swipe action on a list row** is `SwipeableRow`, with `rowId={record.id}`: a list that recycles its rows gives a row to another record, and no swipe or press must reach it.
- **The actions of a row for a screen reader** are `useRowActions(actions)` of `@tinycld/core/client/components/use-row-actions`. On iOS and Android the row is one element for the screen reader, so it cannot reach the buttons in the row or behind its swipe. Give the hook the list of `SwipeableRow`, or actions with a `name` and a `label`, and spread the result on the element with the press of the row: `<Pressable {...rowActions} onPress={open}>`. `SwipeableRow` does not do it: that element is yours. Give each action that a button or the swipe of the row has. On the web it gives nothing, so there is no second control.
- **An ordered list that can be long** orders with `{ nulls: 'last' }`, or filters out the rows with null, when the field can be null (a field with no `required`). With nulls first, which is the default, a page that ends on a null value reads all the rows, and fails above 10,000 (G194).
- Sort a long list only by a field with few equal values (a name, a time). More than 10,000 rows with one value of the first order field, a null too, fail with `too_many_rows` (G195). Over a join, only a `left` join ordered by a field of the first collection pages, and a join on a plain field does not (G196).
- Read the related rows of a page by the ids of that page, in groups of at most 100 in one filter (`contacts`: the labels of a row). A filter with one `eq` for each id has more than 256 nodes for a page, and the server refuses it.
- In a real run at 950 rows the contacts screen had 22 open subscriptions and aggregates. 13 are of the list: 5 pages of 190 rows, 5 label reads and 3 aggregates. The others are of the rest of the screen and of the shell. A connection holds 100.
- A search of a long list asks for one row more than it shows, and says that it cut the result. Examples: `packages/core/client/internal/lib/audit/use-audit-log.ts`, and in `contacts` `hooks/use-contacts.ts` and `hooks/use-contact-search.ts`.
- To show only a number of rows, do not load them. `ferrobaseAggregate` of `@ferrobase/client` gives a live count for each value of a field (`packages/core/client/internal/lib/groups/use-member-count.ts`). Limits: 16 aggregates for each connection, so share one for all rows of a list, and 1,000 groups in one answer. When it fails later, it keeps its old numbers: read `health.hasErrors`.
- Do not filter on a `json` field. Put the value that you filter by in a field of its own.
- `useUserPreference(app, name, defaultValue)` gives `[value, setValue, { isReady, isError, retry }]`. `setValue` does nothing before `isReady`.
- A value that a member saves goes in `user_preferences`. Only an owner or an admin writes `settings`.
- Keep a preference and a setting small: they are for choices, and many rows of them are read together. `app`, `name` and the `package` of a row in `hidden_apps` have at most 400 bytes each (room for 100 characters of any kind), and a user has at most 200 preferences. The server refuses more, with the name of the field. So a list that grows with the use of the app goes in a collection of the package, and not in a preference with the id of a record in its name.
- **Give a `text` field a `maxBytes` only for a reason:** the product has a limit, the value can get large in normal use of a screen, a server reads the field in the rows of many users, or an anonymous visitor can write it. No other field needs one (G154 is for a hand-made client). `text({ maxBytes: 400 })` counts bytes: a character has 1 to 4. A longer text gets `invalid_row`, whose message is not for a person. So when a person types the text, keep the limit in characters with its message in the zod schema of the form and in a `before` hook, and give `maxBytes` room for each text that these take. Example: `packages/core/schema/branding.ts`. A new `maxBytes` needs a migration, which fails when a stored text is longer.
- **Give a `json` field a `maxBytes` only for a reason:** the product needs a small limit, or the value can get large in normal use of a screen. Do not add one that only stops a hand-made client: that is the work of Ferrobase (G154), and the field goes in "Waits for G154" of `FERROBASE-GAPS.md`. `json({ maxBytes: 16 * 1024 })` counts the bytes of the JSON text. The server refuses a larger value with `invalid_row` before a hook runs, and checks a value that a `before` hook sets after that hook. When a person can cause the refusal, also check the size in a `before` hook with `jsonBytes(record, 'value')` of `ferrobase:server`, which does not parse a value that no code read. The first read of a `json` field parses it, in the 100 ms that all `before` hooks of a record share. So register that check before a hook that reads the value. A field without `maxBytes` that a hook reads, such as `value` of `core/settings`, accepts this cost on purpose. The check needs a smaller limit than `maxBytes`, or its message never shows. In code that is not on the server, use `isJsonLarger` of `@tinycld/core/shared/lib/json-size`, which stops at the limit. For a new `maxBytes` on a `json` field, `migrate generate` says "the type changes from json to text" and asks for `--allow-cast`. Give it: the generated step copies each value and does not change it.

**A crashed collection.** `reload()` rejects while the collection is crashed. Clean up only what crashed. The query can crash alone:

```ts
// `query` is `collection` of the result of `useLiveQuery`
if (orders.status === 'crashed') await orders.cleanup({ dependents: true })
if (query?.status === 'crashed') await query.cleanup()
await query?.reload()
```

`retry` of `useUserPreference` does this by itself.

## List screen

A screen is a file in `routes/` of the package. `packages/widgets/routes/index.tsx` is the page `/widgets`, and `routes/about.tsx` is `/widgets/about`. The old file was in `tinycld/widgets/screens/`.

The root layout of the app gives each page the sign-in gate, the data provider and the frame. Do not put them in the feature.

```tsx
import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { EmptyState } from '@tinycld/core/client/components/EmptyState'
import { PageLoading } from '@tinycld/core/client/components/PageLoading'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ScrollView, Text, View } from 'react-native'
import schema from '../schema'

function useOpenOrders() {
    const orders = usePackage('widgets').collection(schema.orders)
    const { data, isLoading, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['open-orders'],
        query: q =>
            q
                .from({ order: orders })
                .where(({ order }) => eq(order.status, 'open'))
                .orderBy(({ order }) => order.due)
                .limit(200),
    })
    const close = useMutation({
        mutationFn: function* (id: string) {
            yield orders.update(id, draft => {
                draft.status = 'closed'
            })
        },
    })
    return { rows: data ?? [], isLoading, isError: isLoadingError || isCrashed, close }
}

type Order = ReturnType<typeof useOpenOrders>['rows'][number]

export default function OrdersScreen() {
    const { rows, isLoading, isError, close } = useOpenOrders()
    if (isError) return <EmptyState message="The orders did not load." />
    if (isLoading) return <PageLoading />
    if (rows.length === 0) return <EmptyState message="No open orders" />
    const items = rows.map(order => (
        <OrderRow key={order.id} order={order} onClose={() => close.mutate(order.id)} />
    ))
    return <ScrollView className="flex-1 bg-background">{items}</ScrollView>
}

function OrderRow({ order, onClose }: { order: Order; onClose: () => void }) {
    return (
        <View testID="order-row" className="flex-row items-center gap-3 border-b border-border p-3">
            <Text className="flex-1 text-foreground">{order.title}</Text>
            <Text className="text-muted-foreground">{order.due}</Text>
            <ServerActionButton size="sm" onPress={onClose}>
                <ButtonText>Close</ButtonText>
            </ServerActionButton>
        </View>
    )
}
```

- This example compiles. It did not run in a feature yet.
- The update rule lets only the author close an order. A real screen shows a button only to a user whom the rule permits.
- **Judge the speed and the memory of a list on native on a release build**, not on a development build. Recipe: "The Android binary" of `docs/v1/native-trial.md` (`ferrobase build-native`, `ferrobase ota embed`, `one prebuild`, then `./gradlew assembleRelease`). Measured on 2027-01-01 on an Android emulator, 5,019 contacts and 460 favorites, 15 flings, 3 runs of each: 18 to 24 live cells, no blank list, no kill, at a machine load of 18 to 114. The development build of the same list had 75 to 190 live cells and was blank for up to 27 s.

## Route and link

**Where a page goes.** Move `tinycld/<name>/screens/<path>.tsx` to `packages/<name>/routes/<path>.tsx`, with a default export. No route file in the app names it. A settings screen goes in `packages/<name>/settings/`, and `client.settings` of the manifest names it. The app shows it at `/a/settings/<name>/<id>`.

**What a page gets.** The root navigator (`packages/core/client/internal/components/pages/`) puts each page of `routes` below the sign-in gate, `DataProvider` and the frame (rail, tab bar). So such a page always has a user, and its hooks can read records. A public page, at `/p/...`, has none of them.

**A public page** opens with no session, such as a share link. A package declares it with two things:

- `client.publicRoutes: 'public-routes'` in its manifest. It has no default. The file `public-routes/share/[token].tsx` is then the page `/p/<package>/share/<token>`.
- Each file of that folder exports `ErrorBoundary`, as each route does.

Rules for a public page: no hook that reads the records of a user, and no `useServerFetch`. It asks with the token of its link (see "Share links"). Keep it in `public-routes`, and keep code that both kinds of page use in another folder: the build does not refuse an import of a private page. Make its address with `packagePublicHref` of `@tinycld/core/client/lib/org-routes`.

**On native** the pages are screens of a stack, so "back" from a public page returns to the page before. The gate of a package is around each screen.

**Addresses.** Users keep `/a/<package>` and `/p/<package>`. No code writes the address of a package as text. The build gives it, and `packageHref` or `packagePublicHref` reads it. One address changes: `/a/google-takeout-import` becomes `/a/gtakeout`.

| Old | New |
|---|---|
| `push`, `replace` and `navigate` of `useRouter()` or `router` | A package navigates with the link of the kit (`PressableLink`) or with `openPage(href, { action })` of `@tinycld/core/client/lib/open-page`: on web, `one` waits for the files of a page and then moves the user, also one who chose another page in that time. `scripts/open-page.test.mjs` refuses a direct call. A limit: for 10 s after a download in the same tab or a stopped load, a press opens its page as a new document, because the browser does not tell that a load ended with no new document. A form with `useLeaveGuard` is safe, because the browser asks first. So keep no unsaved work only in memory without that guard |
| `usePathname`, `useSegments`, `useGlobalSearchParams` | `useUrl()` of `@tinycld/core/client/lib/use-url`. Lint refuses the hooks of `one` |
| `useLocalSearchParams` for the parameters of its own route | `useParams` of `one` |
| `<Redirect>` in a landing page | `useLandingRedirect(packageHref('<name>'), target)` of `@tinycld/core/client/lib/landing-redirect`. It has no `isCancelled`: give null until the target is known. It sends the user on one time for each visit. When the file of the target does not come, it loads the file again, for as long as the server does not answer. When the server answers and the file still does not come, the last way is `location.replace`: the target opens as a new document. It does not do that while a page that the user chose loads. So the landing page shows `LoadingState` while it waits, and not an empty page. Do not use `openPage` in an effect: it takes the place of the page that the user chose. Do not use `router.replace` there: it closes the overlay that the user opened, and it moves a user who chose another page while the file of the target was on its way or failed. On native, it loads the module of the target before the move, so the system back goes to the page before the start page. A `router.replace` can lose that page: see "A replace can lose the pages behind it" in `docs/v1/native-trial.md` |
| `<Link asChild>` around a `Pressable` | `PressableLink` of `@tinycld/core/client/components/PressableLink`. With `<Link asChild>`, the browser loads the whole app again |
| `<Link>` with text | `PressableLink` around a `Text` |
| `orgHref('<package>')`, `/a/<package>` as text | `packageHref('<package>')` |
| `orgHref('settings')` | the same, from `useOrgHref()` or `appHref` of `@tinycld/core/client/lib/org-routes`: only for the pages of the app itself |
| `activeSlugFromPathname` | `activePackageFromPathname` |
| `usePackages` of `lib/packages/use-packages`, with `slug` | `usePackages` of `@tinycld/core/client/lib/packages`, with `name` |
| `<Stack>` or `<Slot>` in a layout | `PageStack` of `@tinycld/core/client/components/PageStack`: a stack on native, so that the back swipe works, and one page at a time on web |
| `sidebar` of the manifest | `PackageSidebar` in `routes/_layout.tsx`, as below |
| A back control | `useNavigateBack(() => packageHref('<name>'))`. It also works when a link opened the page |
| The title of a page in a `Text` | `PageHeading` of `@tinycld/core/client/components/PageHeading`, one for each page, and a `DocumentTitle`: see "The focus of a new page" |

**The focus of a new page.** After a change of the path, the shell moves the focus to the main heading of the new page. A user of the keyboard then goes on in the page, and a screen reader says the heading. So each page needs these:

- One `PageHeading` with the name of the page. The other titles are a `Text` with `accessibilityRole="header"`. A page that loads its data later can show its heading later: the focus goes to it when it comes, if the user did not move the focus. A page with no `PageHeading` gets the focus on its main region, with the title of the document as its name, and on native the cursor of the screen reader does not move. The frame of the app gives the region. A public page (`/p/...`) has no frame: it has a region only when it uses `PreAuthScreen`, and without one it needs a `PageHeading`.
- `DocumentTitle`. Without it, the document has the name of the package as its title.
- A page with a field to type in at once gives this field `autoFocus`. It keeps the focus.
- No code of its own that moves the focus after a change of page.
- A `testID` on each row that opens a page. After a way back, the focus goes to the row that the user pressed, which the shell finds by its address or its `testID`.

A list with its detail beside it keeps one `PageHeading` while the detail changes. The focus then stays on the row. When the detail has a `PageHeading` of its own, the focus goes to it. A change of only the query (a filter, a tab, a detail) moves no focus, also when the detail has a `PageHeading`. One case is different: when the element that the user pressed goes away with the change, its focus is lost, and a new `PageHeading` gets it.

**New content on the same page.** The next step of a form, or the text that takes the place of a form after "Send", changes no address, so the shell moves no focus. Give this content a `ContentHeading` of `@tinycld/core/client/components/ContentHeading`. It takes the focus when it mounts, and with each other `step`. It also works on a public page, with no frame and no sign-in.

```tsx
<ContentHeading step={index} takesFocusOnMount={false} aria-level={2}>
    {titles[index]}
</ContentHeading>
```

- `takesFocusOnMount={false}` is for the first content of a page that must not take the focus at its load, such as a public form in a frame of another site. A change of `step` still moves the focus.
- On web, a field with `autoFocus` that mounts with the content keeps the focus. On native this is not proved: see `docs/v1/native-trial.md`.
- Below an open layer, the heading waits for the end of the layer. In the open layer, such as a form in a `Dialog`, it takes the focus at once. The first focus in a layer that opens is the one of the layer, so give the first content there `takesFocusOnMount={false}`.
- The heading gets the focus and the screen reader says it, so add no live region for it.
- On native only the cursor of the screen reader moves. Scroll the page yourself. In a `Drawer` on native the heading also waits for the end of the drawer, so do not use it there. In a dialog with a question above it, the heading asks for the cursor at once and does not wait, so it can miss it.

```tsx
import { PageStack } from '@tinycld/core/client/components/PageStack'
import { SidebarItem, SidebarNav } from '@tinycld/core/client/components/sidebar-primitives'
import { PackageSidebar } from '@tinycld/core/client/components/workspace/PackageSidebar'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { useUrl } from '@tinycld/core/client/lib/use-url'
import { Archive, Inbox } from 'lucide-react-native'
import type { Href } from 'one'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

function WidgetsSidebar() {
    const { pathname } = useUrl()
    const home = packageHref('widgets')
    const archive = `${home}/archive`
    return (
        <SidebarNav>
            <SidebarItem
                label="Open"
                icon={Inbox}
                isActive={pathname === home}
                onPress={() => openPage(home as Href, { action: 'navigate' })}
            />
            <SidebarItem
                label="Archive"
                icon={Archive}
                isActive={pathname === archive}
                onPress={() => openPage(archive as Href, { action: 'navigate' })}
            />
        </SidebarNav>
    )
}

export default function WidgetsLayout() {
    return (
        <PackageSidebar sidebar={<WidgetsSidebar />}>
            <PageStack />
        </PackageSidebar>
    )
}
```

- **Each file in `routes/` has the line with `ErrorBoundary`,** also a page. When a page throws, the user then sees the error in the place of the page, with a button for another try, and the log gets it. Without the line, One shows a view of its own and nothing reports the error. `scripts/route-files.test.mjs` finds a file with no line. The root layout has `RootErrorBoundary` in place of the line.
- **An `import()` in an event handler has no recovery.** One loads the page again when the file of a route is gone after a release, and an error boundary sees only an error of a render. So a handler catches the error of its own `import()` and shows it. The old `lib/use-chunk-load-recovery` is gone.
- On a phone, the sidebar is a drawer. Open it with `setDrawerOpen(true)` of `useWorkspaceStore`. A press on a `SidebarItem` closes it. `SidebarItem` takes the touch size itself: do not set a height by hand.
- Until G56, the id of a settings screen gives its audience, for a screen of a package and of core. So a screen does not check the role itself:

| Id | Who sees the link and the screen |
|---|---|
| `account-…` | Each role |
| `system-…` | The owner |
| Each other id | An owner or an admin |

  Another role gets no link. At the address of the screen it gets a sentence, and the screen does not mount. This check is no access control: the rules of the collection protect the data.
- **The three lists of settings screens of the old manifest are one list,** `client.settings`. The `slug` becomes the `id`, with the prefix of its audience:

| Old manifest | New `id` | Old address | New address |
|---|---|---|---|
| `settings: [{ slug: 'mailboxes', … }]` | `mailboxes` | `/a/settings/<name>/mailboxes` | The same |
| `accountSettings: [{ slug: 'github', … }]` | `account-github` | `/a/settings/account/<name>/github` | `/a/settings/<name>/account-github` |
| `systemSettings: [{ slug: 'provider', … }]` | `system-provider` | `/a/settings/system/<name>/provider` | `/a/settings/<name>/system-provider` |

  - A guest sees a screen `account-…` only with access to the package: see "Package access". The old page showed it to each guest.
  - All the screens of a package are in one group with the name of the package, before the group "About". The old page had the screens of `accountSettings` in the group "Account" and those of `systemSettings` in the group "System". So correct each text that tells the user the way, such as "Settings → Account → Email" in a help topic.
  - `keyPrefix` of `systemSettings` is gone. The owner always sees the screen.
  - **The old address of a screen for one user or for the owner is gone.** Core has no redirect: a bookmark, or a link in a mail or a notification that was sent before, shows "Not found" with a link to the start. A package can do nothing for these. It changes each link that it makes itself: in its screens, its help topics, its notifications and its mails. In a screen: `openPage(appHref('settings/<name>/account-github'))`.
  - `mail`, `boards` and `google-takeout-import` have `accountSettings`. `mail` and `google-takeout-import` also have the old address in their code.
- **The owner can turn an app off** (Settings → Apps), for everybody. The app is then closed for each user, the owner too. The frame does all of this, and a package has no code for it:
  - The app is not in the rail, the tab bar, the start page, the list of the settings or the help.
  - At an address of the app, the user reads "This app is turned off." The pages of the package do not mount, also when the owner turns the app off while a page is open. The page then loses text that is not saved.
  - The data stays, and the rules of its collections do not change. To turn an app off is no access control.
  - The rule builder does not offer its triggers and actions. This does not stop the automation rules that use them already: the server does not look at `hidden_apps`. The same is true for a package whose terms are not accepted.
- **A list of packages in core leaves the closed ones out** with `useOpenPackages(entries, nameOf)` of `client/internal/lib/closed-packages`: for example the sources of a search, or the commands of a palette. For a client slot it depends on the slot:
  - **A slot that is drawn** leaves the closed packages out. `SlotEntries` and `SidebarSlot` do it. An owner that places its entries itself, such as tabs, calls `useOpenPackages(entries, nameOf)` with `const nameOf = (entry: SlotEntry<…>) => entry.package` outside the component. That hook is internal to core. A feature that shows what another app gives asks `useIsPackageOpen(name)` of `@tinycld/core/client/lib/use-is-package-open`, and shows it only for `true`. With nobody signed in, it is `true` for each installed app except one with terms, so an action on a public page must check the sign-in itself.
  - **A slot that core reads as data**, such as `core.issueAddress`, keeps all packages. A package whose terms wait must still give its terms.
- **A package with terms is closed for each user until the owner accepts them:** see "The terms of a package" in "Registry registration". It is not in the lists. At its address the owner gets the terms in the place of the page, and each other user reads "Waiting for the owner to accept the terms of" with the name of the app. While the app does not know the state, the package stays closed with no limit of time, and "Try again" reads it again. The lists do not wait for it longer than for the apps that are turned off. When the app loses the state after it knew an acceptance, the page stays open with its text that is not saved.
- `useOpenApps()` is the same for the apps of the rail, in the order of the user. Do not read `hidden_apps` or `terms_decisions` in another place. Until the turned-off apps are known, the list has only the entries of core, for 2 seconds at most. An app also stays out while the access of the user to it is not known, with no limit of time, and an app with `none` never comes. `useAreAppsKnown()` is false for at most the 2 seconds, so do not show an "empty" text in that time. A list that must show each installed package (Settings → Apps, About) uses `usePackages`.
- The provider, the event source and the setup step of the old manifest become entries of a client slot. The lane that owns the part of core declares the slot: see "Client slot".
- A package with a `nav` entry must have `routes/index.tsx`.
- The frame remembers the last page of each package, and the rail goes back to it. When a record is gone, call `clearLastPackageHref('<name>')` of `useWorkspaceStore`.
- A page has a safe area only at the edges that the frame touches. Do not add the inset of the status bar again.
- The names of icons in `nav` are in `packages/core/client/internal/components/workspace/package-icon-map.ts`. For a name that is not there, the rail shows a question mark: add the icon to the map.
- This example compiles. It did not run in a feature yet. The same parts ran in a temporary page of the app, on web, iOS and Android.

**A settings screen of core.** It is not in the manifest. It has three parts. The example is a screen for an owner or an admin, at `/a/settings/widgets`. The frame `CoreSettingsScreen` is internal to core: a feature gives its screens in `client.settings` of its manifest. A public way for a feature to use the parts of the frame is not there yet.

1. The component, below `packages/core/client/internal/components/`. `CoreSettingsScreen` gives the title, the way back, the check of the role, and the scroll view with its column. The children bring no scroll view: with a second one, the padding is there two times. A screen with a long virtual list has `isVirtualList` on the frame, and the list then scrolls itself and has its own padding and column, as `MembersScreen`: in the scroll view of the frame, each row would be in the page. `help` takes the id of a help topic, and shows an icon beside the title that opens it. Leave it out until the topic exists. Hooks of the component that renders `CoreSettingsScreen` run before the check of the role, so put the content in its own component below the frame, with its queries and its `useForm` there.

```tsx
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { Text } from 'react-native'

export function WidgetsSettings() {
    return (
        <CoreSettingsScreen id="widgets" title="Widgets">
            <WidgetsForm />
        </CoreSettingsScreen>
    )
}

// The queries and the `useForm` go here: they run only for a role that may open the screen
function WidgetsForm() {
    return <Text className="text-foreground">The fields of the form</Text>
}
```

2. The route file, `app/a/(app)/settings/widgets.tsx`, with the line of `ErrorBoundary` and the component as the default export.
3. The row, in the list of the area: `packages/core/client/internal/components/settings/links/<area>.ts`. The areas are `org`, `forms`, `automation`, `notify`, `search` and `settings`. Each lane edits only its own list.

```ts
import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { Box } from 'lucide-react-native'

export const orgSettingsLinks: readonly CoreSettingsLink[] = [
    { id: 'widgets', path: 'widgets', label: 'Widgets', icon: Box, group: 'Organization' },
]
```

The groups are `Account`, `This device`, `Organization`, `System` and `About`. The group must fit the id: `Organization` and `System` as in the table above, and `account-…` for each other group. A unit test checks this, the route file, and that no id or path is there two times. A row with `isVisible` shows only when that function gives true.

The `id` of the row and the `id` of `CoreSettingsScreen` must be equal: the screen fails when no row has its id. A screen below another one, such as the screen of one record, takes the id of that row.

**A settings screen with a list,** such as the labels (`LabelManagerPanel.tsx` and `LabelFormDialog.tsx` in `packages/core/client/internal/components/labels/`, with the spec `tests/e2e/labels.spec.ts`):

- The add button is above the list. "Edit" and "Delete" are buttons in the row, and their names have the name of the row (`Edit label Urgent`). A user who may not change a row gets no button.
- A list that can have hundreds of rows is a virtual list (`FlashList`), on a `CoreSettingsScreen` with `isVirtualList`. A row is a `memo` component with its id as the `key`. A row that is not on the screen has no button, so a dialog of a row gives the focus back with `onRestoreFocus`: `focusRow` in `LabelManagerPanel.tsx` scrolls to the row when it is not on the screen.
- A dialog makes or changes a row. Give the dialog a new `key` for each open: the form then starts from the saved row. A dialog that changes a row holds it with `useLiveForm` (see "Form over a stored row"). Give the form `rootMessage: true`, and show the root error in the dialog.
- Do not close a form while it saves: its `onClose` does nothing while the mutation is pending (`LabelFormDialog`). A refusal shows only in the form, so a form that is gone gives a failed save with no word to the user. The cancel button of the footer is disabled then, but Escape, the X and the backdrop also call `onClose`.
- A user can close a `ConfirmDialog` before the answer, and open another dialog. So the end of a delete closes only the dialog that asked for it (`useDialogs` in `client/internal/components/settings/use-dialogs.ts`).
- A delete asks with `ConfirmDialog`. The button that opened it goes away with the row, so give `onRestoreFocus`. It moves the focus to the delete button of the row when a refusal gave the row back, else to the one of the row that takes its place (after the last row, the row before it). With no row left, it goes to the add button. `rowInPlaceOf` in `client/internal/components/labels/row-in-place.ts` finds the row.
- Keep the row of the last dialog in the state after the close. On a phone the dialog is a sheet, which still shows the row and reads `onRestoreFocus` while it slides out.
- A secret that the answer of a form gives, such as a link or a password, is never in that row. Use `useSecretDialogs` (`use-secret-dialogs.ts` in the same directory): the secret goes away with the dialog and with the page, and an answer that comes after the user left is dropped.
- A refusal that says that the server has the result already is a success: `not_found` for a delete, `conflict` for a row that must be there one time. `useStagedMutation` has `isDoneBy` for it.
- A small button is 44 px for a finger, at each width, and stays small for a mouse. Use core's `Button`, which has the size. Give a pressable of your own the classes of `useTouchTarget` (`@tinycld/core/client/lib/use-touch-target`). Do not use the width of the window for this: a phone on its side and a tablet are wide. `hitSlop` has no effect in a browser.
- The message of `rule_denied` and `conflict` is a text for a developer. Give the error your own text before you show it (`explained` in `client/internal/lib/refusals.ts`).
- For a role that can open the screen but may not read the rows, show one sentence in place of the list.
- When a row has a list of its own, such as the members of a group, a press on the row opens a `Drawer` (`GroupDrawer.tsx` in `packages/core/client/internal/components/settings/groups/`, with the spec `tests/e2e/groups.spec.ts`). Take the row of the drawer from the live query, so that the drawer closes when another user deletes the row. Put the dialogs of the drawer inside its `DrawerContent`: on a phone, the drawer covers a sheet that is outside it. Give `onRestoreFocus` also to the drawer.

**A delete of a row that no live query holds.** `delete` needs the row in the store. Hold it with a `createLiveQueryCollection` until the delete ends (`deleteFound` in `client/lib/labels/use-label-mutations.ts`). `queryOnce` lets the row go too early. Give the load a time limit (`inTime`): a write ends after 60 seconds with no server, and a load does not.

## Client slot

A slot is a place where other packages add client modules: a part of a sidebar, a setup step, a search adapter. The package that owns the place declares the slot. The others give entries to it, and the code of the owner names no package. A slot is in the manifest, so an entry needs no code that registers it at the start.

**Use a slot of core.** Core has `core.contactSuggestions` (see "Address lookup and contact suggestions"), `core.eventSources` (see "Event source" in "Registry registration"), `core.issueAddress` (see "Help topic"), `core.notificationTypes` and `core.notifyEvents` (see "Notification of the server"), `core.packageKey` (see "The key of a package"), `core.previews` (see "File field"), `core.recordPickers` (see "A record that a rule names" in "Registry registration"), `core.search` (see "Search"), `core.mailSenders`, `core.setupSteps` and `core.setupTeam` (see "Setup step"), `core.terms` (see "The terms of a package" in "Registry registration"), `core.formHosts` (see "Form hosts" in "Registry registration"), `core.memberDrawer`, `core.groupDrawer` and `core.groupMemberRemoval` (see "What the old slot had") and six more, one for each place in a sidebar. `SidebarSlot` draws the entries of the six:

| Old | New |
|---|---|
| `<SidebarSlot target="calendar" slot="sidebar.after-calendars" />` | `<SidebarSlot name="core.sidebarAfterCalendars" />` |
| `sidebar.after-labels` of `mail` | `core.sidebarAfterLabels` |
| `sidebar.after-navigation`, `sidebar.after-new`, `sidebar.after-reports` of `books` | `core.sidebarAfterNavigation`, `core.sidebarAfterNew`, `core.sidebarAfterReports` |
| `sidebar.after-tree` of `drive` | `core.sidebarAfterTree` |

Each of the six has one owner: only `calendar` draws `core.sidebarAfterCalendars`, only `mail` draws `core.sidebarAfterLabels`, only `books` draws the three of its row, and only `drive` draws `core.sidebarAfterTree`. The one exception is in an e2e run with the fixture packages: `automationstub` draws `core.sidebarAfterNavigation` too, and `notestub` and `termsstub` give entries to it. These entries then show in each sidebar with this slot, also in the one of `books`. A slot has no `target`, so two sidebars that draw the same slot show the same entries. A package that needs another place declares its own slot.

**Give an entry.** The module, here `components/TreePart.tsx`, has the part as its default export, with no props:

```ts
// manifest.ts
peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
client: { slots: { 'core.sidebarAfterTree': 'components/TreePart' } },
```

- The owner of the slot must be in `peerVersions`, also when it is core.
- The path has no extension. `{ module: 'components/TreePart', order: 5 }` gives a place in the list. A list of 1 to 16 entries is also permitted.
- When there is a file with no platform in its name, `ferrobase types` checks only that one. It checks a `.web` or `.native` file only when there is no such file. So give both files the same type.
- A Rust package gives no entry.
- An entry that does not load, or that throws, draws nothing. `SlotEntries` reports it as `core.slot` with the name of the package, and the page of the owner stays.
- After a failed load, the entry stays empty until the slot mounts again. To close and open the sidebar or the drawer does not mount it again, because both keep their content. A new load of the page does. A new mount loads the file again: measured in Chromium with a production build: the request of the file was stopped one time, and the next mount asked again and showed the entry. Safari, Firefox and the native apps are not measured.
- The entries are in the order of `order`, then of the package, then of the manifest.
- Each entry is a file of its own, which loads when the slot shows. So data that the owner needs before that goes in the default export of a small module: an entry has only `slot`, `package`, `order` and `load`.
- An edit of an entry shows in `ferrobase dev` with no new load of the page.

**Declare a slot of components.** The type is an exported type of a public file, because the generated file of each giver imports it. The owner draws the entries with `SlotEntries`, which gives the props to each entry:

```ts
// manifest.ts
client: { slotTypes: { orderPanels: 'lib/order-panel#OrderPanel' } },
```

```ts
// lib/order-panel.ts
import type { ComponentType } from 'react'

export interface OrderPanelProps {
    orderId: string
}
export type OrderPanel = ComponentType<OrderPanelProps>
```

```tsx
import { SlotEntries } from '@tinycld/core/client/components/SlotEntries'

<SlotEntries name="widgets.orderPanels" props={{ orderId }} />
```

- `tsc` compares `props` with the type of the slot. For a component with no necessary prop, leave `props` out.
- Do not write another reader for components: `SlotEntries` keeps one `lazy` component for each entry, and has an error boundary around each.

**Declare a slot of data.** The type can be another one, for example an object. Then read the entries with `slot`, and catch the error of `load`, because each package can fail:

```ts
import { slot } from 'ferrobase:packages'

const addresses = slot('core.issueAddress') // [] when no package gives one
const address = (await addresses[0]?.load())?.default // IssueAddress | undefined
```

- A slot name is camelCase, and a package can declare 64.
- Only client code can read slots.

**What the old slot had**

| Old | New | Lane |
|---|---|---|
| `props` of `SidebarSlot`: `member-drawer`, `group-drawer` and `group-member-removal` of core | One slot of core for each, for example `core.memberDrawer`, with its own type: `ComponentType<MemberDrawerPanelProps>`, `ComponentType<GroupDrawerPanelProps>` and `ComponentType<GroupMemberRemovalNoticeProps>`. The types are in `@tinycld/core/client/lib/members/member-panel`, `…/lib/groups/group-panel` and `…/lib/groups/removal-notice`. A part has a heading of its own. A part of `core.groupMemberRemoval` shows in the question about a removal: `userId` is null when the whole group is deleted, and the part draws nothing when nothing is lost | Done |
| `slot="setup-team"` of core, with no props | The slot `core.setupTeam`, for a part above the invite form of the Team step. See "Setup step" | Done |
| `target` | Nothing. The name of a slot has its owner, and one place draws each slot | None |
| `label` of an entry in a drawer | Nothing: the old slot did not draw it. The part draws its own heading | 1a |
| `SlotContribution` and `label` for tabs: `setup-domain-options` of `mail` | A slot of `mail` whose default export is an object, `{ label, Panel }`. The step loads the entries, leaves out and reports each one that fails, and puts `SlotEntryBoundary` of `SlotEntries.tsx` around each `Panel` | `mail`, for its step |
| The terms gate: no entry of a package whose terms are not accepted | Nothing: `SlotEntries` and `SidebarSlot` leave the closed packages out | Done |

**Generated files.** `ferrobase types` writes `packages/<name>/ferrobase-slots.ts`, and `tsc` then compares the type of each entry with the type of the slot. The file of core is committed. The file of a feature depends on the peers that are present, so put `ferrobase-slots.ts` in the `.gitignore` of its repo, as the other generated type files. Git also ignores the file in the root of the app. `pnpm run check` fails when a file that git keeps is not current.

| Error | Cause |
|---|---|
| `slot_not_a_peer` | The owner of the slot is not in `peerVersions` |
| `slot_unknown` | The owner is present and does not declare this slot. When an optional peer is not present, its entries are left out with no error |
| `slot_entry_missing` | The path of the entry has no file |
| `slot_type_missing` | The path of the type has no file |
| `does not satisfy the expected type` of `tsc`, in `ferrobase-slots.ts` | The default export has the wrong type |

## The key of a package

The keys `t` then a letter open a package. The old app had the letter in `nav.shortcut`. A manifest of Ferrobase has no such field, so a package gives it in the slot `core.packageKey`. For a package `widgets` with the keys `t w`:

```ts
// manifest.ts
peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
client: {
    nav: { label: 'Widgets', icon: 'box', order: 50 },
    slots: { 'core.packageKey': 'client/package-key' },
},
```

```ts
// client/package-key.ts
import type { PackageKey } from '@tinycld/core/client/lib/shortcuts/package-key'

export default { letter: 'w' } satisfies PackageKey
```

- The letter is the one of the old `nav.shortcut`. It is one small letter, `a` to `z`.
- The help list shows it as "Go to Widgets", with the label of the `nav`, in the group "Navigation". It opens the start page of the package.
- A package needs a `nav` and a page. A user who cannot open the package has no key.
- When two packages give one letter, the first one in the order of the `nav` has it, also for a user who cannot open that package. The log has a line, `core.package-key`. A wrong letter or an entry that does not load gives a line, `core.slot`. Each of these lines shows one time in a session. An entry whose file did not come (a lost chunk or a time limit) loads again on a later mount or focus of the window. A wrong entry does not.
- The keys do nothing while a dialog or a sheet is open, and also while a drawer or, on the web, a menu or a popover is open. A change of page would close it, and what the user typed in it would be lost.
- A package does not use `t` as the first key of an own shortcut.

## Setup step

The owner of a new server goes through the setup steps at `/a/setup/<step>`. The start of the app opens them for an owner until the setup has its end. A link to another page opens that page. A package adds a step of its own with the slot `core.setupSteps`.

The setup is the work of the owner. This is what an invited admin sees while it is open:

- The start page opens the app as usual, with no text about the setup. The old setup opened for an admin too.
- A setup page that the admin opens by its address shows the steps that an admin may do. A step that is only for an owner says so with `useIsStepVisible`. What the admin does or skips there is done or skipped for the owner too.
- "Open the app" opens the app and does not end the setup. The owner still gets the next open step. There is one limit: when somebody saves the branding in Settings before the owner began the setup, there is a branding and no row of the setup. The setup then does not open for this server any more. Each choice of the steps is in Settings.

With two owners, the first end counts. A server that has a branding and no row of the setup, such as one with seed data, needs no setup: each setup page then opens the app.

The entry is a small module that says what the step is. The step is a module of its own:

```ts
// manifest.ts
peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
client: { slots: { 'core.setupSteps': 'setup/address' } },
```

```ts
// setup/address.ts
import type { SetupStep } from '@tinycld/core/client/lib/setup/types'

export default {
    id: 'address',
    label: 'Address',
    order: 'a0V',
    load: () => import('./AddressStep'),
} satisfies SetupStep
```

```tsx
// setup/AddressStep.tsx
import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { StepHeading } from '@tinycld/core/client/components/setup/wizard/StepHeading'
import type { SetupStepProps } from '@tinycld/core/client/lib/setup/types'

export function useIsStepDone(): boolean | undefined {
    const { data, isReady } = useAddresses()
    return isReady ? data.length > 0 : undefined
}

export default function AddressStep({ next }: SetupStepProps) {
    const { fields, submit, isSaving } = useAddressForm({ onSaved: next })
    return (
        <View>
            <StepHeading title="Your address" lead="Invoices show it." helpTopic="widgets:address" />
            {fields}
            <SetupContinueButton onPress={submit} isDisabled={isSaving} />
        </View>
    )
}
```

The frame gives the list of the steps, the Skip button and the place of the buttons. It scrolls, so a step has no scroll view of its own.

| Old | New |
|---|---|
| `setupSteps: [{ id, label, module, order }]` of the manifest | One entry of the slot for each step. For two or more, give a list: `'core.setupSteps': ['setup/domain', 'setup/address']` |
| `id`, `label` and `order` in the manifest | The same names, in the default export of the entry |
| `module` | `load: () => import('./AddressStep')` |
| `SetupStepProps` of `@tinycld/core/lib/setup/types` | `@tinycld/core/client/lib/setup/types`. `rewrite-core-imports.mjs` changes it |
| `WizardSummary` of `@tinycld/core/lib/setup/wizard-logic` | `@tinycld/core/client/lib/setup/types`. Change it by hand |
| `useIsStepDone`, `useIsStepVisible` and the default export of the step | The same |
| `SetupContinueButton`, `SetupBackButton` and `StepHeading` of `@tinycld/core/components/setup/wizard/` | The same names in `@tinycld/core/client/components/setup/wizard/`. `rewrite-core-imports.mjs` changes them |
| `SetupWizardShell`, for a setup that a package has for itself | The same, without `phase`: remove it |
| `core/e2e-setup-helpers.ts` | `@tinycld/core/e2e-helpers`. `inviteFromSetup` takes `{ email, name? }`: there is no username |
| The end page: the count of people, and the button "Open <name>" | Both are gone. The page gives the count of the apps, and the button is "Open the app" |
| The first owner types a code in one step and the account in the next | One page with the setup token, which the setup link fills in, and the account |

- **A part of the Team step.** The slot `core.setupTeam` takes a component with no props, for example a way to bring in people from another service. Core draws it above the invite form: `client: { slots: { 'core.setupTeam': 'setup/ImportPeople' } }`. The type is `SetupTeamPart` of `@tinycld/core/client/lib/setup/types`. The step is done when the organization has a second person who is not deleted, also when your part made that person.
- **A package that sends mail** is named in the Email step. It gives data to the slot `core.mailSenders`: `client: { slots: { 'core.mailSenders': 'client/mail-sender' } }`, with `export default { usesServerMail: true } satisfies MailSender`, the type of `@tinycld/core/client/lib/setup/types`. Give `false` when the package has its own mail settings. The step uses the label of the `nav`, so a package with no `nav` is not named.
- **The buttons** draw nothing where they stand: they show in the footer. Continue is disabled with no server; a step that saves nothing gives `requiresServer={false}`.
- **The heading** (`StepHeading`) is the one heading of the page, so a step has no `PageHeading`. It takes the focus when the step opens, also at the load and after a Back of the browser, so a step gives no field an `autoFocus`.
- **`id`** has lower-case letters, digits and `-`. Core puts the name of the package before it: `widgets:address`.
- **`order`** is a key of `fractional-indexing`. The steps of core have `a0` (`core:workspace`), `a1` (`core:apps`), `a2` (`core:email`) and `a3` (`core:team`), so `a0V` is between the first two. A step with no key comes last. The `order` of the manifest entry has no effect here.
- **Undefined means "not known yet"** in both hooks. The setup then waits up to 10 seconds, and goes on without the step after that. So give an answer also when a read fails. The open step keeps the last answer that it had.
- **An error in a step** stops nothing else. When a hook throws, the step does not show. When the screen throws, a message with "Try again" takes its place, and Skip stays.
- **A wrong step is left out,** with one line in the log (`core.setup`): a wrong value, two steps with one id, no component, or an error in the module. A file that does not come within 10 seconds, with all tries, is left out too. The setup goes on with the other steps, also with those of the same package.
- **A closed package gives no step:** one that the owner hides, or whose terms are not accepted. Its files do not load, so the setup does not wait for them, and an error in them has no effect. When the package opens, its step comes, and the open step stays.

## Help topic

The user reads the topics in the drawer (`openHelp`, `HelpIcon`), on the pages below `/a/help`, and with the search (⌘/, `HelpSearchButton`). The frame of the app has the drawer and the search, so a package adds neither.

```tsx
import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { HelpSearchButton } from '@tinycld/core/client/components/help/HelpSearchButton'

<HelpIcon topic="widgets:orders" />
<HelpSearchButton />
```

`HelpIcon` stands beside the title or the control that the topic explains, also in a dialog. `HelpSearchButton` is for the toolbar of a package.

`MarkdownRenderer` shows the body of a topic, on web and on native. A spec can press its links and read its headings by their level: `tests/e2e/help-markdown.spec.ts` has examples.

The files stay in `help/` of the package, one `<id>.md` for each topic. The manifest needs no key for them. An example, `packages/widgets/help/orders.md`:

```markdown
---
title: Orders
summary: Make an order and send it
tags: [order, "new order"]
order: 10
hiddenWhen: pkg.widgets.noOrders
---

To make an order, press ⌘N. See [Servers](help://core:servers).

The address is `{{server-host}}`, and the shop is at `{{widgets-host}}`.

![The form of an order](images/order.png)
```

- **Front matter:** `title` and `summary` are necessary. `tags`, `order` and `hiddenWhen` are optional. Each other key stops the build, also the old `keyPrefix`.
- **`hiddenWhen`** names a `bool` key in `config` of the manifest of the same package: `pkg.<package>.<key>` hides the topic when the value is true, and `!pkg.<package>.<key>` when it is false. The topic is then not in the list and not in the search, and its id finds nothing. Until the server gives the value, the topic shows. Each signed-in user can read the value of the key. This is no access control: the text is in the bundle, which each visitor can read.
- **A link** names a topic of an installed package, else the build stops. So do not link to a topic of a package that can be absent. Core links only to its own topics. The build does not check a link in code.
- **A token** is `{{server-host}}`, or one that an installed package declares. Each other `{{name}}` stops the build, also in code. With spaces, `{{ name }}` is plain text: write the placeholders of the rules and the forms in this way. `{{sender_name}}` is plain text too, because the name of a token has no `_`.
- **A token of the package** is in the manifest. Its value is a `string` key of the `config` of the package. Each signed-in user can read it. A token with no value shows as `your-widgets-host`:

  ```ts
  config: { publicHost: { type: 'string', description: 'The host of the shop' } },
  client: { helpTokens: { 'widgets-host': { setting: 'publicHost' } } },
  ```

- **Images** are below `help/`. The dark version of `images/order.png` is `images/order.dark.png`, and the viewer takes it by itself.
- **An image of another server does not load,** on web and on native. Its text shows in its place, and with no text nothing shows. This is so for each text of `MarkdownRenderer`: the policy of the web page permits only images of its own server, and another server would learn who reads the text. `transformImageUri` does not get such an address. On web, the address that it gives must also be one of this server.
- `ferrobase package check` does not read the topics. `ferrobase build` does, so `pnpm run check` finds these errors:

| Error | Cause |
|---|---|
| `help_topic_invalid` | A key that is not permitted, such as `keyPrefix`, or no `title` or `summary` |
| `help_link_unknown` | A link to a topic that does not exist, or whose package is not installed |
| `help_token_unknown` | A token that no installed package declares |
| `help_token_taken` | Two installed packages declare a token with the same name |
| `help_condition_unknown` | `hiddenWhen` does not name a `bool` key of its own package |
| `help_image_invalid` | The path of an image names no file below `help/` |

**Report an issue.** `useReportIssue(name)` gives a function that opens the page for a new issue, with the versions filled in. It is null when the package is not installed, and also for an installed package that has only slots or entries of slots: `usePackages` does not give such a package. A package gives the address of its repository in the slot `core.issueAddress`. It must be an `https` URL. Without a good address, the issue goes to the repository of core:

```ts
// manifest.ts
peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
client: { slots: { 'core.issueAddress': 'lib/issue-address' } },
```

```ts
// lib/issue-address.ts
export default { url: 'https://github.com/tinycld/widgets', template: 'bug.yml' }
```

`template` is the file name of an issue template of the repository. It is optional.

| Old | New |
|---|---|
| `@tinycld/core/lib/help/…`: `open-help`, `search-store`, `types`, `use-report-issue` | `@tinycld/core/client/lib/help/…`, with the same names |
| `HelpIcon`, `HelpSearchButton` of `@tinycld/core/components/help/…` | `@tinycld/core/client/components/help/…`, with the same props. The space around the icon is part of the button now: 44 px for a finger |
| `HelpDrawer`, `HelpSearchPalette` | Nothing: the frame of the app has them |
| `openHelp('widgets:orders')`, `closeHelp()` | The same |
| `openHelpPackage(pkgSlug)`, `useReportIssue(pkgSlug)` | The same, with the name of the package |
| `pkgSlug`, `topicId` and `body` of a `HelpTopic` | `topic` is the part of the id after the `:`. A topic has no body: it is a file of its own, which loads when a reader opens the topic |
| `packageName` and `pkgSlug` of a `HelpGroup` | `label` and `name` |
| `keyPrefix: mail.` | `hiddenWhen`, with a `bool` key of the package |
| `lib/help/tokens.ts` of core, with `{{mail-host}}` | `client.helpTokens` of the package that has the value. With no value, `{{mail-host}}` gave the host of the server. It now gives `your-mail-host` |
| `useHelpGroupForPackage(pkgSlug)` | Core only: `useHelpGroup(name)` |
| `parseHelpTopicId(id)` | `helpLinkTarget(href)` of `@ferrobase/client/packages` gives the id of a `help://` link, or null. The two parts of an id are `name` of the group and `topic` of the topic |
| `MarkdownRenderer` of `@tinycld/core/components/help/MarkdownRenderer` | `@tinycld/core/client/components/MarkdownRenderer`, with the same props. With no `onLinkPress`, a link to a topic or to a page of the server opens in the app, and a file below `/api/` or a link with `#token=` opens outside. A text that costs too much to parse shows as plain text. Only `https:`, `http:` and `mailto:` open outside, and no longer `tel:` or another scheme |
| `openHelpLink` of the same file | `@tinycld/core/client/lib/help/open-help` |
| `repository: { url, issueTemplate }` of the manifest | The slot `core.issueAddress`, `{ url, template }` |
| `help: { directory: 'help' }` of the manifest | Nothing: `help/` is the default |

**A Markdown text that costs too much.** `marked` reads the rest of a block again for each mark with no end. So 15 KB of `*a ` took 1.2 s to parse, and a deep list or quote of 5 KB filled the stack. A person can write such a text, and then it stops the app of each reader. `MarkdownRenderer` counts the work first (`packages/core/client/internal/lib/markdown/parse-cost.ts`), and shows the text as plain text when it is over a limit:

| Limit | Value |
|---|---|
| Work: the characters that the parser reads, and reads again | 50 million units. One unit is about 1 ns |
| Lists, quotes and marks in each other | 20 levels |
| Boxes of tasks, lines with no `>` between lines of a quote, and escaped brackets | 2000 of each |
| One mark, such as `****` | 999 characters |

- **How it was measured:** in Node 26 on a computer that was busy with other work, with texts of 15, 60 and 200 KB for each method of the tokenizer, and with 12,630 random texts of 40 KB. A refused text took less than about 110 ms. The work was not measured on a phone, which is slower. The time to draw a long text does not count.
- **What stays Markdown:** 200 KB of prose with bold text, lists, tables, code and quotes.
- **What a person can meet:** a table with more than about 50,000 cells, or one paragraph with more than about 4000 bold words, links and code spans, shows as plain text.
- **For an editor that writes Markdown:** its texts have the same limits when `MarkdownRenderer` shows them. Escape a `*`, a `_` and a `[` that the user typed as text, but note that more than 2000 `\[` are over the limit.

## Mutation

`packages/widgets/hooks/useCreateOrder.ts`:

```ts
import { newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { useForm, z, zodResolver } from '@tinycld/core/client/ui/form'
import schema from '../schema'

const orderSchema = z.object({
    title: z.string().trim().min(1, 'Enter a title'),
    due: z.iso.date('Enter a day'),
})
type OrderValues = z.infer<typeof orderSchema>

export function useCreateOrder(close: () => void) {
    const { user } = useAuth()
    const orders = usePackage('widgets').collection(schema.orders)
    const lines = usePackage('widgets').collection(schema.order_lines)
    const { control, setError, getValues, handleSubmit } = useForm<OrderValues>({
        resolver: zodResolver(orderSchema),
        defaultValues: { title: '', due: '' },
    })
    const record = useNewRecordId()
    const create = useMutation({
        mutationFn: ({ title, due }: OrderValues) =>
            saveNewRecord(orders, record, {
                values: { title, due },
                insert: id =>
                    atomic(() => {
                        orders.insert({ id, title, due, status: 'open', author: user.id })
                        lines.insert({ id: newId(), order_id: id })
                    }),
                change: (id, changed) =>
                    orders.update(id, draft => {
                        Object.assign(draft, changed)
                    }),
            }),
        onSuccess: close,
        onError: handleMutationErrorsWithForm({
            setError,
            getValues,
            collection: 'widgets/orders',
        }),
    })
    const submit = handleSubmit(values => {
        // A second press after the first save ended would make a second record
        if (!create.isPending) create.mutate(values)
    })
    // Disable the button while `isBusy`
    return { control, isBusy: create.isPending, submit }
}
```

- "File field" has a full form with its inputs.
- Import `useForm` from `@tinycld/core/client/ui/form`, and give `handleMutationErrorsWithForm` its own `setError`, not a wrapper of it. Then a refusal that comes after the form left the screen shows as a message. On native a form also counts as left while its page is below another page. Put this handler in the options of `useMutation`: an `onError` of `mutate(values, { onError })` does not run after the form is gone.
- **A submit with a bad value brings the user to the first bad field.** The inputs of the kit do it, on web and native, so write no code for it. The order is the one in which the fields appeared, so a field that appears later comes last.
    - A form that saves with no button (when the user leaves a field, or at each change) sets `shouldFocusError: false` in `useForm`. Without it, the save takes the user back to the field that they left.
    - On native, the page scrolls to the field only in a `KeyboardScrollView`, an `EditorScrollView`, or the body of a `Dialog` or a `Sheet`. A plain `ScrollView` stays where it is, and also a `KeyboardScrollView` with `stickyHeaderIndices`, as in a record form with a pinned row.
    - A new row of `useFieldArray` (`append`, `prepend`, `insert`) takes no focus. Give `{ shouldFocus: true }` for a row to type in at once.
- **A create form uses one id for its record at each try.** The answer of a save can get lost (`unknown_outcome`): the server can have the record, and the form stays open. With a new id for each try, the second save makes a second record.
    - `useNewRecordId()` gives the record of the form, and `saveNewRecord(collection, record, { values, insert, change })` does the save. After a lost answer, the next save first looks if the server has the record. If the record is there, it runs `change`, and with no change of the user it writes nothing. If not, it runs `insert`. With no lost answer before it, a save shows a clash of a unique index at once. Both are in `@tinycld/core/client/lib/new-record`. `packages/core/client/internal/components/labels/LabelFormDialog.tsx` with `createLabel` of `client/lib/labels/use-label-mutations.ts` is a full example.
    - **The collection needs a `read` rule and an `update` rule for the person who creates.** Without `read`, the look never finds the record, and the save ends with a `conflict`. Without `update`, the server refuses each save after a lost answer that stored the record.
    - `values` has each field that the form can change, as the record has it. `change` gets those that the user changed since the lost save, and writes only these: another person can have changed the others. When `record.isMaybeSaved` is true, show a field that the server does not let change as a text, as the form of a label does with "For everybody". No text of the form may then say that the record is not saved.
    - After a save that succeeds, the record gets a new id. So a form that stays open makes a second record with the next save. Give a form that the user can cancel a new `key` at each open: after a lost answer and a cancel, the next draft would else change the first record.
    - Put the rows that belong together in one `atomic` in `insert`. With one `yield` for each row, a lost answer can leave the first row with no second one, and the next save then only changes the first row.
    - **Rows that the user can change are values too.** Give each list of them in `values`, as whole rows with their ids and without the column of the record, and name its collection in `rows`: `values: { title, lines }`, `rows: { lines: { collection: orderLines, parent: 'parent', position: 'position' } }`. `position` is the column with the place of a row, the one that `positionOf` of your row mapper reads, or `null`. A row that only moved is not inserted again when another person removed it. After a lost answer that stored the record, core then writes the rows that the user changed, added or removed, in one `atomic` with the columns. `change` does not get the lists. A row that the user did not change stays as it is, also when another person changed or removed it. The collection of the rows needs an `update` rule and a `delete` rule for the person who creates. A list with no entry in `rows` that changed stops the save with an error. A list that is not in `values` is lost with no error, so put each one there.
    - `change` must not call `atomic`: its writes go in the one of core.
    - The form shows its own text for `unknown_outcome` through `handleMutationErrorsWithForm`. Do not write one.

| Old | New |
|---|---|
| `newRecordId()` | `newId()` from `@ferrobase/client`. In a create form: `useNewRecordId()`, see above |
| `yield <Promise>` in a generator | Not possible. A generator yields a transaction or an array of them. For other work, use an `async` `mutationFn` |
| `await atomic(fn)` | `await atomic(fn).when('settled')`, or give `atomic(fn)` back from `mutationFn`. A plain `await` does not wait |
| `collection: 'orders'` in `handleMutationErrorsWithForm` | `collection: 'widgets/orders'` |
| `pb.send(...)`, `fetch(...)` to our server | `const serverFetch = useServerFetch()` from `@tinycld/core/client/lib/data-context`, then `serverFetch('/api/widgets/…')` |
| The same, outside a component | `currentDb()?.fetch('/api/widgets/…')`, with `currentDb` from `@tinycld/core/client/lib/data` |

- `useMutation`, `useStagedMutation`, `performMutations` and `atomic` are in `@tinycld/core/client/lib/mutations`.
- Several writes in an async function: `await performMutations(function* () { … })`.
- **An error status does not reject `serverFetch`.** Read `response.ok`.
- A `POST` goes out again after a `read_only` answer only with `repeatable: true`. Give that only when the route can run two times with the same result.
- With no `onError`, a failure shows a message and goes to the log. Remove your own toast for the same failure.
- Only `onError` in the options of `useMutation` replaces the message. With `mutate(values, { onError })`, or a `catch` of `mutateAsync`, the user sees two messages.
- Throw a `UserError` (`@tinycld/core/client/lib/user-error`) when your own code has a text for the user. The text of a plain `Error` goes only to the log.
- After a change of the user, `onSuccess` does not run. Your own `onError` and `onSettled` still run, with the code `other_user`. When they do more than `handleMutationErrorsWithForm`, return first when `isSessionEnd(error)` is true (`@tinycld/core/client/lib/errors`).
- An `AbortError` counts as a cancel and shows nothing. A direct call of `auth.*` of Ferrobase also ends with an `AbortError` at its limit of 30 s, so the user sees nothing. A renewal of the token before it can take 50 s more. For a change of the own account, call it through `useAccountStep()` of `@tinycld/core/client/lib/auth`, which gives that error a text. It also binds the call to the user of the screen. `signInStep` has only the calls that need no signed-in user.
- A mutation that waits (`scope`, `retry`) never starts after a change of the user. Work that you queue in another way does not have this: keep the `Db` of `useDb()` from the moment of the action, and stop when `db.isClosed` is true, or listen to `db.closed`.

## Form over a stored row

**A form that changes a stored row uses `useLiveForm`** of `@tinycld/core/client/ui/forms`: each settings form, and each dialog that edits a row. For a record of a form host, use `useFormEdit` (see "Edit form of a form host"). A form that makes a row uses `useForm` (see "Mutation"). One dialog that makes and also changes a row can use `useLiveForm` for the two (`GroupFormDialog.tsx`). Do not use the `values` or the `defaultValues` of `useForm` with a stored row, with or without `keepDirtyValues`: when another person saves while the form is open, the next save writes over it with no word.

What the hook does when another person saves:

- A field that the user did not change follows the row. A changed field stays as typed, and its input shows a note with the other value. A typed value that is equal to that of the row is no change.
- `changes()` gives only the fields that the user changed. A save writes only these.
- A text that the user types during a save stays a change. After a refused save, each typed value is still a change.
- After a lost answer (`unknown_outcome`), the server can have the save or not. So each field of it is a change with any value, also with the old one that the row still shows, until a save of it succeeds or the row comes. The next `changes()` first reads the row from the server. When another person changed the same field since, it gives null: the input shows the note, a text tells the user to look, and the next press saves. This can take seconds, so `isReading` counts as a save: disable the button. Give `onError` the error with its code: a text of your own for `unknown_outcome` takes the code away.
- When a save of more than one write fails after the server took one of them, call `onPartError` in the place of `onError`.
- With another `name`, the form drops all of the row before.

The hook is for a flat form. It is not for a list of rows with inputs of their own, which move by index: a row that lacks a value can take that of the row that had its place.

`packages/widgets/schema.ts`:

```ts
import { and, bool, collection, defineSchema, int, text } from '@ferrobase/client/schema'

const signedIn = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }

export default defineSchema({
    workshops: collection({
        fields: { title: text({ required: true }), days: int({ required: true, default: 5 }), open: bool() },
        rules: signedIn,
    }),
    bins: collection({
        fields: { name: text({ required: true }), note: text(), color: text() },
        rules: signedIn,
    }),
})
```

A settings form, `packages/widgets/client/WorkshopForm.tsx`:

```tsx
import type { FerrobaseRow } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { NumberInput, TextInput, Toggle, z } from '@tinycld/core/client/ui/form'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import { View } from 'react-native'
import schema from '../schema'

const workshopSchema = z.object({
    title: z.string().trim().min(1, 'Enter a title'),
    days: z.number('Enter a number').int('Enter a whole number').min(1, 'Enter 1 or more'),
    open: z.boolean(),
})
type WorkshopValues = z.infer<typeof workshopSchema>

const valuesOf = (row: FerrobaseRow<typeof schema.workshops>): WorkshopValues => ({
    title: row.title,
    days: row.days,
    open: row.open ?? false,
})

function useWorkshopForm(id: string) {
    const workshops = usePackage('widgets').collection(schema.workshops)
    const { record } = useRecord(workshops, id)
    const live = useLiveForm({
        schema: workshopSchema,
        name: id,
        values: record && valuesOf(record),
        collection: 'widgets/workshops',
    })
    const save = useMutation({
        mutationFn: (changes: Partial<WorkshopValues>) =>
            workshops.update(id, draft => {
                Object.assign(draft, changes)
            }),
        onSuccess: (_saved, changes) => live.markSaved(changes),
        onError: live.onError,
    })
    const onSave = async () => {
        const changes = await live.changes()
        if (changes) save.mutate(changes)
    }
    return {
        control: live.form.control,
        canSave: live.isDirty && !save.isPending && !live.isReading,
        onSave: () => void onSave(),
    }
}

export function WorkshopForm({ id }: { id: string }) {
    const { control, canSave, onSave } = useWorkshopForm(id)
    return (
        <View className="gap-4">
            <TextInput control={control} name="title" label="Title" />
            <NumberInput control={control} name="days" label="Days" />
            <Toggle control={control} name="open" label="Open to visitors" />
            <ServerActionButton onPress={onSave} isDisabled={!canSave}>
                <ButtonText>Save</ButtonText>
            </ServerActionButton>
        </View>
    )
}
```

A dialog, `packages/widgets/client/BinDialog.tsx`:

```tsx
import type { FerrobaseRow } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { ColorPickerGrid } from '@tinycld/core/client/ui/color-picker'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import {
    type Control,
    FieldNote,
    TextAreaInput,
    TextInput,
    useController,
    z,
} from '@tinycld/core/client/ui/form'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import { useId } from 'react'
import { Text, View } from 'react-native'
import schema from '../schema'

const binSchema = z.object({
    name: z.string().trim().min(1, 'Enter a name'),
    note: z.string(),
    color: z.string(),
})
type BinValues = z.infer<typeof binSchema>

const valuesOf = (row: FerrobaseRow<typeof schema.bins>): BinValues => ({
    name: row.name,
    note: row.note ?? '',
    color: row.color ?? '',
})

interface BinDialogProps {
    id: string
    isOpen: boolean
    onClose: () => void
}

function useBinForm({ id, onClose }: Pick<BinDialogProps, 'id' | 'onClose'>) {
    const bins = usePackage('widgets').collection(schema.bins)
    // The live row, and not a copy from the list that opened the dialog
    const { record } = useRecord(bins, id)
    const live = useLiveForm({
        schema: binSchema,
        name: id,
        values: record && valuesOf(record),
        collection: 'widgets/bins',
        rootMessage: true,
    })
    const save = useMutation({
        mutationFn: (changes: Partial<BinValues>) =>
            bins.update(id, draft => {
                Object.assign(draft, changes)
            }),
        onSuccess: (_saved, changes) => {
            // The user can have typed more during the save: then the dialog stays open, with `Save` active
            if (live.markSaved(changes).isClean) onClose()
        },
        onError: live.onError,
    })
    const isSaving = save.isPending || live.isReading
    const onSave = async () => {
        if (isSaving) return
        const changes = await live.changes()
        if (changes) save.mutate(changes)
    }
    return {
        control: live.form.control,
        refusal: live.form.formState.errors.root?.message,
        isSaving,
        onSave: () => void onSave(),
    }
}

/** Give it a new `key` for each open: the text of a dialog that the user cancelled is then gone. */
export function BinDialog({ id, isOpen, onClose }: BinDialogProps) {
    const { control, refusal, isSaving, onSave } = useBinForm({ id, onClose })
    const close = () => {
        if (!isSaving) onClose()
    }
    return (
        <Dialog isOpen={isOpen} onClose={close} title="Edit bin">
            <Dialog.Body>
                <Refusal message={refusal} />
                <TextInput control={control} name="name" label="Name" autoFocus />
                <TextAreaInput control={control} name="note" label="Note" />
                <ColorField control={control} />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton onPress={close} isDisabled={isSaving} />
                <Dialog.ActionButton
                    label="Save"
                    onPress={onSave}
                    isDisabled={isSaving}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                />
            </Dialog.Footer>
        </Dialog>
    )
}

function Refusal({ message }: { message: string | undefined }) {
    if (!message) return null
    return (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
            {message}
        </Text>
    )
}

/** A control that is not an input of the kit draws the note itself. */
function ColorField({ control }: { control: Control<BinValues> }) {
    const { field } = useController({ control, name: 'color' })
    const noteId = useId()
    return (
        <View role="group" aria-label="Color" aria-describedby={noteId}>
            <ColorPickerGrid selected={field.value} onSelect={field.onChange} />
            <FieldNote control={control} name="color" id={noteId} />
        </View>
    )
}
```

- **Give the live row at each render**, and `undefined` while it loads or when it is gone. When the row goes away while the form is open, the text stays on the screen, and a save says that another person deleted it. So do not close the dialog and do not take the form away when the row goes.
- **`values` has each key of the schema**, also when the row has no value there. Give the empty value of the input, as `valuesOf` above: `''` for a text, `false` for a `Toggle`. For a field that is `nullish()` in the schema, such as a choice, give `null`, or `undefined` with `LiveValues<T>` as the type of the result of `valuesOf`. tsc finds a missing key. The form has null for `undefined`, so in a control of your own (`useController`, `form.watch`) compare with `== null`. The schema and `changes()` get a null only when the user made it or the row has it.
- **`changes()`** checks the form. `null` means that the save cannot go on, and the user sees why. `{}` means that there is nothing to write.
- **Give the result of `changes()` to `mutate` as it is.** `markSaved` and `onError` find the save by that object. `markSaved` throws for a copy. When the write needs more, such as an id, read it in `mutationFn`.
- **Each save must end with `markSaved` or `onError`.** Put both in the options of `useMutation`.
- **A dialog closes only when `markSaved(changes).isClean` is true.** The inputs stay open during a save, so the user can type more before the answer. With a plain `onClose()` that text is gone with no word. Do not read `isDirty` in `onSuccess`: it is of the last render. A settings form does not need `isClean`.
- **Keep Save off while `save.isPending` or `live.isReading` is true**, also for the Enter key and the shortcut. With two saves open at the same time, the second one can write over a value that another person saved between them, with no note.
- **The schema gives the type that it takes** (`trim()` is right): the form shows the checked values. Do not use `z.coerce`, `z.preprocess` or a `transform` to another type. tsc finds the `transform`. It finds `z.coerce` only when you name the type, as in `useLiveForm<BinValues>({ … })`, and it never finds `z.preprocess`: with no name, the type of the field becomes `unknown`. Change the names or types of the columns in `valuesOf` and in `mutationFn`, and write there only the keys that `changes` has.
- **An input with `secureTextEntry` has a `textContentType`:** `password` or `newPassword` for the password of the user, and `none` for each other secret, such as the password of a file, because iOS would else offer a password.
- **Give each key of the schema an input that shows its error.** For a field with no input on the screen, a stored value that the schema refuses stops the save with a message, such as "Note: Too long", and the user cannot correct it.
- **The note** is in `TextInput`, `TextAreaInput`, `NumberInput`, `SelectInput`, `Toggle`, `RadioInput`, `ButtonGroup` and `MultiSelectInput`. It cuts a long value, and "Show all" shows the rest. For another control use `FieldNote`, as `ColorField`. An input with `hideError` shows no note: then draw it with `FieldNote` too.
- For the question before the user leaves, give `isDirty` to `useLeaveGuard` of `@tinycld/core/client/lib/use-leave-guard`. A text that the user types while the row loads is a change too: it stays, and gets a note when the row comes. So the inputs need no lock during the load.
- Tests: `use-live-form.test.ts`, `live-row.test.ts` and `use-live-form-model.test.ts` in `packages/core/client/ui/forms/`, and with two people in the browser `tests/e2e/web-forms-publish.spec.ts`.

## Zustand store

A store lives as long as the app, not as long as its user. A store that holds the content of a record (a draft, the target of a dialog, a search text) must go back to its first state at a change of the user:

```ts
import { create } from '@tinycld/core/client/lib/store'
import { resetOnUserChange } from '@tinycld/core/client/lib/store-reset'

export const useDraftStore = create<DraftState>()(set => ({
    text: '',
    setText: text => set({ text }),
}))
resetOnUserChange(useDraftStore)
```

- The saved fields of a `persist` store go back too. Put a panel width or another setting of the device in a store of its own, with no reset.
- A `persist` store with the reset must use `asyncStorage` of `@tinycld/core/client/lib/store`.

## The user and the server

| Old | New |
|---|---|
| `useAuthStore(s => s.user)` in a component | `useAuth().user`. It throws when nobody is signed in |
| The same, on a page that also works with no user | `useAuth({ throwIfAnon: false }).user`, which can be null |
| `useAuthStore.getState()` outside a component | `currentSession()?.auth` from `@tinycld/core/client/lib/session` |
| `user.isDemo` | In server code, `isDemoUser(db, userId)` of `@tinycld/core/server/demo`, with a `db` of full authority. Ferrobase keeps the mark in `users.demo_package`, and only a seed, the command line or a superuser sets it. A demo user can be no owner, admin or superuser, so code that only these can use needs no check |
| `await getResolvedAddress()` | `getResolvedAddress()`: it is synchronous |
| `setResolvedAddress(x)` | `setActiveServer(x)` of `@tinycld/core/client/lib/servers` |

- `user` has `id`, `name`, `email` and `role`. `email` can be null.
- With `throwIfAnon: false`, `isInitializing` is true while the app does not know yet if a user is signed in. Do not redirect then. `problem` tells why: `unreachable` or `storage`.
- For the role on a screen, use `useCurrentRole()`. It is live. Wait for its `isReady` before a redirect.
- The sign-in takes an email only, until G9.
- **A deleted user keeps the row in `users`.** Each signed-in user reads its `id`, `name` and `deleted`. The email and the username are null, and the role is `''`.
    - A list that offers persons (a person to assign, a mention, a share) uses `usePersons()`: see "Persons in a picker" below. The members screen of a manager reads `users` and leaves them out: `.where(({ user }) => eq(user.deleted, false))`.
    - The author of an old record shows by the kept name. Do not add `deleted` to that query.
    - A rule permits roles by name (`owner`, `admin`, `member`). Never write "not `guest`": `''` is not `guest` either.
    - Server code cannot delete a row of `users` (`user_delete_refused`). Use the admin API.
    - The rows of your package that have a relation to the user stay, also with `onDelete: 'cascade'`. Only `hooks.offboard` runs in the delete: see "Offboard" in "Available at this pin".
    - Core sends the user no more notifications, and deletes the unread ones.
- **What offboard may delete.** The owner decided this (2026-12-23): the row of a deleted user stays, so that all work keeps the name and the avatar of its person. The `metadata` of that row goes: core clears it.
    - Never delete or change a row that says who did something: an author, a creator, an actor of the audit log, a mention, the creator of a label, a past membership in a history. It keeps the id, and the UI reads the name from `users`. So never give such a field to a new owner.
    - What the user owns (a mailbox, a project, a calendar) goes to a new owner, or stays as it is. Offboard does not delete it. When a row has an owner and an author, give them two fields. The one exception (owner decision, 2026-12-24): a report draft with no share and no new owner is deleted, because nobody could open it.
    - Remove access: sessions, tokens, app passwords, invites, access to a package, and a membership that gives access.
    - Remove secrets and registered devices.
    - Never put a value in the `metadata` of the row in `users` that the UI needs to show who did something.
- Do your clean-up for a user when the id of the user changes, not only at a press of "Sign out". Another tab can sign the user out, and another user can sign in with no sign-out before.
- **Other servers.** The user switches with `useSavedServers()`: `servers`, `activeOrigin`, `switchTo(origin)`, `remove(address)`. `connectToServer(address)` saves a typed address and goes to it.
- On web, a page saves the server that the user came from with no question. The owner decided this (2026-12-22) and accepts the risk: see `acceptServerHandoff` in `packages/core/client/internal/lib/server-handoff.ts`. Do not add a question.
- A web page cannot send a request to another server: the page policy refuses it. So `probeServer` is only for native.
- The app refuses plain `http` to another machine. An Android emulator reaches a local server at `http://127.0.0.1:<port>`, after `adb reverse tcp:<port> tcp:<port>`.
- **Each lane builds a new Android binary when it takes `v1` with `patches/react-native-reanimated@4.8.1.patch` (G96).** In a binary from before the patch, a numeric field on the first page after a start gets no digits, and the delete key does nothing in any field. Run `pnpm install`, stop `dev`, and run `node scripts/native-debug.mjs android --device <serial>`. The patch has only Android code, but the fingerprint of iOS has the text of each patch too. So an old iOS binary still works, and `dev` warns that it "was built for another native set": build it again too, and a true warning is then not lost.
- **Links with a token.** The pages are `/a/accept-invite`, `/a/reset-password`, `/a/setup`, `/a/verify-email` and `/a/confirm-email`. The token is after the `#`. The native app also opens `tinycld://a/<page>?server=<origin>#token=<token>`. When the link names another server, the app asks the user before it sends anything. Never put a token in the log or in a store of the device.
- **Links in a mail.** With `auth.app` in `package.json`, each mail link and the setup line go to the page `/api/auth/open/<name>` of the server. This page offers "Open in the app". It offers "Continue in the browser" only when the operator set the template of that link: `FERROBASE_AUTH_URLS_INVITE`, `FERROBASE_AUTH_URLS_RESET`, `FERROBASE_AUTH_URLS_SETUP`, `FERROBASE_AUTH_URLS_VERIFY` and `FERROBASE_AUTH_URLS_EMAIL_CHANGE`, for example `https://<server>/a/accept-invite#token={token}`. `<name>` is a fixed name of Ferrobase and not the path of a page: `linkInUrl` in `packages/core/client/internal/lib/link-token.ts` has the list. A new page for a link needs a row there.

**A route that needs a proof.** Some routes of the server refuse a request with `reauth_required` when the last proof of the user (a sign-in, or the password again) is more than some minutes old: a new password, a new email, the second factor, the password link of another user. `useReauth` asks for the password in a dialog, and sends the request one time more:

```tsx
import { useAccountStep } from '@tinycld/core/client/lib/auth'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'

const accountStep = useAccountStep()
const { withProof, dialog } = useReauth()
const changePassword = useMutation({
    mutationFn: ({ password }: PasswordValues) =>
        withProof(() => accountStep(auth => auth.changePassword(password))),
    onError: handleMutationErrorsWithForm({ setError, getValues }),
})
```

- Render `dialog`, else the call waits for ever. When the call comes from a dialog or a drawer, render it inside the content of that one: on native, a dialog that is not inside stays below it.
- `run` can run two times. Put only the request in it.
- With `useServerFetch`, `run` returns the `Response`: `withProof(() => serverFetch(path, init))`. `withProof` sees a refusal with the status 403 in it too. Read `response.ok` of the result, after `withProof`.
- After a change of the user, `run` does not run, and the call rejects with the code `other_user`.
- When the user closes the dialog, the call rejects with the code `reauth_cancelled`. `handleMutationErrorsWithForm` and the default `onError` show nothing for it. Your own `onError` returns first when `isCancelled(error)` is true.
- A button that is disabled while the request runs cannot get the focus back. Then give `useReauth({ onRestoreFocus })`.
- A user who has no password cannot give a proof in the dialog, which says what to do: sign in again.
- Only the routes of `/api/auth` ask for a proof. A route of a package cannot do it in this pin.

**Persons in a picker.** Do not read `users` for a list that offers persons: a member cannot see there the email of another user, or that the user is disabled. The function `core.persons` gives them:

```ts
import { usePersons } from '@tinycld/core/client/lib/use-persons'

const { persons, isReady, isError, retry } = usePersons()
```

- A person has `id`, `name`, `email` and `isGuest`. The list has each user who is not disabled or deleted, also guests and the signed-in user. The picker leaves out the ones that do not fit, or marks a guest, also in the label that a screen reader reads.
- A guest gets the names, and `null` for each email. `email` is also null for a user with no email, so the search must take null.
- Show `isError` with `retry`. An empty list does not mean that there are no persons.
- The list is read again a short time after each change of a user: the server sends a signal with no data on the channel `core.personsChanged`. A live query of `users` cannot do this, because a member gets no event when the role, the email or the state of another user changes.
- The answer can have 1 MiB, which is about 8,000 to 9,000 persons. Above it, `isError` is true.
- To show the name of one person (an author, an assignee), read `users` with `useRecord` or `materialize()`. A person who left is not in `persons`.

**A Person field of a form.** For a person on your record, declare the built-in `{ kind: 'user', storage: 'column' }` with the column `relation('users', { onDelete: 'setNull' })`. A `user` column of a table with rows in your collection needs the same relation, and your rules decide who writes it. A form for a visitor cannot have a person. See "Persons" in `docs/v1/forms.md`.

## Avatar

```tsx
import { Avatar } from '@tinycld/core/client/components/Avatar'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'

const { record: author } = useRecord(useUsers(), comment.author)
return author ? <Avatar user={author} size={24} /> : null
```

| Old | New |
|---|---|
| `name`, `email`, `colorKey={user.id}`, `emoji`, `color={user.avatar_color}` and `avatar={useAvatarUrl(user)}` of `Avatar` | `user={user}`, the row of `users`. The component gets the picture itself |
| A person with no account | `user={{ name, email }}` |
| `color` for a person who only looks at a page | The same. It is only for a color that is not of the user |
| `OrgLogo` for the organization | The same, from `@tinycld/core/client/components/OrgLogo`, with `org={useOrgInfo().org}`. It is a `squircle` now, as the frame in the settings, and no circle |
| `avatar={{ fileUrl, crop }}` for another logo, or for a file that is not saved yet | `AvatarCircle` of the same file, with `picture={{ url, crop }}`. For a logo, add `ground="neutral"`: a neutral surface is then behind a transparent picture, and the color stays behind the initials |
| An item of `AvatarStack`: `{ key, name, color, colorKey }` | `{ key, user: { id, name }, color }` |
| `avatarColor(key)`, a hex color | The name of a color, from `AVATAR_COLORS`. The class is `bg-avatar-<name>` |
| `softAvatarColors(key)` | `palette="soft"`, or the classes `bg-avatar-<name>-soft` and `text-avatar-<name>-soft-foreground` |
| `readableForegroundFor(color)` | The same, and it gives `'black'` or `'white'` |
| `useAvatarUrl(user).fileUrl` | `useAvatarUrl(user)?.url` |

- `users.avatar_color` holds a name of `AVATAR_COLORS`, and no hex color. An unknown text counts as no color.
- The fields and their rules are in `packages/core/schema/users.ts`. A guest reads only the own avatar fields, so for a guest the others have initials.
- The user alone writes `avatar_crop`, `avatar_color` and `avatar_emoji`. A manager can also write `avatar`. Check the texts in the form with `avatarTextsSchema` of `@tinycld/core/shared/lib/avatar`. The server refuses a text that is too long, a crop that is no crop and a color that is not in `AVATAR_COLORS`. The code is `rejected`, with the reason `avatar_crop_invalid`, `avatar_color_invalid` or `avatar_emoji_invalid`.
- **A text with a reason for a limit (see "Schema") has that limit on the server.** A text field without `maxBytes` has none (see "Schema"), and `db.find` and `db.get` with no `fields` read whole rows. A read can give 4 MiB in an `rpc.define` function, a route, a job and an `after` hook, and 32 MiB in a `before` hook. So a user with one very large row stops each such read that has the row, for everybody (`result_too_large`). Name the `fields` in each read of server code that needs only some of them: `packages/core/server/internal/org/persons.ts` is the example. The clients that can read the row load it too. So check the length in a `before` hook, for create and for update. Refuse only a value that changed. The example is `packages/core/server/internal/org/user-bounds.ts`. The name of a group has 100 characters at most (Ferrobase), and its description 500 (`group-bounds.ts` in the same directory). Only core adds a field to `users`. Ferrobase bounds `users.name` only in its own routes: server code that writes a text of a user there checks the length itself. The JSON of `users.metadata` has 16 KiB at most, for all packages together, because the browser of a manager loads it for each user. A larger one is refused with `metadata_too_large`, also in a write with full authority. `null` is always possible.
- On a page with no user (`/p/...`), give `Avatar` no `avatar`: a stored picture needs a signed-in user.
- The server makes no thumbnail of a HEIC or SVG file, so such a picture shows the initials.
- **Known cost.** On web, each load of the page and each renewal of the URL (one each hour) gives a new signed address. The cache of the browser then has no match, and each picture loads again. Native has a cache key that stays the same. Each picture also has its own sign request, so a list of 50 persons with a picture sends 50. Measure before the people list of lane 1a.

**The choice and the crop of a photo or a logo.** In `packages/core/client/internal/components/settings/`, `profile/AvatarSection.tsx` with `profile/use-avatar-editor.ts` is the example for a photo, and `OrgLogoSection.tsx` with `use-logo-editor.ts` for a logo. `picture/` has what the two share.

| Old | New |
|---|---|
| `pickAvatarImage()`, then `downscaleImage(uri)` | `const pickAvatarImage = usePickAvatarImage()` of `@tinycld/core/client/lib/avatar-upload`. Its result is ready for the crop and for the upload: a PNG or a JPEG of at most 1024 px. For a logo, give `{ sources: ['photoLibrary', 'documents'], maxEdge: 512 }` |
| An address or a file from another place | `prepareAvatarImage(picked)`, with an entry of `pickFiles` |
| `AvatarCropper` with its own modal | `AvatarCropper` is the content of a `Dialog`. It brings the footer. `shape="squircle"` is for a logo |
| The upload in the record | `uploadFile(avatarUploadFile(image, 'avatar'))`, then one write with the file and the crop |

- Call `image.release()` one time, when nothing uses the picture: after a cancel, at the end of the upload, and when the screen goes away with the dialog open. Also when no dialog takes it: the user changed or went to another page while the app read the photo, or a newer photo is there already. `picture/use-photo-pick.ts` does that.
- A large photo needs some seconds. `pickAvatarImage(onPicked)` calls `onPicked` when the user chose the file: show a text from then on, and disable the button.
- For a new crop of a stored file, keep the id of the file from the opening of the dialog. When the row has another id at the save, write nothing and tell the user.
- `prepareAvatarImage(picked)` deletes the file of the picker on a device: it is a copy of the full photo in the cache. Do not use `picked` after it.
- Keep the crop above the `Dialog`, with `onCropChange`, and give it back as `initialCrop`. The frame then stays if the content of the dialog mounts again. A turn of the phone does not do that: an open dialog keeps its form, so a sheet stays a sheet until it closes.
- A crop has `aspect`, the width of the picture for a height of 1. `AvatarCropper` takes it from the picture, so the frame reaches each part of a tall or a wide photo with no zoom. The limit is 1:10 and 10:1. A text with no `aspect`, such as one of the old app, is no crop: the center shows. Do not write the text by hand, use `serializeCrop`.
- `thumbOf(url, crop)` gives the thumbnail for the crop: the center square of 256 px for a square, else the whole picture with a short side of 256 px at most. A field for such a picture needs the three sizes of `AVATAR_THUMBS`. A photo of 4:1 gave 388 KB, and a square one 103 KB: the server writes a WebP with no loss.
- Do not set the height of the content of the dialog: `AvatarCropper` measures the room, and puts the controls beside the frame on a low screen.
- **Write the id of a new file with `{ optimistic: false }`** when the row then shows a thumbnail. The server gives a thumbnail only when the record has the file. An optimistic row asks for it too early, gets a 404, and shows the initials.
- An update after an upload needs the row in the store, and the user can leave the screen before that. Hold the row with a live query from the press until the write ends, as `holdUser` of `packages/core/client/internal/lib/hold-user.ts` does.
- A PNG of 1024 px can have 4 MB (measured in Chromium with noise: 4.0 MiB with alpha, 3.4 MiB without). One of 512 px has 1.0 MiB at most. When the field permits less than 4 MB, give a smaller `maxEdge`. Also compare `size` of the upload file with `maxBytes` before the dialog opens, as `withinLogoLimit` of `use-logo-editor.ts` does.
- When the upload went well and only the save failed, keep the id of the file for the next try. `use-logo-editor.ts` shows "Try again" for that. After `invalid_row`, forget the id: the server deletes a file that no record has after 24 hours.

## Language of the server code

Server code is TypeScript. When a measured hot path is too slow, the fix is first a generic feature of Ferrobase. Rust beside core (a second package, `core-native`) is the last choice: only for a measured hot path, only for code that is not generic, and only with the owner's approval for each use. Reason: a Rust package is compiled into the server binary, so a change needs a new binary and a restart. While core has no Rust, app updates stay fast.

## Kept runtimes

The server keeps runtimes of the server code and uses them again. So later calls, also those of other users, share the state at module level. At the pin `661dfb358`, this is true for each kind of call. Write all server code as if it is true for each call.

- **Keep no value of one user, one request or one transaction at module level:** no `let currentUser`, and no `Map` that a call fills for itself. Another user can get it. Hold such a value in the function, and pass it as an argument.
- **What you register at the load can be there,** such as the list of a registry. Each runtime makes the same list.
- **Call each `provide…` function at the load** (the top level of a module), never in a route or a hook. In a kept runtime the entry of the first call is still there, so the second call throws "is registered".
- **A cache of data that a write can change needs an invalidation that works across runtimes.** There are several runtimes, and a write in one does not clear the cache of another. Compare a version that each write changes, in `kv` or in a row, or read the data again. A transaction that is taken back must not leave its values in a cache.
- Code must also give the correct result with empty state: a new runtime starts with none.

## Go hook to TS hook

Examples: `packages/core/server/internal/org/labels.ts` (a check of the old and the new record) and `packages/core/server/audit/index.ts` (the audit log), with their test `packages/core/server/org-audit.test.ts`. `packages/core/server/internal/branding/index.ts` corrects and checks the values of a record: the work is in a pure function in `shared/`, with a unit test of its own, and the hook only calls `reject` with the code, the message and the field of its error. `packages/core/server/internal/forms/definition-hooks.ts` has a check over many rows in `beforeCommit` (one default form for each host), and gives the first of many errors in one `reject`. `packages/core/server/internal/automation/on-changes.ts` starts work that must not be lost: a `beforeCommit` hook puts a job in the transaction, and a short mark in `kv` tells it which rule made the write.

- A rule about several rows goes in `beforeCommit`. A `before` hook that refuses "no default" also refuses the write that moves the flag to another row. A limit of the number of rows is different: see "A collection that other packages write" below.
- A write has no context value (`context.WithValue` in Go). A `before` hook knows only that another hook made the write (`origin` is `hook`), and not which one. An exception for such a write must be safe for each: see `isOnlyDefaultCleared` there.

**Do you need one?** A rule in the schema comes first. A hook is for what a rule cannot do: compare the old record with the new one, change a value, write another record, start work.

`packages/widgets/server/index.ts`:

```ts
import { hooks, jobs, log, reject } from 'ferrobase:server'
import { auditCollection } from '@tinycld/core/server/audit'

hooks.before('widgets/orders', 'create', ({ record }) => {
    record.title = record.title.trim()
    if (record.title === '') {
        throw reject('title_required', 'An order needs a title.', { field: 'title' })
    }
})

// Server code with full authority may change a closed order
hooks.before('widgets/orders', 'update', ({ old, authority }) => {
    if (authority === 'user' && old.status === 'closed') {
        throw reject('order_closed', 'A closed order cannot change.', { field: 'status' })
    }
})

jobs.define<{ order: string }>('order-notice', async ({ payload, db }) => {
    const order = await db.get('widgets/orders', payload.order)
    if (order !== null) log.info('widgets.notice', 'a new order', { id: order.id })
})

hooks.beforeCommit('widgets/orders', async ({ changes }) => {
    for (const { operation, id } of changes) {
        if (operation !== 'create') continue
        await jobs.enqueue('order-notice', { order: id }, { key: `order-notice:${id}` })
    }
})

// After the other `beforeCommit` hooks
auditCollection({ hooks }, 'widgets/orders', { label: 'title' })
auditCollection({ hooks }, 'widgets/order_lines', { label: 'note' })
```

**The four kinds,** in the order in which they run:

| Kind | Runs | It can |
|---|---|---|
| `guard` | Before the transaction, for a write of a client or of `db.as(user)`. It sees the values as sent | Refuse. Its `db` only reads, as the user |
| `before` | In the transaction, for each record, after the rules | Change `record`, refuse, write other records |
| `beforeCommit` | In the transaction, one time for all changes of one collection | Refuse, write other records, enqueue a job |
| `after` | After the commit | Slow work, `fetch`, mail. An error does not change the write, and the hook runs again later |

| Old | New |
|---|---|
| `OnRecordCreate`, `OnRecordUpdate`, `OnRecordDelete` | `hooks.before(address, 'create' \| 'update' \| 'delete', …)` |
| `OnRecordCreateRequest` and the other `…Request` hooks | `hooks.before` that tests `authority === 'user'`. `hooks.guard` only for a check of the values that the client sent |
| `OnRecordAfterCreateSuccess` and the other `…Success` hooks, when the work can run again and late | `hooks.after` |
| The same, for work that covers a whole write, or that must be a part of it | `hooks.beforeCommit` with `jobs.enqueue`. The job exists only when the write commits |
| `e.Record`, `e.Record.Original()` | `record`, `old`. A `before` hook of a delete has only `record`, the row that goes. In `beforeCommit`, `record` is null for a delete and `old` is null for a create |
| `e.App` in a transaction | `db` of the context. The imported `db` throws `unavailable_here` in the first three kinds |
| `validation.Errors` with many fields | One `throw reject('<code>', '<text for the user>', { field })`, for the first field that is wrong |
| `return e.Next()` | Nothing. A `guard` or a `before` hook that returns a value fails the write with `server_error`: give an arrow function a body in `{ }` |
| A map or a mutex in the package | A row, or `kv`. No state in a variable of the module: the next call can run in another runtime |

**An `after` hook must be safe to run again, and to run late.** When a run fails, Ferrobase runs it again, with 5 attempts in total and a longer wait each time: the last one comes some minutes after the commit, and other commits can come before it. `record` is still the row of the commit. So before a run changes or deletes something, read the state of now in the same transaction. `run.committedAt` is the time of the commit, and it is the same at each attempt: compare it with the time of a row to know if the row is newer. The example is `packages/core/server/internal/org/guest-groups.ts`: a late run does not take the new groups of a person who is a member again. Also a second run for the same commit must not make a second entry, notification, message or counter step. Do not move the work to a job for this reason. There are two ways:

- **A key:** give `auditEvent` the `key` `${record.id}:${seq}`, with the `seq` of the context. It is the same in each run for a commit, and no client can choose it. Two events of one hook with the same verb and record need different keys.
- **A unique index** on a column with such a key. The insert decides, not a read before it, because two runs can be at the same time. Catch only the error with the code `conflict` and the `field` of that column. When the hook also writes other rows, such as a counter, put the insert and those writes in one `db.transaction`, and catch the conflict outside it: a catch inside lets the other writes run again. `auditEvent` protects only its own entry.

**Check stored data in `before`, not in `guard`.** A `guard` runs before the transaction, so another write can change the row after the check. Its `old` is null when the user cannot read the row. It does not run for a write with full authority.

**Who is `user`?** It is the person who caused the write. `authority` says if the rules of a user ran for it, and `origin` says which code made it:

| Write | `user` | `authority` | `origin` |
|---|---|---|---|
| Of a client | The user | `user` | `client` |
| Of a function or a route that a user calls, through `ctx.db` | The user | `user` | `server` |
| The same, through `ctx.admin.db` | The user | `full` | `server` |
| Of a `before` or `beforeCommit` hook, in the write of a user | The user | `full` | `hook` |
| That a job or an `after` hook makes itself | `null` | `full` | `server` |
| The same, through `db.as(user)` | `null` | `user` | `server` |
| Of `hooks.offboard`, also when a user made the call | `null` | `full` | `hook` |
| Of a seed | `null` | `full` | `server` |
| Of a migration | No hook runs: a migration writes by SQL | | |
| Of `/api/auth`, such as an admin who changes the role of a user | Only `after` on `users` runs. For a delete of a user, see "Offboard" | | |

- **For "a user may not do this, and server code may", test `authority === 'user'`,** and not `user !== null`: that also stops your own function that writes through `ctx.admin.db`. Use `user` for who answers for the change, such as the actor of a log. `user` can be null when `authority` is `user`.
- For a column that no client writes, use a field write rule, not a hook: see "Computed field".
- **In a `beforeCommit` and an `after` hook**, `authority` and `origin` are those of the write that started the transaction, so `origin` is never `hook` there.
- **In an `after` hook**, `user` is the user whose write started it. For a write of an admin route on `users` and for a delete of a user, it is the manager (`packages/core/server/org-audit.test.ts` and `internal/automation/offboard.test.ts`). For each other write of `/api/auth`, it is `null`.
- **One change for each record.** In `beforeCommit`, several changes of one record in a transaction are one change, from the first `old` to the last `record`. A create and a delete of the same record give none.
- **A cascade.** A row that goes with its parent (`onDelete: 'cascade'`) is in `beforeCommit` and `after`, but no `before` hook runs for it. The same is true for a row that loses its relation (`onDelete: 'setNull'`): it is an update. Put a cascade that you write yourself in `beforeCommit` too.
- **Raw SQL** runs no hook. The rows that go with a user whom a seed removes run none either. When a hook keeps a number that comes from other records, such as a sum, also define a job that computes it again. Do the read and the write in one `db.transaction`, so that no write comes between. Example: `packages/core/server/internal/quota/recount.ts`.
- **Raw SQL over a large table** can read the whole table when the statistics are old (`FERROBASE-GAPS.md`, G215): test its time after a table of a few rows got many rows, as with a `WITH RECURSIVE` query over the `parent` of `widgets`.
- **A refusal in a write of a hook.** When your hook writes a record and a `before` hook of that collection refuses it, also a hook of another package, your hook gets the error with its `reason` and `message`. If you do not catch it, the client gets this error. Its `field` is of the other collection, so catch it and call `reject` with the field of your own record. Example: `packages/core/server/quota/storage-source.ts`.
- **Order.** Hooks of one kind run in the order of their registration, and each `beforeCommit` hook runs one time. When a hook writes to a collection whose `beforeCommit` hook had its turn, the full write fails with `server_error`. So register the hook that writes first. The hooks of core and of your peers come before yours: a `beforeCommit` hook of a feature cannot write to `core/labels` or to another collection that core has in the log. Use a `before` hook or a job for this.
- **A collection that other packages write has no `beforeCommit` hook,** if you can do the work in another place: with one, no `beforeCommit` hook of these packages can write to it. A limit of the number of rows goes in a `before` hook. The records of one write are stored one after the other, so the `db` of the hook has the earlier ones, and no other write comes between. A write at the limit thus puts its delete before its create. Example: `packages/core/server/internal/shell/preference-count.ts`.

**Limits:**

| Limit | Value |
|---|---|
| The guards of one record | 100 ms |
| The `before` hooks of one record | 100 ms |
| All `beforeCommit` hooks of one collection, together | 100 ms |
| All hooks of one transaction | 5 s |
| The same, as time of the clock | 5 s |
| One `db.transaction` | 1 s |
| The same, as time of the clock | 3 s |
| One run of an `after` hook or of a job | 10 s |
| A write of a hook that starts hooks again | 8 levels |
| `fetch`, timers, `mail`, `push`, `convert` in the first three kinds | Refused: `unavailable_here` |

The first four and the 1 s of `db.transaction` are CPU time: the time in which the hook, or the transaction, and its calls of the database use the processor. So other work on the machine does not use them up. The two limits of the clock end a hook or a transaction that waits, and a busy machine reaches them with less work. The field `limit` of the line in the server log names the limit: `record`, `commit`, `guard`, `guard_batch`, `transaction`, `hook_wall`, `db_transaction` or `db_transaction_wall`. Above a limit, the write gets `hook_timeout`: nothing is saved. The client does not send the write again, so the app gets the error at once.

**Jobs.** A job can run more than one time, so it must be safe to repeat. A run again does not repeat a write that committed. Without a key, Ferrobase knows a write only by its place in the run. It compares a single write (`create`, `update`, `delete`, and a `batch` as one write) with the one before: from the first that differs, the run makes each write with no key again. Put the writes that belong together in one `db.transaction` with a key of its own, ``db.transaction(async tx => { … }, { key: `close-order-${order.id}` })``: a run again always skips it when it committed. A key has 16 to 64 characters of `[A-Za-z0-9_-]`, and each write of one job needs a different one. So put the id of the record in the key: with a constant key, a job that closes several orders skips each one after the first. Keys of two jobs do not meet. Only a job can give a key.

**A `db.transaction` with no key in a job (G130).** A run again runs its callback again, and Ferrobase compares its writes and the user of each read with those of the first run. When they are the same, nothing is written again, and the call gives the first result. When they differ (`job_replay_diverged` in the log), they are new writes, so no work is lost. A loop over "the rows that are left" is so safe to run again. A key is still good for a callback that must not run again, because it reads before it writes and a second run would do the change again, such as a count that goes up. A transaction with a key that committed is skipped, and its hooks and their effects outside the database do not occur again. A transaction with no write stores no result, so a run again runs it as the first one does.

A key must name the work exactly, or a run again skips other work with no error. The easy form is one transaction for each run, and then `jobs.enqueue` of the next run with a key. The result of the callback must be JSON, because a run that does not commit again gets the stored result: `undefined` comes back as `null`.

**The audit log.** Each package puts its own collections in the log, as in the example. An owner or an admin reads the log (`core/audit_logs`), and no client writes it.

- Each change by a user gives one entry: `created`, `updated` with the old and the new value of each changed field, or `deleted` with the last values. The entry is in the transaction of the change: with no entry, there is no change. An update that changes no value gives none.
- **Name each secret field in `redact`,** and each field that has a `read` rule: `auditCollection({ hooks }, 'widgets/parts', { label: 'title', redact: ['token'] })`. The log then shows that the field changed, and `[redacted]` in place of the values. The old code hid a hidden field by itself. The new code cannot: a hook does not know the rules.
- **Private rows need the same care.** When a manager cannot read each row of a collection, redact the fields that say something private. Example: `packages/core/server/internal/org/audit.ts` hides the `name` of a personal label.
- A name in `redact` or `label` that is no field of the collection fails each write of a user with `server_error`. A wrong name from `redactRecord` fails only the writes of the records for which it returns that name. The server log has the name. So test one write of each collection in the log, and one of a record for each name that `redactRecord` can return.
- When only some records have a secret, use `redactRecord: record => ['value']`. An update hides the fields that it gives for the old or the new record.
- The log cuts a text after 2,000 characters, other JSON after 64 KiB, and the label after 200 characters. The value then ends with `… [cut, 9000 characters in all]`. When a json field can have a long text as its value, name it in `jsonFields`: the text then has the limit of JSON. The log does not cut the `metadata` of `auditEvent`, so give it short values.
- `label` is the field that names the record, or a list of fields, joined with `:`. Without it, the first of `name`, `title`, `label` and `address` that has a value is used. Give `[]` when that field is a relation: the entry would show an id. The label never shows a redacted field.
- **A write of a rule action** has no user, but it gives an entry: its person is the user that the write acted as (the owner of the rule), its `via` is `rule`, and `metadata.rule` is the id of the rule. This needs no code in the package. It is only for the writes through `ctx.write` and the record actions, not for the rows that go with a deleted parent. The native audit of Ferrobase does not name this person: its row has no place for the rule, so it keeps `actor_kind` `job`.
- A write with no user (see the table above) gives no entry. When a person must see it in the log, call `auditEvent` with a `db` of full authority. Use it also for an event that is no change of a record, with a verb of your own. `key` is required: a second call with the same key, verb and record writes nothing. In an `after` hook it is `${record.id}:${seq}`, and in a job `job.id`. Never use a value that a client can choose, such as a date field: a client could then stop an entry. Put no secret in it. `null` says that your code does not run again, as in a route or a function:

  ```ts
  await auditEvent(db, {
      key: `${order.id}:${seq}`,
      verb: 'exported',
      resourceType: 'widgets/orders',
      resourceId: order.id,
      label: order.title,
      actor: userId,
      // `viaOf(ctx.session)` in a route
      via: viaOf(user?.session ?? null),
      metadata: { format: 'csv' },
  })
  ```

- **`auditEvent` in a job** that also makes the change: put both in one `db.transaction`, give `auditEvent` the `tx`, and give the transaction a key of its own (see "Jobs" above). Then there is no change without its entry, and a run again skips both:

  ```ts
  await db.transaction(
      async tx => {
          await tx.update('widgets/orders', order.id, { status: 'closed' })
          await auditEvent(tx, {
              key: job.id,
              verb: 'closed',
              resourceType: 'widgets/orders',
              resourceId: order.id,
              label: order.title,
              actor: payload.actor,
              // A job has no session: the code that made it put `viaOf` of its session in the payload
              via: payload.via,
          })
      },
      { key: `close-order-${order.id}` }
  )
  ```

- When the `actor` of an `auditEvent` does not exist, the entry has no actor, and its `actor_name` is an empty text. The screen shows "Unknown person". With `actor: null` the name is null too, and the screen shows "System".
- The screen (**Settings**, **Audit log**) shows the address of a collection and a verb in plain words: `widgets/parts` as "Widgets: parts", `backup.created` as "Backup created". So choose names that a person can read. When the words of an address are not clear, give `typeName`: `auditCollection({ hooks }, 'widgets/part_uses', { typeName: 'Use of a part' })`. The filters have each verb and type that is in the log (`core.auditFacets`), and need no list.
- **A record of two ids has no name of its own.** Give `labelRecords`, which gets all records of one write and reads the names of the users and the groups with `findNamed`. The example is `group_members` in `packages/core/server/internal/org/audit.ts`. Read each collection one time for all records, and never one time for each record. Each manager reads the label, and it stays as it was at the time of the write.
- The field `via` is `api_token`, `impersonation` or `package` when the user did not act in a session of their own, and `rule` for a write of a rule action. The screen says it. It is null for each other entry. `auditEvent` requires it: a route gives `viaOf(ctx.session)`, a hook `viaOf(user?.session ?? null)`, and a job takes it from its payload, because a job has no session. `null` is for an event that no session started. A package gives `via: 'rule'` only when its own code writes the entry of a rule action, with the rule id in `metadata.rule`.
- **A write with an app password has no `via`.** That is Basic auth, as DAV and mail use it. Its session has the kind `server`, which does not say how the person signed in (`crates/ferrobase-auth/src/basic.rs`). So the entry looks like a change that the person made in the app. The first package with DAV or mail must look at this case.
- **A write of many records.** Write at most 200 records of a collection with a log in one write. All `beforeCommit` hooks of the collection share the 100 ms, also those of your package. The log alone uses this much CPU time for a write of `core/labels`: 45 to 50 ms for 500 inserts, 55 to 60 ms for 500 updates, 90 to 100 ms for 1,000 inserts, and 100 to 110 ms for 1,000 updates. So a write of 1,000 updates can get `hook_timeout`, and 1,000 inserts are at the limit. These are the smallest limits at which 5 of 5 writes passed (measured on 2026-12-24 at `6fcd7676`, Apple Silicon, 14 cores, load 8 to 13, while another lane had the other slot for heavy runs). It is not measured on a slow server. A write of 200 records uses 30 ms or less, which leaves time for a slower server and for your hooks. That is measured in the same way (load 23 to 26) for inserts of `core/labels` and `core/org_pkg_access`, and for inserts and deletes of `group_members` in 200 groups, whose labels read the names. All records were of one person: the names of 200 persons need one more read. See "Limits" for what happens above the limit.
- Rows that a cascade deletes count too. For a parent that can have more than 200, delete the children first, in parts. The example is `packages/core/server/internal/org/delete-group.ts`: before the first part, it makes the whole delete and takes it back, so that a refusal loses no child.
- **A group:** the app deletes it with the function `core.deleteGroup`, in parts. A delete of the row in `user_groups` by a client of the API stays one write, so it fails with `hook_timeout` for a large group: one write passed with 500 members and failed with 1,000 (nothing between was tried). The rows of your package that go with a group (`onDelete: 'cascade'`) are in the last write of the function, all at once. A package that must keep a group refuses its delete with `restrict` or in a `before` hook, not in `beforeCommit`: the members are gone by then.
- `audit.RegisterCollections` with many names is one call for each collection.

**A notification after a write.** The old code started a goroutine in the success hook:

```go
app.OnRecordAfterCreateSuccess("widgets_orders").BindFunc(func(e *core.RecordEvent) error {
	go notify.NotifyUser(app, notify.NotifyParams{UserID: e.Record.GetString("author"), …})
	return e.Next()
})
```

Now call `notifyUsers` in `beforeCommit`. It only puts a job in the transaction, so the notification goes out when the write commits, and it is not lost when the server stops:

```ts
hooks.beforeCommit('widgets/orders', async ({ changes }) => {
    for (const { operation, record } of changes) {
        if (operation !== 'create' || record === null) continue
        await notifyUsers([record.author], {
            type: 'widgets_order_added',
            title: record.title,
            path: `/a/widgets/${record.id}`,
            record: { collection: 'widgets/orders', id: record.id },
        })
    }
})
```

- `beforeCommit` is the correct place. It runs one time, with the last values of the record.
- `before` is safe too, but it runs for each write of the record, and a later hook can still change the values.
- `after` is second choice. Ferrobase stores its run at the commit, and runs it again after an error or after a stop of the server. So the call can run late, and more than one time: give a `key` (see the next part). After the last attempt the run fails for good, and nothing is sent. In `beforeCommit`, the job of the notification is a part of the write, so no step is between the commit and the job.
- At the delete of a user, no `beforeCommit` hook runs for a row that goes to the new owner, so this hook sends nothing. To tell the new owner, call `notifyUsers` in `hooks.offboard`: see "Offboard".

## Notification of the server

Core writes the row of the notification and sends the push to the devices. It does both in jobs of your package. Test: `packages/core/server/internal/notify/deliver.test.ts`.

```ts
import { can, hooks, jobs, log, newId, push } from 'ferrobase:server'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'

provideNotificationKinds('widgets', [
    {
        type: 'widgets_order_added',
        package: 'widgets',
        access: 'record',
        isMutable: true,
        canRead: async (reader, { id }, db) =>
            (await db.get('widgets/orders', id)) !== null &&
            can(reader, 'read', 'widgets/orders', { id }),
    },
])

const { notifyUsers, notifyAdministrators, withdrawNotifications } = bindNotifications(
    { jobs, log, newId, push },
    'widgets'
)

hooks.beforeCommit('widgets/orders', async ({ changes }) => {
    for (const { operation, id } of changes) {
        if (operation === 'delete') {
            await withdrawNotifications({ collection: 'widgets/orders', id })
        }
    }
})
```

**1. Give each kind.** `access` says who may get it:

| `access` | Who gets it |
|---|---|
| `record` | A user for whom `canRead` says yes. The request must have a `record` |
| `administrators` | The owner and the active admins |
| `self` | Each user that you name. Use it only for a message with nothing of a record that the user cannot read |

- Core asks `canRead` two times: in the transaction that writes the row, and before the push. So use `can` or the given `db` in it. The imported `db` and `fetch` throw `unavailable_here` there.
- Keep `canRead` short. One transaction asks it for up to 40 users, and has 1 s of CPU time.

**2. Notify.** `notifyUsers(userIds, request, { key })` and `notifyAdministrators(request, { key })`.

- You can call them in a hook, a job, a route and a transaction. In a transaction, nothing goes out before the commit. They need no `tx`. A test calls them for 1,001 users in one hook.
- They throw at once for a type that you did not give, for a kind of `record` with no record, for an empty title, and for a `path` that is no page of the app. So check a text or a path of a user before you give it.
- The server has no `packageHref`, so write the page of your package as `/a/<package>…` in `path`. That is the address of the page, so the list of notifications opens it.
- A title longer than 200 characters and a body longer than 1,000 are cut. A `path` is not cut: more than 1,000 characters is an error.
- `details` with more than 8 KiB of JSON (UTF-8) are an error, and so is a collection or an id of `record` with more than 200 characters. Put ids in `details`, not contents: a client and server code that lists the rows load them whole.
- A disabled user, a user with no access and a user who switched the type off get nothing, and this is no error.
- The id of a notification has no time in it. Sort by `created_at`.
- No client creates a row. A client writes only `is_read` and `is_dismissed` of its own rows, and can delete them. Each other write is `rule_denied`. See "5. From a client".

**3. Give a `key` when the call can run again for the same event.** A user gets one notification of a type for a key.

| The call is in | Key |
|---|---|
| `before`, `beforeCommit`, a route | Not needed: the job goes away with a transaction that fails |
| A job | Not needed when the job makes the same calls in the same order. Else give one |
| `after` | Needed |

The key names the event, not only the record: `order:<id>:<_version>`. With `order:<id>:shared`, the second share of the same order sends nothing while the first notification is there. When one write can give a user two notifications of one type, such as two new comments, put the event in the key too: `order:<id>:<_version>:comment:<commentId>`.

**4. Withdraw.** Call `withdrawNotifications(record, userIds)` in the transaction that takes the access away, and with no `userIds` when the record is deleted.

- It only puts a job in the transaction, so the write does not fail when the record has thousands of notifications. Each call is one job, and the hook has 100 ms: delete many records in parts of at most 200.
- Until the job ends, the user still sees the row, with its title, in the list of notifications. This is normally less than a second. The link opens a page that the user cannot read. When the server stops before the job, the row goes away after the start.
- For a kind with the access `record`, no new row and no push come after the commit: core asks `canRead` again, and it must say no by then. A push that the device has stays there.
- For a kind `self` or `administrators`, core does not ask about the record. A notification that waits for its delivery at the time of the withdraw still comes. When its title must not show after the delete, use the access `record`.

**5. From a client.** A client asks for a notification of its own user with the function `core.notifySelf`. Test: `packages/core/server/internal/notify/functions.test.ts`.

- Your package gives the kind (point 1) and calls `bindNotifications`. There is nothing else to do on the server.
- The function takes `{ package, type, title, body?, path?, record?, details? }`. The limits are those of point 2. A field `user` is refused: the row is for the user who calls. `record.id` must be the id of a row, and `record.collection` an address such as `widgets/orders`.
- A feature calls `notify.emit` (point 6), and not the function itself.
- The answer `{ queued: true }` does not say that a row comes. The job asks for the access as for each other notification: `canRead` for a kind of `record`, and the role for `administrators`. A type that the user switched off gives no row.
- No push goes out, because the user is in the app. The old app also made only the row.
- Each user has 60 calls in an hour.
- When the delivery fails at each try, the user gets the empty row, and the administrators get no notice.
- An API token needs the scopes `read` and `write`. With `read` only, the call is `insufficient_scope`.
- The refusals are `bad_arguments`, `unknown_notification` (no such type in this package, or no `bindNotifications`), `bad_notification` (over a limit, no record, a wrong path) and `too_many_requests`.

**6. An event of the client.** `notify.emit` tells the user what happened: in a message at the edge of the page, and when the event has the channel `bell`, also in the list of notifications. Example: `tests/fixtures/packages/notestub`, with the spec `tests/e2e/notifications.spec.ts`.

```ts
// manifest.ts
client: { slots: { 'core.notifyEvents': 'client/notify-events' } },
```

```ts
// client/notify-events.ts
import type { PackageNotifyEvents } from '@tinycld/core/client/lib/notify/registry'

declare module '@tinycld/core/client/lib/notify/events' {
    interface NotificationEvents {
        'widgets.copied': { count: number }
        'widgets.import_done': { file: string }
    }
}

export default {
    'widgets.copied': { channels: ['toast'], variant: 'info' },
    'widgets.import_done': { channels: ['toast', 'bell'], variant: 'success', type: 'widgets_import' },
} satisfies PackageNotifyEvents
```

```ts
import { notify } from '@tinycld/core/client/lib/notify'

notify.emit({ event: 'widgets.import_done', title: 'Import done', path: '/a/widgets', data: { file: name } })
```

- The name of an event starts with the name of the package and a dot. Core leaves out a file with another name, with an error in the log.
- `type` is a kind of point 1, and it is necessary with the channel `bell`. Its access is `self` or `administrators`. An event has no record, so the server refuses a kind with the access `record` (`bad_notification`): no row comes, and the log has the error. The user can switch the kind off, and the message shows also then.
- `data` has only plain values, because the row keeps it as `details`.
- `emit` never throws and waits for nothing. A refusal of the server is only in the log (`core.notify`), and with no network no row comes. For something that the user must find later, call `notifyUsers` on the server.
- `mutation.error` is the one event of core: a message with the variant `error`. Most failures need none, because `useMutation` shows them.

**7. The switches of the user.** Settings → Notifications has one switch for each type that a package names. Give each kind with `isMutable: true`:

```ts
// manifest.ts
client: { slots: { 'core.notificationTypes': 'client/notification-types' } },
```

```ts
// client/notification-types.ts
import type { NotificationTypes } from '@tinycld/core/client/lib/notify/notification-types'

const types: NotificationTypes = {
    label: 'Widgets',
    types: [
        { type: 'widgets_import', label: 'Imports that end' },
        { type: 'widgets_failed', label: 'Imports that fail', isForAdministrators: true },
    ],
}
export default types
```

- Give `isForAdministrators` to a kind with the access `administrators`. Then a member does not see a switch that does nothing.
- The switch of `comment_mention` is in the group of core, so no package gives a switch for it. The package gives only the kind on the server: see "Comments".
- Core leaves out a file with a type that does not start with `<package>_`, with an error in the log.

**The push.** It is not certain, and the row is what counts.

- One job sends the pushes of up to 8 users, all at one time, so a user with no answer does not stop the others. It writes the result of each one in its row, in `push_state`. A run sends only the rows with no end, so a run that stops in the middle does not send the others again.
- The server runs at most 2 push jobs of one package at a time (`concurrency` of the job). So with a push service that gives no answer, the other pushes of the same package wait behind the crowd: see "The push of a crowd" in `docs/v1/notify-speed.md`.
- When a device did not get the push, or when there is no answer in 8 s, it is sent again after 10, 20, 40 and 80 s: 5 tries for each user. Before each try, core asks for the access again. A row that the user read or dismissed in the meantime gets no push.
- When another push of the job waits for its turn (the next point), the next try is 30 to 120 s later. The count of tries goes on.
- A new try goes only to the devices that did not get it: the row has their ids in `push_devices`. A device whose token the service calls invalid gets no new try, and a device that the user registered since the first answer gets nothing extra. With no answer at all, core has no ids, and the next try goes to the same devices as the last one.
- It waits up to one hour when the server sends more than `push.sendsPerMinute` allows. After one hour, also after a stop of the server, it does not go out.

**The sound.** Core asks for the default sound of the phone, as the old server did.

**A second push with the same key.** Each try with no answer can have reached the device, so a device can get the push up to five times. All have the id of the row as `tag`, so on iOS and on Android a later one replaces the one that shows. The documents of Apple and Google do not say if the device alerts again. The channel decides about the sound on Android. Core gives no `collapseKey`: FCM keeps only four of those keys for a phone that is off, and then drops messages.

**The state of the push.** Only the server writes `push_state`.

| `push_state` | Meaning | Is it a failure? |
|---|---|---|
| `null` | No push is owed: the user asked for the row in the app, read or dismissed it, lost the access, switched the type off, or is a demo user | No |
| `waiting` | No send has a result yet | No |
| `sent` | At least one device has it. While `push_devices` has ids, core tries those devices again. After the last try, core empties the field | No |
| `no_device` | The user has no device that takes a push. Also when each device that still waited is gone: a device that the user registered since the first try gets nothing | No |
| `refused` | The service refused it for all devices. After the fifth try this is the end | Yes |
| `invalid` | Ferrobase refuses the message, no package gives the type at the time of the push, or the texts of the row are over the limits. Core does not try again. The log says which | Yes |
| `no_answer` | The last try has no result. A device can have the push. It can also be that `canRead` or a read of core failed, and core sent nothing | Yes |
| `expired` | It waited more than one hour | Yes |
| `not_delivered` | The notification itself is lost. The row has no title, no text and no record | Yes |

- A demo user (visitors with no account share it) gets the row and never a push. Where another user would get the push, the state is `null`, and the log has no line (`isDemoUser` of `@tinycld/core/server/demo`).
- After the fifth try, the log has one line with the ids. When only some devices of a user did not get it, the state stays `sent`, and the line is a warning. When the fifth run itself stops in the middle, the state is `no_answer`, and a sixth run writes the line and sends nothing. It comes 160 s later, or at the next start after a stop of the server.
- **Who sees it:** the user has the field in the own row, and an administrator of the server sees it in the database. The list of notifications shows no state, only a fixed text for `not_delivered`, because its title is empty.

**A delivery that is lost.** The delivery has 5 tries too. They fail when `canRead` throws each time, or when the server is too busy. A group of users that fails goes on as two halves, so one user with an error does not stop the others. After the fifth try, the next run does this. When the database refuses it, up to 4 more runs try it, for more than an hour:

- Each user who has no row gets one with `not_delivered`. Core could not ask for the access, so the row says nothing of the record. A disabled user and a user who switched the type off get none.
- The owner and the admins get one notification for all losses of an hour: `core.notification.delivery_failed`. It has the type, the package and the record id of the first loss, and no text. The log has one line for each loss, with the ids of the users.

**A row that is too large.** Core makes none, and no client can. Server code of a package that writes `core/notifications` itself, or an old database, can have one.

- The withdraw, the delete of a user and the delivery read only ids of `core/notifications`. The test of the withdraw deletes a large row together with the row of another user.
- The push reads the texts, and not `details`. With texts of more than 1 MiB, or a name of a type or a record of more than 200 characters, the state is `invalid`.
- The write of the state reads no row back (`record: false`), so large `details` do not stop it.

**A user with large values.** A user can write up to 1 MiB in the own preferences and in the texts of the own avatar. The delivery and the push read none of them:

- **The switches.** A type is off while the user has the row `{ app: 'notifications', name: 'off:<type>' }` in `core/user_preferences`, and on without it. Core asks only which rows are there. `offName` and `SWITCHES_APP` of `shared/internal/lib/notify/switches.ts` give the names. To switch a type on again, delete the row: a `value` of `true` changes nothing. A type has one row for each user, and these rows count in the 200 rows of preferences that a user can have.
- **The people.** Core reads the id and the role of each user, and no other field.
- **Your `canRead` is not in this.** `db.get` in it gives the whole record. When a user can make a record very large, no notification about it goes out.

**What can still go wrong:**

- The database refuses all writes until the last run ends. Then the row, the mark or the notice is not there. The log has `job_failed`, but not when a stop of the server ended the last run.
- A push service gives no answer. Then the push jobs of a crowd wait for their turn, and after one hour a push does not go out. See "The push of a crowd" in `docs/v1/notify-speed.md`.
- A burst of losses over the end of an hour gives two notices, because the hour is that of the clock.
- The run stops after a device has the push and before the state is in the row. The next try sends it again. Core tries that write again until 8 s are over.
- One device of a user gives no answer in 8 s and the others do. Core then has no result for any of them, so all get the second push.
- A call outside a transaction, to more than 5,000 users, stops between two jobs. The later users get nothing. Call it in a transaction, or call it again with the same `key`.

| Old | New |
|---|---|
| `notify.NotifyUser`, `notify.DeliverToUser` | `notifyUsers` |
| A loop over users that calls one of them | One `notifyUsers` with all the users |
| `notify.Administrators` | `notifyAdministrators` |
| `notify.IsMuted` | `isMuted(db, userId, type)`, only for a message that does not go through `notifyUsers`, such as a mail |
| `URL` | `path` |
| `Metadata` | `record` for the subject, `details` for the rest |
| `notifications.events` of the manifest | The slot `core.notifyEvents` |
| `notificationTypes` of the manifest | The slot `core.notificationTypes`. It has no `settings`: put them on a settings screen of the package |
| `url` of `notify.emit` | `path` |
| The channel `os` | `showOsNotification`: see "Notification on the phone" |
| `import.*`, `account.*`, `settings.*` and `files.pick_rejected` of core | An event of the package that emits it, when it needs one |

## Notification on the phone

A push of `notifyUsers` needs no code in your package. For a reminder that the app plans itself, use `@tinycld/core/client/lib/notify/local`. It has the names of the old `@tinycld/core/lib/notifications`. Test: `packages/core/client/internal/lib/notify/device-notifications.test.ts`.

```tsx
import {
    cancelNotification,
    requestNotificationPermission,
    scheduleNotification,
} from '@tinycld/core/client/lib/notify/local'

// In the press on "Remind me"
const isAllowed = await requestNotificationPermission()

// Anywhere
await scheduleNotification({
    title: event.title,
    path: `/a/widgets/${event.id}`,
    triggerAt: event.start,
    identifier: `widgets-${event.id}`,
})
await cancelNotification(`widgets-${event.id}`)
```

- **Call `requestNotificationPermission` only from a press,** beside a text that says what the notifications are for. The system asks one time, and a refusal is final until the user changes it in the settings of the phone. The old `calendar` called it when it mounted: that must go. The other functions never ask, and with no permission they do nothing.
- A notification belongs to the signed-in user on the server of the screen. A sign-out takes the planned ones away, and those that show. A press opens `path` only for that user.
- `path` takes the place of the old `data`. The old `calendar` gave only the id of the event, so a press opened no page.
- Do not cancel the planned ones when your component unmounts: they must come while the app is closed.
- The same `identifier` replaces the notification that is planned. Put the name of your package in it: `cancelAllNotifications` cancels those of all packages. On the web, two open tabs with the same `identifier` show one notification.
- iOS keeps the 64 next notifications of the app. Plan only the next days, and plan again when the app opens.
- Android can show one some minutes late. The web shows one only while the page is open, and Chrome on Android shows none.
- The time is a moment, not a time on the clock: it does not move with the time zone.

**The switch of the user.** The switch in Settings → Notifications works in `notifyUsers` on the server. It does not reach a notification that the app plans on the device, so ask for it before you plan one. When the type is off, also cancel those that you planned.

```ts
import { useNotificationType } from '@tinycld/core/client/lib/notify/use-notification-type'

// `isOn` is true while the switches are not read, so wait for `isReady`
const { isOn, isReady } = useNotificationType('widgets_due')
const mayPlan = isReady && isOn
```

## Comments

A package has its own comment collection. Core has the field, the drawer, the threads and the mentions. Example: `tests/fixtures/packages/notestub`, with the spec `tests/e2e/comments.spec.ts`. The rules of the server have the test `packages/core/server/comments/index.test.ts`, and the mentions `packages/core/server/internal/notify/mentions.test.ts`.

**1. The collection.** It has the fields of `BaseCommentRow`, and those that say the place of the comment. Take `client/NoteComments.tsx` and `schema.ts` of the fixture as the start.

```ts
comments: collection({
    fields: {
        order: relation('orders', { required: true, onDelete: 'cascade' }),
        parent_id: relation('comments', { onDelete: 'cascade' }),
        body: text({ required: true }),
        resolved_at: date(),
        author: relation('users', { onDelete: 'setNull' }),
        author_name: text(),
        created_at: date({ required: true }),
    },
    indexes: [{ fields: ['order', 'id'] }, { fields: ['parent_id'] }],
    // …rules: the readers of the record read, each person who can comment creates and updates, and the author deletes
})
```

- **Make both indexes.** The field of the record and `id`: each drawer reads these comments, and `bindComments` counts them at each new one. `parent_id`: without it, the delete of a record with 5,000 comments reads all comments again for each of them.
- `author` is null for a visitor with no account. `author_name` has the name then. A public page cannot read `users`, so there it is also the name of a member.
- A deleted person stays in `users` with the name, and the comments show it. Never delete the comments, the mentions or the `author` of that person.

**2. The server.** Call `bindComments` for each comment collection. It has the rules that no package may leave out, so do not write them again in a hook of your own:

```ts
import { bindComments } from '@tinycld/core/server/comments'

const notifications = bindNotifications({ jobs, log, newId, push }, 'widgets')

bindComments({ cron, hooks, kv, reject, notifications }, {
    collection: 'widgets/comments',
    target: { collection: 'widgets/orders', field: 'order' },
    type: 'comment_mention',
    pathOf: ({ id, order, parent_id }) => `/a/widgets/${order}?thread=${parent_id ?? id}`,
})
```

`tsc` refuses a collection without the fields of a comment, a wrong field, and a `pathOf` that reads a field that is not there.

| Rule | Code of the refusal |
|---|---|
| The server writes `author`, `author_name` and `created_at` of a new comment of a user. Else a user could write in the name of another person, and that name is in the notification | None: it corrects them |
| After that, a user can change only `body` and `resolved_at` | `not_changeable` |
| Only the author can change `body`. Each person whom the rules let update can resolve and reopen | `not_yours` |
| The text has the limits of `commentProblem`: 4,000 characters and 40 people. A package with its own editor can give `maxCharacters`, at most 10,000. The field of the kit shows the same text before the save | `bad_comment` |
| A reply belongs to the first comment of a thread, of the same record | `bad_thread`, or `thread_gone` when the thread was deleted |
| A record has at most 5,000 comments. A client reads all of them, and Ferrobase refuses a read of more than 10,000 rows: then nobody sees a comment | `too_many_comments` |
| A user can save at most 50 texts in 10 s: new comments and changed ones, in all comment collections of the package. A request with 51 new comments saves none of them. Server code with full authority has no such limit, so a route that writes many comments must have one of its own | `too_many_at_once` |

- Server code with full authority can change each field, for example the place of a comment. It must check the access itself.
- For a visitor, the server code that takes the comment writes it with `author: null` and the `author_name` that the visitor gave.
- Give the kind `comment_mention` with the access `record`. Its `canRead` answers for the target, and not for the comment. The user has one switch for the mentions of all packages.
- `bindComments` calls `notifyMentions`, which stores each mention in `core/comment_mentions`. No client can write it, and a user reads only the rows that name that user. Core has the rule trigger `core:mentioned-in-comment` for it: see "Automation". A person gets one notification for a comment. An edit tells only the persons whom it adds. An edit that removes a mention keeps the notification of that person, with the old text.
- **The delete of a comment takes its mentions and their notifications away,** also for the replies of a deleted thread and for the comments of a deleted record. A job does it a short time after the commit. A push that a device shows already stays there, with the start of the text: nobody can take it back.
- **A daily check finds the other mentions whose comment is gone,** and deletes them with their notifications. `bindComments` makes its schedule. It is for a record that itself goes by a cascade, such as an order with its customer or a file with its folder: no `before` hook runs for it. It is also for a comment that server code moved to another record and somebody deleted after that. Their notifications thus stay for one day at most. When this is too long, call `withdrawMentions({ collection, type, target })` for each such record in the transaction of the delete.
- **No `beforeCommit` hook on a comment collection.** Ferrobase gives such a hook the whole row of each comment that goes with the record. With 5,000 long comments the memory is not enough (`out of memory` in the log, `server_error` for the user), and nobody can delete the record. The same is true for a `beforeCommit` hook that reads nothing.
- **Known limit:** an author can mention many people: 50 comments in 10 s, with 40 people each. All of them are members of one organization, who can also write in each other way.
- **`canRead` of the kind must not walk up folders.** It runs in the hook of the comment, one time for each mentioned person. All hooks of one comment have 100 ms together, and those of one request have 5 s. Above that the save fails. With 30 folders, 50 comments with 40 people each fail after 5 s, and no other write runs in that time. The first package whose `canRead` must walk moves the question from the hook to the job before that.
- Nobody gets a notification for a mention of oneself, of a deleted or disabled person, or of a person who cannot read the target. A comment of a guest or of a visitor mentions nobody.
- An id that is no user shows as plain text with no `@`, in the drawer and in the notification: anybody can write such a token.
- When the record is deleted, call `withdrawNotifications` for it, when it has other notifications too.
- **The record can be of another package,** such as a file for `text` and `calc`. Then `target.collection` is the collection of that peer, and `canRead` of the kind asks there: `can(reader, 'read', 'files/items', item)`. Do not ask the access to the comment. The rules of the comments read the same access through the relation.

**A field of your own that the server writes,** such as `edited_at` of `boards`. Register your hook after `bindComments`:

```ts
bindComments({ cron, hooks, kv, reject, notifications }, { … })

hooks.before('widgets/comments', 'create', ({ record }) => {
    record.edited_at = null
})
hooks.before('widgets/comments', 'update', ({ record, old }) => {
    if (record.body !== old.body) record.edited_at = Date.now()
})
```

Hooks run in the order of their registration. `bindComments` refuses each changed field that is not `body` or `resolved_at`. Before it, your hook would make each edit fail with `not_changeable`. After it, a client that sends `edited_at` is still refused, so the client does not send it: it reads the value of the server.

**Mentions in another text,** such as the description of a card. There is no comment, so the record is both the comment and the target. When several persons write the text together, the server saves it later, and nobody is its author. This is so for `boards`:

```ts
const collection = 'widgets/orders'
const type = 'comment_mention'

const tellMentioned = (db: Tx, { id, description }: Rec<'widgets/orders'>, oldBody: string | null) =>
    notifications.notifyMentions(db, {
        type,
        comment: { collection, id, body: description ?? '', author: null, authorName: null },
        target: { collection, id },
        path: `/a/widgets/${id}`,
        isOfServer: true,
        oldBody,
    })

hooks.before(collection, 'create', async ({ record, authority, db }) => {
    if (authority === 'full') await tellMentioned(db, record, null)
})
hooks.before(collection, 'update', async ({ record, old, authority, db }) => {
    if (authority !== 'full' || record.description === old.description) return
    await tellMentioned(db, record, old.description)
})
hooks.before(collection, 'delete', ({ record: { id } }) =>
    notifications.withdrawMentions({ collection, type, target: { collection, id } })
)
// For an order that goes with its customer
checkMentionsDaily({ cron }, { collection, type })
```

- With `isOfServer: true` the title is "You were mentioned", with no name. With more than 40 people, the first 40 of the text are mentioned, and the save does not fail. The log has a warning when the save adds a person after the first 40; without `oldBody`, it has one at each save. **Never set it for the write of a user:** test `authority === 'full'`. Else a guest could mention people.
- **Known limit:** `authority === 'full'` is no full guard. A hook or a route that writes with full authority for a user passes it too. So a guest who edits a shared text can mention a person. `canRead` of the kind still decides who gets the notification.
- With no author and without `isOfServer`, nobody is mentioned.
- When a user writes the text directly, give `author: user.id` and no `isOfServer`. Refuse a text for which `parseMentions(description).length > MAX_MENTIONS`, with the message `tooManyMentions`: `notifyMentions` itself only throws. All three are in `shared/lib/comments`.
- The server knows no author, so a person can get a notification for a mention of oneself. Leave the user out of the people that your editor offers.
- The `create` hook is for a record that server code makes with a text, such as an import or a copy. Without it, the people in that text get nothing until the next edit.
- A person gets one notification for each text, so a later edit does not tell them again.
- **Only the first 100,000 characters of a text are read for mentions,** also by `parseMentions`. A person who is named after them gets nothing. The save does not fail, and the log has one warning when the text becomes that long. This is no limit of the text: set one of your own.
- `checkMentionsDaily` is in `@tinycld/core/server/comments`.

**3. The client.**

| Part | Import |
|---|---|
| `buildThreads`, `groupCommentsByKey`, `hasUnresolvedThreads`, `parseMentions`, `commentProblem`, `BaseCommentRow` | `@tinycld/core/shared/lib/comments` |
| `useBaseCommentMutations` | `@tinycld/core/client/lib/use-comment-mutations` |
| `CommentComposer`, `CommentDrawer`, `CommentText`, `CommentMarkdown` | `@tinycld/core/client/ui/comments` |
| `queryFailure`, for the failure of the read | `@tinycld/core/client/lib/query-failure` |
| `useCommentsDrawerStore` | `@tinycld/core/client/lib/stores/comments-drawer-store` |
| `useMentionCandidates`, for a field of your own | `@tinycld/core/client/lib/use-mention-candidates` |

- Give `mutateAsync` to `onSubmit`, `onReply` and `onEdit`. The text goes away only after the save, and `useMutation` tells the user of a failure.
- Pass the `record` of a written comment on to `add` and `reply`. With it, a second try after a lost answer makes no second comment.
- `draftKey` names the text of a new comment, such as `new:<order>`. The text stays until it is sent or canceled, also when the field goes away. It is not on the device: a reload of the page drops it.
- The page of `path` reads the thread from the address, calls `open` of the drawer store, and takes it out of the address with `openPage(…, { action: 'replace' })`. Else the same notification does nothing the second time.
- A body is plain text with a token for each mention. Outside of the drawer, show it with `<CommentText body={…} />`, also on a public page. Never show the token.
- **Comments in Markdown,** as in `boards`. The drawer and the composer are for plain text only. Make a list of your own from `buildThreads` and `useBaseCommentMutations`, as the old activity list of `boards` was. Show a body with `<CommentMarkdown body={…} />`: it has the props of `MarkdownRenderer`, writes the name of now for each mention, and works on a public page too. In code, a name with a Markdown mark shows its backslash (`Ann\_B`): the editor makes no mention there, so only a token that somebody typed by hand can do it. Edit it with `LazyEditor` and a trigger with `insertsMentionNode: true`, whose `allItems` are the people of your record: see "Text editor". The editor writes the same token. The limit counts the Markdown marks too. **`boards` gives `maxCharacters: 10_000` to `bindComments`,** its old limit, so no comment of today is too long. Its editor then asks `commentProblem(body, 10_000)` before the save.
- Give the drawer `isError` and `onRetry` from `queryFailure`. Without them, a read that failed looks like a document with no comments.
- Give the drawer a `key` and `documentId` with the id of the document. With `documentId` it keeps a reply or an edit that is not sent, also when no field can show it: the thread or the comment was deleted, or `isReadOnly` is on.
- **The query of the comments has no limit.** The marks in the document need all of its comments. The drawer draws only the rows on the screen, and the spec shows it with 500 comments.

**What is different from the old app:**

| Old | New |
|---|---|
| The client inserts `comment_mentions` (`mentions` of `useBaseCommentMutations`) | The server does, in `bindComments` |
| `drive_item`, `parent_comment`, `''` for no value | The fields of your place, `parent_id`, `null` |
| `buildInsert` with `insertRow` | `insertRow` gets the whole row, with the fields of `place` |
| `resolve.mutate({ id })` | `resolve.mutate(id)`, and the same for `reopen` and `remove` |
| `isPending`, `error`, `isReplyPending`, `replyError` | Gone: each field knows its own save |
| `useMentionSuggestions` of the composer and the drawer | Gone: the field searches itself, and on a public page it does not |
| `onReply(group, threadId, body)` | `onReply(group, threadId, { body, record })` |
| `useMentionNames` | Gone: each mention reads its own name |

## Labels

A label assignment names its record with two texts, `collection` and `record_id`, so the database has no cascade for it. **A package binds each collection whose records can have labels,** in its server entry:

```ts
import { bindLabels } from '@tinycld/core/server/labels'

bindLabels({ cron, hooks, jobs }, 'widgets/parts')
```

With no binding, the assignments of a deleted record stay for ever, and a count of a label has them.

- The delete of a record puts a job in its transaction, and the job deletes the assignments, those of each user. This is so too for a record that goes with its parent. The number of the assignments cannot make the delete fail.
- **Until the job ran, a count of a label still has them.** The job runs after the commit, and it can wait behind other jobs.
- A record that only goes to a trash (an update) keeps its labels, so a restore has them.
- A daily check deletes the assignments that no delete saw: one that arrived after the delete of its record (a device that was offline), one of a record that went with a deleted user, and one of a record that never was there. Until the check, a count has them.
- The binding is a `beforeCommit` hook of the collection. Call it after each hook whose work deletes records of this collection, and see **Order** and "A collection that other packages write" in "Go hook to TS hook".
- The hook shares the 100 ms of the `beforeCommit` hooks of the collection. It adds little: one write of 10,000 records passed with it (83 ms; 58 ms with no hook). With the audit log on the collection, the log sets the limit: 1,000 records took 95 to 100 ms with the hook and 93 to 96 ms without it (5 of 5 passed on an idle Mac, and fewer pass on a busy one). So keep the rule of 200 records in one write (see "A write of many records").
- A `beforeCommit` hook gets each deleted row in full. For a collection with large texts, many of them fill the memory of the hook, and then the delete fails (see "Comments"). Delete such records in small parts.

## The text and the compare of HTML on the server

Core has these two only for server code. Import them only in the package that calls them: the HTML parser takes memory of each call that loads it.

| Old (Go) | New |
|---|---|
| `html.PlainText(s)` of `tinycld.org/core/html` | `await plainText(s)` of `@tinycld/core/server/text/html` |
| `htmldiff.Diff(from, to)` of `tinycld.org/core/htmldiff` | `await diffHtml(from, to)` of `@tinycld/core/server/text/htmldiff` |
| An `error` as the second value | Both throw `HtmlLimitError` for a text that is too large. Catch it by `code`: `html_too_large`, `html_too_many_nodes`, `html_too_deep` |

- **Both are `async`.** A call has one second of JavaScript with no wait, so they end their turn at short intervals with a timer, and other calls go on meanwhile. Wait for one before you start the next in the same call, with no `Promise.all`: the memory of two adds up.
- **`diffHtml`:** call it in a route, an rpc function or a job. Do not call it in a hook that runs in the write, a transaction or a seed: timers do not work there, and only a large text shows the fault.
- **`plainText`** sets no timer for a text of at most `MAX_HTML_LENGTH_IN_HOOK` (8,000 characters), so such a text also works in a hook. Read a longer one in a job.
- **The limits** of one text: `MAX_HTML_LENGTH` (98,304 characters), `MAX_NODES` (3,000 elements and comments) and `MAX_DEPTH` (100). Go had no limit on a text. A text over two limits gets the code of the one that the parser meets first: a deeply nested text is `html_too_deep`.
- **Do not give pictures as `data:` addresses.** The old code did, and one picture of about 72 KB is over the limit, so the compare is refused. Give each picture as an address or as a short mark, such as `<img src="asset:1">`, and put the pictures in after the compare. A mark must be the same in both texts for the same picture, and another one for another picture.
- **At `HtmlLimitError`,** do not let the call fail with status 500. A compare route answers with a `reject` that says that the document is too large to compare, or shows the new version with no marks and says so. A search index leaves the text of that record out.
- **`diffHtml` is not a sanitizer,** as in Go. Show its result only in `HtmlSurface`.

The result is not always that of Go:

- **Dropped from the output:** comments, `script`, `style`, `template`, `noscript`, `iframe`, `xmp`, `noembed`, `noframes`, `plaintext`, `svg` and `math`. So a change in an `svg` or a formula has no mark.
- **Limits:** those above. One compare also has one budget of 1,500,000 table cells: blocks by blocks (the equal start is free), then words by words. Over it for the blocks, the document shows with the note and no marks. For 1,000 new blocks on each side that is so from about 1,225. When the words use the rest, a changed block shows as removed and added. Go had a limit of 4,000,000 for each table.
- **The note** of a too large compare is before the `article`, not in it, and list items keep their list.
- **Lists:** an item that is now in another kind of list, or in one with another `start`, has `data-changed="format"`. The part of an `ol` after a removed block keeps its numbers, also with `reversed` and `<li value>`. A `reversed` list gets a `start` in the output. A removed item of an `ol` takes a number, so the items after it show a higher one (a lower one with `reversed`).
- **A long output:** the output has at most 524,288 characters (a list that removed blocks split has its start tag again in each part). Over it, the document shows with the note and no marks. When that is over it too, because the output escapes characters, `diffHtml` throws `html_too_large`.
- **Attributes:** a formatting element that stays open is made again in each block, with its attributes. The attributes of all elements together count to `MAX_HTML_LENGTH`, so such a text can be `html_too_large` also when it is short.
- **Text:** a word that is half bold is one word, a text with no element gets its mark, an empty block shows no markup as text, `pre` has no word marks, a no-break space is a part of its word, and `data-diff` and `data-changed` of a document are removed. An `ins` or `del` element of a document stays, and looks like a word mark.
- **`plainText`:** a block that begins after a text is a new word, `wbr` does not end one, and `iframe`, `noembed` and `noframes` give no text.

## A PDF of more than one page

Valid from the pin `661dfb358`. Before it, a PDF of an HTML was one page. This is for an invoice, a statement or a letter that the server makes.

| Old (Go) | New |
|---|---|
| `pdfrender` of `tinycld.org/core` | `convert.file(html, { from: 'html', to: 'pdf' })` of `ferrobase:server`. `html` is the document as bytes: `new TextEncoder().encode(text)` |

```ts
const STYLE = `
@page {
    size: 612px 792px;
    margin: 36px;
    @bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: sans-serif; font-size: 7px; }
}
body { margin: 0; font-family: sans-serif; font-size: 9px; line-height: 1.25; }
.logo { max-width: 180px; max-height: 48px; }
table { width: 100%; border-collapse: separate; border-spacing: 0; }
thead { display: table-header-group; }
tr, .totals { break-inside: avoid; }
th { border-bottom: 1px solid #0d9488; text-align: left; }
`
```

- **Write each length in `px`, and read it as a point.** The converter writes a CSS pixel as a point ([omnidoc issue 218](https://github.com/nathanstitt/omnidoc/issues/218)). With `pt`, or with `size: letter`, a page is 816 x 1056 pt, which is 4/3 too large. 612 x 792 is US Letter, 595 x 842 is A4, and with the two numbers in the other order the page is on its side. When the converter is corrected, these pages are too small: change `px` to `pt`. A test of the page size, such as that of `packages/core/server/internal/reports/export/size.test.ts`, tells you.
- **Give `@page` a margin.** The default one is 0, and the texts of the margin boxes (`@bottom-left`, `@top-center`) have their place in it.
- **The head of a table is on each page** when the rows are in `tbody` and the head is in `thead`. Use separate borders: with `border-collapse: collapse`, the line under the head is on the first page only.
- **`break-inside: avoid`** keeps a row, or the table with the totals, on one page. `page-break-before: always` starts a new page. "Keep this row with the next one" (`break-after: avoid`) has no effect, so do not make a design that needs it.
- **Put the logo in as a `data:` address** of a PNG, a JPEG or a WebP. The converter opens no other address.
- **Escape each text** that a person wrote (`&`, `<`, `>`, `"` and `'`): it goes into HTML.
- **Text in each script works.** A PDF has a part of each font that it uses: 0.2 MB for Latin letters, 2 MB for Korean, and 6 MB for Japanese or Chinese. The bytes count in the memory of the call, and a PDF of about 8 MB ends it (G140). `convert.file` with `store` puts the file in the storage, and then its bytes do not count.
- **Bound a long document.** The converter has 1,024 MiB of address space on Linux and no limit on a Mac, so a test on a Mac does not show the end of it. It needs about 12 KiB for each cell of a table, and up to 300 bytes for each byte of a long text. A report of core has at most 50,000 cells. Above the memory, the call throws `convert_failed`.
- **Do it in a route, a job or an `after` hook,** and not in a transaction: the server makes two files at one time, and a third call waits. An invoice of three pages takes about 40 ms.
- **With each converter busy, a call throws `server_busy`.** It waits at most `convert.waitMs` (10,000 ms by default), and never longer than the rest of the time of the call less 1 s. So nobody who runs a server sets `--convert-wait-ms` for this. A route then answers 503. In a job, catch `server_busy`: an error that the job does not catch counts as a failed attempt.

The report of core is a complete example, with its style and its tests: `packages/core/server/internal/reports/export/pdf.ts`.

## Computed field

A column that only server code writes, such as a total. It needs a field write rule that no user passes, and no guard hook. Test: `packages/core/server/field-rule.test.ts`.

`packages/widgets/schema.ts`:

```ts
import { and, collection, defineSchema, int, or, relation, text } from '@ferrobase/client/schema'

const signedIn = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }

export default defineSchema({
    orders: collection({
        fields: { title: text({ required: true }), total: int({ required: true, default: 0 }) },
        // `or()` of nothing is false, so no user passes it
        fieldRules: { total: { write: () => or() } },
        rules: signedIn,
    }),
    order_lines: collection({
        fields: {
            parent: relation('orders', { required: true, onDelete: 'cascade' }),
            amount: int({ required: true, default: 0 }),
        },
        rules: signedIn,
    }),
})
```

The hook that fills it, in `packages/widgets/server/index.ts`:

```ts
import { eq } from '@ferrobase/client/filter'
import { hooks } from 'ferrobase:server'
import { fields } from './ferrobase-fields.ts'

const line = fields['widgets/order_lines']

hooks.beforeCommit('widgets/order_lines', async ({ changes, db }) => {
    // A line that moves changes the total of two orders
    const parents = new Set<string>()
    for (const { record, old } of changes) {
        if (record !== null) parents.add(record.parent)
        if (old !== null) parents.add(old.parent)
    }
    for (const parent of parents) {
        // The lines of a deleted order go with it
        if ((await db.get('widgets/orders', parent)) === null) continue
        const [lines] = await db.aggregate('widgets/order_lines', {
            where: eq(line.parent, parent),
            measures: [{ fn: 'sum', field: 'amount', as: 'total' }],
        })
        // The sum of no rows is null
        await db.update('widgets/orders', parent, { total: Number(lines?.values.total ?? 0) })
    }
})
```

- Sum with `db.aggregate`, in the database. A `db.find` with no `limit` loads each line, fails above 10,000 rows (`too_many_rows`), and counts in the 100 ms of the hook.
- Register this hook before a `beforeCommit` hook of `widgets/orders`, such as `auditCollection`: see **Order** in "Go hook to TS hook".
- A value from the columns of the same record needs no second collection: a `before` hook sets `record.<column>`, for `create` and for `update`.

**Who can write the column:**

| Write | Changes the column |
|---|---|
| Of a client, of `db.as(user)`, or through `ctx.db` of a function or a route | No: `rule_denied` |
| Through `ctx.admin.db` | Yes |
| A change of `record` in a `before` hook, also in the write of a client | Yes |
| Through the `db` of a `before` or `beforeCommit` hook, also in the write of a user | Yes |
| Through the `db` of a job or an `after` hook | Yes |

**What the client gets:**

- The column is in each row that the user reads. Leave it out of an insert: a field with a default, or one that can be null, can be left out.
- The rule refuses a change of the value only. A write that sends the present value passes, and so does a create that sends the default. But a client that sends back an old value after the server changed it gets `rule_denied`. So send only the fields that the user changed, never the computed column.

**A form host MUST have this rule** for each computed built-in column over rows, and for each computed column that reads one (a balance from the total): the hooks of `bindFormHost` do not protect or compute such a column. With no rule, each client can set the total, and nothing tells you. Core cannot see the rule until G84 closes, so write a test for each such column: a client write with a value that is not the default gets `rule_denied`. They do keep a computed key of the JSON column, which a field rule cannot name. Such a key has the same table as above: a write with the rights of a user does not change it, and one with full authority does. The refusal has no error: the write passes and the key keeps its value.

## Edit form of a form host

`useFormEdit` holds the form over a live record. It merges the changes of other people: rows by their id and by cell, any other value as one value. The user keeps each own change, and a message under the field names the other value. Test: `packages/core/client/ui/forms/use-form-edit-live.test.ts`.

`tables` holds the rows from your live query with their stored positions, through `storedRowsOf(lines, lineMapper)`. Leave a table out until its rows have loaded. The argument before it holds the same for each checklist with `storage: 'rows'`: its mapper gives `text` and `done`.

The host of the example has the column `title` and the table `lines`, with the number column `qty`.

`packages/widgets/schema.ts`:

```ts
import { and, collection, defineSchema, int, json, relation, text } from '@ferrobase/client/schema'

const signedIn = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }

export default defineSchema({
    orders: collection({
        fields: {
            title: text({ required: true }),
            // A relation with `restrict`, so a form that an order uses cannot be deleted
            form: relation('core/forms', { onDelete: 'restrict' }),
            fields: json(),
        },
        rules: signedIn,
    }),
    order_lines: collection({
        fields: {
            parent: relation('orders', { required: true, onDelete: 'cascade' }),
            qty: int({ required: true, default: 0 }),
            position: int({ required: true, default: 0 }),
        },
        rules: signedIn,
    }),
})
```

`packages/widgets/client/use-order-edit.ts`:

```ts
import type { FerrobaseRow } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { useAuth } from '@tinycld/core/client/lib/auth'
import type { FormHost } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { type PatchResult, useAutoPatch, useFormEdit } from '@tinycld/core/client/ui/forms'
import { toDateString } from '@tinycld/core/shared/lib/dates'
import {
    type StoredRows,
    storedRowsOf,
    type TableRowMapper,
    updatedFieldsOf,
} from '@tinycld/core/shared/lib/forms/table-rows'
import schema from '../schema'

type Order = FerrobaseRow<typeof schema.orders>
type Line = FerrobaseRow<typeof schema.order_lines>
type LineFields = Pick<Line, 'qty' | 'position'>

const lineMapper: TableRowMapper<Line, LineFields> = {
    toRow: line => ({ qty: line.qty }),
    positionOf: line => line.position,
    toRecord: (row, position) => ({ qty: Number(row.qty ?? 0), position }),
}

/** The id is that of the record of the patch: the form can have another record when the write starts. */
type OrderPatch = Omit<PatchResult, 'written'> & { id: string }

/** `lines` is `undefined` until its live query has loaded. */
function useOrderForm(host: FormHost, order: Order, lines: Line[] | undefined) {
    const { user } = useAuth()
    const orders = usePackage('widgets').collection(schema.orders)
    const orderLines = usePackage('widgets').collection(schema.order_lines)
    const tables: Record<string, StoredRows> = lines
        ? { lines: storedRowsOf(lines, lineMapper) }
        : {}
    const context = { today: toDateString(new Date()), userId: user.id }
    const edit = useFormEdit(host, order, context, {}, tables)

    const write = ({ id, columns, fields, tableWrites }: OrderPatch) =>
        atomic(() => {
            const custom = Object.keys(fields).length > 0 ? { fields } : {}
            const changes = { ...columns, ...custom }
            if (Object.keys(changes).length > 0)
                orders.update(id, draft => {
                    Object.assign(draft, changes)
                })
            const plan = tableWrites.lines
            if (!plan) return
            for (const { row, position } of plan.insert)
                orderLines.insert({ id: row.id, parent: id, ...lineMapper.toRecord(row, position) })
            for (const update of plan.update)
                orderLines.update(update.id, draft => {
                    Object.assign(draft, updatedFieldsOf(lineMapper, update))
                })
            for (const lineId of plan.remove) orderLines.delete(lineId)
        })
    return { edit, write }
}

/** A screen with a Save button. */
export function useOrderEdit(host: FormHost, order: Order, lines: Line[] | undefined) {
    const { edit, write } = useOrderForm(host, order, lines)
    const save = useMutation({
        mutationFn: (result: PatchResult & { id: string }) => write(result),
        onSuccess: (_saved, result) => edit.markSaved(result.written),
        onError: edit.onError,
    })
    const onSave = async () => {
        const result = await edit.patch()
        if (result) save.mutate({ ...result, id: order.id })
    }
    return { edit, onSave, isSaving: save.isPending || edit.isReading }
}

/** A screen with no Save button: each change saves itself. */
export function useOrderAutoSave(host: FormHost, order: Order, lines: Line[] | undefined) {
    const { edit, write } = useOrderForm(host, order, lines)
    // No `onError`: then a refusal is a message, also when the user left the record
    const save = useMutation({ mutationFn: write })
    useAutoPatch(edit, async split => {
        await save.mutateAsync({ ...split, id: order.id })
    })
    return edit
}
```

- **The id goes in the variables, not in `write`.** `useMutation` takes the `mutationFn` of the last render. When the user goes to another order while a save waits, a `write` that reads `order.id` puts the changes of the first order in the second one.

- **Tell the form how each save ended:** `markSaved(result.written)`, or `edit.onError`. Code that catches the error itself calls `edit.markFailed(result.written, error)`. `useAutoPatch` does this for you. The answer is necessary. With no answer, the form waits five minutes. In that time, the next save sends the changed cells again, but it does not insert a new row again. So when the save was refused and nobody told the form, the user loses that new row if they leave the form before the five minutes are over. A refusal after the five minutes still counts: the edits come back.
- **After a lost answer (`unknown_outcome`),** the next `patch()` first asks the server for the rows of that save. When another person changed the same thing since, `patch()` gives null, the field shows the note, and a text asks the user to look and save again. An auto save shows only the note, and goes on with the next change. When the user left the record, such a change is not sent, and a message says so. Write the rows of one save in one `atomic`: of two parallel writes with no answer, the form knows only the rows of the first.
- **A field that a rule hides:** its value is not sent when it is wrong. It is a change of the user only while it differs from the record, also after a lost answer.
- Give back the same `written` object. It names the save and its record. The form ignores an object that it does not know, a copy also.
- The variables of the mutation are the result of `patch()`, with the id of its record. `edit.onError` gets them from TanStack Query, and finds the save by them. Without them, it takes each open save of the record as refused.
- **Another record in the same form:** the form drops the edits that nobody sent. `useAutoPatch` sends a change that waits to the `save` of its own record. A screen with a Save button asks the user first. An answer for the record before changes nothing in the new one, and its error is a message.
- **A wrong field does not stop `useAutoPatch`:** it saves the other fields. A field that a rule makes wrong together with another one is not sent either. When the user leaves the record with a wrong field, a message names it. A closed tab or a reload asks first while a change is not saved, and the app sends at once when it goes to the background.
- **`useAutoPatch(edit, save)`** runs one save at a time for a record, also when the user leaves the record and comes back, or closes the screen and opens it again. The form then starts with the changes that still wait. So `save` must always end.
- **A refused save after the user left the record:** no form is there to show it, and the edits are gone. So `save` itself tells the user. Call the `mutateAsync` of a `useMutation` with no `onError`, as in `useOrderAutoSave`: that shows a message.
- **`save` must `await` the `mutateAsync`.** Without the `await` (or with `mutate`), the form takes the save as done before the server answered. Then a refused change is no longer an edit, so the form does not send it again, and two saves of one record can run at the same time. `save` gives nothing back, so `useAutoPatch(edit, save.mutateAsync)` does not compile.
- **Two presses at one time:** the second `patch()` waits for the first, and does not insert a new row again. A changed cell is in both. So disable the button while the save runs.
- **A `set_value` rule acts only after an act of the user in this form.** For a change of another client, that client or the server sets the value.
- Write an update with `updatedFieldsOf`, never with `toRecord` of the whole row: that sets back what another person wrote in the other cells.
- A checklist with `storage: 'rows'` also has its plan in `tableWrites`. Write that plan, and not the items in `rows`: these have the items of other people too, and a compare with your live rows can insert a saved item again.
- **Positions:** a plan numbers the rows 0, 1, 2. Two people who save at the same moment can leave a gap, or one position two times. The next save of the table puts that right, because it compares with the stored positions of `storedRowsOf`. The rows are in the order of their positions and then of their ids, so each client shows the same order. A screen that only reads uses `tableRowsOf`.
- The JSON column is written whole, with the values that the client last got. So the older copy wins: a save sets back a custom field that another person saved since then, also after a time with no connection. No message shows. G179 corrects it.
- **The limits of a form:** a definition has at most 32 KB (`DEFINITION_MAX_BYTES`) and 2,000 entries (`MAX_ENTRIES`): its pages, fields, columns, options, rules, conditions, actions, values and parts of formulas together. The server refuses a larger one, also from a seed. See `docs/v1/forms-speed.md`.

## Package access

An owner or an admin sets the level of a user in a package: `full`, `readonly` or `none`. An owner and an admin always have `full`. A member has `full`, and a row of `core/org_pkg_access` can lower it. A guest with no row can use only what people shared with them (see "A guest with no row" below), and a row gives a guest a level as for a member. Tests: `packages/core/server/org-pkgaccess.test.ts`, `packages/core/server/guest-default.test.ts`.

**Which package needs it:** each one with collections that a user writes. The old server found the collections by the prefix of their names. Now the package names them:

```ts
import { hooks, reject } from 'ferrobase:server'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'

guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/orders', 'widgets/order_lines'])
```

- **Each collection of the schema is in a call, or is an exception with a reason.** `pnpm run check` runs the guards of the built server code and fails for a collection that a user with read-only access can write in (`scripts/package-guards.mjs`). Export the exceptions from the server entry, beside the call. Call `guardPackageWrites` before the server code reads `config` while it loads: a guard that can depend on a setting does not count. If a file that the entry imports reads `config`, put the call in a file of its own and import that one first. Only a collection in which no user writes is an exception:

  ```ts
  export const unguardedCollections = { 'widgets/sync_logs': 'The rules refuse each user. Only a job writes it.' }
  ```

- `guardPackageWrites` refuses a create, an update and a delete with `package_read_only` or `package_no_access`. It stops no read: see "The reads" below.
- It is a `guard`. So it runs for a write of a client, through `ctx.db` and through `db.as(user)`. It does not run for a write with full authority, nor for a row that goes with its parent.
- The address of each collection starts with the name of the package. If not, the server does not start.
- Protocol servers, routes, functions and jobs that write for a user with full authority call `requirePackageWrite` first. It throws the same refusal as the guard:

  ```ts
  import { requirePackageWrite } from '@tinycld/core/server/pkgaccess'

  await requirePackageWrite({ db: ctx.admin.db, reject }, ctx.user, 'widgets')
  ```

- `packageAccessOf(ctx.admin.db, ctx.user, 'widgets')` gives the level itself. It is `none` for a user who is disabled or deleted, and for a role that is not known.
- Both need only the `id` of the user, and read the role from `users`. So the role that you give to `db.as` does not change the level.
- With `ctx.db`, they find only the level of the caller. For another user the level is `none`, unless the caller is an owner or an admin.
- **Large writes.** The guard reads two rows for each record. On a very busy development machine, a client write of 1,000 records took about 1 s. All guards of one write of a client can take 5 s. `tx.as(user)` in a `db.transaction` runs the guards in the transaction, which has 1 s of CPU time and 3 s of clock: there, 200 records took 0.2 to 0.3 s and 500 took 0.4 to 0.8 s. 1,000 took about 0.7 s in one run, and failed with `hook_timeout` in another. So write at most 200 records in one transaction, as for a collection with a log.

| Old | New |
|---|---|
| Nothing: the server checked each collection with the prefix of the package | `guardPackageWrites` with each collection |
| `pkgaccess.LevelFor` | `packageAccessOf` |
| `pkgaccess.WriteError` | `requirePackageWrite` |
| `pkgaccess.CanWrite` | `packageAccessOf`, and compare with `full` |

### A guest with no row: the share is the grant

A guest for whom no admin set a level can use what a member shared with them, with the right of that share. They see nothing else and make nothing of their own. This is for a package with shares that have roles. A package with no shares does nothing: it stays closed to such a guest.

A package with shares gives a **share function** for each write that a share can permit:

```ts
const isEditor = async (board: unknown, { user, db }) => { /* a share of the board for this user, with a role that writes */ }

guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/boards', 'widgets/cards'], {
    ofShares: {
        'widgets/boards': { update: (board, context) => isEditor(board.id, context) },
        'widgets/cards': {
            create: (card, context) => isEditor(card.board, context),
            update: (card, context) => isEditor(card.board, context),
            delete: (card, context) => isEditor(card.board, context),
        },
    },
})
```

- A write with no function is refused. Only `true` passes, and an error refuses. The rules of the collection run as before.
- The function runs for the row before the write and for the row after it. So a guest cannot move a row into a share or out of one.
- It gets the row and `{ user, db }`. `db` reads with the rights of the user. It runs only for a guest with no row.
- The row of a create has only the fields that the user sent. A read of a field that the row does not have throws, and the write is refused. For a field that can be absent, ask `'field' in row` first, and refuse when it is not there. A `null` is a value: never put one in a query as the id of a share. Do not copy the row: a read of a copy does not throw.
- It reads the data from before the write. So in one batch, a guest cannot make a container and then a row in it. A share that ends while a write is on its way can still let that write pass, as a change of the level can.
- The manifest gives `'core.guestShares'` a module with `export default true satisfies GuestShares` (`@tinycld/core/client/lib/members/guest-shares`). The app then opens the package for such a guest. With nothing shared, the package shows its empty state.
- `pnpm run check` fails for a package with one half, and for a function that gives `true` over an empty database.
- Code with full authority names the share itself: `requirePackageWrite({ db: ctx.admin.db, reject }, ctx.user, 'widgets', () => isEditor(board, { user: ctx.user, db: ctx.db }))`. Without the last argument, a guest with no row is refused.
- `packageAccessOf` and `usePkgAccess` still give `none` for such a guest, so code that does not ask stays closed. `packageGrantOf` and `usePkgGrant` give `shared`.

**The checklist of a lane with shares:**

- `ofShares` names each write that needs a share with a role that writes. No function has an arm that is true for everybody, or for the owner of a row alone when a guest can make such a row.
- Never name the create of a thing of its own (a top container), a share, a link, a row of another person or a role. A guest can change or delete only its OWN member row or setting of a shared thing (its color, "leave"): the function proves that the row is of the guest, that the thing is shared with the guest, and that the change touches no role.
- Server tests with a guest with no row, for each collection and operation: no share is refused, a viewer is refused, an editor passes, and a move to a place that is not shared is refused.
- The same tests for each path with its own code: routes, jobs, DAV, WebDAV, file replacement, snapshots, restores, new documents, and system writes of a Rust peer.
- A rule that refuses each guest (`notGuest`) must take the share in place of the role.
- The screens use `usePkgGrant`: with `shared`, there is no "New …" control, and each write control follows the role of the share. This is also true for what the package gives to core, such as slot entries: an open package gives them to such a guest. A slot entry asks `usePkgGrant` of its own package. Core hides the settings screens of the package from such a guest, also the `account-…` ones.

**Owner rules, for each package:**

- A guest never gets a managing role of a shared thing: no admin of a book, no Manager of a calendar.
- A guest makes no shares and no links.
- A new item that a guest makes in a shared container belongs to the owner of the top container of that share, and its storage counts for that owner.

### The reads

A user with a row of the level `none` must read nothing of the package: by sync, by DAV, and through `ctx.db` and `db.as(user)`. All of these use the read rules. So each read rule of the package has the term `mayReadPackage`. Test: `packages/core/server/package-level.test.ts`.

1. Copy `packages/core/schema/package-level.ts` to `schema/package-level.ts` of the package, byte for byte. A schema can import no file of another package (G211). `pnpm run check` fails for a copy that is not the same.
2. Add the term to each read rule, with `and`. The argument is the name in the manifest:

   ```ts
   import { mayReadPackage } from './schema/package-level'

   read: row => and(eq(row.owner, user.id), mayReadPackage('widgets')),
   ```

What each person gets:

| Person | Writes (`guardPackageWrites`) | Reads (rule with `mayReadPackage`) |
|---|---|---|
| Owner or admin, with or with no row | yes | as the rule says |
| Member with no row | yes | as the rule says |
| Guest with no row | only what a share function permits | as the rule says: a record shared with them stays readable |
| Guest with the row `full` | yes | as the rule says |
| Member or guest with the row `readonly` | no | as the rule says |
| Member or guest with the row `none` | no | nothing |

- So a guest with no row differs: they read what a rule gives them, as before this term, and they write only what a share function permits. The screen "Access to apps" shows this as **Default**. A row **None** hides the records from them.
- The term only takes away. It is true for a user who is not signed in, so it is no rule by itself. Use it with `and`.
- It reads the rows of the name that you give, and asks no list of the installed packages. A wrong name refuses nobody, so take care that it is the name in the manifest.
- A read of your collections by another package (a peer, through `db.as(user)`) runs your rules: a user with the level `none` in your package sees nothing there too, also with `full` in that package.
- The term looks only at the row `none`. It does not see that a user is disabled or deleted. A client of such a user has no session, but server code that reads with `db.as` for a stored id must ask `packageAccessOf` first.
- **A signed file URL stays valid.** Ferrobase reads no rule for it. A user who got a URL before the change can fetch that file until the URL ends (60 minutes by default).
- **It counts 1 against the 8 `exists` of a rule.** In a rule that has no room, Ferrobase refuses the build.
- A change of the level reaches an open live query: the rows go, and come back.
- Code with full authority (`ctx.admin.db`, `db` of a hook or a job) runs no rule. Before it gives data to a user, it asks `packageAccessOf`. A `canRead` of a notification kind does not: see "Notifications" below.

**Notifications.** Core asks the level once for each delivery and each push, for the package of the type. A user with the row `none` gets no new notification of a type of that package, also of a kind `self`. No package checks this itself. An owner and an admin get them. A guest with no row gets them, as they read what is shared with them. The rows that the user got before stay, with their texts. A request can also name a second package with `dataPackage`, the one whose data its text has: its row `none` refuses too. The notification of an automation rule names the package of the trigger so.

**Automation rules.** The package of a trigger is the one that registered it, also when its collection is of a built-in package. A personal rule of a person with the row `none` there does not start: the run has this reason, and no value of the record. The engine asks again before each action and write, and the delivery and the push ask for the notification. The runs from before that have values also go out of the history of that person: a run keeps the package of its trigger (`trigger_pkg`), and the read rule of `core/rule_runs` has the level term for it. A run with no value (`is_blank`) stays, so the history says why a rule did not run. A package that puts a trigger on a collection of another package answers for it: its runs show by the level of the TRIGGER's package. In the same way, the text of an action must not carry field values of a record of another package: the writer of the action answers for it. Owner and admin always pass, and a guest with no row passes. An action of a package that notifies is checked for the package of its own notification type only: when its text has values of the record, it gives the package of `ctx.trigger.ref` as `dataPackage`.

**What the term changes.** An `exists` makes the collection "dependent" (`a30a320c8` and `3569d9f67`, each proved by a run; G223 asks for the end of it):

- `db.find` with `expand`, through `ctx.db` or `db.as(user)`, gives no key for a path into it.
- After a dropped socket, a live query gets all its rows again, not the changes. On a busy development machine, with 1 new row: a list of 9,500 rows sent 1.4 MB in 13 ms, not 198 B in under 1 ms. A window of 1,000 of 50,000 rows sent 146 KB in 18 ms, not 200 B in 6.5 ms. A window of 50 sent 7.5 KB in 16 ms.
- No prefetch: related rows come one round trip later.
- A key subscription (the related rows of a list) stops at 10,000 rows with `too_many_rows`.
- A write of **any** row of `core/org_pkg_access` queries again each open subscription of such a collection, of each user. With 200 open windows of 50 rows on 20 connections, the last connection had its answer after 28 ms, not 1 ms.
- The first load of a window costs little: 2.1 ms, not 1.8 ms, for 50 of 10,000 rows. A live change of a row costs the same as before.

Nearly each collection of a feature package has an `exists` already, so nothing changes for it. With no `exists` before the term: calendar `event_reminders`, contacts `books` and drive `item_state`. **A lane that adds the term to a collection with no `exists` checks for an expand path into it and for a key subscription above 10,000 rows.**

**Collections of a peer that the package writes for its users**, such as those of a Rust package:

```ts
guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/orders'], { ofPeers: ['sprockets/boxes'] })
```

- The level is that of the package that calls. The peer is in `peerVersions`, and is required. `ofPeers` takes no collection of core, of the users or of the package itself.
- The guard runs for each write in that collection with the authority of a user, also one of another package. If two packages guard one collection, the user needs `full` in both.
- It does not run for a write with full authority. A Rust package writes much in that way for an action of a user: `mailproto` does so when it delivers, sends and deletes a message (G220). So a guard of its collections stops the writes of a client, and not each action of the user.
- `pnpm run check` does not know which peer collections a package writes. Name each one yourself.
- The term cannot go into the read rules of a peer. With the level `none`, a user still reads the rows of `mailproto` that its own rules give them, by sync, HTTP and later IMAP (G220).

**In client code,** read the level of the signed-in user to hide what they cannot use. It is live: a change by an admin shows with no reload.

```tsx
import { usePkgAccess, usePkgAccessResult } from '@tinycld/core/client/lib/use-pkg-access'

const canEdit = usePkgAccess('widgets') === 'full'

// Before you say that the user has no access, wait: the level is `none` while it loads
const { access, isReady } = usePkgAccessResult('widgets')
```

- The argument is the name of the package in its manifest.
- With no signed-in user, as on a public page, the level is `none` and `isReady` is true.
- **A package has no code for the level `none`.** The frame does it, as for a hidden app: the app is not in the lists that `useOpenPackages` gives (rail, tab bar, start page, search, settings, help, slots that are drawn), and at its address the user reads "You do not have access to" with the name of the app. An app that is hidden stays "turned off". A user with no access does not get the terms of the app.
- So a `readonly` level is what a package handles: it hides or disables the controls that write.

| Old | New |
|---|---|
| `usePkgAccess`, `usePkgAccessResult` of `lib/use-pkg-access` | The same names of `@tinycld/core/client/lib/use-pkg-access` |
| `PackageAccessLevel` | `AccessLevel` |
| `useAccessiblePackages` of `lib/use-accessible-packages` | `usePackages` to know if a peer is there, and `usePkgAccess` for the level of the user in it |
| `PackageAccessDenied` | Nothing: the frame shows the page |

## Go route to route or RPC

Example: `packages/core/server/internal/shell/public-config.ts`, with its test `packages/core/server/public-config.test.ts`.

**Do you need one?** Take the first that is enough: a rule in the schema and a normal write of the client, then a hook, then a function (`rpc.define`), then a route.

- **A function** is for our own client. The answer comes after the changes of the call are in the live queries, so the screen needs no reload of its data.
- **A route** is for a caller that is not our client, a page with no user, a file, a body that streams, or an answer larger than 1 MiB.
- **A `POST` that only reads** is right when the question is too large for an address, such as the definition of a report. Read with `ctx.db`, check the body with a strict zod schema, and write nothing. The server cannot see that it only reads, so an API token needs `write` too. Example: `packages/core/server/internal/reports/run-route.ts`.

`packages/widgets/server/index.ts`:

```ts
import './routes'
import './rpc'
```

`packages/widgets/server/routes.ts`:

```ts
import { routes } from 'ferrobase:server'

const notFound = () => new Response('Not found', { status: 404 })

// GET /api/widgets/orders/<id>/export, for each user whom the read rule lets see the order
routes.get('/orders/:id/export', async (_request, ctx) => {
    const order = await ctx.db.get('widgets/orders', ctx.params.id ?? '')
    if (order === null) return notFound()
    return new Response(`${order.title},${order.due}\n`, {
        headers: { 'content-type': 'text/csv' },
    })
})

// GET /api/widgets/orders/<id>/status, for a visitor with no user
routes.get(
    '/orders/:id/status',
    async (_request, ctx) => {
        // No user, so the rules cannot apply. The visitor must know the id, and gets the status and nothing else.
        const order = await ctx.admin.db.get('widgets/orders', ctx.params.id ?? '')
        if (order === null) return notFound()
        return Response.json({ status: order.status })
    },
    { public: true }
)
```

`packages/widgets/server/rpc.ts`:

```ts
import { reject, rpc } from 'ferrobase:server'
import { z } from 'zod'

const closeOrderArgs = z.object({ id: z.string() })

export const closeOrder = rpc.define('widgets.closeOrder', async (args: { id: string }, ctx) => {
    const { success, data } = closeOrderArgs.safeParse(args)
    if (!success) throw reject('bad_arguments', 'This order cannot be closed.')
    const order = await ctx.db.get('widgets/orders', data.id)
    if (order?.status === 'closed') {
        throw reject('already_closed', 'This order is closed already.', { field: 'status' })
    }
    // The update rule of the collection refuses a user who is not the author
    await ctx.db.update('widgets/orders', data.id, { status: 'closed', sent_at: Date.now() })
    return { closed: data.id }
})
```

`packages/widgets/hooks/useCloseOrder.ts`:

```ts
import { useFerrobase } from '@ferrobase/client/react'
import { useMutation } from '@tinycld/core/client/lib/mutations'

export function useCloseOrder() {
    const { connection } = useFerrobase()
    return useMutation({
        mutationFn: (id: string) => connection.call('widgets.closeOrder', { id }),
    })
}
```

| Old | New |
|---|---|
| The registration of `GET /api/widgets/orders/{id}/export` | `routes.get('/orders/:id/export', …)`. The path starts after `/api/widgets`. A package has no route at another path |
| `apis.RequireAuth()` | Nothing: a route takes only a signed-in user |
| No `RequireAuth` | `{ public: true }`. `ctx.user` can then be null |
| `e.Auth` | `ctx.user`: `id` and `role` |
| `e.Request.PathValue("id")` | `ctx.params.id` |
| `e.App.FindRecordById(…)`, then a check of the owner or the role by hand | `ctx.db.get(…)`. It gives null for a row that the user cannot read |
| `e.App.Save(record)` after such a check | `ctx.db.update(…)`. The rule refuses it |
| `e.JSON(200, x)` | `Response.json(x)`, or the return value of the function |
| `apis.NewBadRequestError("…")` | `throw reject('<code>', '<text for the user>', { field })` |
| An environment variable, or a row of `settings` for a value of the operator | `config` of `manifest.ts`, read with `config.get('<name>')`. A secret goes in `secrets` |

- **A route with a user uses `ctx.db`. A public route uses `ctx.admin.db`,** because it has no user. A comment says what protects the data.
- **Write a rule in place of a check by hand.** When the old route checks the owner, the role or the membership, move the check to `rules` of the collection. Then the route, the function and the client all have it.
- The answer of a public route names each field. Never copy a row, a `settings` value or the whole `config` into it: a field that a later version adds would then be public. Test it: add a setting, and expect the same answer.
- A public route is open to each visitor of the web. Make it hard to guess what it takes: an id shows its time of creation, so it is no secret. For private data, use a link with a signed token (`tokens`).
- Check the arguments of a function, and the body of a route, with zod.
- Errors that the client gets: `rejected` with your code as `reason`, or the code of the server, such as `rule_denied` and `not_found`. Each other `throw` is `server_error` with no detail.
- The client never sends a call again. After `unknown_outcome`, nobody knows if the function ran.
- **The address of the server.** The public routes of web forms take a request only from a page of this server. Its `Origin` is that of the public URL, or its host is the `Host` of the request. So a second public address works when the proxy keeps `Host`. Behind a proxy that rewrites `Host`, only the public URL works, and the second address is refused with 403. The operator sets the public URL with `http.publicUrl`: `--public-url`, or `FERROBASE_HTTP_PUBLIC_URL`. No header such as `X-Forwarded-Host` is read.
- The server part of this example ran on a test server, and all of it compiles.

**Limit the requests of a public route.** Call `allowRequest` before the work that the limit protects. When it gives false, answer with `tooManyRequests`. A refused request does not count. This is the public route of the example, with a limit. It reads the order before the limit, so the limit counts only requests for an order that exists. Without that read, each unknown id that a client guesses starts a new count:

```ts
import { kv, routes } from 'ferrobase:server'
import { allowRequest, tooManyRequests } from '@tinycld/core/server/rate-limit'

// At most 60 requests each minute for one order. `name` keeps its counts apart from the counts of another limit
const STATUS_LIMIT = { name: 'status', limit: 60, windowMs: 60_000 }

routes.get(
    '/orders/:id/status',
    async (_request, ctx) => {
        // No user, so the rules cannot apply. The visitor must know the id, and gets the status and nothing else.
        const order = await ctx.admin.db.get('widgets/orders', ctx.params.id ?? '')
        if (order === null) return new Response('Not found', { status: 404 })
        // The function writes only its counts, in `kv` of this package
        const allowed = await allowRequest({ db: ctx.admin.db, kv }, STATUS_LIMIT, order.id)
        if (!allowed) return tooManyRequests(STATUS_LIMIT.windowMs)
        return Response.json({ status: order.status })
    },
    { public: true }
)
```

- All clients that send the same value of the request share this count. So one client can use it up, and then the route is closed to all clients until the window ends. A second limit, for each client, comes before it: its key is `ctx.client.network`, the network of the client (one IPv4 address, or a /64 of IPv6). `ctx.client` is null when the server does not know the address: then use one fixed key. Not `ctx.client.address`: one client has many IPv6 addresses.
- Do not use a key that a client can change at will. Each new key starts a new count.
- The window starts with the first request that counts. `limit` is a whole number from 1 to 1,000,000, and a window has at most 30 days.
- A request can take more than 1 of the limit: `{ ...UPLOAD_BYTES, cost }`. A `cost` is a whole number from 0 to 1,000,000. So a limit of bytes counts in units, such as 4 KiB, rounded up.
- Call it outside `db.transaction`: a transaction that fails takes the count back.
- To test a limit for each client, start the server with `startServer({ …, trustProxy: true })` and send with `server.fetchFrom('203.0.113.7', path, init)`.

## Cron to job

`app.Cron().Add(…)` becomes a job of `jobs.define` and a schedule of `cron.schedule`. The example to copy: `packages/core/server/internal/forms/web/retention.ts`, with its test. `cron.schedule` works only while the server code loads.

```ts
import { cron, jobs } from 'ferrobase:server'

const JOB = 'widgets.cleanup'
// Half of the 10 s that one run has
const RUN_BUDGET_MS = 5_000

jobs.define<{ after: string } | null>(JOB, async ({ payload, db }) => {
    const end = Date.now() + RUN_BUDGET_MS
    // `cleanUp` gives the place where it stopped, or null at the end
    const next = await cleanUp(db, payload?.after ?? '', () => Date.now() >= end)
    if (next !== null) await jobs.enqueue(JOB, { after: next }, { key: `${JOB}.next` })
})

cron.schedule(JOB, '30 3 * * *', JOB)
```

- **Name.** `<package>.<what it does>`, the same for the job and the schedule.
- **Time.** The five fields are in UTC. No other zone. When the day of the month and the day of the week are both not `*`, a day that matches one of them is enough.
- **No user.** A hook gets `user === null` for the writes of the job.
- **A schedule that a user makes** cannot be a cron entry. Store it as a row with an indexed field for the next time. One cron entry reads the rows that are due. For each row, one transaction reads it again, sets the next time after now and does the work. So one time never runs two times. Example: `packages/core/server/internal/automation/schedules.ts`.
- **Batches.** One transaction can take 1 s of CPU time, and can hold the writer for 3 s. Delete or change at most some 100 rows in one transaction, and give each of these transactions a key of its own. Example: `packages/core/server/internal/automation/prune.ts`.
- **The next due row,** such as a reminder of `widgets`. A row has `at` (indexed) and `tried`. A job of each minute takes the due rows that are left, those with no open try first:

  ```ts
  const due = await db.find('widgets/dues', {
      where: and(lte(f.at, now), or(isNull(f.tried), lt(f.tried, since))),
      orderBy: [{ field: 'tried', direction: 'asc', nulls: 'first' }, { field: 'at', direction: 'asc' }],
      limit: 200,
  })
  // for each row, in its own `try`, until the time budget of the run ends:
  await db.update('widgets/dues', row.id, { tried: Date.now() }, { record: false }) // before the work
  await send(db, row) // one keyed transaction: reads the row again, does the work, sets the next `at`, `tried: null`
  ```

  A row that fails keeps `tried`, so each other row goes before it. `since` is the start of the first run: give it to the next run (`jobs.enqueue`), so a chain tries each row one time. Give work that can be long for one row (a walk over a repeat) a budget of its own, and end such a row with a line in the log.
- **A large delete** that one transaction cannot take, such as a list of `widgets` with its items:
  1. A function sets `is_deleting` (`bool`, which no client writes) on the list and enqueues the job, in one transaction. A small list it deletes at once, and a `before` hook refuses the direct delete of a large one.
  2. The rules take no new item while the mark is set.
  3. The job deletes a part in each transaction, with a key that has the id of the first item, and then the list. In each transaction it reads the mark and the rights again, and writes as the user (`tx.as(user)`).
  4. At the last attempt, or when the right is gone, it removes the mark and tells the user with a notification, in one transaction.
  5. A job writes no audit entry by itself: call `auditEvent` for the list.
- **Large rows.** A run has 16 MiB in all, and `find` gives full rows. For a delete, read only the ids, with `idPartsOf` or `datedPartsOf` of `packages/core/server/internal/ids.ts`. The server also holds each deleted row until the commit, with about two times its bytes. One transaction may change 256 MiB (`write_too_large`). With rows that can have 1 MiB, the prune of core deletes 25 in one transaction.
- **At least one run.** A schedule whose time passed while the server was off runs one time at the next start, not once for each missed time. A run can occur two times, and two runs can be at the same time: a row that another run took first is no error.
- **It stops and goes on.** A run has 10 s. A run that is longer is cut and starts again later, and after 5 runs the job fails. So a job over many rows stops after half of that time and enqueues itself with the place where it stopped. Keep the place as the last row that it looked at (its sort values and its id), not as an offset over rows that the job deletes. A row that fails is then behind the place, so it cannot make the job go on without end.
- **One row that fails** must not stop the others: catch its error, log it with the name of the job, and go on. The `catch` needs no guard for the end of the memory: that ends the call, its open transaction rolls back, and no `catch` or `finally` runs. The job fails with `out_of_memory` and runs again.
- **A job that reads rows of more than one person** must not trust the size of a row. A person chooses the length of a `text` or `json` field. A job has 16 MiB, and `out_of_memory` ends the full job: no `catch` can help, and each later try ends the same way. So one person can stop the work for all others.
    - **Never use `db.find` without `fields` on such a collection**, also not with a small `limit`: it gives full rows, and above 4 MiB it fails with `result_too_large`.
    - **First read the ids and the small fields.** `db.find` with `fields` gives them, with a `limit` and a cursor. `db.aggregate` with `groupBy: ['id']` and a `min` for each small field gives them. It takes no `json` field, gives at most 1,000 groups and has no pages. `idPartsOf` in `packages/core/server/internal/ids.ts` makes the parts. Give the collection an index with all these fields, also a field of a range in the filter and with `id` last: without one, the server reads each row that matches. `rule-lists.test.ts` shows how to prove it with `EXPLAIN QUERY PLAN`.
    - **Then read ONE full row at a time**, and keep only what you need of it. The memory of the row before is free again.
    - **Ask for the size before the full read.** Give the collection a number field for it, which a `before` hook sets at each save, over the value of a client. The same `aggregate` reads it. A small JSON object takes about 20 times its bytes in memory, so count the JSON values and not only the characters: `sizeOf` in `packages/core/shared/internal/lib/automation/rule-size.ts` does it. A row with no size is not a small one. Do not read the size with `db.as(...)` and a role that the person may not have.
    - **A row that is too large fails alone:** hand it to a job of its own, which tells its owner. The write of this row can fail for its size too. Tell the owner in a transaction of its own, after that write: a notice that fails must not undo it.
    - **Limit the sum of what the job keeps** until its transaction, and hand the rest to a next job. Count each text that a person can make long, also a name.
    - **Find what is at fault before you count a failure.** When the server ends each attempt, the row can be the cause, or the record that it works on. Keep the size of the record with the note of the last try. A row within its limits is not at fault when the record is large. With a small record, count the failure: else a row that hangs each time never goes off.
    - **A hook has the same problem.** To know if there is a row, count it and do not read it.
    - Example: `rule-reads.ts` and `too-large.ts` in `packages/core/server/internal/automation`. Test it with the rows of ANOTHER person: they must have their result.
- **A passing error gets a later round.** `storage`, `hook_timeout` and `server_busy` say that the write did not happen, and that it can succeed later (a busy machine gives them). A busy machine stays busy for some time, so do not try again at once: try each row one time, go on, and keep in the payload that rows are left. At the end, enqueue a new round from the start with a `delay` in milliseconds: `jobs.enqueue(JOB, payload, { delay, key })`. The waits grow (1, 5, 15 and 60 minutes). After 4 more rounds, write one `log.error` with the count, and the rows wait for the next run of the schedule. Give a round and a continuation two different keys, so that one does not swallow the other. Each other error gets its log line at once, and no new round.
- **Test.** `await server.clock.advance(ms)` past the time of the schedule, then `await settleJobs(server)` (see "Tests with jobs"). The clock never goes back, so make the old rows with dates from `server.clock.advance(0)`. `settleJobs` does not wait for a job with a `delay`, such as a later round: advance the clock again. A busy machine can also give a passing error to the delete of an ordinary row, so pass the waits of the rounds before you expect that no row is left. A job with no later rounds writes the error to its log only: then start the job again, as `prune.test.ts` does.

**Tests with jobs.** A busy machine can fail the first try of each job, and `idle` does not wait for the next try. Its rows then come in the middle of a later test.

- Start the server in `startWithJobs(() => startCoreServer())`, and wait with `await settleJobs(server)`. A feature takes both from `@tinycld/core/server-test-helpers`. A test of core takes them from `@tinycld/core/server/internal/test-server`. Use `idle` only to see the state between two tries, and say so in a comment.
- Look only at the rows of your own records, never at a count of all rows of a collection.
- **Each step of the clock past a minute also runs `automation-schedules`,** the schedule of core for the rules of automation. Each run loads the server code again, which is about 47 ms of CPU. In `deliver.test.ts` this was 111 of 876 loads. A test with many steps makes fewer steps, or removes that schedule from its copy of the app with `removeSchedules` (`packages/core/server/internal/scratch-app.ts`, for a test of core only). A test server of the app holds its schedules (`tests/real-time-server.ts`): a schedule fires only at a move of the clock past its time, or at `server.cron.run(packageName, name)`. A move fires each schedule that is past, also one that the time that passed reached. So a test that makes a rule due, and then moves the clock, removes the schedule too: see `rules-guard.test.ts`. A test that needs the job only in some cases can turn it off in its copy, as `schedules.test.ts` does. A `before` hook reads the clock of the machine, and a job reads the clock of the test. So after a move of the clock, a rule that a client makes with a schedule can be due at once: see `schedules.test.ts`.
- **Before you move the clock, wait until no job is at work.** The timers of the server code run on the clock of the test. So a move of the clock ends a job at work that has a time limit (`withinTime`, `AbortSignal.timeout`), though only some milliseconds passed. The error is a `TimeoutError`, and it comes only on a busy machine. Call `await settleJobs(server)` before `clock.advance`, or `idle` where the test must see the state between two tries. Only a test of the limit itself moves the clock while its job is at work.
- A test that is near its time limit does too much on the server. Count its runs of jobs and hooks, and prove a pure rule in a unit test. Do not raise the limit.

## Registry registration

A Go package called a `Register…` function of core. Now it calls a function of core at the top of its `server/index.ts`, and gives it its own objects of `ferrobase:server`. Core cannot address the collection of a feature, so core acts on it only through these objects. An error in an entry stops the load of the server code, so the author sees it at the first start.

**The import.** `import { provideWebhookSource } from '@tinycld/core/server/webhooks/registry'` in the server code of the feature. The module is pure, so the build permits it. When a package gives its own objects to a function of core, its hooks, its jobs and its cron work, with no `collection_not_a_peer`. Tests with the package `widgets` prove it: `packages/core/server/quota/storage-source.test.ts`, `org-audit.test.ts` and `internal/notify/deliver.test.ts`.

**One list for all packages.** A pure module that two packages import is one instance in a runtime. Only `ferrobase:server` has one instance for each package. So core reads the entry that a package gives: in `packages/core/server/internal/webhooks/index.test.ts`, `widgets` provides a source, and the route of core finds it.

**Two rules for each registry of form (b):**

- Core reads the list when a call comes, never at its own load. Packages load in the order of their dependencies, core first, so at the load of core the list has no entry of a feature.
- The list is of one runtime, and each load fills it again. So it holds registrations only, never state that changes.

**There are two forms.** Use form (a) when core needs no list of the entries.

| Form | Core has | Example |
|---|---|---|
| (a) A binder: the function binds hooks, jobs or functions to the objects of the package | No list | `auditCollection({ hooks }, 'widgets/orders', { label: 'title' })`: see "The audit log" in "Go hook to TS hook". `registerStorageSources`: see "Storage limit". `defineSearch`: see "Search" |
| (b) A `provide…` call: it checks the entry, binds its hooks, and adds it to a list of core | A list, which a function of core reads | `provideAutomation`, below |

For client code there is a slot in the manifest: see "Client slot".

**Event source, a registry of client code.** A package gives items to the event grid of another package, its host. The slot is `core.eventSources`, and its default export is a list:

```ts
// manifest.ts
client: { slots: { 'core.eventSources': 'client/event-sources' } },
```

```ts
// client/event-sources.ts
import type { EventSources } from '@tinycld/core/client/lib/event-sources/types'

export default [
    { target: 'sprockets', id: 'due', label: 'Widgets', position: 1, load: () => import('./due-source') },
] satisfies EventSources
```

`client/due-source.ts` exports `useEventSource(range)`, which gives `{ items, isLoading }`. The `href` of an item comes from `packageHref`. The host is not a peer, and the source imports nothing of it.

| Old | New |
|---|---|
| `eventSources: [{ target, id, label, color, order, module }]` of the manifest | The list above. `module` is `load` |
| `order`, which was optional | `position`, which each source must have. A list with a source without it does not show |
| `eventSourceHost: true` of the manifest of the host | Nothing: it goes away. A package is a host when it calls `usePackageEventSources` |
| `packageEventSources[target]` | `usePackageEventSources(target)` of `@tinycld/core/client/lib/event-sources/registry`. It leaves out the sources of a closed package |
| `useEventSourceModule(target, id)` | `useEventSourceModule(target, source.key)` of `…/lib/event-sources/use-event-source-module`: two packages can use one `id` |
| `href: Href`, built with `useOrgHref` | `href: string`, built with `packageHref` |

The host mounts one component for each source, with `key={source.key}`. That component reads the module, and mounts a child that calls `module.useEventSource` when the module is there. `tests/fixtures/packages/notestub/client/SourceList.tsx` is an example. A list or a module that does not load has one line in the log, and the other sources show. A later mount of the host loads it again.

**Example of form (b): the triggers and actions of automation.** `packages/widgets/server/automation.ts`. The file `automation.ts` of the old package becomes `definitions`, and `index.ts` has the line `import './automation'`:

```ts
import { db, hooks, rpc } from 'ferrobase:server'
import { provideAutomation, type SchemaShape } from '@tinycld/core/server/automation/registry'
import type { AutomationDefinitions } from '@tinycld/core/shared/lib/automation/types'

const definitions: AutomationDefinitions = {
    triggers: [
        {
            id: 'order-added',
            label: 'An order is added',
            collection: 'widgets/orders',
            on: 'create',
            fields: ['title', 'status', { key: 'due', label: 'Due date' }],
        },
    ],
    actions: [
        {
            id: 'add-line',
            label: 'Add a line to an order',
            kind: 'native',
            params: [
                { key: 'order', type: 'relation', relationTarget: 'widgets/orders' },
                { key: 'note', type: 'text', required: true },
            ],
        },
    ],
}

// Server code cannot import the value of `schema.ts`
const schema: SchemaShape = {
    'widgets/orders': {
        fields: {
            title: { type: 'text' },
            due: { type: 'text' },
            sent_at: { type: 'date' },
            status: { type: 'select', options: ['open', 'closed'] },
            author: { type: 'relation', target: 'users' },
        },
    },
}

provideAutomation('widgets', definitions, {
    server: { hooks, db, rpc },
    schema,
    triggers: {
        'order-added': {
            accepts: record => record.status === 'open',
            owners: record => [String(record.author)],
        },
    },
    actions: {
        'add-line': {
            async run({ params, write, skip }) {
                const { order = '', note = '' } = params
                if (note === '') skip('The note is empty')
                await write(tx => tx.create('widgets/order_lines', { order_id: order, note }))
            },
            mayUseRecord: {
                // `ctx.db` has the rules of the owner of the rule
                order: async (id, ctx) => (await ctx.db.get('widgets/orders', id)) !== null,
            },
        },
    },
})
```

| Old | New |
|---|---|
| The definitions in `automation.ts`, with the name of a collection | The second argument, with addresses: `widgets/orders`, `core/labels`, `users` |
| `RegisterAction` | `actions.<id>.run` |
| `RegisterRelationAuthorizer` | `actions.<id>.mayUseRecord.<param>` |
| `RegisterTriggerRecordAuthorizer` | Nothing. Write the check in the update or delete rule of the collection |
| `RegisterTriggerFilter` | `triggers.<id>.accepts` |
| `RegisterOwnerResolver` | `triggers.<id>.owners` |
| `RegisterRuleFilter`, `RegisterRuleScope` | `triggers.<id>.wantsRule`, `triggers.<id>.dryRunWhere` |
| `RegisterFieldsResolver`, `RegisterExtraFieldFilter` | `triggers.<id>.fields`, `triggers.<id>.offersField` |
| `RegisterRunObserver` | `triggers.<id>.onRun` |
| `RegisterSendGuard`, `RegisterFilesProvider` | `sendGuards.<address>`, `files.<address>` |
| `MarkEngineWrite` | `write` of the context of the action. It marks each record that its `tx` creates, updates or deletes |
| `req.Trigger`, `req.Record.Collection()` | `trigger.ref` and `trigger.collection` of the context of the action. The collection is an address, or null when there is no record |
| `TriggerRow` | `row()` of the context of the action. A date is a number: milliseconds since 1970 UTC |
| `recordLabels` of the manifest | `recordLabels.<address>`, a function |
| `RecipientParams` | `recipientParams(ref)`. Call it only in a function or a hook: it closes the list, so a call at the top of a file makes the `provide…` call of the next package fail |

- **The engine** starts the rules of a trigger and calls `accepts`, `owners`, `wantsRule`, `fields` and `onRun`. It runs each action in one job. An action has 8 s and must stop when `signal` aborts.
- **The params of an action** are texts, and only the declared ones. A placeholder gets the value of the field, or an empty text when the rule does not see the field or the run has no record. The old code left the placeholder in the text when there was no record. A date is `2026-08-11`, or an ISO time when it has a time. A param with `markdown: true` escapes each value, but not a field that the trigger declares with `markdown: true`. A param with `secret` or of a relation has no placeholders. A `recipient` param is one text: a value with a comma does not make a list, so the action must check that it is one address.
- **A relation in a text or in `row` is the name of its record,** and only when the owner of the rule can read it. Else it is an empty text, or null in `row`. The old code gave the id. The name comes from `recordLabels.<address>` of the package that has the collection: `'widgets/orders': order => String(order.title ?? '')`. The function gets the record as the owner of the rule sees it, and a `db` with the rules of this user. A key can be absent: the record has no key for a field that this user may not see. An empty field is null. Without it, the name is the first of `name`, `title`, `label`, `subject`, `display_name`, `email` and `username` that has a text, else the id.
- **A record that a param names** must exist, the owner of the rule must be able to read it, it must agree with `relationMatch`, and `mayUseRecord` must permit it. The user gets one text for each refusal, also when `mayUseRecord` throws: another text would tell that a record exists.
- **The save of a rule asks too.** A value that the save adds or changes, in a param or in a condition on a relation, must be a record that the person who saves can read, and it must agree with `relationMatch`. Else the save is refused with `record_unavailable` at that input. Core does this in a `beforeCommit` hook of the `hooks` of your package, so you write nothing. The save does not call `mayUseRecord`: its `db` can be the imported one, which has no authority in a hook. A save with no user, such as a seed, is not checked.
- **A condition on a relation can limit the records** as a param does: a field of a trigger can have `relationMatch`, such as `{ key: 'shelf', label: 'Shelf', relationMatch: { closed: false } }`. It limits the picker and the save. It does not change which records start the rule.
- **The rule builder shows the name of a record** when your package gives a picker for its collection. Else the person types the id. The picker is client data in the slot `core.recordPickers`:

    ```ts
    // manifest.ts
    client: { slots: { 'core.recordPickers': 'client/record-pickers' } },

    // client/record-pickers.ts
    import type { RecordPickers } from '@tinycld/core/client/lib/automation/record-pickers'

    const pickers: RecordPickers = {
        'widgets/orders': {
            // The field of the order in the list. Give it an index
            orderBy: 'title',
            name: ({ title }) => String(title ?? ''),
            // The typed text searches on the server. `orders` of `schema.ts` has `search: { fields: ['title'] }`
            search: 'title',
            // Optional: a second line for records with one name. `within` names a field with the id of another order
            within: 'part_of',
            detail: (_order, whole) => String(whole?.title ?? ''),
            // Optional: false leaves a record out of the list
            offers: ({ closed }) => closed !== true,
            // Optional: a hook that says which records on the screen cannot be chosen, and why. See below
            useReasons: useOrderReasons,
        },
    }
    export default pickers
    ```

- **A record that a person sees and cannot choose** has a reason from `useReasons(ids, use)`. `ids` are the records on the screen, at most 50. `use` is `'action'` for a param of an action and `'condition'` for a condition. Give an object with the reason of each refused id, such as `{ [id]: 'You can only view this folder.' }`. Such a row stays in the list, is disabled, and shows the reason as its second line, before the text of `detail`. Use it for a right that a live query cannot have in its filter, such as a row of access in another collection: a list and a search count and cut before the hook sees a row, so no record is lost. Give `null` while the answer loads: core then keeps the answer before, and a new row can be chosen, so the list does not change two times. When the load fails, give `{}`. The hook is a help for the eye and no right: **the server must refuse the record at the save**, such as with a `beforeCommit` hook on `core/rules`. A rule that has such a record keeps it and shows its name. The hook follows the rules of hooks, and each of your queries in it takes all the ids at one time.

    The list and the name have the read rules of the person who looks. A record that this person cannot read, or that is gone, shows as "Unknown record". `relationMatch` is part of the query, so do not repeat it in `offers`. The menu shows 50 records, and says "Type more to get fewer" when there are more. With `search`, a text of 2 or more characters finds each record: whole words, and the start of the last one. Without `search`, it looks only at the names of the first 1,000, so give `search` for each collection that can grow. `recordLabels` is another thing: the name of a record in a text of an action, on the server.
- **A record action** writes with the rules of the owner. The record and the result of the step are one transaction, so the action writes one time. The text of a param becomes the type of the field that `set` names. An empty value gives the default of the field in a create, and null in an update. A create that meets a unique index is `skipped`, so it is no failure and does not help to turn the rule off. An update that meets one is an error, and so is a delete that a relation with `onDelete: 'restrict'` stops. A native action gets the code `conflict` for all three, and calls `skip` itself when the record is as the rule wants it. When the server cannot write, such as for a full disk, the job runs again.
- **`files()`** calls the function `files.<address>` with the record as it is now. It gives no files when the record is gone, or when the owner of a personal rule may not see it now. For a personal rule, the function gets the record as the owner of the rule sees it: a field that this user may not see has no key. For a rule of the organization it gets all the fields. Its `db` has full authority. So when it reads other records, it must give only the files that the user `ownerId` may see. `ownerId` is null for a rule of the organization.
- **`db` of the context of an action only reads. Each write goes through `write`,** which gives a `tx` with `get`, `find`, `create`, `update` and `delete`. The write of an action starts other rules, but not the rule of the action. A chain of rules ends at depth 3. A record that a hook of your package writes after that write has no mark: it starts rules at depth 0, also the rule of the action. So do not let such a hook write a record that can start the same rule.
- **An action calls `write` one time.** All its writes go in that one callback, which is a transaction: it has 1 s of CPU time, and its answer must be JSON. A second call is an error, also in a `Promise.all`, and also when the first call failed and wrote nothing: catch a `conflict` in the callback, or call `skip`. When the old action made one write for each record, put the loop in the callback.
- **An own `db.transaction`** in an action, in `onRun`, in `handle` of a webhook source and in `onResult` of a classifier source needs a key that names exactly the ids that it writes: see "Jobs" above.
- **An action can run again** after a stop of the server. Its write through `write` does not repeat, but a `fetch` can. For the two actions of core that send a message, `sendOnce` in `packages/core/server/internal/automation/budget.ts` prevents this: a mark in `kv` before the send, in a transaction with a new `key` for each attempt. Without a new `key`, the next attempt gets the stored answer of the first one.
- **`sendGuards.<address>`** is asked only for `core:send-email`, not for a webhook. It gets the record as `files` gets it. When the record is gone, core skips the email and does not call the function. So a rule on a delete sends no email for a collection with a guard. The old code called the guard with the deleted record.
- **Each mail of a rule has the header `X-TinyCld-Loop`.** Its value is the host of the public URL, with the port when the URL has one: `app.example.com`, `127.0.0.1:8090`. With no public URL, or with a host of more than 256 bytes, the value is `unknown`. A package that receives mail keeps this fact with the record, and reads it in its `sendGuards`, so that a rule sends no mail about a mail of a rule of this server. The sender of a mail can write this header, so it gives no right and proves no origin.
- **An action must not send its secret.** A person who edits the rule keeps the stored secret, does not see it, and can enter a new address. Use the secret only to sign.
- **`onRun` runs at least one time for a run.** The transaction that ends the run makes a job for the call, and the job runs again after a stop of the server. So give each notification a key of its own, such as `` `my-package:run-failed:${outcome.runId}` ``, and write data that a second call does not change. After an error of the function, or a call of more than 2 s, the job runs again, and after five attempts the notice is lost. A run that the server refused, or that it ended after 30 days with no end, makes no notice. So a missing notice does not say that there was no run. `limitReached` is true when a limit of sends skipped an action.
- **A value of the record must not turn a rule off.** When a filled param fails a check of an action of core, and the text of the rule has a placeholder of a field there, the action is `skipped`. A failure of another server that a value can cause is an error that does not count. For an email, that is each refused or failed send when `to`, `subject` or `body` has a placeholder. For a webhook of a run with a record, it is status 400, 413, 422 and 500; 414 and 431 when the address has a placeholder; and 404, 409, 410 and a 3xx when its path has one. 502, 503 and 504 count. When a rule of the database refuses a write (`rule_denied`) and a param has a value of the record, the error does not count. For a native action, this is also for `rejected`, `invalid_row` and `conflict`. The server cannot see if the author lost the right: then the rule stays on, with an error in each run. Only an action that succeeded sets the count of failures to 0.
- **The text of an error of an action is for the user.** `throw new Error('…')`, `reject` and `skip` put their text in the history of the rule, and the owner of the rule reads it. So put no secret, no address and no answer of another server in it. For all other errors, the history says only that the action failed, and the log has the error.
- **The row of a run has limits,** in `packages/core/server/internal/automation/run-bounds.ts`: a job has 16 MiB of memory, and code cannot catch `out_of_memory`.
    - The values in the history: 500 characters for each text, and 8 KiB together. A cut has `…`.
    - The texts of the results: 500 characters for each one, and about 64,000 together. A cut has `…`. Each action keeps its result.
    - The plan, which has the values and the actions: a cost of 640 KiB of memory, in `memory-cost.ts` beside that file. Each value costs 100 bytes, and each character of a text costs 2 bytes. So the limit is about 300,000 characters, 1,000 small actions, or 1,000 answers of a form.
- **A rule works for what comes after it.** `enabled_at` of `core/rules` is the time at which the rule was made on, turned on, or got another trigger or trigger config. Only the server sets it. The job of an event has the time of the write of the record, and a younger rule gets no run. So a record that a job of your package writes late, such as one of an import queue, counts from the time of that write and not from a date of the record. A test of your package makes its rule before the record. An event on `users` has the time of its `after` hook.
- **A record with a long text starts its rules.** The conditions use the full text. The plan keeps the first 64 KiB of each text of the record, or less when the plan is still too large.
    - `cutFields` of the context of the action names the fields of `record` that have only this start, with `…` at the end. The params and `row()` get the full text: the step reads the row again, for a personal rule as its owner. When the row is gone, its text changed, or the owner may not read it now, they get the start with `…`. The check is the length and the start, so a change with the same length after the start is not found. Then they get the text of now.
    - `row()` gives the values of the event. For the row as it is now, read it with `ctx.db`.
    - `onRun` gets the full row. When the row is gone, it gets the values of the plan, and `cutFields` names the cut ones.
    - A deleted record has at most the first 8 KiB of each text, with `…` at the end. `cutFields` does not name these fields.
    - One step gets at most 1,000,000 characters of text, `MAX_STEP_TEXT` in `field-values.ts`. The size is of the JSON in memory: two bytes for each character, also a Latin one, because one character that is not Latin gives two bytes to each other one in the JSON of all params. An escape has its full length, also one for markdown or for an address. Each placeholder is a copy and counts, also for a short text and for a value of the `fields` function. `row()` and the body of a webhook share the text that the step has, so there only a long text of the row counts.
    - For a full text the step holds the full row, so the fields that the action does not use count too. `rowSize` of the plan has the size of the row, so the step knows it before the read.
    - With no room for the full text, the action gets its start with `…`, and with no room for this, the first 500 characters. These short texts have their own room of 50,000 bytes beside the bound, `ROOM_OF_SHORT`, so a long text in one param does not remove a name from the next one. With no room there too, such as for 1,000 copies, the value is only `…`.
    - `cutFields` names only the fields whose text is cut in `record`. A web address always gets the start. The bound is from a measurement at the pin `c3f57962b`, on a Mac: a step with this much text runs with 13 MiB for its call, and not with 12. A job has 16.
    - The texts of one row must fit in the memory of a job: `MAX_ROW_READ` in `memory-cost.ts`. With the plans of the longest rules beside them, the texts at this bound fit in 14 of the 16 MiB (Mac). It permits about 3.49 million characters of ASCII, 1.49 million when one of them is no ASCII, or 1.16 million Chinese ones. This is at most 3.5 MB of UTF-8, below the 4 MiB of one read. A client sends at most 1 MiB in one write, so mostly the server code of a package makes a longer row. Above that, each rule gets an error in the history, "This item is too large", which does not count, and no action runs. The hook of the write finds this, so no job reads the row. A row that has more than the 4 MiB of one read for another reason, such as a JSON value, gets the same error: the job that starts the rules finds it. `accepts`, `owners`, `wantsRule` and `onRun` then get only the first 8 KiB of each text, and a JSON value or files only in a field that the trigger or `ownerFields` names. The rules on a delete still run, with these starts.
    - An event of such a row has at most 150 KiB of JSON values and files together. The largest ones are null then, so a small list, such as one that `owners` reads, stays. The texts share the rest of 200 KiB, so many long ones have less than 8 KiB each.
    - This limit does not see the memory of a JSON value with very many small values, does not see a row that another write makes larger before the step, and is not for a dry run or "Run again". There, a job or a call with too little memory still fails.
    - One limit stays. When the actions and the values of the `fields` function, such as the answers of a form, are too large together, no row has them. The run ends with an error in the history, and no action runs. This does not count as a failure of the rule: another person chooses the size of the answers, and must not turn off the rule. The actions of a saved rule are never too large alone. Only a rule that was written past the server can have such actions, and then the run counts as a failure.
- **A step has 6 attempts.** Attempt 5 does not run the action: it writes an error for it, and the run goes on. Attempt 6 is for a run that no attempt could read or write. It ends the run with an error, tells `onRun` with only the `id` of the record (`cutFields` names the other fields), and starts the next run of the event. It counts as a failure of the rule when attempt 5 left the mark of its start and no error, as when the memory is full. After an error of the server, such as a full disk, it does not count.
- **A job of each day that does not come to its end tells the administrators.** The prune of old runs and deliveries, and the job that ends runs with no end, count the days in `daily-work.ts`. After three days with no end, or with rows that they could not write, the owner and the admins get one notification, `core.repeated_work.no_end`, which nobody can switch off. One bad day gives none.
- **These stop the load.** The old code showed such an action as not available, or ignored the error.
    - A native action with no `run`, or a record action with one.
    - A relation param with no `mayUseRecord`.
    - A `set` that writes a param in a relation field, when the param is no relation to the same collection. Also a relation param in a field that is no relation, and a param in a json or file field.
    - A param with `secret: true` whose type is not `text`.
    - A `set` that writes a param with `secret: true`: each reader of the record could read the secret.
    - `extraFields` with no `fields` function of the trigger.
    - `ownerFields` with no `owners` function.
    - `recordLabels` for a collection of another package.
    - Parts of a trigger or an action that is not defined.
    - A collection or a field that `schema` does not have.
    - A package name with other characters than `a-z`, `0-9` and `-`.
    - A second call of the package, and a call after the load.
- **`schema` is plain data,** because server code cannot import the value of a schema (`server_imports_schema`). Give the fields of each collection that the definitions name, and those of the target of each relation that a rule reads or sets. Mark a field that has a `read` rule with `hasReadRule: true`: core cannot know it. A test must compare the data with `schema.ts`. Core generates its file with such a test: `packages/core/server/internal/automation/core-shape.test.ts`. When `ferrobase-fields.ts` has the kinds, the values and the targets, the file and `schema` go away. This is G84.
- **The type of a field in `schema` is its type in Ferrobase.** An `enumOf` is a `select`, and a `text` is `text`. You can describe a text field with fixed values as a `select` with `options`, when each value of the field is in the list. Then the builder shows the list. Take the values from the one place that has them, and let the test compare the lists. The example is `role` of `users`: Ferrobase has it as a text, and core gives the values of `auth.roles` in the root `package.json`. The list is of the build: it does not follow a server that sets other roles with `FERROBASE_AUTH_ROLES`. The catalog takes the options of `users.role` from one function, `userRoles` in `catalog.ts`. When `auth.roles()` of `ferrobase:server` is in the pin, it replaces the body of that function, and the list follows the server.
- **The fields that a rule sees.** A trigger with no `fields` shows each field, but not a json field, a file field or a field with a `read` rule. A trigger can name a field with a `read` rule. Then a rule of the organization sees it, whatever the read rule says. A personal rule sees it only when its owner may read it now and the value is still that of the event, and never for a deleted record. An update that changes only fields that this owner cannot see starts no run of the rule. An update of only a private field that the owner may read now still starts the rule, also when the value changed again: the run then tells that the field changed, never the value. So name one only when a rule needs it. To name a json or file field is an error. The same limit is not there for the values of the `fields` function: it gets `ownerId`, and must give only what this user may see.
- **A date after now.** The condition `within_last_days` does not match it. The Go code did. So a mail from a sender whose clock is fast does not match on its sent date. If this matters for your trigger, give the time of the receipt as the field.
- **The fields that `owners` reads.** Its record has only the id, the fields that the trigger shows, and the owner field (`ownerField`, else `user`, `owner` or `author`). When it reads another field, name the field in `ownerFields` beside it. The event then holds the value, and no rule sees it. The values are those of the event: with a value of now, a new owner would get an event from before.
- **A trigger on `users` can start late.** The sign-in system makes a user with no `beforeCommit` hook, so core binds an `after` hook there. A stop of the server does not lose the event. It is lost, for example, when each attempt fails, or when a new build changes or moves the code of this hook while a run waits. When this hook runs again for the same commit, it starts no rule again: a key in `kv` has the trigger, the id and the `seq` of the commit. For each other collection it binds one `beforeCommit` hook, also when two packages have a trigger on it. The hook puts the values of the record in a job, so a rule sees the values at the event. A trigger on the delete of a user is refused, because the row stays: use an update.
- **A param with a secret** has `secret: true`. An action has one at most. The catalog tells the client, which does not show the value again. It takes no placeholders, because a key can contain `{{`. The rule holds `SAVED_SECRET` in place of the value, and the value is in `core/rule_secrets`, which no client reads. The action gets the secret of now in its `params`. When the action of the rule changed since the event, it does not run. The engine takes the secret out of the text of an error and of the log, but it cannot find a part of it. So put no secret in an error.
- **Private rows in a rule of the organization** (a decision of the owner). Such a rule, which only an owner or an admin makes, may see the private rows of each person through the fields of its trigger. Its run history shows these values to owners and admins. No package refuses this on its own. A personal rule sees only the rows of its owner. Say this plainly in the help topic of the package.
- **A check of each rule that a user saves** is `provideRuleCheck((rule, db) => …)` of the same module. An example is a rule that needs proof of work. It runs in the transaction of the write, on the row as it is stored, and it refuses with `reject`. It runs for each write of a user that leaves the rule on, also the one that turns it on. It does not run for a write that leaves the rule off (`enabled` false). It also runs when a user starts a rule that is off with "Run now": one time in the call and one time in the job. Then it gets the rule with `enabled` true. It does not run for a write of a job or of an `after` hook. `db` is the one of core, with full authority. All the checks share the 100 ms of the `beforeCommit` hooks of `core/rules`.
- **The test of conditions in the rule builder** is the function `<package>.automationDryRun`. `provideAutomation` defines it for each package with a trigger, so do not define it. It reads the newest 50 records one after the other with the rules of the caller, and leaves out one above 4 MiB: no rule runs when such a record is made or changed. Then it asks `accepts`, `owners`, `wantsRule` and `fields`. There, `db` of the context has the rules of the caller, and the record has no key for a field that the caller may not read. The `db` of `ferrobase:server` throws `unavailable_here` in it, so these four functions read only through the `db` that they get. `dryRunWhere` gives the filter for the config of the rule, as filter JSON: `({ form }) => (form ? { form: { _eq: form } } : null)`. Null reads no record. Without `owners`, the test reads only the records whose owner field is the caller. With `owners`, the newest 50 can all be of other users, and then the test finds none.
- **What a save refuses** is in `server/internal/automation/rule-checks.ts`. A save checks only the parts that changed, so a rule of a package that is not installed any more can still be renamed or turned off. A personal rule with a trigger whose records nobody owns is refused (`trigger_org_only`), also in a seed. The conditions have a limit: 20 groups, 100 conditions in all the groups together, and 200 characters in a value. A full rule has a limit too, also in a write of server code: 100 actions, 1,500 JSON values, and 65,536 characters of JSON (`RULE_LIMITS` in `packages/core/shared/internal/lib/automation/rule-size.ts`). A write that changes none of the name, the config, the conditions and the actions is not checked. More than a limit gives the reason `too_large`, with a text for the user. These three numbers stay because of the time of the checks on a slow machine: see "Open items". The server sets `size` of the rule, about its bytes in the memory of server code: read it with `db.aggregate` before you read a rule. The conditions of a rule also have 500 ms for one record. All the personal rules of one user have 1 s together for one event. A rule that uses its 500 ms ends with an error, which counts as a failure of the rule. When the 1 s of the user is used, no other personal rule of this user starts for the event. Each of these rules gets a run with the error "Your other rules used the time for this event.", which counts as no failure. The rules of the organization and of other users go on.
- **A large write.** All the `beforeCommit` hooks of a collection have 100 ms of CPU time together, and the hook that starts the rules is one of them. Its time grows with the records and with their texts, and Ferrobase has no limit for their number (G115).
    - **Write at most 1,000 records of a collection that can have a trigger in one transaction.** Your own hooks share the 100 ms, and your records can be larger than those of the measurement. A person can add a rule at any time, so a write that commits today can be refused tomorrow.
    - **The bound is 2,000 records of one collection that rules wait for** (`MAX_EVENTS_OF_WRITE` in `packages/core/server/internal/automation/limits.ts`). Each collection has its own hook, so each one counts alone. A record counts one time for each trigger that has a rule. A write with more is refused with the reason `too_many_records`, and nothing of it is written. The number decides, and not the time, so the answer is the same on each computer. With no rule on the trigger there is no such refusal.
    - **The person who writes gets the text**, and a rule can be of another person. So it names no rule: "This write has 2001 records of widgets/orders, and automation waits for them. The most is 2000 at one time. Turn off the rules for them, or write the records in parts. A rule can be of another person." A delete has the same text with "This delete removes" and "delete the records in parts". When more than one trigger waits, the text gives the number of the events, which is not that of the records.
    - **A delete with a cascade counts too.** The records that go with their parent are in the same write. So when a trigger is on their delete, first delete them in parts of at most 1,000 in a job, and then the parent: see "A large delete" in "Cron to job".
    - **Put no `delete` or `update` trigger on `core/label_assignments`, `core/rule_runs` or `core/classifications`** while the bound exists. The delete of a label, a rule or a label of the classifier changes many of their records, and a rule would stop it. Nothing checks this at the load. The limit goes away at the pin with the durable `after` hooks (G88).
    - **The delete of a user is never refused for this**, however many records it changes: the fields with `offboard: 'reassign'`, and what `hooks.offboard` writes. Ferrobase runs no `beforeCommit` hook for that transaction. For the same reason, these changes start no rule.
    - **Below the bound, a write can still fail with `hook_timeout`** when its records have many fields or long texts, or when your hooks take the time.
    - **The time of the hook at `6fcd7676`** is the lowest limit at which each of three writes of new records with two fields committed. The CI is the one that counts: it ran the other tests at the same time.

        | Records | CI, short texts | CI, a text of 200 characters | M4 Pro, short texts | M4 Pro, a text of 200 characters |
        |---|---|---|---|---|
        | 1,000 | 16 ms | 20 ms | 6 ms | 8 ms |
        | 2,000 | 20 ms | 30 ms | 8 ms | 20 ms |
        | 3,000 | 25 ms | 40 ms | 15 ms | 25 ms |
        | 5,000 | 50 ms | 75 ms | 25 ms | 50 ms |
        | 5,000, no rule | 20 ms | 16 ms | 6 ms | 6 ms |

        The limits in the test were 8, 12, 16, 20, 25, 30, 40, 50, 60, 75 and 90 ms on the CI. On the M4 Pro they were 4, 6, 8, 10, 15, 20, 25, 30, 40, 50, 60, 75 and 90 ms, at a load of 50 to 65. Before the correction, 5,000 records with short texts took 40 to 50 ms on the M4 Pro, and failed at 100 ms on the CI. The rows with a rule and more than 2,000 records were measured with a higher bound. The tests of the bound are `large-write.test.ts` and `large-delete.test.ts` in `packages/core/server/internal/automation`. `large-write.test.ts` also passed on the M4 Pro at a load of 75 to 81, in one run.
- **The order of the rules of one event:** the rules of the organization by `position`, then the rules of each user, one user after the other. When the rules need more than one job (5 s, or 100 runs), a next job goes on after the last rule of the organization or the last user. The first attempt cuts the rules of one user only when their plans take more than 3 MiB of memory (`PLANS_COST`), and one transaction writes 100 runs at most. So a save refuses too many rules of one user that are on for one trigger (`too_many_rules`, with the number in `server/internal/automation/limits.ts`). That job makes its runs at once, and their actions start after the last action of the part before it (`server/internal/automation/chain-order.ts`). So the actions of one event have the order of its rules, and one slow action delays the rules of the persons after it. Other events do not wait. A step job ends, from its sixth attempt on, a run that it could not go on with, and starts what waits for it (`server/internal/automation/run-step.ts`). A dispatch job ends, from its fifth attempt on, what it could not do (`server/internal/automation/dispatch.ts`). Each of the two has three more attempts that do that end again. So up to three stops of the server in the end lose nothing. When all four attempts are cut or fail: for a step job, the later parts start when the daily job ends the lost runs, after 30 days; for a dispatch job, no rule after its place runs for that event, and the log says it only when the last one failed with an error. The next job asks `accepts` and `owners` of the trigger again, so these two give the same answer for the same event.
- **Each action of a rule has a `uid`.** It names the secret of the action, so a new action never takes the `uid` of another one.
- **An area of core** that has the collection of a trigger in the definitions of core gives its parts with `provideTriggerParts('core:<id>', parts)`, imported from `@tinycld/core/server/internal/automation`. Until then, a trigger in `waiting` is not in the catalog.
- **A mention in a comment** is a trigger of core: `core:mentioned-in-comment`, "I'm mentioned in a comment". A package with comments (`bindComments`, or `notifyMentions` for another text) defines **no mention trigger of its own** and needs no code for this one. A package that had such a trigger deletes it, with its lines in the help.
    - One event is one stored mention: one person in one comment. So an edit starts it only for a person whom the comment did not name before. Nobody is stored for a mention of oneself, of a disabled person or of a person who cannot read the record. A person who switched the notification off is stored, so the rule starts.
    - The fields are `target_collection` ("Comment type", such as `widgets/orders`) and `target_id` ("Record"). They are texts, and no field has a text of the comment or of the record: the person can lose the access later.
    - A personal rule runs for the mentions of its owner. A rule of the organization runs for each mention.
    - A comment that a rule writes with a mention is one step of the chain of that rule: a rule does not start itself, and rules that start each other stop. This works only when `notifyMentions` runs in the transaction of the write, as in `bindComments`. A job that stores mentions later starts a new chain.

**The webhooks of an outside server.** A package gives a source with `provideWebhookSource`, a registry of form (b). Core has the route `POST /api/core/webhooks/<name>`, the check of the signature, the limit and the job. The old address was `/api/webhooks/<name>`, so the operator must enter the new one at the sender. The old call:

```go
webhookin.Register("acme-orders", webhookin.Source{
    Secret:          func(app core.App, r *http.Request) (string, error) { return acmeSecret(app) },
    SignatureHeader: "X-Acme-Signature-256",
    EventHeader:     "X-Acme-Event",
    DeliveryID:      func(r *http.Request) string { return r.Header.Get("X-Acme-Delivery") },
    Handle:          handleAcmeDelivery,
})
```

The new call, in `packages/widgets/server/webhooks.ts`. The manifest has `secrets: { acmeWebhook: { description: '…' } }`:

```ts
import { db, secrets } from 'ferrobase:server'
import { provideWebhookSource } from '@tinycld/core/server/webhooks/registry'
import { z } from 'zod'

const acmeOrder = z.object({ order: z.string(), status: z.enum(['open', 'closed']) })

provideWebhookSource('acme-orders', {
    secret: () => secrets.get('acmeWebhook'),
    // Acme fixes this format. Without `external`, the source takes our own format
    external: {
        signatureHeader: 'X-Acme-Signature-256',
        eventHeader: 'X-Acme-Event',
        deliveryId: headers => headers.get('X-Acme-Delivery'),
    },
    // Safe to repeat, also with another `id`: a second run writes the same value. The status is from the body, because
    // the signature does not cover the event
    async handle({ body }) {
        const { order, status } = acmeOrder.parse(JSON.parse(body))
        await db.update('widgets/orders', order, { status })
    },
})
```

- **A source has one of two forms.** Use our own format when you can choose what the sender does: give only `secret` and `handle`. The signature then covers the id, the time, the event and the body, and a delivery whose time is more than 5 minutes from the clock of the server is refused. `docs/automation.md`, "Receiving webhooks", has the headers and an example of a sender. The action `core:post-webhook` sends this format.
- **`external` is for a sender that fixes its own format.** The signature is `sha256=<hex>`, the HMAC-SHA-256 of the bytes of the body only. This does not protect the id, the event and the time: a person who has one full signed request can send it again with another id or event, at any time. So `handle` must be safe to repeat for the same body too, also when it comes days later. When an old body can do harm, compare a time or a version that is in the body.
- **Which sources use `external`:** the old code has one source, for the pull requests of GitHub: `X-Hub-Signature-256`, `X-GitHub-Event` and `X-GitHub-Delivery`. It becomes an `external` source in the lane of its package.
- **A sender that signs in another way, or not at all,** cannot use this registry: give it a public route of the package.
- **The mail lane gets its own public route for inbound mail, and does not use a webhook source,** for two reasons: Postmark does not sign its payload, and a mail with attachments can be larger than 1 MiB.
- **Each delivery needs an id.** The old code took a delivery with none and never knew a repeat. Now the answer is 400.
- **The sender gets its answer before `handle` runs.** The old code gave a 500 when `Handle` failed, and then took the repeat of the sender as a duplicate, so the delivery was lost. Now the job runs `handle` again, at most 12 times in 3.4 hours. Then core writes one error to the log and deletes the body. When the last of these runs fills the memory of the job, one more run does this, and it does not call `handle`.
- **`handle` can run two times for one delivery,** so it must be safe to repeat, with `id` as the key. One run has 8 s. As in each job, give a `db.transaction` that only some runs make a `key` of its own.
- **An error of `handle`** goes to the log with its name and its `code` only, because its text can have a part of the body.
- **The answers:** 404 for an unknown source, 413 for a body over 1 MiB, 403 for a bad signature, for a wrong time and for a source with no secret, 429 after 300 signed deliveries of the source in a minute, 400 for no id and for a body that is not UTF-8 text. A repeat gets 200 with `duplicate: true`.
- **The log has a line for a source with no secret, for a bad signature, for a wrong time and for a 429,** each at most one time in an hour for each source.
- **These stop the load:** a second source with the same name (the old code took the last one), a name with other characters than letters, digits and `-`, a part of `external` that is missing or not in it, a header with a wrong name, `Authorization` or `Cookie` as a header (no route sees them), and a call after the load.

**The classifier.** Core calls the provider in its own job. A package gives the texts and takes the result through `provideClassification`, a registry of form (b), and asks with `requestClassification`. The manifest of the package names no host and needs no `capabilities` for it. `docs/classifier.md` has the steps, the limits, the cost and the codes. A daily job deletes a row of `core/classifications` 90 days after its last result, and the labels on the records stay.

The example is an order that many users share. `widgets/order_members` has a row for each user of an order (`order_id`, `user`, `label`, `archived`), and the read rule of `widgets/orders` asks it. In `packages/widgets/server/classify.ts`:

```ts
import { db, hooks } from 'ferrobase:server'
import {
    autoActionThreshold,
    provideClassification,
    requestClassification,
} from '@tinycld/core/server/classifier'

provideClassification('widgets', {
    async options({ id }) {
        const [settings] = await db.find('widgets/settings', { where: { user: { _eq: id } }, limit: 1 })
        // The package acts by itself only for a user who chose it
        return { needsFull: settings?.archives ?? false }
    },

    async evidence({ collection, recordId, users }, { stage }) {
        // A package that asks for two collections reads the one that `collection` names
        if (collection !== 'widgets/orders') return []
        const readers: string[] = []
        for (const user of users) {
            if (await db.as(user).get('widgets/orders', recordId)) readers.push(user.id)
        }
        const order = readers.length > 0 && (await db.get('widgets/orders', recordId))
        if (!order) return []
        // One group: the texts are the same for each reader, so they share one request
        return [
            {
                users: readers,
                // `null` is an error here. An empty text is not sent
                metadata: { from: order.customer ?? '', subject: order.title ?? '' },
                body: stage === 'full' ? order.notes : null,
            },
        ]
    },

    // It can run two times with one result. The second run writes the same values
    async onResult({ recordId, user, result, preview }) {
        if (result.error !== null || preview) return
        const [mine] = await db.find('widgets/order_members', {
            where: { order_id: { _eq: recordId }, user: { _eq: user.id } },
            limit: 1,
        })
        if (mine === undefined) return
        const { option, confidence, argmaxMismatch } = result
        const [settings] = await db.find('widgets/settings', { where: { user: { _eq: user.id } }, limit: 1 })
        const isSure = confidence >= (await autoActionThreshold(db)) && !argmaxMismatch
        const archives = (settings?.archives ?? false) && option.autoAction && isSure
        await db.as(user).update('widgets/order_members', mine.id, {
            label: option.label,
            ...(archives && { archived: true }),
        })
        return archives ? 'label_archive' : 'label'
    },
})

// In the transaction of the new order: with no order there is no request
hooks.beforeCommit('widgets/orders', async ({ changes, db: tx }) => {
    for (const { operation, record } of changes) {
        if (operation !== 'create' || !record) continue
        const members = await tx.find('widgets/order_members', { where: { order_id: { _eq: record.id } } })
        const users = members.map(({ user }) => user)
        // A call takes 50 users at most
        for (let start = 0; start < users.length; start += 50) {
            await requestClassification(tx, {
                app: 'widgets',
                collection: 'widgets/orders',
                recordId: record.id,
                users: users.slice(start, start + 50),
            })
        }
    }
})
```

| Old | New |
|---|---|
| `classifier.Available(app)` | `await classifierAvailable()` |
| `classifier.Classify(ctx, app, req)` in a job of the package | `requestClassification(tx, { app, collection, recordId, users })`. Core has the job |
| `Request.Labels` | Nothing. Core reads `core/classifier_labels`: the rows of the user, else those of the organization. `options` can choose one of the two with `labels` |
| `Request.Metadata` | `metadata` of a group of `evidence` |
| `Request.FullEvidence`, a function | `body` of a group. Core calls `evidence` again with `stage: 'full'` when it needs the text |
| `Request.NeedsFull`, a function | `needsFull: true` of `options`. Core then does what the function of mail did: it compares the confidence of a label with `autoAction` with the threshold. The default is false |
| The code after `Classify` | `onResult`, one time for each user |
| `classifier.ErrorCode(err)` | `error` of the result |
| `classifier.SaveRow(app, row)` | Nothing. Core saves a row for each user before `onResult`. The old `applied_action` is the text that `onResult` gives |
| `LoadConfig(app).AutoActionThreshold` | `await autoActionThreshold(db)` |
| `POST /api/classifier/verify`, `GET /api/classifier/status` | The functions `core.classifierVerify` and `core.classifierStatus` |
| `classifier.api_key` of the settings | The secret `classifierApiKey` of core. Only the operator sets it, so the form for the key goes away |
| `classifier.status` of the settings | `state` of `core.classifierStatus`. No client writes it |

- **A shared mailbox (the mail lane).** Give all the members in one call, or in calls of 50 when there are more. Members of one call with the same labels, the same `needsFull` and the same texts share one request, as in the old code. Core compares the bytes of the requests, so no user gets a result from a text that this user may not read. Put the members with the same facts in one group of `evidence`. A fact about one member, such as "is in the contacts", splits the group, and each part costs a request.
- **The cost of a shared request** counts one time in the budget and in the spend of the month. Each row has an equal part of it in `cost_usd`. The old code gave the full cost to the first row.
- **A person gets 200 results in an hour and 1,000 in a day.** Each user that a request serves counts one, because an incoming mail has no person who caused it, and nobody must use up the limit of another. A user above the limit gets the error `too_many`, and the others are served. So a backfill of old records must go slowly: `too_many` is not tried again.
- **`evidence` runs before each request,** so it reads the access of now. A user in no group gets no request and no result. It must not write, and it must not put the texts in a payload, a row or a log.
- **`onResult` can run two times** for one result, and at most 5 times when it throws. So it must be safe to repeat. An error for one user does not stop the others.
- **`onResult` must look if the label is still there,** such as before it writes `option.label` in a relation. A person can remove the label while the request waits, and the result still names it.
- **An automatic action needs four things:** `preview` false, `autoAction` of the label, a confidence from `autoActionThreshold(db)`, and `argmaxMismatch` false. The old field was `ArgmaxMismatch`. When it is true, the answer contradicts itself, and a package must not act by itself.
- **The functions run in a job of core with the `ferrobase:server` of the package.** `db`, `kv` and `jobs` are those of the package. But a `fetch` in them uses the grant of core, `fetch: ['*']`, which is each public host, and the manifest of the package does not show it. A job of the package uses the grant of the package.
- **Where to call `requestClassification`:** in a `beforeCommit` hook (as in the example) or a `before` hook with the `db` of the hook, in `db.transaction` of a job or an `after` hook, or in `ctx.admin.db.transaction` of a route. A `before` hook has 100 ms for each record, and the `beforeCommit` hooks of a collection have 100 ms for all the records of a write together. So ask for 20 records at most in one write. For a backfill, use a job with a transaction for each record.
- **`collection` must be one of the package,** or `requestClassification` throws. Core cannot know which package calls it: `app` is what the caller says. The packages trust each other.
- **A text of `metadata` must not be `null`.** Give an empty text, which is not sent.
- **An error of `options` or `evidence` is tried again,** five times in all, in 2.5 minutes. Then the result is `package_failed`, or the first answer in the second stage. An error of `options` is only for its user.
- **A record that changes while its request waits** is not classified again. A second `requestClassification` for the same record and user starts nothing until the result is there.
- **The registry of `evidence` stops the load** for a second source of one package, a wrong name, a part that is no function, and a call after the load.
- **A setting is a JSON number.** The old code also took a number in a text. Now a text gives the default.

The screens of a package that classifies:

| Old | New |
|---|---|
| `<TaxonomyEditor>` of `@tinycld/core/components/classifier/TaxonomyEditor` | The same component and props, from `@tinycld/core/client/components/classifier/TaxonomyEditor`. It needs a screen that scrolls. It asks before the user leaves the page with labels that are not saved, so its screen needs no `useLeaveGuard` for them. A change of `app`, `scope` or `isVisible` is no move of the page: it drops the typed labels with no question |
| `useTaxonomy(app, scope)` with `save.mutate({ rows })` | `save.mutate({ rows, loaded })`. `loaded` has the rows that the form started from, so the save keeps what another person changed. A row that another person removed comes back only when the user changed it. With a third argument `{ setError, getValues }`, the form gets the refusals |
| A row `{ name, assignWhen, autoAction }` | It also has `id`. A new row gets `newId()`. A row of a `TaxonomyPreset` has none |
| `useClassifierAvailable()`, a boolean | `{ available, isKnown }`. Show no state while `isKnown` is false |
| One label is enough | At least two: the server does not start a classification with one |

- **`app` is the name of the package,** the same text as in `provideClassification` and `requestClassification`.
- **Show `scope="org"` only to an owner or an admin.** The server refuses each other user, and the editor then shows the refusal only after the save.
- **A label with the same name is used again,** in the same scope and with any case. A new name of a row does not change the name of its label.

The screens of a package with rules of its own:

| Old | New |
|---|---|
| `<RulesPanel>` of `@tinycld/core/components/rules/RulesPanel` | The same component and props (`scope`, `pkgFilter`, `canEdit`), from `@tinycld/core/client/components/rules/RulesPanel`. It holds its dialogs itself |
| `useRulesUiStore`, `openCreate(scope, nextOrder, presetPkg, preset)` | Gone. Render `<RuleBuilder isOpen onClose scope presetPkg preset />` of `@tinycld/core/client/components/rules/RuleBuilder`. With `ruleId`, it opens a rule. The save gives the position, so there is no `nextOrder` |
| `FORM_SUBMITTED_TRIGGER` | `@tinycld/core/client/lib/automation/form-trigger` |
| `use-labelled-records` | Gone. A live query cannot search in a text. `record-choices.ts` of core loads the records that the picker shows, and the picker searches in them |

- **Give `canEdit` for `scope="org"` only to an owner or an admin.** The server refuses each other user.
- **Mount `RulesPanel` in a screen that scrolls.** The list does not scroll by itself.
- **A row of a `SortableList` has no hook for data.** Its copy during a drag is above the providers, so `usePackage`, a live query or a mutation hook in the row ends the app at the first drag. Call the hooks in the list, and give the row props.

**The terms of a package.** The owner must accept them before the app shows the package. One module of the package, `packages/widgets/terms.ts`, gives them to the client and to the server, so the two always have the same version:

```ts
import type { PackageTerms } from '@tinycld/core/shared/lib/terms'

export default {
    // A new value asks the owner again
    version: '2026-11-01',
    // Markdown
    body: 'You agree to feed the widgets once a day.',
} satisfies PackageTerms
```

```ts
// manifest.ts
server: 'server/index.ts',
client: { slots: { 'core.terms': 'terms' } },
```

```ts
// server/index.ts
import { provideTerms } from '@tinycld/core/server/terms/registry'
import terms from '@tinycld/widgets/terms'

provideTerms('widgets', terms)
```

| Old | New |
|---|---|
| `terms: { version, file }` of the manifest | The module `terms.ts`, with the text in it. The version has the same rule: 1 to 50 letters, digits, `.`, `_` or `-` |
| `pkg_terms`, `terms_version` and `terms_accepted_version` of the registry | Nothing. The newest acceptance in `core/terms_decisions` is compared with the version of the build |
| `useTermsBlocked`, `useTermsOpen` | `usePackageGate`, `useOpenPackages` of `client/internal/lib/closed-packages`, only in core |

- **Do both.** With only the slot, the package is closed and the server refuses each decision (`unknown_package`). With only `provideTerms`, the package is open and nobody is asked. `pnpm run check` fails for a package with one half (`scripts/package-terms.mjs`). It reads the source: write `'core.terms'` in `manifest.ts` itself, and the call at the top of a file that the server entry imports. It does not see a call that never runs.
- **Give one entry to the slot.** With two, the app cannot know which text the owner must read. The package stays closed, with one line in the log.
- **Import `terms.ts` in the server entry by the npm name of the package,** and not as `../terms`. A file that server code imports by a relative path is server code for the build, and the web build then stops with `server_code_imported`. `scripts/package-terms.mjs` finds this import in a file with the call.
- **Import no client code and no Markdown file in `terms.ts`:** the server entry imports it too.
- **The version is compared for equality only.** A version that comes back after the owner accepted another one asks again.
- **Terms that are not valid** stop the load of the server code. In the client they keep the package closed, with one line in the log (`core.terms`).
- **A decision:** the owner makes it, and nobody changes or deletes it. A hook of core gives `decided_at` and refuses with a reason: `unknown_package`, `not_current` (the client and the server have different versions, so the user must load the app again) or `already_accepted`.
- **The seed of the package** can write a decision with `ctx.put('core/terms_decisions', { id, package, terms_version, decision, user })`. The hook checks it too. Give no `decided_at`. The seed is server code too, so it imports `terms.ts` by the npm name of the package. `tests/fixtures/packages/termsstub` is an example.
- **The owner decides in Settings → App terms,** or at the address of the package. The start page opens that list one time for each load of the app while a package has no decision. A package has no code for it.
- **An app that is open stays open.** When this app knew an acceptance one time, a new version of the terms, or a loss of the decisions, does not close the package: the user keeps the page and the text that is not saved. Settings → App terms still shows the terms as accepted. Only a native app with an old build gets to this state, because a web page loads again with a new build.
- **It closes** when the app loads again with terms that nobody accepted, or with decisions that it cannot read. The same is true after a change of the user or the server, and after the app opens its connection again for the same user. It closes at once when the owner hides the package. When a native app with an old build starts again after the acceptance of a newer version, it shows its old terms, and `Agree` gives `not_current` until the app gets its update.
- **A link in the terms opens outside the app,** also one to a page of this server. A `help://` link does nothing.
- **The server does not enforce the terms.** Only the client closes the app (owner decision, 2026-11-23: `docs/plans/2026-11-23-package-terms-part1.md`, line 5, on `main`). The server refuses no record, file, route, search or report because of terms, and the rules, jobs and webhooks of the package run. So the terms are no access control. Core hides in the client what belongs to a closed package, with `usePackageGate` or `useOpenPackages`: a report, for example. One question to the owner is in "Open items".

**Form hosts.** A form host is a kind of record that a person fills with a form that an owner or an admin can change. The old `formHosts` of the manifest is now two calls with the same data. The example is `tests/fixtures/packages/formsstub`.

1. Put the hosts in `packages/widgets/shared/hosts.ts`, as plain data of the type `FormHostDefInput` of `@tinycld/core/shared/lib/forms/host`. Both sides import this file. **In server code, import it by the npm name** (`@tinycld/widgets/shared/hosts`): a relative import makes it server code, and the build of the app then stops with `server_code_imported`.
2. In the server code, call `bindFormHost` for each host at the top level of a module. It provides the host and binds all its hooks.
3. In the client, give one entry to the slot `core.formHosts`. Its default export is a `FormHostContribution`: the hosts, and `ui`, which loads the components of the custom built-ins only when a form shows.

```ts
// packages/widgets/server/index.ts
import { hooks, log, reject } from 'ferrobase:server'
import { bindFormHost } from '@tinycld/core/server/forms'
import { orderHost } from '@tinycld/widgets/shared/hosts'

// Gives the host, which `hostRowProblem` takes
const order = bindFormHost({ hooks, reject, log }, orderHost)
```

- **For a host with files, a `beforeCommit` hook of yours that writes the record comes before `bindFormHost`:** the hooks run in the order of their registration, and the other order fails each such write. The log of the server names both collections.

```ts
// manifest.ts
peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' },
client: { slots: { 'core.formHosts': 'client/form-slot' } },
```

```ts
// packages/widgets/client/form-slot.ts
import type { FormHostContribution } from '@tinycld/core/client/lib/forms/host-ui'
import { orderHost } from '../shared/hosts'

const contribution: FormHostContribution = { hosts: [orderHost], ui: () => import('./form-ui') }

export default contribution
```

- **The hooks of core write nothing.** The record and the rows of its tables are written by your screen, in one `atomic`. See "Edit form of a form host".
- **The collection of a table is yours, so its checks are yours.** In a `before` hook of the line collection, check each row with `hostRowProblem(host, table, row)` and compute the computed cells: a client can send anything. In a `beforeCommit` hook, compute a computed column over rows.
- **Such a column needs a field rule,** and a test that a client write with a value that is not the default gets `rule_denied`. See "Computed field".
- **A bad host.** The server refuses it first: `bindFormHost` throws at its load, so the server does not start. The client leaves such a host out and reports one `log.error` of `core.formHosts`; you see that only when the two sides do not have the same data. Of two hosts with one key, the client keeps the first one.
- **`useFormHosts()`** of `@tinycld/core/client/lib/forms/use-form-hosts` gives `{ hosts, isReady, isFailed, retry }`. The hosts of core are there at once, those of packages with `isReady`. `useFormHost(key)` gives `undefined` until then.
- **A new record with rows:** `saveNewRecord` of `@tinycld/core/client/lib/new-record`, with the rows in `values` and in `rows`, and an `atomic` in `insert`. See "Form over a stored row".
- **The form column is a relation,** `form: relation('core/forms', { onDelete: 'restrict' })`, beside `fields: json()`. With a text column, a form that records use can be deleted, and their custom fields then have no definition.
- **`hostRowProblem` checks only the required cells and the kind of a row.** Check the options of a choice and the limits of a number in your `before` hook.
- Guard the collections of your package with `guardPackageWrites` of `@tinycld/core/server/pkgaccess`, as `formsstub` does: see "Package access".
- **The key of a host starts with the name of its package,** the one of its `collection`. The server refuses another key at its load.
- **A file of a package that did not come:** `useFormHosts()` has the other hosts, with `isFailed` and `retry`. Show a load error with them, not "not found".

**A source of reports, and a report that comes with a package.** Valid from the pull request of the report engine. `packages/widgets/server/reports.ts`, and `index.ts` has the line `import './reports'`:

```ts
import { routes } from 'ferrobase:server'
import { provideReportSource, provideShippedReport } from '@tinycld/core/server/reports/registry'

provideReportSource(
    { routes },
    {
        key: 'widgets.orders',
        label: 'Orders',
        reads: { collection: 'widgets/orders' },
        fields: [
            // `column` is the field of the collection, when it has another name than the key
            { key: 'number', label: 'Number', type: 'text', column: 'title' },
            { key: 'sent', label: 'Sent on', type: 'date', column: 'sent_at', aggregates: ['min', 'max'] },
            { key: 'total', label: 'Total', type: 'money', aggregates: ['sum', 'avg'], currency: 'currency' },
            { key: 'currency', label: 'Currency', type: 'text' },
        ],
        links: [
            // `field` is the relation of this collection. A `toMany` link has `backField`, the relation of the other one
            { key: 'team', label: 'Team', target: 'widgets.teams', cardinality: 'toOne', field: 'team' },
        ],
        aliases: { amount: 'total' },
    }
)
// The target of the link. Without this source, `widgets.orders` is left out too
provideReportSource(
    { routes },
    {
        key: 'widgets.teams',
        label: 'Teams',
        reads: { collection: 'widgets/teams' },
        fields: [{ key: 'name', label: 'Name', type: 'text' }],
        links: [],
    }
)
provideShippedReport({
    key: 'widgets.orders_by_team',
    title: 'Orders by team',
    spec: { version: 4, source: 'widgets.orders', columns: [{ id: 'number', path: [{ field: 'number' }] }] },
    revision: 1,
})
```

| Old | New |
|---|---|
| `reports.RegisterSource` | `provideReportSource({ routes }, source)` |
| `reports.RegisterShipped` | `provideShippedReport(report)`. `spec` is an object |
| `Collection`, or `Parts` with `Columns` and `Values` | `reads: { collection }`, or `reads: { parts: [{ collection, columns, values }] }` |
| `Admit`, `Heading`, `Currency`, `FiscalStartMonth` with `app` and the request | `admit`, `heading`, `currency`, `fiscalStartMonth` with one `reader`: its `user`, its `db`, and `query`, the query of the address. `reader` is the person who runs the report, never its owner. `admit` throws `new ReaderRefused(403, 'The text for this person.')` |
| A rule that reads the query of the request (`registerReportQuery`: now `query` of `core.reportHost`, below) | `scope(query)` of the source. It gives conditions such as `[{ field: 'branch', equals: query.branch }]`, and each read of the source has them, also by a link, in a lookup and for the options of a param. No condition, or an undefined or empty value, gives no row. `scope` only takes rows away: who may see a row is still the work of the read rule |
| `FindViewableRecord` | `reader.db.get('widgets/teams', id)`. It gives null for a record that this person may not see |
| `CheckSources` in a Go test | Nothing: `pnpm run check` does it |
| `registerReportRoutes`, `registerReportQuery`, `registerOpenTarget` in the client | One entry of the slot of data `core.reportHost` (below) |

The manifest of the package needs `peerVersions: { ferrobase: '>=0.0.1 <1', core: '^1.0.0' }`.

**What the client of a package tells core about its reports.** No code of a package runs at the start of the app, so no `register…` function is there. A package gives one entry of the slot `core.reportHost`. A package that draws its reports on its own routes also needs some route files. The entry, `routes.hosts`, the route files and the states while the entry is not there: "Drawing a report on a package's own route" and "What a package tells core about its reports" in `docs/packages.md`.

- **A source can also have `notLive`,** when it is too large to read again at each change: an open report then runs again only when the person asks. A shipped report with `live: true` is live also then, while it has the shipped definition.
- **`watch` of a source** names the collections that `admit`, `heading`, `currency` and `fiscalStartMonth` read. A change in one runs an open report again.

- **A report runs at an address of the package of its source,** such as `/api/widgets/reports/run`, because only the package can read its collections. So give the `routes` of the package. The first call makes the addresses.
- **A file of a report** comes from `/api/widgets/reports/export`, with the rights of the person who asks, as a run. It needs a saved report. A CSV or an Excel file has at most 50,000 rows, and a PDF 10,000, with at most 50,000 cells. A cell of an Excel file has the first 32,767 characters of a text, and a CSV has them all. The log of the organization has each file as `report.export`.
- **A person sees only the sources of the packages that this person can open** (`packageAccessOf` is not `none`), and no link to another source.
- **The key of a source starts with the name of its package, and never changes:** saved reports hold it. For a new key of a field or a link, put the old key in `aliases`. An old key names a key of now, and never another old key.
- **A field of type `money` is an `int` with the cents.** Its currency comes from the text field that `currency` names, or from the function `currency` of the source. With neither, the source is refused.
- **A field of type `date` or `datetime` reads a `date`.** For a day that is stored as the text `2026-08-11`, add `textDay: true`.
- **A field with a `read` rule can be in a source.** It is null for a person who may not read it.
- **A source with an error is left out,** with each source that links to it, and the log has the reason (`reports.sources`). The other sources stay. `pnpm run check` finds the same errors. It also finds what the server cannot see: a collection, a field or a relation that the schema does not have, a field with the name of a table such as `users`, and a key that starts with the name of another package. Only a key that is not `<package>.<name>`, a key that is there two times and a call after the load stop the load.
- **An amount of a summary and an amount of its lines** are in one currency for the engine only when the currency field of one has `sameCurrencyAs: '<source>.<field>'`.
- **A shipped report is in the database after a job** (`core-reports-build`), which the build hook of core enqueues at a new build. A read of the reports enqueues it too, when the hook could not: before the hook ends, in `ferrobase dev` (one build id for all code), and after a first start. A report belongs to the oldest owner, or else the oldest admin. With neither, nothing ships.
- **A higher `revision` replaces the title, the description and the definition,** also what a person changed. The owner, the publishing and the shares stay. With no higher revision, a change of the package has no effect.
- **A report that the server would refuse is left out,** with a line in the log (`reports.shipped`). `pnpm run check` finds it.
- **A shipped report cannot be deleted while it can run.** The same job marks each saved report that cannot run (`broken`), also a shipped one whose package is gone, and then it can be deleted. A change of the check of a definition needs a higher `CHECK_VERSION` in `internal/reports/build-hash.ts`, so that the job looks at each report again. A report whose check ends the memory of the call gets no mark: a note in `kv` makes each later check pass it, until a save gives it another version.

**A read rule that keeps the indexes.** Valid from the pull request of the report engine. A report reads the collection of a source with `read.table`, so the read rule of the collection is a part of each statement. The text below is right from the pin `c3f57962b` on.

- **A collection whose rule hides rows from the reader has a barrier.** The server puts it there for each statement that can raise an error, and each statement of a report can. So no expression of the statement runs on a hidden row, and no error tells that such a row exists. But no condition of the statement gets to an index of the table either.
- **So the engine gives its conditions to `read.table` as a filter,** the second argument. The server puts it beside the rule, below the barrier, where an index can serve it. A package has nothing to do for it, with one exception: `maskedColumns`, below.
- **For a joined collection, the engine reads the ids first.** A join on a key of a collection with a barrier and no filter reads the whole collection: about 170 ms for 250,000 rows, for each join, also when the report has 100 rows. So a small statement before gives the ids, and they are the filter. This is only for a report with a condition that an index can serve, and at most 2,000 rows. With more, the engine reads the joined collection whole, one time. The server takes 100 values in one filter, and 256 nodes. So a long list is one read of the collection for each 100 ids, joined with `UNION ALL`.
- **A range of more than 100 days, or one with an end and no start, uses no index** when no other condition is there. For so many rows, SQLite needed three times as long with an index that starts with another field. A range with a start and no end uses an index.

One form of a rule is slow in a different way: the server cannot make a plain filter from it, and it runs a subquery for each row that it reads.

```ts
// Fast: each field of the row is compared directly with a field of the grant
read: row =>
    exists(access, grant =>
        and(eq(grant.user, user.id), eq(grant.company, row.company), eq(grant.branch, row.branch))
    )

// Slow: `rate` is a `real`
read: row => exists(access, grant => and(eq(grant.user, user.id), eq(grant.rate, row.rate)))
```

- **Why.** For the fast form, the server reads the grants of the user one time, and the rule is then a plain filter: `company IN (…)`, or a list of pairs for two fields. For the slow form, the rule stays a subquery.
- **These forms are fast too:** `eq(row.owner, user.id)`, an `or` or an `and` of fast parts, and an `exists` with `through` whose fields of the row are all outside of the `through`. Two `exists`, one for the company and one for the branch, are not the same rule as one with both: a grant for company A, branch 1 and a grant for company B, branch 2 then also open company A, branch 2.
- **An empty field of a grant opens rows.** An `exists` matches null with null, and an empty text with an empty text. So a grant with no branch opens each row with no branch. When this is wrong, a `before` hook refuses such a row and such a grant.
- **A field that only server code sets** needs `fieldRules: { scope: { write: () => or() } }`. When it is `required` too, give it a default, `text({ required: true, default: '' })`: the server looks for a missing field before the `before` hook runs (`field "scope" is missing`). `packages/core/server/reports/registry.test.ts` proves both.
- **The two compared fields must be stored in the same way,** both as text or both as an integer (`int`, `date`, `bool`). A `real` gives the slow form, and so does a field of the row in the `through`.
- **A slow part that is not used for a role does no harm for that role.** `or(eq(user.role, 'admin'), <slow part>)` is fast for an admin and slow for a member.
- **A small collection** can have the slow form: the cost is one subquery for each of its rows for each use in the statement.
- **A column with a `read` rule of its own needs a place in `maskedColumns` of the source.** The server refuses a filter on such a column (`invalid_request`), and server code cannot read the schema. The report then works, and a condition on this column uses no index. `pnpm run check` finds a column that is not in the list, and one that is there for nothing.
- **An expression that a user writes never stands beside the rule,** for example a formula in a report. The barrier of the server keeps it from a hidden row. But it would also run on rows that the report leaves out, and an error for one of them would stop the report. So it reads only from a common table expression of the rows of the report, and that expression has two barriers of its own: `WITH v AS MATERIALIZED (SELECT … FROM ${read.table(…)} … WHERE <stored fields against bound values> LIMIT -1) SELECT <the user's expressions> FROM v …`. `MATERIALIZED` and `LIMIT -1` each keep SQLite from moving an outer condition into `v`. Do not put a user's expression in the `WHERE` of `v`. Each collection that the expression reads needs its own `v`.

The indexes of a large collection of lines:

- Start with the fields that each report filters: the account, then the date. For totals, add each field that the totals read, and the field of the rule. The totals then come from the index alone. `id` can be only the last field.
- For the reports, do not make an index of only the field of the row that an `exists` names (`company` above). The server keeps this filter out of the choice of the index.
- For the same reason, do not put this field FIRST in an index: SQLite does not use such an index for the filters of a report. Put it after the account and the date.
- The two items above are not for a plain rule such as `eq(row.owner, user.id)`. SQLite can use an index that starts with `owner` for it.
- The longer index saved little in the one report that measured it: the Balance Sheet takes 332 ms with it and 363 ms without it. Other reports are not measured. For a new collection, start with `(account, date)`, and add the longer one when a measurement shows a gain. This is no reason to remove an index that a package has.

**The check.** `slowRuleOf(schema, collection)` of `@tinycld/core/server/reports/slow-rule` reads the compiled rule in the default export of `schema.ts`. It gives null for a fast rule, and a text with the reason for a slow one. It needs no server, no reader and no rows. It finds a slow part also when the plan of one reader does not show it: for a reader with no grant, or with another role, the server leaves that part out. It does not know the type of a field of another package, and takes it as the same type. `pnpm run check` calls it for each collection of each source of a package (`scripts/report-sources.mjs`), so a package has nothing to do for it. A slow rule fails the check. For an exception, give the reason in the source: `slowRule: 'the collection has less than 100 rows'`. The check also refuses an exception that the source does not need. `packages/core/server/internal/reports/testing/rule-forms.ts` has an example of each fast and each slow form.

The start of the server cannot refuse a slow rule: the build refuses an import of `schema.ts` in server code, and server code cannot use `db` at its load.

**Look at the plan of a report** with `read.explain(statement)`, as a member who has grants:

| In the plan | Meaning |
|---|---|
| `SEARCH r USING INDEX …` | Good. `COVERING INDEX`: the table itself is not read |
| `CORRELATED SCALAR SUBQUERY` with the same `parent` as a `SCAN r` or a `SEARCH r` | The slow form of the rule |
| `CORRELATED SCALAR SUBQUERY` with another `parent` | A subquery of the statement itself. It says nothing about the rule |
| `SEARCH (subquery-N) USING AUTOMATIC COVERING INDEX` | SQLite made a temporary index, because it could not use one of the collection |
| `SCAN r` alone | All rows are read. This is right for a report of all lines, and it is the cost of a join with no filter |

**Make a registry of form (b).** Look at `packages/core/server/internal/automation/`:

1. `entries.ts` has the list, and `checks.ts` finds what is wrong with an entry. They do not reach `ferrobase:server`, because the public file imports them. Each start of the server code fills the list again, so it is not state that a call leaves for the next one.
2. `server/<area>/registry.ts` is the public file, with only the functions and the types that a feature uses.
3. `index.ts` gives the entries of core, with the objects of core.
4. The first read closes the list. Ferrobase itself refuses `hooks` and `rpc.define` after the load (`unavailable_here`), but an entry with no hook needs this second check.

**Open: the rights (G35).** A function of a package that core calls runs with the `ferrobase:server` of that package, so it has the access of that package and not the access of core.
## Storage limit

The organization and each user can have a limit of the bytes that they store. The operator sets the limit of the organization (`FERROBASE_PKG_CORE_ORG_STORAGE_LIMIT_BYTES`), and a manager sets the limit of each user in **Settings → Storage**, which also shows the use of each user. Two owner decisions: the limit of the organization is a setting of the server and not a row of `settings` (the old `core` / `org_storage_limit_bytes`), and a row of `settings` has no delete, so the value 0 removes the limit of each user. A package that stores files, or other data that counts, names its collections in its server entry:

```ts
import { cron, hooks, jobs, log, reject } from 'ferrobase:server'
import { registerStorageSources } from '@tinycld/core/server/quota/storage-source'

registerStorageSources({ cron, hooks, jobs, log, reject }, [
    { package: 'widgets', collection: 'widgets/files', sizeField: 'size', ownerField: 'owner' },
    // Shared data has no owner: only the limit of the organization counts it
    { package: 'widgets', collection: 'widgets/messages', sizeField: 'bytes' },
])
```

**A peer holds the bytes.** `collection` can be of a required peer, and then `package` is still the caller:

```ts
// `sprockets` is a required peer. A change of `used` there counts for `widgets`
{ package: 'widgets', collection: 'sprockets/boxes', sizeField: 'used', ownerField: 'owner' },
```

A collection without the prefix `<package>/` is one of a peer, and it gets **no hook**. A hook runs in the writes of the peer: when it refused or failed, so did the write, and a mail server then refused an incoming mail. So:

- A write of the peer is never refused by this limit.
- Its bytes count only at the recount, which runs each hour (at minute 10) for a call with a source of a peer. Until then a counter can be too low or too high by the writes of the peer. A new installation also has its first number then.
- The bytes count against the limits, so they can stop the writes of the packages with own sources.
- After a delete in the peer, an own write can still get `storage_full` for up to 1 hour, although there is space. The space comes back at the next recount.

**When no one field says whose the bytes are**, a source of a peer has `bytesByUser` in place of `ownerField`:

```ts
{
    package: 'widgets',
    collection: 'sprockets/boxes',
    sizeField: 'used',
    // The bytes of each of `ids`, at most 99 users. `db` is the transaction of the recount, with full authority
    bytesByUser: async (db, ids) => bytesOfKeepers(db, ids),
}
```

- It gives a `Map` from the id of a user to bytes. A user with no bytes can be absent: the counter of that user goes to 0.
- The total of the organization stays the sum of `sizeField` of all rows. It does not use the function, so a change of who counts never changes it.
- A user who is not in `ids`, or a number that is below 0 or not whole (also `NaN` and `Infinity`), is an error: that part of the recount fails, and the job runs again. A number above `Number.MAX_SAFE_INTEGER` counts as that number.
- Decide who counts from all the data, not only from `ids`: else two parts can both count the same bytes.
- The function runs while the transaction holds the only writer, for each 99 users. Read with a fixed number of calls, not with one for each row or user, and give each `find` a `limit`.
- A collection of the package itself cannot have it, because its hooks count from `ownerField`. A source with both is refused too. Each is an error when the server loads the code.

All sources of one call have the same `package`. Core cannot check `package`: it must be the name of the calling package. A wrong name makes the recount of one package overwrite the counters of another. Ferrobase refuses a collection of a package that is no peer only when the recount reads it: the server starts, and the job fails with `collection_not_a_peer`. Only one package of the app may count a collection, its owner included: core does not check this, and with two, each byte counts two times. For the index of such a collection, see below.

| Old | New |
|---|---|
| `quota.RegisterSources` | `registerStorageSources`, one call for each package with all its sources |
| `Slug`, `Collection`, `SizeField`, `OwnerField` | `package`, `collection` (an address), `sizeField`, `ownerField` |
| A sum of all rows at each write | A counter for each package and for each of its users, in `core/storage_usage`. A `beforeCommit` hook of the package writes it in the transaction of the change of an own collection. The recount counts a collection of a peer |
| The status 413 | The error `rejected` with the reason `storage_full` and the field `sizeField` |
| `GET /api/storage-headroom` | `useStorageHeadroom()` of `@tinycld/core/client/lib/quota/use-storage-headroom`. Call `refresh()` after a write of files |
| `uploadRefusal` of a package | `uploadRefusal(size, { availableBytes, maxFileBytes })` of `@tinycld/core/shared/lib/quota/upload-refusal` |

**Ask before a write.** A write over the limit is refused by itself. When a package must know it earlier, for example to answer a file client with the status 507 and a text, it calls `storageRoom` with a `db` of full authority: `ctx.admin.db` in a route or a function, and `ctx.db` in a job or in a registry function (such as `dav.hooks`), which has no `ctx.admin`:

```ts
import { storageRoom } from '@tinycld/core/server/quota/storage-room'

const room = await storageRoom(ctx.admin.db, { package: 'widgets', user: ctx.user.id, bytes })
if (!room.hasRoom) return new Response(room.message, { status: 507 })
```

The answer is `{ hasRoom: true }`, or `{ hasRoom: false, code: 'storage_full', message }` with the text of a refused write. `user` is the owner of the new bytes, or null for shared data. It asks the check of core itself: it counts the bytes in a transaction and undoes it. So it takes the writer for a short time, it cannot run inside a transaction, and it holds no room for the write that follows.

The schema of the first source:

```ts
const fileFields = {
    name: text({ required: true }),
    size: int({ required: true }),
    owner: relation('users', { onDelete: 'cascade' }),
}
const isMine = (row: RowProxy<typeof fileFields>) => eq(row.owner, user.id)

// in defineSchema
files: collection({
    fields: fileFields,
    // The recount needs this index
    indexes: [{ fields: ['owner', 'size'] }],
    rules: { read: isMine, create: isMine, update: isMine, delete: isMine },
}),
```

- **The schema.** `sizeField` is an `int`. `ownerField` is a relation to `users`. The index `['owner', 'size']` is a must, and a source with no owner must have the index `['bytes']` (its `sizeField`). With an index of the owner only, the recount failed at 500,000 rows.
- **A collection of a peer has the indexes of the peer.** A package cannot add one. A small collection needs none: the recount then reads each row. Measured on an idle development machine, with no index on the size field: rows of four short fields passed at 6,000,000 and failed at 8,000,000 (`hook_timeout`), and rows with 4,000 bytes of text passed at 1,000,000, which is the most that was measured. A busy machine fails earlier. For a collection that can have hundreds of thousands of rows, ask the peer for the index.
- **The rules must control the owner.** Core counts the owner that the row names. A row with no owner counts only for the organization, and a row with the owner B counts for B. So a user who can choose the owner passes the own limit, or fills that of another user. The create rule makes the sender the owner. The update rule reads the old and the new row, so it also refuses another owner and null. When other users can also change the row (a shared file), a rule cannot do this alone: refuse a change of the owner in a `guard`, or in a `before` hook that tests `user !== null` and compares `record.owner` with `old.owner`.
- **What the user sees.** The write fails, and the form shows the text at `sizeField`: "User storage limit exceeded: 4.0 GB used of 5.0 GB limit, 1.0 GB available but 2.0 GB requested". The text starts with "Organization" when that limit is passed, and that check is the first.
- **What is refused.** Only a write that makes a counter larger, also one of a job. A delete and an update to a smaller size always pass, so a user over a new, lower limit can make space. A change of the owner counts for the new owner. The changes of one collection in one transaction count together. Those of two collections do not: when one transaction deletes from one and adds to the other, the limit can refuse it.
- **A changed client can lie about the size** until G60 closes. The size is what the client sends, and a size below 0 counts as 0. A size that is too small passes the limit. A size that is too large, with no file, fills the organization, and then nobody can add a file. A limit for each user makes this effect smaller.
- **A counter stops at `Number.MAX_SAFE_INTEGER`** and logs the warning `quota.count`. With no limit, one user can reach it, and the writes of the others continue. With a limit, a full counter counts as over the limit.
- **A full counter is not exact.** When the very large file is deleted, the counter is too low until the next recount, and a limit that is set in this time passes too much. To repair it at once, enqueue the recount: `jobs.enqueue('storage-recount', {})`.
- **Many new owners in one transaction take time.** The hooks of one transaction have 100 ms for each collection. A write of files for 120 owners with no counter took 22 ms. Divide an import for many hundreds of new owners into more transactions.
- **Raw SQL runs no hook,** and the counter does not change. The same is true for the rows that go with a user whom a seed removes. The job `storage-recount` of the package runs each day at 04:10 UTC (each hour with a source of a peer, and then it sums all sources of the package), and corrects the counters. With only own sources it logs a warning (`quota.recount`) with the difference. With a source of a peer it logs no difference, because one is normal there. After an import with raw SQL, enqueue it: `jobs.enqueue('storage-recount', {})`.
- **The recount holds the only writer** while it sums, and a transaction ends after 1 s of CPU time or 3 s of clock. So it has one transaction for at most 99 users, and a last one for the total. It reads the ids of the users before that, with `idPagesOf`, and never their rows: a user can write a very large text in the own row. When one fails, the parts before it stay corrected, and the job runs again from there. A list of ids comes in parts, and a transaction ends with its part, so 5,000 users had 58 to 139 transactions. That is the most that was measured: the full job took 0.2 to 1 s, and one time 4.3 s on a busy machine. A run ends after 10 s. Times with the index on a development machine under heavy load, with 10 and with 1,000 owners:

| Rows | The total | The slowest part of 99 users | The full job |
|---|---|---|---|
| 100,000 | 13 to 22 ms | 13 to 67 ms | 0.1 to 0.5 s |
| 500,000 | 60 to 182 ms | 92 to 501 ms | 0.2 to 3.0 s |
| 1,000,000 | 115 to 575 ms | 188 to 331 ms | 0.3 to 1.9 s |

The total was not measured above 1,000,000 rows. When a run fails, the job runs again, five runs in all:

- **The limits.** One part has 1 s of CPU time, and can hold the writer for 3 s, from the time when its transaction has the writer. A limit also stops a sum that runs. The full run has 10 s, and this time includes each wait for the writer and for a runtime.
- **A part that fails** logs the error `quota.recount` with the part, the attempt and the cause. The `reason` of the cause names the limit: `db_transaction` is the 1 s of CPU time, `db_transaction_wall` is the 3 s of clock, and `record` is the 100 ms of CPU time of the hook of core on `core/storage_usage`.
- **A run that the server cuts** (the 10 s, the memory limit, the end of a runtime) cannot log its cause. The cause is in `job_attempt_failed`, a warning. The next run starts with the error `quota.recount`, which says that the run before it did not end well.
- **After the fifth failure** the job is `failed`, and the log has the error `job_failed`. When the server stops during the fifth run, the job is also `failed`, but the log has only an `info` line. The counters that no part corrected stay as the writes made them, until the recount of the next day.
- **After a hook passes its limit, the next writes wait** (G92). The server loads its code again. A write that gets this runtime holds the only writer in this time, so all other writes wait too. The load does not count in the 100 ms. In 112 client writes and 112 jobs just after such a time-out, on a busy machine, none was refused. The wait was as long as the load: at most 0.4 s with the code of core and a small package, and 4.7 s when we made the load 4.5 s long. So do no long work at the top level of a server module.
- **A load that is longer than the limit of the clock for hooks (5 s) refuses the write** with `hook_timeout`, and the log names `hook_wall`. The client does not send the write again, so its user gets the error. A job gets it too. As read in the code, not run: in a `db.transaction`, such as a part of the recount, the wait for the load counts in the 3 s of clock.
- **To see each failure**, use the level `warn`: `ferrobase logs --data <dir> --level warn --grep recount`. It finds the lines of the job and those of the server.

- **The list of Settings → Storage** comes from the function `core.storageUseByUser`, in pages of 50 users. The place of the last user (bytes, name, id) starts the next page. The answer is not live. One queue in the hook starts each read, so a next page and a change never stop each other. The open pages are read again when the total of a package changes, when a user changes, and when the screen gets the focus. At least 2 s are between two reads after such changes. A new owner of a file changes no total, so it shows only after the focus. Each call is one SQL read with the rules of the caller. It reads all counters and all users, and only the page goes to JavaScript, so the number of users has no limit of its own. A call has 10 s. With 3 counters for each user, on a busy development machine, the median of 20 calls was 48 ms with 10,000 users, 61 ms with 20,000 and 149 ms with 100,000. The slowest call took 192 ms. A late page costs the same as the first one. Ten calls at one time with 100,000 users took 1.3 s.
- **A test that sends writes in parallel** waits for each one, also after a refusal (`Promise.allSettled`). `Promise.all` ends at the first refusal, and the other writes then land in the next test.

- **Core has its own source:** the files of web forms (`core/form_submission_files`, with no owner). Core has one `registerStorageSources` call, in `server/internal/quota/index.ts`, and a new file collection of core goes into its list. A public route that stores such a file gives its own text for `storage_full`: the text of the limit names the use of the organization.

## Seats

"The seat rule" in the README of Ferrobase. Core has the one hook of the app, in `packages/core/server/internal/quota/seats.ts`. A package adds no second one. The numbers and the write are in one transaction, so two invites at the same time cannot take the last seat together.

- The limit is the setting `maxUsers` of core. 0 and a negative number are "no limit". The server does not start with a value that is not a whole number.
- `packages/core/shared/internal/lib/quota/seat.ts` says which role takes a seat, for the hook and for the client. An owner, an admin and a member take one. A guest takes none. A new role takes one until this file says that it is free.
- The hook refuses only a write that takes one more seat. With more seats in use than the limit, a member can still become an admin.
- A new user of a seed and the first setup need no free seat.
- **An enable, a new role or `superuser` with no caller is not checked** (`actor.kind` is `system`): a second run of a seed sets its users back in this way. So a job or an `after` hook that enables a user can pass the limit. A public route (`{ public: true }`) that changes `users` with `ctx.admin.db` can too, when nobody is signed in. When your server code does this for a person, do it with the rights of the caller. A new user that server code makes is checked, and the error has the code `seat_refused`.
- `kind` is `invite`, `create`, `setup`, `seed`, `enable`, `role` or `superuser`. `seats` is `{ live, superusers, byRole }`, without the row of this user. The context has no `db`: the hook can read only `config`, and write to `log`.
- The accept of an invite, a new name, a disable and a delete do not call it.
- The client gets `seat_refused` (402) with the message of the hook, which the invite form and the drawer of a member show. Below `useAccountStep`, the error is a `SignInError` with the same `code`, so `isSeatRefused` of Ferrobase does not know it: compare `code`. Each other `throw` gives `seat_check_failed` (503).
- Raw SQL, a migration and a command on a server that is off are not checked.

## Search

| Old | New |
|---|---|
| `@tinycld/core/lib/search/types` | `@tinycld/core/shared/lib/search/types`: `SearchRow`, `SourceRow`, `SearchRequest`, `SearchAnswer`, `SearchAdapterModule`, `SearchContribution` |
| `search: { adapter }` in the manifest | An entry in the slot `core.search`, below |
| `row.slug` of `SearchRow` | `row.package` |
| No date in a row | `at`, the date that orders the rows, in ms, or null. The rows of all packages go from new to old |
| `@tinycld/core/lib/use-api-search` | `@tinycld/core/client/lib/use-api-search`, with the same options and the same result |
| `endpoint: '/api/search'` of `useApiSearch` | There is no route that asks all packages. `endpoint` is a route of the package itself |
| `search.RegisterSources` in Go, with SQL for the index | `defineSearch` in the server entry of the package, below |

- `useApiSearch` shows the `message` of the error that the route gives, so write it for the user. For another failure it shows a general text.

**The search function of a package.** The app calls the function `<package>.search` of each package. `defineSearch` makes it. The collection needs an index in `schema.ts`: `search: { fields: ['title', 'note'] }`. Then, in `packages/widgets/server/index.ts`:

```ts
import { log, reject, rpc } from 'ferrobase:server'
import { defineSearch } from '@tinycld/core/server/search/define-search'
import { searchText } from '@tinycld/core/shared/lib/search/search-text'

defineSearch({ rpc, log, reject }, 'widgets', async (request, { db }) => {
    const orders = await db.find('widgets/orders', {
        search: { text: searchText(request), prefix: true },
        orderBy: [{ field: 'edited', direction: 'desc' }],
        limit: request.limit + 1,
    })
    return orders.map(({ id, title, edited }) => ({ id, title, at: edited }))
})
```

- **Write it after G59.** At the pin `6fcd7676`, `find` in server code has no `search`, so this example does not run. Until then, a feature has no search function: put it in the list of open work of its lane. Do not read many rows and filter them in code. Only the tests of core do this, with a few rows.
- **`db` has the rules of the caller,** also for an owner of the organization. `run` gets no `admin`. Never read for a search with full authority: the title of a hidden record is content.
- **Ask for `request.limit + 1` rows, the newest first.** The helper cuts the last one and sets `more`. The answer has no number of matches.
- **In a searched collection, give a largest size to each field that can get large,** also a field that the search does not show. `find` has no list of fields, so one search reads up to 101 full rows in the memory of one call. With very large rows, the call ends, and each user who finds them has no search. A field that can get large in normal use of a screen, or that an anonymous visitor can write, gets `maxBytes`: see "Schema". For a text that a person types, also refuse it with a message in `hooks.before` for `create` and `update`: `if ((record.note ?? '').length > NOTE_MAX) throw reject('note_too_long', …, { field: 'note' })`. `length` counts an emoji as two or more characters. Example: `packages/core/server/internal/classifier/labels-guard.ts`.
- **`request` is checked.** It has 1 to 16 terms in all, at most 256 bytes in the text of `searchText`, and a limit from 1 to 100 (20 when the client gives none). Another request gets `rejected` with the reason `bad_search`. The terms have no quotes, no hyphen at the start, and none is empty. With no included term the answer is empty, and `run` is not called. The limits and their check, `isInSearchLimits`, are in `@tinycld/core/shared/lib/search/request-limits`, so the client can refuse a text before it asks each package.
- **`searchText` needs `prefix: true`, and is for the analyzer `words`,** the default. The last included term then also matches the start of a word, when the last word of the term has two or more letters or digits. Each other term is a whole word. A term with white space matches its words side by side, and also as the last term it has only whole words.
- **With `trigram`,** a term matches a part of a word. The index ignores a term of 1 or 2 characters, so it does not limit the result, and alone it finds nothing.
- **With `english`,** a term also matches the other forms of a word: `plans` finds `plan`.
- **A text that finds too much** (the error `too_many_rows` of `run`) gives the caller `rejected` with the reason `too_many_matches`, and no line in the log.
- **Each other error of `run`, or a malformed row,** gives the caller `rejected` with the reason `search_failed`. The log has the package and the kind of the error. It does not have the text of the error, because that can have the words of the user.
- **The answer has only the keys of `SourceRow`.** The app adds the name of the package. Put a value that only your package needs in `fields`.

**The part of a package in the client.** The search shows a package only when it gives an entry in the slot `core.search`. An entry with no function `<package>.search` on the server shows as a failure in each search, so add both in one change. The entry is a small module, and it loads the actions when the search opens:

```ts
// manifest.ts
client: { slots: { 'core.search': 'client/search' } },
```

```ts
// client/search.ts
import type { SearchContribution } from '@tinycld/core/shared/lib/search/types'

const search: SearchContribution = { load: () => import('./search-actions') }
export default search
```

```ts
// client/search-actions.ts
import { openPage } from '@tinycld/core/client/lib/open-page'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'
import type { Href } from 'one'

const onSelect = (row: SearchRow) => openPage(`${packageHref('widgets')}/${row.id}` as Href)

export const useSearchActions = () => ({ onSelect })
```

- The search has the label, the icon and the place of `nav` in the manifest. `label` in the entry replaces the label.
- The search calls `useSearchActions` of each package while it is open, also of one with no rows. So the hook only takes a navigation function or a store: it never reads, subscribes or writes.
- A user types the `name` of the package and a colon to search only that package.
- The search leaves out a hidden app, and one whose terms are not accepted: no name and no call.
- `tests/fixtures/packages/searchalphastub` and `searchbetastub` are two full examples.

## A search text with an email

A live search of the client (`ferrobaseSearch`) gets the text that the user typed. Do not send it as it is: with an `@` in a term, the server looks for the words of the term side by side. Make each run of letters and digits a term of its own:

```ts
// lib/search-text.ts
const TERM = /[\p{L}\p{M}\p{N}]+/gu

export const searchTextOf = (typed: string) => (typed.match(TERM) ?? []).slice(0, 16).join(' ')
```

- A search takes at most 16 terms and 256 bytes. Cut the text at 256 bytes too, as `lib/search-text.ts` of `contacts` does.
- `\p{M}` keeps an accent that comes as a character of its own with its letter.
- A text of signs alone gives an empty text. Show no result, and send nothing.
- One letter finds nothing on the server. Send a text of 2 characters or more.
- Give `prefix: true`, so the last term also finds the start of a word.
- For rows that are all on the device, match the same terms on the device: `lib/match-search.ts` of `contacts`.
- `searchTextOf` is the name in `contacts`, the example in the tree. It is not `searchText` of "Search", which is for the `request` of the server.

## A collection that DAV serves

`dav` of Ferrobase serves a collection of address books and a collection of cards. The manifest has `dav: '>=0.0.1 <1'` in `peerVersions`. In `schema.ts`:

```ts
// schema.ts, the collection of the cards. `dav` signs in with a session of the kind `server`
const ofServer = () => eq(session.kind, 'server')
indexes: [{ fields: ['book', 'dav_name'], unique: true }, { fields: ['book', 'uid'] }], // uid: not unique
fieldRules: { vcf: { read: ofServer, write: ofServer }, vcf_mark: { read: ofServer, write: ofServer }, dav_name: { write: ofServer } },

// the server entry
registries.provide('dav.addressbooks', {
    name: 'widgets',
    versions: ['4.0', '3.0'],
    parent: { collection: 'widgets/books', owner: 'owner', name: 'name' },
    objects: {
        collection: 'widgets/cards', parent: 'book', raw: 'vcf', mark: 'vcf_mark',
        href: 'dav_name', deletedAt: 'deleted_at', modified: 'updated',
        index: { uid: 'uid', fullName: 'full_name', email: 'email', note: 'notes' },
    },
})
```

- `ofServer` does not mean "DAV": each server code that acts as a user has this kind, such as `db.as(user)`. So no automation action sets these fields.
- No client reads `vcf`: the web app does not use it, and a stored card can be many MB.
- A deleted row keeps its UID, and a phone can send the same card again. So the index of `(book, uid)` is not unique. A `before` hook on create and update refuses a second live row of a UID in a book, also at a restore.
- On GET, `dav` merges the values of the row into the stored card, so a web edit reaches the phone and the photo stays. The merge changes only the first line of a property (G192).
- A refusal of your hooks gives the phone 403 `need-privileges`. Only `dav_group_member_invalid` and `dav_vcard_invalid`, the codes of the card guard of `dav`, do not (G193).

## Address lookup and contact suggestions

A package with an address book gives two things: an answer to "is this address known?" for the server code of other packages, and the suggestions of a recipient field for their screens. No package imports another for this.

| Old | New |
|---|---|
| A read of the address book of another package in Go | `isKnownAddress(userId, email)` of `@tinycld/core/server/addressbook` |
| `useContactSuggestions` of `@tinycld/core/lib/contacts/use-contact-suggestions` | `ContactSuggestions` of `@tinycld/core/client/components/ContactSuggestions` |

**Give the lookup.** In `packages/widgets/server/index.ts`:

```ts
import { db } from 'ferrobase:server'
import { provideAddressLookup } from '@tinycld/core/server/addressbook/registry'

provideAddressLookup('widgets', async (userId, email) => {
    const found = await db.find('widgets/people', {
        where: { owner: { _eq: userId }, email: { _eq: email } },
        limit: 1,
        fields: ['id'],
    })
    return found.length > 0
})
```

- `email` is in lower case, with no white space at its ends. So the field holds lower case addresses, or the lookup ignores the case.
- `db` has full authority, so the lookup reads only what `userId` owns or may read.
- One package gives one lookup. A second call stops the load, and so does a call after the first `isKnownAddress`.

**Ask.** `const known = await isKnownAddress(userId, email)`.

- `true`: an address book of a package has it. `false`: each one answered, and none has it.
- `null`: no package keeps an address book, the address is empty, or a lookup failed and no other one has it. It is not "no". A failure puts a line `addressbook.lookup` in the log, which names the package and the kind of the error, and no address.
- **Call it only in a job or an `after` hook.** A lookup reads with the `db` of its own package. In a guard, a `before` or `beforeCommit` hook, a route or a function, that `db` is not there: `isKnownAddress` throws `unavailable_here`, also when no package gave a lookup. From a route or a function, start a job.

**Give the suggestions.** An entry of the slot `core.contactSuggestions` is a component that reads the address book and calls `children` with what fits `text`:

```ts
// manifest.ts
client: { slots: { 'core.contactSuggestions': 'components/Suggestions' } },
```

```tsx
// components/Suggestions.tsx
import type { ContactSuggestionsProps } from '@tinycld/core/client/lib/contact-suggestions/types'

export default function Suggestions({ text, children }: ContactSuggestionsProps) {
    const found = useWidgetPeople(text)
    return children(found)
}
```

**Show them.**

```tsx
<ContactSuggestions text={text}>
    {found => <RecipientList found={found} onPick={onPick} />}
</ContactSuggestions>
```

- Put only the list in `children`, not the input: the list mounts again when the entry is loaded.
- `children` gets `[]` while the entry loads, when it fails, and when no package gives one.
- The component draws the first entry of the slot. An entry of a hidden app, or of one whose terms are not accepted, does not count.
- `tests/fixtures/packages/searchalphastub` is an example.

## Share links

A person with no account opens a record with a link. Each package has its own collection of links and its own public routes. Core has the checks. The tests are in `packages/core/server/sharing/`.

Add the collection to the schema of the example:

```ts
const share_links = collection({
    fields: {
        token: text({ required: true }),
        role: enumOf(['viewer', 'commentor', 'editor'], { required: true }),
        is_active: bool({ required: true }),
        expires_at: date(),
        photo: relation('photos', { required: true, onDelete: 'cascade' }),
        // Who made the link. It never changes
        created_by: relation('users', { required: true, onDelete: 'restrict' }),
        // Who holds the access and can close the link. It goes to the new owner when this person leaves
        owner: relation('users', { onDelete: 'setNull', offboard: 'reassign' }),
        // The counters of `countShareDownload`. The day is empty before the first download
        downloads: int({ required: true, default: 0 }),
        day_downloads: int({ required: true, default: 0 }),
        download_day: text(),
    },
    indexes: [
        { fields: ['token'], unique: true },
        { fields: ['photo'] },
        { fields: ['created_by'] },
        { fields: ['owner'] },
    ],
    // A person who reads the row has the token, and so the role of the link. No client writes a row: it could choose a
    // token that others know
    rules: { read: row => and(notGuest(), eq(row.owner, user.id)) },
})
```

`packages/widgets/server/share.ts`, which `server/index.ts` imports:

```ts
import { type Db, files, kv, log, type ReadDb, reject, routes, rpc, tokens } from 'ferrobase:server'
import { eq } from '@ferrobase/client/filter'
import { countShareDownload } from '@tinycld/core/server/sharing/count-download'
import { downloadLimitReached, SHARE_LIMITS } from '@tinycld/core/server/sharing/downloads'
import {
    checkShareFile,
    type FindSharedFile,
    MOST_SHARE_FILES,
    signShareFiles,
} from '@tinycld/core/server/sharing/file-ticket'
import {
    canEdit,
    type FindShareLink,
    newShareToken,
    resolveShareLink,
    type ShareLinkKey,
} from '@tinycld/core/server/sharing/link'
import { shareOwnerCanHold } from '@tinycld/core/server/sharing/owner'
import { answerShareRequest, answerTicketRequest } from '@tinycld/core/server/sharing/request'
import {
    checkShareSession,
    openShareSession,
    shareTokenOf,
} from '@tinycld/core/server/sharing/session'
import { sharedFileResponse } from '@tinycld/core/server/sharing/shared-file'
import { z } from 'zod'
import { fields } from './ferrobase-fields'

const SCOPE = 'widgets'
const links = fields['widgets/share_links']
const notFound = () => new Response('Not found', { status: 404 })

const shareArgs = z.object({ photo: z.string(), role: z.enum(['viewer', 'commentor', 'editor']) })

export const sharePhoto = rpc.define(
    'widgets.sharePhoto',
    async (args: z.infer<typeof shareArgs>, ctx) => {
        const { success, data } = shareArgs.safeParse(args)
        if (!success) throw reject('bad_arguments', 'This photo cannot be shared.')
        // In the example, each person who reads a photo may share it with each role. Check the right of your package here
        const photo = await ctx.db.get('widgets/photos', data.photo)
        if (photo === null) throw reject('not_found', 'This photo does not exist.')
        const token = newShareToken()
        // Full authority, because no client may write a link
        await ctx.admin.db.create('widgets/share_links', {
            token,
            role: data.role,
            is_active: true,
            photo: photo.id,
            created_by: ctx.user.id,
            owner: ctx.user.id,
        })
        return { token }
    }
)

// A visitor has no user, so each read and write below has full authority. The token of the link protects the data
async function rowOf(db: ReadDb, key: ShareLinkKey) {
    const where = 'token' in key ? eq(links.token, key.token) : eq(links.id, key.id)
    const [row] = await db.find('widgets/share_links', { where, limit: 1 })
    return row ?? null
}

const findIn =
    (db: ReadDb): FindShareLink =>
    async key => {
        const row = await rowOf(db, key)
        if (row === null) return null
        return {
            id: row.id,
            token: row.token,
            role: row.role,
            isActive: row.is_active,
            expiresAt: row.expires_at,
            target: row.photo,
            // A link of a guest or of a disabled person is closed: see the points below
            ownerCanHold: () => shareOwnerCanHold({ db, log }, row.owner, 'widgets.share'),
        }
    }

/**
 * The file that a record of the link has now. Here the one record is the target. A link to a folder proves here that the
 * record is below `link.target`, and is not in the trash.
 */
const findFileIn =
    (db: ReadDb): FindSharedFile =>
    async (link, record) => {
        if (record !== link.target) return null
        const photo = await db.get('widgets/photos', record)
        return photo === null ? null : { id: photo.image }
    }

/** Counts one download of the link, with the limits of the operator. False when it has none left. */
const countOne = (db: Db, id: string) =>
    countShareDownload(db, {
        // Null: the link went away after its check. This one request gets 429, and the next one gets 404
        read: async tx => {
            const row = await rowOf(tx, { id })
            return (
                row && {
                    count: row.downloads,
                    dayCount: row.day_downloads,
                    day: row.download_day ?? '',
                }
            )
        },
        write: (tx, next) =>
            tx.update('widgets/share_links', id, {
                downloads: next.count,
                day_downloads: next.dayCount,
                download_day: next.day,
            }),
    })

/** Null for a body that is not JSON, which zod then refuses. An error here would be a 500, and a line in the error log. */
const bodyOf = (request: Request): Promise<unknown> => request.json().catch(() => null)

const openArgs = z.object({ token: z.string(), visitorId: z.string().optional() })

// POST, because the token of the link must not be in the URL
routes.post(
    '/share/open',
    (request, ctx) => {
        const { db } = ctx.admin
        // The body is read here, after the limit of the network, so that a refused flood costs no parse
        const check = async () => {
            const { data } = openArgs.safeParse(await bodyOf(request))
            const link = await resolveShareLink(data?.token ?? '', findIn(db))
            return { link, visitorId: data?.visitorId }
        }
        const server = { db, kv, client: ctx.client }
        return answerShareRequest(server, SHARE_LIMITS.link, check, async ({ link, visitorId }) => {
            const photo = await db.get('widgets/photos', link.target)
            if (photo === null) return notFound()
            const session = await openShareSession({ tokens }, SCOPE, link, visitorId)
            return Response.json({ ...session, name: photo.title })
        })
    },
    { public: true }
)

const titleArgs = z.object({ title: z.string().trim().min(1) })

routes.post(
    '/share/title',
    (request, ctx) => {
        const { db } = ctx.admin
        const session = shareTokenOf(request) ?? ''
        const check = () => checkShareSession({ tokens }, SCOPE, session, findIn(db))
        const server = { db, kv, client: ctx.client }
        return answerShareRequest(server, SHARE_LIMITS.link, check, async ({ role, link }) => {
            if (!canEdit(role)) return new Response('Forbidden', { status: 403 })
            const { data } = titleArgs.safeParse(await bodyOf(request))
            if (!data) return new Response('Bad request', { status: 400 })
            await db.update('widgets/photos', link.target, { title: data.title })
            return new Response(null, { status: 204 })
        })
    },
    { public: true }
)

// What the page shows. It reads this again, so it also gets a new address of the file before the old one ends
routes.get(
    '/share/photo',
    (request, ctx) => {
        const { db } = ctx.admin
        const session = shareTokenOf(request) ?? ''
        const check = () => checkShareSession({ tokens }, SCOPE, session, findIn(db))
        const server = { db, kv, client: ctx.client }
        return answerShareRequest(server, SHARE_LIMITS.link, check, async ({ link }) => {
            const photo = await db.get('widgets/photos', link.target)
            const what = { records: [link.target], use: 'view' as const }
            const [signed] = await signShareFiles({ tokens }, SCOPE, link, what, findFileIn(db))
            if (photo === null || !signed) return notFound()
            const { file, body } = await files.get(photo.image)
            await body.cancel()
            return Response.json({
                name: photo.title,
                mimeType: file.type,
                size: file.size,
                fileUrl: fileUrlOf(signed.fileToken),
                fileUrlEndsAt: signed.endsAt,
                expiresAt: link.expiresAt,
            })
        })
    },
    { public: true }
)

// `signShareFiles` throws for a longer list, and that is a 500
const addressArgs = z.object({ records: z.array(z.string()).max(MOST_SHARE_FILES) })

// New addresses for a page with many files: `batchShareAddresses` of the client asks for them. Null for each record that
// the link does not open
routes.post(
    '/share/addresses',
    (request, ctx) => {
        const { db } = ctx.admin
        const session = shareTokenOf(request) ?? ''
        const check = () => checkShareSession({ tokens }, SCOPE, session, findIn(db))
        const server = { db, kv, client: ctx.client }
        return answerShareRequest(server, SHARE_LIMITS.link, check, async ({ link }) => {
            const { data } = addressArgs.safeParse(await bodyOf(request))
            if (!data) return new Response('Bad request', { status: 400 })
            const what = { records: data.records, use: 'view' as const }
            const signed = await signShareFiles({ tokens }, SCOPE, link, what, findFileIn(db))
            return Response.json(signed.map(file => file && fileUrlOf(file.fileToken)))
        })
    },
    { public: true }
)

// The visitor asked for the download, so it counts here, and not at the GET of the address
routes.post(
    '/share/download',
    (request, ctx) => {
        const { db } = ctx.admin
        const session = shareTokenOf(request) ?? ''
        const check = () => checkShareSession({ tokens }, SCOPE, session, findIn(db))
        const server = { db, kv, client: ctx.client }
        return answerShareRequest(server, SHARE_LIMITS.link, check, async ({ link }) => {
            const what = { records: [link.target], use: 'download' as const }
            const [signed] = await signShareFiles({ tokens }, SCOPE, link, what, findFileIn(db))
            if (!signed) return notFound()
            if (!(await countOne(db, link.id))) return downloadLimitReached()
            return Response.json({ fileUrl: fileUrlOf(signed.fileToken) })
        })
    },
    { public: true }
)

const fileUrlOf = (fileToken: string) => `/api/${SCOPE}/share/file?fileToken=${fileToken}`

// The address of `<img>` and of a download, which send no session
routes.get(
    '/share/file',
    (request, ctx) => {
        const { db } = ctx.admin
        const check = () =>
            checkShareFile({ tokens }, SCOPE, request, findIn(db), findFileIn(db))
        const server = { db, kv, client: ctx.client }
        return answerTicketRequest(server, SHARE_LIMITS.ticket, check, async ({ file, use }) =>
            sharedFileResponse({ files }, file.id, {
                inline: use === 'view',
                name: file.name,
                request,
            })
        )
    },
    // Without `stream`, a download that takes more than 10 s is cut
    { public: true, stream: true }
)
```

| Old | New |
|---|---|
| `sharelink.ResolveLink` | `resolveShareLink`, with a function of the package that finds the row |
| `sharelink.MintSession` | `openShareSession` |
| `sharelink.VerifyAndResolve` | `checkShareSession` |
| `sharelink.HTTPStatus` | `answerShareRequest` gives the answer: 401 `invalid_token`, 404 `link_not_found`, 410 `link_gone`. A route that does not use it calls `shareRefusal` |
| The limits for one address | `SHARE_LIMITS` in `answerShareRequest`, for each network: see below |
| `X-Share-Token` with the token of the link | `X-Share-Token` with the `sessionToken` of the session |
| `sharequota.RegisterMetered` and its `Meter` | `countShareDownload`, before the ticket of a download goes out. At the limit: 429 `download_limit` of `downloadLimitReached()` |
| `?token=` with the token of the link in the address of a file | `?fileToken=` with a ticket of `signShareFiles`: see "The address of a file" below |

- **Who can read the row has the role of the link,** because the row has the token. So only a person who may share the record reads it. In the example this is the `owner` of the link: first the person who made it. In `drive` and `boards` it is the owner of the record.
- **A link of a guest or of a disabled person is closed** (owner decision, 2026-12-24). Such a person can neither see nor close the link. Each package with links must give `ownerCanHold` with `shareOwnerCanHold` of `@tinycld/core/server/sharing/owner`, as `findIn` does in the example. **A package that does not use it has open links of disabled people.**
  - The link is closed (410 `link_gone`) when the row has no owner, and when the owner is not there, is deleted, is disabled, is a guest or has an unknown role.
  - A read of the owner that fails is not a closed link. `shareOwnerCanHold` writes the warning `share_owner_unreadable`, with the area that you give, and throws the error on. The visitor gets a server error with no data, which the page shows with "Try again".
  - This is so for each request: the first opening, each request of an open session, each new address of a file, and each GET of an address that was signed before. A link that is closed or ended already costs no read of its owner.
  - Nothing writes to the link. It opens again when a disabled member is enabled, or when a guest is a member again. For a guest, an enable is not enough.
  - A route of a link is public, and has no signed-in user. So the read of `users` runs with full authority (`ctx.admin.db`), and the visitor gets nothing of the row: only the answer of a closed link.
  - It is a read, and not a hook on `users`: the sign-in system writes a role or a disable with no `before` and no `beforeCommit` hook of `users`, and an `after` hook can run some minutes late.
  - To prove it in your package, give `suspendOwner` to `proveShareContract` (below). Also test that the first opening of the link is refused after a disable, and after a change to guest.
- **When the owner of the link leaves,** somebody must hold the access, or the link closes. At a transfer, Ferrobase gives the marked field `owner` to the new owner, and the link stays open. At a delete with no transfer, close the link in `hooks.offboard` (see "Offboard" in "Available at this pin"). A guest is never the new owner: core refuses one. With no such code, `ownerCanHold` still keeps the link closed, but its row says that it is open. `created_by` never changes (owner decision, 2026-12-23): it says who made the link.

```ts
import { hooks } from 'ferrobase:server'

hooks.offboard(async ({ user, to, db }) => {
    if (to !== null) return
    const where = { owner: { _eq: user.id }, is_active: { _eq: true } }
    const open = await db.find('widgets/share_links', {
        where,
        // No limit: a link after a limit would stay open
        fields: ['id'],
    })
    for (const { id } of open) await db.update('widgets/share_links', id, { is_active: false })
    return { linksClosed: open.length }
})
```

  - A guest makes no link, because `sharePhoto` reads the photo with the rules of the caller. A package that shares records which a guest can read must refuse a guest in that function.
  - An open session of a visitor goes on after a transfer to a member. When the link closes, its next request gets 410 `link_gone`. The row stays, with its `created_by` and its `owner`.
  - The answer of the delete has the count: `packages.widgets.linksClosed`. The rows of a transfer are in `reassigned`.
  - One hook closes many links. On a busy development machine, 1,500 took 0.3 to 0.4 s, and 9,999 took 0.8 to 2.5 s. A transfer of 9,999 took 0.3 s. All writes wait for this time. The hooks of a delete have 5 s together: above it the delete fails, and no link changes.
  - This `find` must have no `limit`: the links after the limit would stay open, and nobody would know. The rows are small, because only the server writes a link. If you add a text that a user writes, give it a largest size. `find` with no `limit` gives every row and never a part: above 10,000 open links it throws `too_many_rows`, and then the delete fails with `offboard_failed`. The transfer has no such limit.

- **Check the session in each request,** before each read and each write. The check reads the link again, so a session ends when the link is revoked, ends, gets another target or permits less.
- **The order in a route:** the limit of the network, the link or the session, the limit of the network on this link, the work of the route. `answerShareRequest` does the first three. The check of a link is a check of its shape and one indexed read. A route that takes a ticket uses `answerTicketRequest`: the ticket, the link and the file, the limit of the good tickets, the bytes. `files` does not work in a transaction.
- **The limits of one minute,** from `SHARE_LIMITS`. The network is one IPv4 address, or a /64 of IPv6 (`ctx.client.network`):

| Limit | Openings, reads and changes together (`link`) | Files (`ticket`) |
|---|---|---|
| One network, over all links of the package | 120, before the check of the link | The same 120, but only a wrong ticket counts |
| One network on one link | 60 | 3,000 |

- An ended ticket, and one of a link or a file that went away, has a limit of 3,000 too, for one network. The server signed it, so it is no guess and takes nothing of the 120: a page that wakes with hundreds of ended addresses can still ask for new ones. An ended ticket and a wrong one have the same answer, until the limit of the guesses.
- The first limit stops a flood of wrong tokens from one network, also of tokens that find nothing. The second one stops a flood on one link. No network takes anything of the limits of another one, so one visitor cannot lock out the others.
- **What the limits do not stop:** many networks together can load the server. A link has no limit over all networks, because a few networks could then close it for each other visitor. One customer of a provider can have a /56, which is 256 networks.
- **People behind one address share both limits,** such as an office. The 61st opening or change of one link in a minute gets 429, no matter who sends it.
- **With no known network** (`ctx.client` is null), only the second limit applies, and all visitors of the link share it. A wrong token, and a wrong or ended ticket, then has no limit at all: only the length of the token (64 random letters and digits) and the signature protect the link. The server does not know the network when the request has no address. Behind a proxy that is not in `--trusted-proxy`, all visitors have the network of the proxy, and one of them can then lock out the others.
- **Keep no address.** Write the network of a visitor to no log and no row. It is only in the keys of `kv.limit`, and it stays there longer than the window: about an hour, and longer on a server with no writes. The server deletes ended windows at most one time an hour, and only before a write.
- **The key has the id of the checked link, never the session.** A visitor can open many sessions, and each one would have its own count.
- **A code by email** has the limit `SHARE_LIMITS.code`, with the email as the key of `allowRequest`. Call it in a route that `answerShareRequest` runs with `SHARE_LIMITS.link`, so that the two limits of the network apply too.
- **A download counts when the visitor asks for it,** in the route that signs a ticket with the use `download`. A GET of an address never counts, so a copied address cannot use up the limit of a link. A file that the page shows (`view`) does not count, and the visitor can save it: the limit is for the button "Download", and it does not keep a file secret.
- **Count with `countShareDownload`** of `@tinycld/core/server/sharing/count-download`. It applies the limits of the operator (`shareDownloadsPerLink` and `shareDownloadsPerLinkPerDay` of core), which a package cannot read itself. Do not use `countDownload` with limits of your own: then those of the operator do not apply. Give it `ctx.admin.db`, and call it outside a transaction. To get the limits it asks core with a create in `core/settings` that the hook of core refuses, so no row is stored. When it cannot get them it throws: the visitor gets a server error, the log of the server has the error, and nothing is counted.
- **Interim until G63: the app on Android refuses a shared file over 8 MB.** The answer has no ranges, and a large one ends the app there. The user sees "This file is too large to download on this device. Open it on a computer."
- **Use `session.role`, not `session.link.role`.** The first is the role that the visitor got. The second is the role of the link now, which can be higher.
- **The package that opens a session checks it.** Ferrobase signs a token for one package, so another package cannot check it.
- **No token of a link in a URL of the API or in a log.** The address of the share page has it, and nothing else.
- **A session token is a secret too,** for 12 hours: no URL and no log has it. Its holder can read it, so it does not have the token of the link: it has the id of the row and a SHA-256 digest of the token. A session that gets out ends with the link, or after 12 hours, and it does not give the link itself.
- **One function finds a link,** by its token or by the id of its row. Do not write two: a rule of the package, such as the one for a trash, could then be absent in one of them.
- **Make the token with `newShareToken()` in a function or a route.** A seed gets the same random values at each run, so each person knows the token that a seed makes. Never use such a link on a real server.
- **A new token replaces the old one in the same row.** The old token must then find nothing, and an open session of the old token gets 404 `link_not_found`: test it.
- When a package keeps a deleted record (a trash), `findIn` gives null for it. In the example, the link goes with the photo.
- For a link to a folder, the request can name a file in it. `findFileIn` proves that this record is below `link.target`, for each signature and for each GET.
- **Each package with share links runs the contract of core in a test:** `proveShareContract` of `@tinycld/core/server/sharing/share-contract`. When `findFileIn` forgets its first line, all types are correct, and a visitor of one link reads each file of the package. The contract asks the routes for a record outside the link, and for one that was moved out, is in the trash or got another file. It also asks after the link is closed, ended or removed, and after its owner is disabled or made a guest (`suspendOwner`). The package gives the changes. For each one but `suspendOwner`, it can give a sentence in place of the change, which says why it cannot happen. Example: `makeShare` in `packages/core/server/sharing/recipe.test.ts`. For a link to a folder, `record` is a record in a subfolder, and a second run moves and deletes its parent folder. `moveOut` moves the record and does not change the link. A reviewer must read `makeShare`, because a wrong one can pass. For `suspendOwner`, each call of `makeShare` needs an owner of its own.
- `findFileIn` can also give the `name` of the record. Give it when a user can rename the record, with the extension.
- An editor (`ShareMountSession`) also needs `mimeType` in the answer of `/share/open`.
- The share page has the address of its file from its own route. It does not call `useThumbnailUrl` or `useFileUrl`: they work only below `DataProvider`, and throw for a visitor.

### The public page

`packages/widgets/lib/SharedPhoto.tsx`, which the public page of the package draws with the token of its address:

```tsx
import { PublicShareLayout } from '@tinycld/core/client/components/public-share/PublicShareLayout'
import { useShareSession } from '@tinycld/core/client/lib/share-session'

const SHARE = '/api/widgets/share'

export function SharedPhoto({ token }: { token: string }) {
    const { request } = useShareSession({ address: `${SHARE}/open`, token })
    const read = async (path: string, init?: RequestInit) =>
        (await request(`${SHARE}/${path}`, init)).json()
    return (
        <PublicShareLayout
            queryKey={['widgets.share', token]}
            fetchMetadata={() => read('photo')}
            fetchDownloadUrl={async () => (await read('download', { method: 'POST' })).fileUrl}
        />
    )
}
```

### The signed-in visitor

A person who opens a link can have a session of the app. `useShareVisitor` of `@tinycld/core/client/lib/share-visitor` says who this is. It is the one session hook of a public page: with no session it answers `anonymous`, and it needs no `DataProvider`.

| `kind` | Meaning | The page of the link |
|---|---|---|
| `loading` | Not known yet | Wait: do not open the link yet |
| `anonymous` | Nobody is signed in | Show the link |
| `member` | An owner, admin or member with an own right on the target | Go to `href`, the page of the target in the app, with `useLandingRedirect` |
| `guest` | A guest with an own right | Show the link, with the own `role` |
| `visitor` | Signed in, with no own right | Show the link |

A member with no own right must not go to the app: they would see nothing there. The package gives the route, which is **not** public, and reads the own right without the link:

```ts
import { shareVisitorKind } from '@tinycld/core/server/sharing/visitor'

routes.post('/share/visitor', (request, ctx) => {
    const { db } = ctx.admin
    const { user } = ctx
    if (user === null) return new Response('Forbidden', { status: 403 })
    const check = async () => {
        const { data } = openArgs.safeParse(await bodyOf(request))
        return { link: await resolveShareLink(data?.token ?? '', findIn(db)) }
    }
    const server = { db, kv, client: ctx.client }
    return answerShareRequest(server, SHARE_LIMITS.link, check, async ({ link }) => {
        // The own right of your package. In the example, only the owner of the photo has one
        const photo = await db.get('widgets/photos', link.target)
        const role = photo?.owner === user.id ? 'owner' : null
        return Response.json({ kind: shareVisitorKind(user, role), role })
    })
})
```

The page asks with `currentDb()?.fetch` of `@tinycld/core/client/lib/data`, because it has no `DataProvider`, and adds `href` for a `member`:

```tsx
function Visit({ token }: { token: string }) {
    const visitor = useShareVisitor(() => askVisitor(token), token)
    const target = visitor.kind === 'member' ? (visitor.href as Href | null) : null
    // The first argument is the address of this page
    useLandingRedirect(`${packagePublicHref('widgets')}/share/${token}`, target)
    if (visitor.kind === 'loading' || target !== null) return <LoadingState />
    return <SharedPhoto token={token} />
}
```

The page of the link is a public page (`/p/widgets/...`). The `href` of a `member` is a page of the app, from `packageHref`.

- The second argument is the token of the link: each link and each user has its own answer.
- The hook asks only when a user is signed in. When the question fails, the answer is `visitor`, and the log gets one line: the page of the link shows nothing that the link does not give.
- The request to this route goes as the user. Each other request of the page goes with the session of the link only.
- A whole example is the fixture `tests/fixtures/packages/sharestub`.

| Old | New |
|---|---|
| `useShareSession(token)` | `useShareSession({ address, token, enabled? })`, with the path of the route of the package. It gives `session`, `error` and `request` |
| `anonId`, `itemId` | `visitorId`, `target` |
| `category` and `thumbnail_url` of the metadata, `DefaultPublicPreviewFrame` | They are gone. `mimeType` chooses the viewer, and the viewers of the packages show here too. Exception: a viewer with `useRenderedHtml`, see below |
| `file_url` with `?inline=0` for the download | `fetchDownloadUrl`, which asks the route that counts the download |
| `mime_type`, `file_url`, `org_name` | `mimeType`, `fileUrl`, `orgName`. `publicShareMetadataSchema` has all fields |
| `setShareToken` with the token of the link | `useShareSession` sets it, with the token of the session, for as long as the page is mounted, also for a signed-in user. Only a request that no hook makes reads `shareTokenHeaders()` |

- **The page is a public route** of the package (see "Route and link"). `tests/fixtures/packages/sharestub` is the example that runs.
- **The page needs no user, and uses none.** A person who is signed in gets the same page, with the access of the link only.
- **A type that shows with `useRenderedHtml` needs `renderPreview` here.** That hook needs a signed-in user, so its viewer shows only "Could not show this file." on this page. In `renderPreview`, call `fetchRenderedHtml` with a `serverFetch` that uses `request`, and with your own `source`: the one of the page has no `record`. The path that your `renderedHtml` function gives must then be a public route that checks the session of the link.
- **The page reads the link again** when the person comes back to it, at the end of the link and a minute before the end of the address of the file. When the server refuses the link, the file goes from the screen and from the memory. When the server does not answer, the file stays, with a line that says so.
- **Throw `PublicShareError` only for a link that is gone.** `request` does it for 404 and 410. Each other error shows "Could not open this link" with "Try again". Let the error of `request` through, and do not make a new one: with one of your own, the session, which has the name of the file, stays in the memory for a minute after the page, and the log gets a warning.
- **Give `updated`** when the content of the record can change under an open page: a new value loads the file again.
- **A page with many files** gives each `FilePreviewSource` its `url` and a `renewUrl` of `batchShareAddresses` (`client/lib/share-addresses`). One request then runs at a time, for at most 100 files that failed.

**A visitor who signs in on the page** does it with `signInByLink(path, body)` of `useShareSession`, for the route that answers with `ctx.auth.sessions.start` (`/share/sign-in` of the `sharestub` fixture). Do not use `request` with `auth.adoptSession`: `request` drops the cookie, and after a reload the visitor is signed out. The route answers 200 with the session answer only, and refuses before it starts a session. The user comes from the address that the code proves, which `codes.redeem` gives, never from the body. With a user signed in on the device, the call rejects with the code `already_signed_in` and asks nothing: show the text, and offer to sign out. When the app cannot keep the answer, core ends that session. A page of another origin cannot use the route: the server starts no session for it (`origin_refused`), and it cannot send the session of the link.

### The address of a file

`<img src>`, `<video src>` and a download send no header, so the address itself opens the file. It has a ticket in the parameter `fileToken`, which `signShareFiles` makes and `checkShareFile` checks.

- **What a person with a copied address can do:** read that one file for at most 10 minutes, and only while the link is good. A request can start for 10 minutes. An answer that runs then can go on for up to 10 minutes more, also after the link is closed. A copy that a person made stays with that person.
- **Each request reads the link and the record again.** The address ends when the link is revoked, ends or gets a new token, and when the record leaves the link or gets another file.
- **The holder can read the ticket.** It has the ids of the link, the record and the file, and a digest of the token of the link. So a person can see that two addresses are of one link. No access comes from that.
- **A ticket is no session, and a session is no ticket.** A ticket works only for GET and HEAD, and only in the URL.
- **The answers:** 401 `invalid_token` for each wrong, changed or ended ticket. 404 or 410 for a link that is gone, as in each other route. 404 for a file that is not in the link any more.
- **Never use `files.url` for a shared file.** Nobody can revoke that address before its end.
- **The name of the parameter is always `fileToken`.** The scrubber of the error reports removes it. Write the address to no log.
- **A page with many files** gets the tickets with its list. Give it also a route that signs new ones, as `/share/addresses` in the example, for at most 100 files in one call (`MOST_SHARE_FILES`).
- **Thumbnails:** a route can read only the original file, so a list shows an icon, and not the full file.
- **Video and sound, until G63:** the answer has no ranges. Safari and iOS usually refuse such a video, and the page then shows "Download". In the other browsers a seek can read the file from its start. All `stream` routes of the server share a quarter of the route places, which is 16 with one shared thread, and one slow answer can hold a place for up to 10 minutes. So a few visitors with slow connections can stop the files of all links for that time.

## Seed

Example: `packages/core/seed.ts`, with its test `packages/core/server/seed.test.ts`. For dates, read "Seed dates" below.

| Old | New |
|---|---|
| `seed.ts` with a PocketBase client | `packages/<name>/seed.ts`, `export default defineSeed(async ctx => { … })` from `@ferrobase/client/seed` |
| Find a row, else create it | `await ctx.put('<package>/<collection>', { id: ctx.id('<key>'), … })`. A second run updates the row, and deletes a row that the seed no longer puts |
| A stored id, or a search for a row made before | `ctx.id('<key>')`: the same key gives the same id in the same package and environment |
| A created user | `await ctx.users.create({ email, username, name, role, password })`. Without `id`, the id comes from the email |
| A user that core made | `await ctx.users.get('user@tinycld.org')`. Core seeds first when the package has core as a peer |
| A superuser write in a spec | A row in the environment `test`. For a row that other specs must not see: an environment `test-<word>` |

**Environments.** One run has one environment, and it runs the seed of each package.

| Environment | Seed of core |
|---|---|
| `test`, `dev`, `test-<word>` | The users `user@tinycld.org` (owner), `collaborator@tinycld.org` (member) and `admin@tinycld.org` (owner and superuser) |
| `test-setup-alone` | Only `user@tinycld.org`, who is owner and superuser, as the first owner of a server. The Team step of the setup is then open |
| `firstrun` | No user: a server that nobody has set up |
| Each other name, also `demo` | Refused: the start stops |

- Core also gives the organization the name `Test Organization`, except in `firstrun`, `test-setup` and `test-setup-alone`. The last two make no row in `core/org_branding`, for the setup steps. A row that is there stays, with its name.
- A lane names its own environment `test-<word>`, such as `test-long-lists`. Core does not change. A spec uses it with `test.use({ seedEnv: 'test-long-lists' })` at the top of the file.
- The seed of a feature returns at once on `firstrun`, because its users are not there. It must not throw on a name that it does not know, because the name can belong to another package. It then makes its normal rows.

```ts
export default defineSeed(async ctx => {
    if (ctx.env === 'firstrun') return
    // the normal rows
    if (ctx.env === 'test-long-lists') {
        // the rows that only this environment has
    }
})
```

- **Never run `ferrobase seed` or `ferrobase dev --seed` on the data directory of a server: the passwords of the seed users are public.** Core refuses a database that has users and no seeded account. It cannot refuse a server that has no user yet, or a database that a seed filled before: a new run sets the public passwords again.
- Await each `ctx.put`. Puts in a `Promise.all` are refused.
- **A form** (`core/forms`): put the parsed definition, `definition: definitionSchema.parse({ … })`, with `definitionSchema` of `@tinycld/core/shared/lib/forms/definition`. The server stores the parsed one, so with another text each run of the seed writes the row again. Example: `packages/core/server/internal/forms/seed-rows.ts`.
- **A rule** (`core/rules`): an admin who changes an organization rule becomes its owner, and a `ctx.put` that gives it another owner stops the seed with `rule_owner_fixed`. So before the `ctx.put`, read the rule with `ctx.db.get`, and delete it with `ctx.db.delete` when its `owner` is not the one of the seed. Its runs and secrets go with it, so put your own ones after the rule. Do this only for an id that comes from `ctx.id`, or for a fixed id in an environment that has only test data (`test-<word>`). With another id, the delete can remove a rule that a person made, before `ctx.put` can refuse it. Example: `packages/core/server/internal/automation/seed-rule.ts`.
- Do not read a setting or a variable of the process in a seed. It is not in the key of the snapshot, so a server can start with old rows.
- A write through `ctx.db` is not recorded. A second run does not set it back or delete it.
- To seed a new directory by hand: `FERROBASE_HTTP_PUBLIC_URL=http://127.0.0.1:7100 ../ferrobase/ferrobase seed --app . --data ../seed-check --env test`. Without the variable, the command stops.

## Seed dates

The clock of the seed has one day, the **anchor**: `ctx.clock.day`. It is the UTC day of the run, because `package.json` has `ferrobase.seed.clock: "today"`. It is the same for each package of the run.

- Most seeded dates are relative to the anchor, so the seed data stays fresh. Some fixed dates are permitted where they help tests.
- When a seed runs again on a later day, the dated rows get the dates of that day.
- The seed of core writes no dated row, so it is no example.

**1. The data,** in `packages/<name>/lib/seed-data.ts`. The seed, the unit test and the specs read it.

```ts
import type { DaySpec, SeedInterval } from '@ferrobase/client/seed'

interface SeedOrder {
    title: string
    due: DaySpec
    sent: { day: DaySpec; time: SeedInterval }
}

export const ORDERS = {
    late: {
        title: 'Blue widgets',
        due: { days: -10 },
        sent: { day: { months: -2, day: 5 }, time: '+12h' },
    },
    current: {
        title: 'Red widgets',
        due: { months: 0, day: 'end' },
        sent: { day: { days: -1 }, time: '+9h30m' },
    },
} satisfies Record<string, SeedOrder>
```

| `DaySpec` | Day |
|---|---|
| `{ days: -10 }` | 10 days before the anchor |
| `{ months: -1, day: 5 }`, `{ months: 0, day: 'end' }` | A day of a month near the anchor. `day` is 1 to 31 or `'end'`. A day after the end of the month becomes its last day. Without `day`, it is the day of the anchor |
| `{ years: -2, month: 8, day: 15 }` | A day of the calendar in another year. `month` and `day` are those of the anchor when you leave them out |

Do not mix the forms.

**2. The seed,** `packages/<name>/seed.ts`. These are the two dated fields in `schema.ts`:

```ts
due: text({ required: true }),
sent_at: date(),
```

```ts
import { defineSeed } from '@ferrobase/client/seed'
import { ORDERS } from './lib/seed-data'

export default defineSeed(async ctx => {
    // A server that nobody has set up
    if (ctx.env === 'firstrun') return
    const owner = await ctx.users.get('user@tinycld.org')
    if (owner === null) throw new Error('The seed of core makes user@tinycld.org')
    for (const [key, { title, due, sent }] of Object.entries(ORDERS)) {
        await ctx.put('widgets/orders', {
            id: ctx.id(`order-${key}`),
            title,
            due: ctx.clock.dayAt(due),
            sent_at: ctx.clock.at(sent.time, ctx.clock.dayAt(sent.day)),
            status: 'open',
            author: owner.id,
        })
    }
})
```

`core` must be a peer in the manifest (`core: '>=1.0.0 <2'`). Without it, your seed can run before the seed of core, and the owner is missing.

- `dayAt(spec)` gives `YYYY-MM-DD`, for a `text` field that holds a day. Use it for each due date, document date and all-day event.
- `at(interval)` gives milliseconds since 1970 UTC, for a `date` field. It counts from the midnight of the anchor, or of the day in the second argument. Use it only for a moment, such as the time of a message.
- An interval is a sign and then days, hours and minutes in this order: `-1d`, `+10m`, `+1d10m`. **A minus counts all parts back:** `-1d12h` is 36 hours before midnight, so it is noon of the day before yesterday. Noon of yesterday is `-12h`.
- Midnight is that of UTC. `seed.utcOffsetMinutes` moves it, and the default is 0. A screen shows the hour of the zone of the browser.
- A bad interval or day stops the seed with `invalid_seed_date`.
- Never call `new Date()` or `Date.now()` in a seed. They start at 12:00 UTC of the anchor and move at each read.
- `at('+15h')` can be in the future when the seed runs. If the row must be older than what a spec makes, use `-12h` or earlier.

**3. The unit test,** `packages/<name>/lib/seed-data.test.ts`. It tests each relation that the rows need, on each kind of day. In Node, `at` and `dayAt` take the anchor as the last argument:

```ts
import { type DaySpec, dayAt } from '@ferrobase/client/seed'
import { describe, expect, test } from 'vitest'
import { ORDERS } from './seed-data'

const START = { day: '2027-01-01', utcOffsetMinutes: 0 }

/** The first, the 15th and the last day of each month of 2027 and 2028, and 29 February 2028. */
const ANCHORS = [
    '2028-02-29',
    ...Array.from({ length: 24 }, (_, months) =>
        ([1, 15, 'end'] as const).map(day => dayAt({ months, day }, START))
    ).flat(),
]

describe.each(ANCHORS)('the orders at the anchor %s', anchor => {
    const day = (spec: DaySpec) => dayAt(spec, { day: anchor, utcOffsetMinutes: 0 })

    test('each order is sent before it is due', () => {
        for (const { sent, due } of Object.values(ORDERS)) {
            expect(day(sent.day) < day(due)).toBe(true)
        }
    })

    test('one order is late, and one is due this month', () => {
        expect(day(ORDERS.late.due) < anchor).toBe(true)
        expect(day(ORDERS.current.due) >= anchor).toBe(true)
        expect(day(ORDERS.current.due).slice(0, 7)).toBe(anchor.slice(0, 7))
    })
})
```

**4. A spec,** `packages/<name>/tests/orders.spec.ts`. This example compiles, but it did not run, because no feature has a screen on `v1` yet:

```ts
import { dayAt } from '@ferrobase/client/seed'
import { expect, login, test } from '@tinycld/core/e2e-helpers'
import { ORDERS } from '../lib/seed-data'

test('the late order shows its day', async ({ page, server, seedClock }) => {
    await login(page, { startAt: `${server.url}/widgets` })
    const row = page.getByTestId('order-row').filter({ hasText: ORDERS.late.title })
    await expect(row).toContainText(dayAt(ORDERS.late.due, seedClock))
})
```

- `login(page, { startAt })` signs in at a page of the feature and waits for the frame of the shell. It works at 1280 and at 390 px.
- The fixture `seedClock` has the anchor of the server of the worker. A server of `startSecondServer()` has its own in `second.seed`.
- For a moment, use `at(interval, seedClock)`. Compare days and not moments when you can.

**When a fixed date is right:** the test is about that date (a leap day, a change of the clocks, a tax year, a file that is parsed), the date is a birthday, or no default view selects or sorts the row by date.

**When a fixed date is wrong:** the row must be "open", "late", "this month" or "recent", or a screen selects or sorts by the date when it opens.

**Rows that a spec makes itself** and reads only through a period that it types can have fixed days in the reserved years: 2019 for the rows, 2018 for ranges that must be empty, 2017 for a close date and its rows. So no row of a seed is older than `{ years: -6, month: 1, day: 1 }`, and no default view reaches those years. A row that a spec reads in a view relative to today is an offset too: `dayAt({ days: -5 }, seedClock)`.

**No far run.** `FERROBASE_SEED_CLOCK` has no effect on the e2e run: the harness sets `seed.clock` over it (`tests/real-time-server.ts`). So no run shows a date that a seed or a spec fixed, or a screen that compares with the clock. Read your seeds and specs for such dates.

**The clocks.** In e2e, the server and the browser have the real time. The anchor can be one day before their day, when the run passes midnight UTC. For the browser, `page.clock` can set the time. The clock of a server can only go forward: see "e2e helper".

## Server test of a package

A test of the server of a package is a file `server/<name>.test.ts`. It starts a Ferrobase server with the seed of the environment `test`, and talks to it as a client does. Take the helpers from `@tinycld/core/server-test-helpers`: a feature cannot import a file of `server/internal/`.

Test each rule of your schema for each role and each action, also the ones that deny. This test of the create rule of `widgets/orders` (see "Schema") is `packages/widgets/server/orders.test.ts`:

```ts
import { newId } from '@ferrobase/client'
import {
    denied,
    insert,
    rows,
    type SignedInClient,
    startCoreServer,
    type TestServer,
    testClients,
} from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'

const address = 'widgets/orders'

let server: TestServer
let clients: ReturnType<typeof testClients>
let member: SignedInClient
let guest: SignedInClient

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    member = await clients.signIn('member')
    guest = await clients.signIn('guest')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const order = (author: string) => ({
    id: newId(),
    title: 'Chairs',
    due: '2030-01-31',
    status: 'open',
    author,
})

test('a member creates an order of their own only, and a guest creates none', async () => {
    const row = await insert(member, address, order(member.id))
    expect(await rows(member, address)).toContainEqual(expect.objectContaining(row))
    await expect(insert(member, address, order(guest.id))).rejects.toMatchObject(denied)
    await expect(insert(guest, address, order(guest.id))).rejects.toMatchObject(denied)
})
```

Run it in the root of the app: `FERROBASE_BIN="$PWD/../ferrobase/ferrobase" pnpm exec vitest run packages/widgets/server/orders.test.ts`.

| Helper | Use |
|---|---|
| `startCoreServer(env, settings)` | The server of the test, with core and each package of `packages/`. Stop it in `afterAll` |
| `testClients(server)` | `signIn(role)` gives a new user with an open connection. `close()` closes them all |
| `insert`, `update`, `remove`, `rows` | The writes and the reads of a user, by the address of a collection. The row of `insert` has its `id` |
| `denied`, `unseen`, `taken` | The three refusals: a rule, a row that the user cannot read, a unique index or an id |
| `untilPasses(check)` | Waits for a check that passes only after work of the server, with no limit of its own |
| `startWithJobs`, `settleJobs` | For a test with jobs: see "Tests with jobs" in "Cron to job" |
| `makeFeatureApp(...directories)` | A copy of the app with core and these package directories only, for a test with a fixture package: see below |

**A test with a fixture package.** Vitest links no fixture, so `startCoreServer` does not have one. Start a copy of the app with the feature and its fixture:

```ts
const own = resolve(import.meta.dirname, '..')
const app = makeFeatureApp(own, join(own, 'tests/fixtures/packages/widgetsstub'))
const server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
// In `afterAll`: await server.stop(), then app.remove()
```

Each directory is a package with the name of the directory. The copy has no `tests/`, and an empty page in place of the shell. Give each required peer of the packages too.

## e2e helper

A spec of a feature is in `packages/<name>/tests/`, and a spec of core in `tests/e2e/`. Import all from one place, also `test` and `expect`. Never import them from `@playwright/test`: only the fixtures know the address of the server.

```ts
import { expect, login, shellUser, test } from '@tinycld/core/e2e-helpers'

test('the settings show the user', async ({ page }) => {
    await login(page)
    await expect(shellUser(page)).toHaveText('user@tinycld.org')
})
```

`login` and `loginAs` open the settings page, because the start of the app (`/`) opens the first package of the rail. Give `startAt: '/'` to test the start. A page that came to the app in another way, as after an invite, shows the first package: check its user with `expectSignedInAs(page, email)`.

A spec of core imports the same names by a relative path: `./harness/test`, `./harness/accounts` and `./helpers`. For the types `Page` and `Locator`, use `import type` from `@playwright/test`.

Each worker has one server with the seed of the environment `test`, and the specs of the worker share its database. `docs/v1/test-harness.md` has the replacement of each old helper.

**Settings of the server.** A peer can be inactive until its settings have a value. At the top of the spec file: `test.use({ serverSettings: { 'pkg.<peer>.<key>': 'value' } })`. `serverEnv` takes environment variables, for what a setting cannot give, such as `FERROBASE_LISTENERS_BIND`. Both also apply to `startSecondServer`. For `pnpm run dev`, write `FERROBASE_PKG_<PEER>_<KEY>=value` in `<data>/.env` (the data directory of `dev`, mode 0600).

**Run it.** Each command makes a build, so give all files to one command. Each directory in `packages/` must have its `manifest.ts`, or no server starts:

```sh
pnpm run e2e packages/<name>/tests/inbox.spec.ts tests/e2e/smoke.spec.ts
```

**The user**

| You need | Use |
|---|---|
| The owner of the seed | `login(page)` |
| The member of the seed | `loginAs(page, TEST_COLLABORATOR_EMAIL, TEST_COLLABORATOR_PASSWORD)` |
| A user of this test only | The fixture `newMember`, then `loginAs(page, email, password)` |
| An admin or a guest | `newMember('admin')`, `newMember('guest')` |
| A second owner, or a superuser | `loginAs(page, 'admin@tinycld.org', 'AdminPass1234!')`. No invite can give the role `owner` |
| Another user in the same browser | `signOut(page)`, then `signInWith(page, email, password)` |
| A browser that nobody signed in with | `clearSession(page)`, then load a page |

Each sign-in helper waits for the frame of the shell, but `signInWith` does not wait. To begin at a page, give `{ startAt: '/a/…' }`.

- The specs of a worker share the accounts of the seed. A test that changes an account (its password, name, role or settings) makes one with `newMember`.
- `newMember()` gives `{ id, email, password }`, with a new email at each call, so tests and workers share nothing. The name is always "New User". No page signs in and no page changes its user.
- It makes these calls to the server from Node: the sign-in of the owner of the seed, the invite (`POST /api/auth/admin/users`), and the accept of the invite. Use it in place of the invite screens when the invite is not the subject.
- **The user stays in the database of the worker.** So a spec must not count the users of a shared server. Look for the row of your user by its email, or count on a server of your own.
- **The helpers keep one session of the owner of the seed on each server.** So a spec must not count the sessions of that owner. Look for the session of this browser, or sign in as a `newMember` and count its sessions.
- **One server takes 30 requests that can send a mail in 15 minutes from one client address, and 3 in an hour for one email address** (G26). These count: an invite, a new invite link, a reset link of an admin, a reset request on the sign-in form, an email verification, an email change and a sign-in code.
  - `newMember`, `inviteAsOwner` and `resetLinkAsOwner` send each request from a new client address (`server.fetchFrom`), so the 30 do not stop them.
  - Each browser context has a client address of its own, from the harness. All pages of one context have the same address, so their requests count together. Past a limit, the sign-in form shows the usual answer and the server sends no mail.
  - Ways out: an account of the seed, users in a seed environment, or a server of your own.

**Two users at the same time.** The second one gets a browser context of their own:

```ts
test('two users', async ({ page, newMember, browser }) => {
    await login(page)

    // The member of the seed
    const collaborator = await signInAsCollaborator(page)
    await expect(shellUser(collaborator.page)).toHaveText(collaborator.user.email)
    await collaborator.close()

    // A user of this test only
    const { email, password } = await newMember()
    const context = await browser.newContext()
    const other = await context.newPage()
    await loginAs(other, email, password)
    await context.close()
})
```

**Move in the app.** `navigateToPackage(page, name)`, `clickSidebarItem(page, label)`, `openSettings(page)`, `openSettingsItem(page, label, package)` and `openUserMenu(page)`. `openSettingsItem` with no `package` opens a screen of core. For a screen of a package, give the name of the package, because two screens can have the same label. They work at both widths, but on a phone the sidebar is a closed drawer: open it before `clickSidebarItem`. The specs of core use `navigateToPackage`, `packageScreen` and `openSettingsItem` with the fixture packages. `package-terms-blocked.spec.ts` uses `clickSidebarItem` at both widths, with the sidebar of `automationstub`.

**A write that is held, refused or lost.** `holdWrites(page)`, called before the page loads the app, holds each write after `start()` until `accept()`, `refuse(code)`, `loseAnswer()` (the server saves it) or `loseWrite()`. Use it for a refusal that no user can cause, or to prove that a second save after a lost answer makes no second record. `watchSaves(page)` lists the writes that the server accepted.

**A phone.** Run a flow at 390 × 844 when the phone draws other components (tabs, drawers, cards, sheets) or uses other logic. A phone run of the same code is a duplicate.

```ts
test.describe('on a phone', () => {
    test.use({ viewport: PHONE })
    // …
})
```

**Rows.** They come from the `seed.ts` of your package. For rows that other specs must not see, use a seed environment: `test.use({ seedEnv: 'test-<word>' })` at the top of the file. The subject of a test goes through the UI. A setup that is not the subject and is too long for the UI goes in the seed. Dates are relative to the anchor: `dayAt({ days: -5 }, seedClock)`, see "Seed dates".

**A server of its own.** For a test that changes state that all users share, or that needs two servers:

```ts
test('a setting of the server', async ({ page, startSecondServer }) => {
    const second = await startSecondServer()
    const { email, password } = await newMemberOf(second, 'admin')
    await loginAs(page, email, password, { startAt: second.url })
})
```

- It has a new copy of the seed, and it stops at the end of the test. `startSecondServer('test-<word>')` takes another seed environment.
- Give `startAt: second.url` at the sign-in. A path without it goes to the server of the worker.
- A cookie does not separate two ports of one host. When one browser is signed in to both servers, open the second one as `second.url.replace('127.0.0.1', 'localhost')`. `server-switcher.spec.ts` is an example.

**The clock.** `await second.clock.advance(ms)` moves the clock of a server for its jobs and timers. It never goes back, so use it only on a second server. After it, wait with `await second.jobs.idle()` or `await second.hooks.settled()`, or for what the screen shows. `idle` does not wait for a job that is due later, such as the next run of a job that failed. A server test that starts jobs uses `settleJobs`, which passes that wait: see "Tests with jobs". `clock.advance` also moves the time of auth: a move of more than 10 minutes ends the access tokens (a refresh token still gives a new one). It does not move the clock of the browser. `page.clock` sets the clock of the browser.

**Links of a mail.** A test cannot read a captured mail at this pin (G27). `inviteAsOwner(server, role)` and `resetLinkAsOwner(server)` give the same links from the admin API: open `path` with `page.goto(path)`. A spec whose subject is the mail itself (that it goes out, its text) stays in `legacy/`, with a row in `docs/v1/test-harness.md`.

**An optional peer.** `test.skip(!isPackageLinked('drive'), 'needs drive')`. Core itself never names a feature.

**Do not:**

- Use `page.goto()` for navigation in the app. It is for the first load, or when the reload is the subject. Use `page.goBack()` only when the history is the subject.
- Raise a time-out, add a retry, set a serial run, or sleep. Wait for what the screen shows, not for the URL.
- Write rows around the UI, with a request or with `@ferrobase/client`.
- Make a worker fixture or start a server by yourself. Ferrobase will supply the fixture (G26), and the harness then changes in one place.
- Use a fixed date for a row that must be "late", "open" or "recent".

The lint and `scripts/spec-rules.mjs` refuse the first four. A case that is permitted has its reason in a comment: `// full load:`, `// the address is the subject:` or `// raw write:` (CONTRIBUTING.md has the forms).

**Where a helper goes**

- For the screens of one area or one feature: a file beside its specs, such as `tests/e2e/reports-helpers.ts` or `packages/<name>/tests/helpers.ts`. A helper is a function that takes `page`.
- When the features also need the helper of a lane of core: export it from `packages/core/e2e-helpers.ts` too.
- For each spec of the app: `tests/e2e/helpers.ts`. Users and links that need the admin API: `tests/e2e/harness/accounts.ts`.
- A file that a spec imports cannot reach `react-native` or `one`.

**The size for a finger.** A phone on its side and a tablet have the wide layout and a finger, so a phone viewport alone does not show a small button. For the list, the detail page, the form and the dialogs of your feature, give each button to `expectTouchSize`, in a spec with `hasTouch: true`:

```ts
import { expectTouchSize, login, test } from '@tinycld/core/e2e-helpers'

test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true })

test('each button of the orders is 44 px high', async ({ page, server }) => {
    await login(page, { startAt: `${server.url}/widgets` })
    await expectTouchSize(page.getByTestId('order-new'))
})
```

Use core's `Button` (also `ServerActionButton` and `ShortcutButton`): it has the size already, as do the buttons of `Dialog.Footer` and of a `PickMenu`. Do not set a size on it. Only a pressable of your own needs the classes of `useTouchTarget` of `@tinycld/core/client/lib/use-touch-target`:

```tsx
const touchTarget = useTouchTarget()
return (
    <Pressable accessibilityRole="button" className={`justify-center px-3 ${touchTarget}`} onPress={onAdd}>
        <Text className="text-foreground">Add</Text>
    </Pressable>
)
```

**The config of a feature.** The specs and unit tests of a feature run with the configs of the app root, so a feature needs none. A tool that wants a config in the directory of the feature gets this file:

```ts
export { default } from '@tinycld/core/playwright-config'
```

`@tinycld/core/vitest-config` is the same for Vitest. Do not merge it with options of your own: its projects have their own `include`, so an `include` of yours has no effect and no error. Start the e2e run in the root of the app: the test server takes its paths from there.

**Delete the `tsconfig.json` in the root of the feature.** The old one extends `tsconfig.package-base.json` of core, which is only in `legacy/`. Playwright, Vitest and the editor take the nearest `tsconfig.json`, so with the old one no import of `@tinycld/core/*` works. Write the two of "Types of a feature".

**Move an old spec.** `git mv legacy/tests/e2e/<name>.spec.ts tests/e2e/`, change the imports, and change what is different on `v1`. Then remove its row from "Specs that are still in `legacy/`" in `docs/v1/test-harness.md`. Run it before you write the screen, and see it fail for the right reason.

## View collection

Ferrobase has no view collections. Do not make a collection that copies the old view. Take the row for what the view does.

| Old | New |
|---|---|
| A view that joins a record to its parent, and a report source reads it | A source with a `toOne` link |
| A view with a `UNION`, and a report source reads it | A source with `parts` |
| A view with a sum for each parent, for a report | A report with a group, or a `lookup` formula |
| A view whose rule reads a request parameter, for a report | `scope` of the source, and the rules of the base collections |
| A view that a screen reads | Not a source. See below |

For the sources, see "A source of reports" in "Registry registration".

**A source reads with the rules of the base collections.** A view had one rule of its own. Now each row and each field follows the rule of its collection, for the person who runs the report. So check that these rules give each person the rows that the view gave, and no more. `scope` only takes rows away.

**A view that a screen reads.** Use one live query on the base collections:

- For a related row: `materialize()` in the `select`. See "pbtsdb query to the Ferrobase adapter".
- For a sum or a count for each parent: group the rows. `ferrobaseAggregate` of `@ferrobase/client` gives live figures with no rows in the client (`count`, `sum`, `avg`, `min`, `max`). Its limits are 16 aggregates for each connection and 1,000 groups in one answer.
- When the sum needs more than that: a derived collection that a `beforeCommit` hook keeps (see "Computed field"), or a function of the server (`rpc.define`, see "Go route to route or RPC").

A derived collection needs rules of its own. Its rows must not give a person a figure of rows that the person cannot read.

## Multi-value field

A field holds one value. A list of records or of files is a collection of its own, with one row for each entry.

Example: `form_submission_files` in `packages/core/schema/forms.ts`.

| Old | New |
|---|---|
| `file` with `maxSelect` above 1 | A collection with a `file` field and a relation to the parent: one row for each file |
| `relation` with `maxSelect` above 1 | A collection with two relations, one to each side, and a unique index on the two |
| `select` with `maxSelect` above 1 | A `json` field with a list of texts. When a query filters by a value, a collection with one row for each value |

```ts
// Old: `orders.attachments`, a file field with many files
const order_files = collection({
    fields: {
        order_id: relation('orders', { required: true, onDelete: 'cascade' }),
        file: file({ required: true, maxBytes: 20_000_000 }),
        name: text({ required: true }),
    },
    indexes: [{ fields: ['order_id'] }],
    rules: {
        read: notGuest,
        create: row =>
            and(
                notGuest(),
                exists(orders, o => and(eq(o.id, row.order_id), eq(o.author, user.id)))
            ),
        delete: row =>
            and(
                notGuest(),
                exists(orders, o => and(eq(o.id, row.order_id), eq(o.author, user.id)))
            ),
    },
})
```

- The read rule of the new collection decides who gets the file. It must not be wider than the read rule of the parent.
- `onDelete: 'cascade'` deletes the rows with the parent, and frees their files.
- To show the files with their record, use `materialize()` in the query of the parent.
- The order of the entries needs a field of its own, `position`.
- For the upload, see "File field".

## File field

**Old:** a record and its file go in one multipart request. **New:** upload the file, then write its id in a `file` field.

| Old | New |
|---|---|
| `uploadFormDataWithProgress`, `uploadRecordWithFile` | `uploadFile` of `useFiles()`, then an insert |
| `pb.files.getURL(...)` | `await fileUrl(id)` of `useFiles()`, which gives `{ url, expiresAt }` |
| Code that is not a component | `filesOf(db)` of `@tinycld/core/client/lib/upload-file` |

These examples compile. They did not run as a screen, for the reasons in "List screen".

**1. The schema.** The field `image` of `photos` in "Schema":

```ts
image: file({ required: true, types: ['image/*'], maxBytes: 5_000_000 }),
```

**A file field of a record of a form host needs no code of your screen:** see "Files of a record with a form" below. The steps here are for your own file fields.

**2. The choice of a file.** Use `pickFiles` of `usePickFiles()`. It works on web, iOS and Android:

```ts
import { usePickFiles } from '@tinycld/core/client/file-viewer/use-pick-files'

const { pickFiles } = usePickFiles()
const files = await pickFiles({ sources: ['photoLibrary'], mimeTypes: ['image/*'], multiple: false })
```

- Each entry has `name`, `type`, `size` and `file`. Give `file` to `uploadFile`. A cancel gives `[]`, and a picker that fails rejects.
- The default is all the sources (`photoLibrary`, `camera`, `documents`) and many files. Each entry of `mimeTypes` is a MIME type, such as `image/*` or `text/csv`. An extension (`.csv`) works on web only: native rejects it.
- `mimeTypes` also limits the media kinds of the photo library. With no image type, the camera is not offered.
- On web, it always opens a file input, so `sources` has no effect.
- On native, two or more sources open a sheet. The root layout draws it, so it works on each page, also on a public one.
- Call it from the press of the user, with no request or timer before it: a browser opens a file input only then.
- **Do not use the pickers of One on the web for an upload.** They give a `blob:` address and not the `File`. The page policy of the server refuses a `fetch` of that address, so `uploadFileFromLocalUri` does not work on web. For an image that the app made on a canvas, keep the `Blob` of `toBlob` and make `new File([blob], name, { type })`.

**3. The zod schema,** `lib/photo-schema.ts`. It checks the type and the size before the upload:

```ts
import type { UploadFile } from '@tinycld/core/client/lib/upload-file'
// Not from `ui/form`: a unit test cannot import a file that reaches `react-native`
import { z } from 'zod'

/** `maxBytes` of the field `image` in `schema.ts` */
const MAX_BYTES = 5_000_000

export const photoSchema = z.object({
    title: z.string().trim().min(1, 'Enter a title'),
    image: z
        .custom<UploadFile>(file => file != null, { error: 'Choose a photo', abort: true })
        .refine(file => file.type.startsWith('image/'), 'The file is not an image')
        .refine(file => file.size <= MAX_BYTES, 'The photo is larger than 5 MB'),
})
export type PhotoValues = z.infer<typeof photoSchema>
```

**4. The form,** `components/PhotoForm.tsx`:

```tsx
import { usePackage } from '@ferrobase/client/react'
import { usePickFiles } from '@tinycld/core/client/file-viewer/use-pick-files'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { throttleProgress, type UploadFile } from '@tinycld/core/client/lib/upload-file'
import { useFiles } from '@tinycld/core/client/lib/use-files'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { FormErrorSummary, TextInput, useForm, useWatch, zodResolver } from '@tinycld/core/client/ui/form'
import { useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { type PhotoValues, photoSchema } from '../lib/photo-schema'
import schema from '../schema'

function usePhotoForm(onSaved: () => void) {
    const photos = usePackage('widgets').collection(schema.photos)
    const { uploadFile } = useFiles()
    const { control, setError, getValues, setValue, handleSubmit, formState } =
        useForm<PhotoValues>({
            resolver: zodResolver(photoSchema),
            defaultValues: { title: '', image: undefined },
        })
    const [sent, setSent] = useState(0)
    const running = useRef<AbortController | null>(null)
    // When the save of the record fails, the next try must not upload the file again
    const uploadedId = useRef<string | null>(null)

    const { pickFiles } = usePickFiles()
    const pick = useMutation({
        mutationFn: () =>
            pickFiles({ sources: ['photoLibrary'], mimeTypes: ['image/*'], multiple: false }),
        onSuccess: ([picked]) => {
            if (picked === undefined) return
            uploadedId.current = null
            setValue('image', picked.file, { shouldValidate: true })
        },
    })

    async function idOf(file: UploadFile, signal: AbortSignal): Promise<string> {
        if (uploadedId.current !== null) return uploadedId.current
        const onProgress = throttleProgress((bytes, total) => setSent(bytes / Math.max(total, 1)))
        const { id } = await uploadFile(file, { onProgress, signal })
        uploadedId.current = id
        return id
    }

    const record = useNewRecordId()
    const save = useMutation({
        mutationFn: async ({ title, image }: PhotoValues) => {
            setSent(0)
            running.current = new AbortController()
            const fileId = await idOf(image, running.current.signal)
            await saveNewRecord(photos, record, {
                values: { title, image: fileId },
                insert: id => photos.insert({ id, title, image: fileId }),
                change: (id, changed) =>
                    photos.update(id, draft => {
                        Object.assign(draft, changed)
                    }),
            })
        },
        onSuccess: () => {
            // A second record needs an upload of its own
            uploadedId.current = null
            onSaved()
        },
        // The text of a refusal is for the user, and a cancel shows nothing
        onError: handleMutationErrorsWithForm({
            setError,
            getValues,
            operation: 'save a photo',
            collection: 'widgets/photos',
        }),
    })
    return {
        control,
        formState,
        sent,
        isBusy: save.isPending,
        choose: () => pick.mutate(),
        submit: handleSubmit(values => {
            // A second press during a slow upload would make a second record
            if (!save.isPending) save.mutate(values)
        }),
        cancel: () => running.current?.abort(),
    }
}

export function PhotoForm({ onSaved }: { onSaved: () => void }) {
    const { control, formState, sent, isBusy, choose, submit, cancel } = usePhotoForm(onSaved)
    const image = useWatch({ control, name: 'image' })
    const { errors, isSubmitted } = formState
    // Only the summary shows an error of the image, and the choice of a file comes before the first submit
    const hasSummary = isSubmitted || errors.image !== undefined
    return (
        <View className="gap-3 p-4">
            <FormErrorSummary errors={errors} isEnabled={hasSummary} showFieldNames={false} />
            <TextInput control={control} name="title" label="Title" autoFocus />
            <Button variant="outline" onPress={choose} isDisabled={isBusy}>
                <ButtonText>{image?.name ?? 'Choose a photo'}</ButtonText>
            </Button>
            <UploadStatus isVisible={isBusy} sent={sent} onCancel={cancel} />
            <ServerActionButton onPress={() => submit()} isDisabled={isBusy}>
                <ButtonText>Save</ButtonText>
            </ServerActionButton>
        </View>
    )
}

interface UploadStatusProps {
    isVisible: boolean
    sent: number
    onCancel: () => void
}

function UploadStatus({ isVisible, sent, onCancel }: UploadStatusProps) {
    if (!isVisible) return null
    const percent = Math.round(sent * 100)
    return (
        <View className="flex-row items-center gap-3">
            <Text className="flex-1 text-muted-foreground">{percent}% sent</Text>
            <Button variant="ghost" onPress={onCancel}>
                <ButtonText>Cancel</ButtonText>
            </Button>
        </View>
    )
}
```

**The record**

- **Write a correct `read` rule on the record that holds the file.** The server gives an attached file only to a user who can read that record and that field. A rule that is too wide gives the file to too many users. Only its owner can read a file with no record.
- A file in a `public` field has a URL with no end, for everyone who has it. Use `public` only for a file that all may see.
- The server deletes a file that no record has after 24 hours.
- A file cannot be in two records. For a copy of a record, upload the file again.
- For a list of files, use a collection with a `file` field and a relation to the parent.
- The server checks `types` and `maxBytes` of the field at the write of the record, with the code `invalid_row`. Check them in the zod schema of the form too, before the upload.

**The upload**

- Start all uploads at once. The app sends 1 at a time on native and 4 on web, and the others wait.
- On native, `uploadFileFromUri(uri, name, type)` of `@tinycld/core/client/lib/upload-file` makes the file from the result of a picker. On web, a file input gives a `File`.
- On native, the full file is in memory until G20. The limit is 50 MB on Android and 200 MB on iOS, and a larger file gives `too_large`. On web, only the server has a limit: `files.maxUploadMb`, 100 by default. An operator can raise it to 102,400 MB. Production will permit web uploads of several GB, so a file field for large files sets no small `maxBytes`.
- `uploadFile` asks the server for its limit before the first file over 1 MB, one time for each sign-in. It refuses a larger file with `too_large` before a byte goes out, and the message has the limit. Do not write a check of your own for the limit of the server. When the app does not know the limit, the file goes out and the server refuses it with the same error.
- On native, `onProgress` has only its last call until G20.
- An upload that takes too long ends with `upload_timeout`. On native, the limit is 2 minutes and 32 s for each MB. On web, it is 2 minutes with no progress. When all bytes left the browser, it is 5 minutes and 1 s for each MB.
- The message of a `FerrobaseError` of `uploadFile` is a text for the user.

**The URL**

```tsx
import { Image } from '@tinycld/core/client/components/Image'
import { useFileUrl } from '@tinycld/core/client/lib/use-file-url'

const { url, renew, isError } = useFileUrl(photo.image)
return <Image url={url} cacheKey={photo.image} onError={renew} className="size-24" />
```

- `url` is null while there is none that works. The hook asks for a new URL before the old one ends.
- For a thumbnail, use `thumbnailAddress(url, size)` of `@tinycld/core/shared/lib/thumbnail-address`. The size is one of `thumbs` of the field.
- Never put the URL in the log, in a persisted store or in a record. Who has it can read the file.
- When an image or a download fails, call `renew()`. It asks for one new URL, and then does nothing for a minute. The minute is that of the file: all the places that show it share it, also one that mounts later. Without this limit, a file that never loads asks without end, because each new URL fails too.
- `expiresAt` is the time of the server, and the calculation uses the clock of the device. With a wrong clock, a URL can fail before its time. `renew()` repairs that.

**The viewer, the download and the save**

```ts
import { downloadFile } from '@tinycld/core/client/file-viewer/download'
import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'

const source: FilePreviewSource = {
    fileId: photo.image,
    displayName: photo.title,
    mimeType: photo.type,
    size: photo.size,
    thumbnailSize: '200x200',
    record: { collection: 'photos', id: photo.id },
}
await downloadFile(source)
```

| Old | New |
|---|---|
| `collectionId`, `recordId`, `fileName` of a source | `fileId`. For an action such as "Open": `record` |
| `useAuthedFileURL(source)` | `useFileUrl(source.fileId)` |
| `useAuthedThumbnailURL(source, size)` | `useThumbnailUrl(source)`, with the size in `thumbnailSize`. It gives null when the file has no picture: show an icon. `Thumbnail` does it |
| `triggerBlobDownload`, and a save of bytes | `saveFile({ bytes, fileName, mimeType })` of `@tinycld/core/client/lib/save-file`. There is no `uti`: the extension gives the type |
| `getFileToken()`, and `?token=` in an address | Nothing. For a stored file: `downloadFile`, or `useFileUrl`. For a route of a package that took the file token (`drive`: `lib/item-file-url.ts`, `lib/save-to-drive.ts`): let the route save the last changes and answer with the `fileId`, call it with `useServerFetch()`, then give that `fileId` to `downloadFile`. For bytes that the route makes: `useServerFetch()`, then `saveFile` |
| `cleanFilename` | Nothing: a download makes a safe name of each `displayName` |
| `fileNameFromDisposition` of `lib/save-file` (`books` imports it) | The same function, of `@tinycld/core/shared/lib/file-naming`. It gives a safe name, or null |
| `isImageFilename(name)` | `mimeFromFilename(name).startsWith('image/')`, of `@tinycld/core/shared/lib/file-naming`. For a stored file, use its type |
| `unregisterPreviewAction` | Nothing: only a test of core called it. An action that is not always there has `isApplicable` |
| `getFileIcon(category, neutralColor)` | `getFileIcon(category)`. `color` is a token for `useThemeColor` |
| `getPreviewEntry(type)`, `getShareEditor(type)` | `usePreviews()` of `@tinycld/core/client/file-viewer/use-previews`. It is null until the packages gave their parts: show `LoadingState`. Then `previews.previewFor(type)` and `previews.shareEditorFor(type)`. Keep the result until the file changes, for example with `useState(() => …)` in a component with the file as its `key`: an entry that loads late gives another one, which would take the place of an open viewer or editor |
| `getPreviewActionFactories().map(factory => factory())` | Nothing: the preview calls the hooks and shows the buttons |
| `<PdfCanvasViewer url={…} />` of `file-viewer/previews/PdfCanvasViewer` | `<PdfCanvasViewer file={…} />` of `@tinycld/core/client/file-viewer/PdfCanvasViewer`. `file` is an address or a `Blob`. With the bytes in memory, give the `Blob`: the page policy refuses its `blob:` address |

- `downloadFile` and `downloadFromUrl` never reject. They show a failure themselves, so do not show one more. `saveFile` rejects, and the mutation of the caller shows the error.
- To upload a copy of the file of a preview, use `withPreviewFile(source, { signal }, (file, cut) => …)` of `@tinycld/core/client/file-viewer/with-preview-file`, not `fetch`: on native, core holds the file on the disk only for the time of the function.
- For a file that a visitor sees, `url` is the address of the public route. Then nothing asks for a signed URL.
- On native, a download goes to the disk in parts of 8 MB, and then the share sheet opens. A route that does not know `Range` sends the full file. Then a fast network can put all of it in the memory of the app on iOS, and Android refuses a file over 8 MB.
- On web, the browser takes the name in the answer of the server, which is the name at the upload, and not `displayName`. The bytes of `saveFile` have no answer, so they keep their name.

**The viewer.** `PreviewModal` shows a file above the page:

```tsx
import { PreviewModal } from '@tinycld/core/client/file-viewer/PreviewModal'

<PreviewModal
    isVisible={isOpen}
    source={source}
    onClose={close}
    onPrevious={previous}
    onNext={next}
/>
```

| File | Web | iOS and Android |
|---|---|---|
| Image | Yes | Yes |
| SVG | As an image | As a text |
| Text, HTML, CSV, JSON, XML | The first 100,000 bytes, as a text. HTML never runs | The same |
| PDF | Yes | Yes, from an address or a `file:` path. A `Blob` shows why there are no pages, with the download |
| Video, audio | Yes | The card with the download |
| Other | The card with the download | The same |

- The download button is always there, so remove a handler that only calls `downloadFile`. `onDownload` takes its place when the caller does something else. Give the promise back: the button is disabled until it ends. A download of the caller shows its own failure.
- The buttons of `actions` show only in this place. An action that belongs to each file of a type goes in the slot, below.
- A file that the screen knows and cannot show, such as one with no content, gets `notice` with a text for the user. The viewer then shows the text, with no action and no download. The name and the ways to the other files stay, so a person who steps through files goes past it. `source` needs no `url` then.
- The toolbar has 2 places for actions on a phone, 3 on a tablet and 4 on a wide screen. With more actions, the last place is the menu "More actions" with the rest, which is a sheet on a phone. The actions of the place come first.
- With no `onPrevious` at the first file, the button stays and is disabled. The left and right arrow keys do the same as the buttons. They do not while a video has the focus, a text of the file is selected, or a menu or a popover is open.
- A file that does not load gets one more address. Then the viewer says it, with "Try again" and the download, and it loads nothing until the user presses "Try again". Only a video or an audio that played for a minute, or to its end, can get more addresses. An open file keeps its address, so a video does not start again when a new one comes. When the address of a video or an audio ends, it goes on at the same place with the new one.
- With no network, the viewer says that it could not show the file, and "Try again" works when the network is back. A browser knows its network, so there the sentence comes at once, and the file comes back by itself while it still waits for an address. After two failed loads with no network, it waits for "Try again".
- A PDF with a password asks for it in the viewer. After "Cancel", the viewer says that the PDF needs a password, with "Try again" and the download. `PdfCanvasViewer` alone shows only the sentence, or calls `onPasswordCancel`.
- On a phone, the app first copies the PDF to its cache, and deletes the copy when the viewer closes, at a sign-out, at a change of the user or the server, and at the next start. Two fingers zoom. A link to `http`, `https` or `mailto` asks first and names the whole host, or the mail address. Of a mail link, only the address and the subject stay. For each other link, also a web or mail address with an unusual form (such as a name before the host, or a host that is not in ASCII), the viewer says that the link cannot open from here. `PdfCanvasViewer` there shows no pages for a `Blob`, a `data:` or a `blob:` address: give it the address of the server or a `file:` path. A damaged file, a file too large for the device and a `Blob` have no "Try again".
- **Interim until G63: on Android, the PDF of a share link over 8 MB does not show.** The viewer says that the file is too large for the device, with the download.
- With `files.s3.redirect`, the browser loads each file from the address of the bucket. The page policy refuses that until the operator adds the bucket to `http.csp`: `img-src`, `media-src` and `connect-src`. This does not help the images in a document that the server makes (below).

**A thumbnail.** `<Thumbnail source={source} size={40} />` of `@tinycld/core/client/file-viewer/Thumbnail` is a square with the small picture, or with the icon of the type. It asks one time for a new address when the picture does not load. A screen reader skips it, so show the name of the file beside it. A `source` with a `url` always has the icon.

**Give a preview, an action or a share editor.** The provider that called `registerPreview` at the start becomes an entry of the slot `core.previews` (see "Client slot"). One entry has all three:

```ts
// manifest.ts
peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
client: { slots: { 'core.previews': 'client/previews' } },
```

```ts
// client/previews.ts
import type { PreviewContribution } from '@tinycld/core/client/file-viewer/types'
import { useOpenOrder } from './use-open-order'

const contribution: PreviewContribution = {
    previews: { 'text/csv': { load: () => import('./CsvPreview') } },
    shareEditors: { 'text/csv': { load: () => import('./SharedCsv') } },
    actions: { 'widgets.open': useOpenOrder },
}
export default contribution
```

- `CsvPreview.tsx` has the viewer as its default export, with the props `PreviewProps`. `SharedCsv.tsx` has the editor, with the prop `mount`. Each one loads when a file needs it. After a failed load, the next mount loads it again.
- The module of the entry loads before the first preview of any file. So keep it small: no static import of a viewer or of an editor.
- An action is a hook that gives a `PreviewAction`. Its key has the name of the package. An action that is not for each file has `isApplicable`.
- An action that must ask something first has `dialog` in the place of `onPress`, such as `dialog: { load: () => import('./SaveDialog') }`. `SaveDialog.tsx` has as its default export a component with the props `file` and `onClose`, which draws `<Dialog isOpen onClose={onClose} …>` of core. The preview opens it above itself, one at a time, and removes it on `onClose`, on another file and with the preview. When it does not load or throws, the preview says so and reports it, and the next press loads it again. It stays the component of the press, so give it its data with hooks.
- A viewer of a package wins over each one of core, also `image/*` over a full type. When two packages give the same type, the last one in the order of the slot wins.
- An entry that does not load in 10 s, that throws or that has a wrong shape is reported, and the others stay. The next preview loads it again. An answer that comes later still counts.
- A type is compared in lower case and with no parameters, so `Text/CSV; charset=utf-8` has the viewer of `text/csv`.
- `registerPreview`, `registerShareEditor` and `registerPreviewAction` are still there, for code that surely loads. An entry of the slot wins over them.

**A document that the server makes, and the print.** For a file that no browser shows, a route of the package makes a fragment of HTML. The package gives the path of that route in its entry of `core.previews`, beside `previews`:

```ts
renderedHtml: {
    'application/x-order': ({ record }, options) =>
        `/api/widgets/render/${record?.id}?${new URLSearchParams(options)}`,
},
```

```tsx
import { HtmlSurface } from '@tinycld/core/client/file-viewer/HtmlSurface'
import { fetchRenderedHtml, useRenderedHtml } from '@tinycld/core/client/file-viewer/rendered-html'
import { canPrintHtml, printHtml } from '@tinycld/core/client/lib/print/print-html'
import { renderPrintEnvelope } from '@tinycld/core/shared/lib/print/render-print-envelope'

const { data, error, isLoading } = useRenderedHtml(source)
const serverFetch = useServerFetch()
const print = useMutation({
    mutationFn: async () => {
        const { html } = await fetchRenderedHtml(serverFetch, source, { images: 'embed' })
        await printHtml(renderPrintEnvelope(html, printCss, source.displayName))
    },
})

<ScrollView>
    <HtmlSurface html={data.html} css={previewCss} ariaLabel={`Preview of ${source.displayName}`} />
</ScrollView>
```

| Old | New |
|---|---|
| `fetchRenderedHtml(source, options)` of `file-viewer/fetch-rendered-html` | In a component that shows the document: `useRenderedHtml(source, options)`. In a mutation: `fetchRenderedHtml(serverFetch, source, options)`. Both are in `@tinycld/core/client/file-viewer/rendered-html` |
| The two addresses in core, and the options `sheet`, `range`, `scope`, `images` | The function in `renderedHtml` of the package. Each option is a string, and core does not read it |
| `commentMode`, `anchor` and `onAnchor` of `HtmlSurface` | Gone |
| `renderPrintEnvelope(fragment, css)` | `renderPrintEnvelope(fragment, css, title)`. The title is a plain text. A browser offers it as the name of a PDF |
| `handlePrint(page)` of the package | `printHtml(page)`. Show the button only when `canPrintHtml` is true |

- **On Android, the document is in a sandboxed frame inside the web view,** so it cannot load an address. Your code needs no check of the platform.
- **When the document says nothing in the 3 s after the end of its load,** "This document cannot be shown here. Download it, or open it in a browser." is in its place, with **Try again**, on web (with no "or open it in a browser") and on both devices: `html-surface.js` did not come, or the browser or the web view is too old. Until then, the document is 120 points high, and its links do nothing. The toolbar of the viewer has the download. **A share editor or a page of yours with an `HtmlSurface` must give a download too (`downloadFile`),** or the sentence tells the user to do what they cannot do.
- **In `ferrobase dev`, no document works** (G117 in `FERROBASE-GAPS.md`): the server refuses `html-surface.js` and the images of `/api/files/…` to the frame. So the sentence shows after 3 s. In that time, on web, a link with a `target="_self"` of its own loads its page in the frame, because the page of `dev` has no policy. Look at a document with `ferrobase serve` or `ferrobase test-server`.
- **The fragment has the text of other users.** The route must still escape it. As a second protection, no script and no event handler of the fragment runs, a form sends nothing, and a `<meta>`, a `<link>`, an `<iframe>` or a `<template>` has no effect.
- Images come from our server, or as `data:` or `blob:`. An image of another server is blocked, also in the print, because that server would see who reads the document. Above the document, the user reads "Some images are not shown." The frame sends no token and no cookie that you can rely on, so the route gives an image of a file in one of the two ways below.
- **Give an image as `data:`.** This works with each server, with a bucket, on each platform and in the print. `images: 'embed'` is the option of the caller for it, and your route must read it. `embedImages` of `@tinycld/core/server/file-viewer/embed-images` reads the files and has the limits. See "The images of a document as `data:`" below.
- A signed address of `/api/files/…` is permitted for a large image. It does not show with a bucket that has `files.s3.redirect` (next point). Until the pin that has G117, it does not show in `ferrobase dev` either.
- **An image that can come from a bucket.** With `files.s3.redirect`, the signed address of a file sends the browser to the bucket, and the document and the print block that image. No setting changes this: `http.csp` is for the page of the app, and the policy of a document is fixed. So the route gives such an image as `data:`, or the package answers it from its own route with no redirect.
- **A document with many pictures of one route of yours** must not ask for all of them at one time: each one holds a route call, and over HTTP/1.1 a browser asks one server for at most 6 things at one time, so the rest of the app waits. An `img` with its address in `src` gets no second try. So give `imagesAtOnce={4}` to `HtmlSurface`, and write the address in `data-surface-src`, with no `src`. The script of the frame loads these pictures, at most that number at one time, in the order of the document. One that fails is asked again, 5 times in all, after 0.25, 0.5, 1 and 2 s. Then it shows its `alt` text, or nothing. The number is for one document: two documents on one screen ask for two times as many, so your route must refuse at once what is too much, and not make a request wait. With no `imagesAtOnce`, the attribute does nothing. The print does not read it.
- **An address in the document that ends after some time** (a signed token): a web view or a browser can load the same document again later. `onLoadAgain` of `HtmlSurface` tells it. Make a new `html` with new addresses then.
- A pressed link opens in a new tab, or in the browser of the device. Only `http`, `https` and `mailto` open, and at most one link in a second.
- On web, each new `html` or `css` gives a new frame. So the place is empty for a moment, and a focus in the old frame goes to the `body` of the page.
- `HtmlSurface` is as high as its document, so put it in a `ScrollView`. Do not use `vh` in its CSS: the height of the frame follows the document. When the height goes on changing by itself, or is over 100,000 points, the frame keeps a height, and the rest scrolls in the frame. A change that no event tells, as one of `:hover`, comes after a second.
- With no `color-scheme` in your CSS, the document is light, also when the app is dark. The old CSS of the previews has `color-scheme: light dark` and rules for `prefers-color-scheme: dark`. With these, the document can be dark, and it does not follow the theme that the user chose in the app. Remove both to keep it light.
- The route gives an `ETag`. The hook sends it at the next request, and a 304 keeps the document. The user is in the key of the cache.
- **A print that has only the id of an item** makes its own `source`: `{ fileId: '', record: { collection, id }, mimeType, displayName, size: 0 }`. `record` is the record that your `renderedHtml` function reads, so the collection of the item and its id, which were `collectionId` and `recordId`. `mimeType` is the type that you registered. `fetchRenderedHtml` does not read `fileId`, so an empty text is right, but only when your function does not read it. `displayName` is the name of the PDF, so read the real one. `useRenderedHtml` has `fileId` in its cache key: give it the real one.
- `useRenderedHtml` needs a signed-in user. On the page of a share, call `fetchRenderedHtml` with a `serverFetch` for the visitor.
- **A package that needs a click on a part of the document** (a cell, a comment) cannot give a script as a text: the page policy refuses it. Its script must be a file with an address on our server, and `HtmlSurface` must get a prop for that address, which puts it in the frame with the nonce. No lane needed it until now. Ask the owner of core first.
- `printHtml` resolves when the print dialog closes, also when the user cancels it. On native, it rejects until G21.

**The images of a document as `data:`.** The route proves first which files the user can read, and gives their ids:

```ts
import { files, routes } from 'ferrobase:server'
import { embedImages } from '@tinycld/core/server/file-viewer/embed-images'

routes.get('/render/:id', async (request, { db, params, user }) => {
    // Your code: the order that this user can read, with its images as { fileId, alt }
    const order = await readableOrder(db, user, params.id)
    const readableFileIds = order.images.map(({ fileId }) => fileId)
    const images = await embedImages({ files }, readableFileIds)

    const parts = [orderHtml(order)]
    for (const { fileId, alt } of order.images) {
        const image = images.get(fileId)
        if (image && 'data' in image) {
            parts.push(`<img alt="${escaped(alt)}" src="`, image.data, '">')
        } else if (image?.reason === 'too_large' || image?.reason === 'over_total') {
            // The signed address. With `files.s3.redirect`, use the text as below
            parts.push(`<img alt="${escaped(alt)}" src="${escaped(await files.url(fileId))}">`)
        } else {
            // The text of the image
            parts.push(`<p>${escaped(alt)}</p>`)
        }
    }
    return new Response(new Blob(parts), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
})
```

- `escaped` is your function. It also escapes `"`, because the text is in an attribute.
- **Never give an id only because the text of the document or the request names it.** `files.get` reads each file of the server, and `embedImages` checks no access.
- For an image without `data`, `reason` tells why:

| `reason` | Why | What the route can do |
|---|---|---|
| `too_large` | Over the limit for one image or for all images | A signed address, or the text of the image. The address does not show with a bucket that has `files.s3.redirect` |
| `over_total` | The images before it left no place, or it is after the largest number of images | The same. Give the important images first |
| `not_an_image` | The bytes are no PNG, JPEG, GIF, WebP or AVIF. An SVG is refused, because it can hold a script and addresses of other servers | The text of the image |
| `missing` | No file has this id | The text of the image |

- An id with a wrong form throws, and so does a store of files that fails. Then the call answers 500.
- **The limits** are the options `maxImageBytes`, `maxTotalBytes` (512 KiB each, of the files) and `maxImages` (100). They are for a call of 16 MiB that makes one text of the document, with up to 100 KiB of other HTML: beside it, a call held 768 KiB of images, also with a `€`. With 512 KiB of images and more than 416 KiB of HTML, the call can fail. 100 files on a local disk took about 0.3 s. `maxImages` was not measured with files in a bucket. A limit that is not a whole number of 0 or more throws. A photo of a phone is larger, so a package with photos needs higher limits, and one or both of these: `new Blob(parts)` as in the recipe, and `routeMemoryMb` in the manifest.
- **How much a call holds,** in KiB of images beside 512 KiB of HTML, measured on 2026-12-24. Stay at three quarters of it or less, because your route needs memory too. "One text" is `parts.join('')` or `+=`: with one character such as `€` or `“` in the document, each character of the text has two bytes.

| Memory of the call | One text | One text with a `€` | `new Blob(parts)`, with a `€` too |
|---|---|---|---|
| 16 MiB (default) | 1,552 | 432 | 2,064 |
| 32 MiB | 4,624 | 1,792 | 6,160 |

- A route cannot read a thumbnail yet, so it reads the full file (G119).

**A drop of files, and the list of the uploads.** `DropZone` takes files that the user drags from the computer, and `useUploadStore` has the uploads that run or failed:

```tsx
import { FerrobaseError, newId } from '@ferrobase/client'
import { DropZone } from '@tinycld/core/client/components/DropZone'
import { useUploadStore, useUploadsForScope } from '@tinycld/core/client/file-viewer/upload-store'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'

const { uploadFile } = useFiles()
const uploads = useUploadsForScope(order.id)

function upload(files: UploadFile[]) {
    const { add, update } = useUploadStore.getState()
    const rows = files.map(file => ({ id: newId(), file }))
    add(
        rows.map(({ id, file: { name, size } }) => ({
            ...{ id, name, size, scopeId: order.id },
            loaded: 0,
            status: 'pending' as const,
        }))
    )
    for (const { id, file } of rows) void send(id, file)
}

async function send(id: string, file: UploadFile) {
    const { update, clearDoneById } = useUploadStore.getState()
    update(id, { status: 'uploading' })
    try {
        const stored = await uploadFile(file, { onProgress: loaded => update(id, { loaded }) })
        await saveRecord(id, stored)
        update(id, { status: 'done' })
        setTimeout(() => clearDoneById(id), 2500)
    } catch (error) {
        // The user changed: the row is gone, and the failure is not for the next user
        if (error instanceof FerrobaseError && error.code === 'other_user') return
        log.error('widgets.attach', error)
        update(id, { status: 'error', errorMessage: errorToString(error) })
    }
}

<DropZone isEnabled={canEdit} onDrop={upload} label="Drop files to attach">
    …
</DropZone>
```

| Old | New |
|---|---|
| `components/DropZone` | `@tinycld/core/client/components/DropZone`, with the same props. The attribute `data-enabled` is gone |
| `lib/file-drop/use-file-drop` | `@tinycld/core/client/lib/file-drop/use-file-drop`, with the same props. `dropRef` is the `ref` of a `View` |
| `file-viewer/upload-store` | `@tinycld/core/client/file-viewer/upload-store`, with the same functions |

- **Put a button for the same action beside each zone,** for example one that calls `pickFiles`. A drop needs a pointer: a keyboard, a screen reader and a phone have none. On native, a zone only shows its children.
- A disabled zone shows nothing and gives no files. While a zone is on the page, enabled or not, the page refuses a file that nobody takes, also outside the zone. Without a zone, the browser opens such a file in the place of the app, but not over the editor of core.
- The innermost zone gets the drag. A part that calls `preventDefault()` on `dragover` and `drop` keeps it, and the zones around it show nothing. An `<input type="file">` also keeps its own drop.
- The editor of core keeps a drag of text, and a drag of images when it has `onImageDrop`. The zone around it gets each other file. When the browser does not tell the type during the drag (Firefox, or a file type that it does not know), an editor with `onImageDrop` hides the overlay, but the zone still gets the file. See "Files on the editor" in "Text editor".
- A folder gives no file: the user gets a message, and the files beside it come. An `.app` or an `.rtfd` of macOS is a folder too.
- `drive` keeps its own zone, because it takes the tree of a folder. Its zone must call `preventDefault()` on `dragover` and on `drop`. Without that, a zone of core on the same page refuses the drag.
- Call `add` in the drop itself, and not after a request. At a change of the user, `uploadFile` stops with `other_user` and the list is empty. An `update` of a row that is gone does nothing. An `add` that comes later shows the names of the files to the next user.
- To refuse a file before the upload, use `uploadRefusal` with `availableBytes` of `useStorageHeadroom()`. Subtract the size of each file of the batch, and call `refresh()` at its end.
- `previewUri` is the address of an image, from `uploadFileUri(file)`. The store releases it when the row goes away, so never call `URL.revokeObjectURL` for it, and show it only from the row.

**What the file storage lane must measure and test**

- The time that the server needs to store a large file. The limit after the last byte supposes 1 MB in a second.
- A store that takes more than 5 minutes, in each browser.
- A file of more than 4 GB on web: the progress, a cancel, a loss of the network near the end, and a renewal of the token during the upload.
- Four long uploads on web hold all the places, so a small upload waits.
- Give a `file` field for large files no small `maxBytes`.
- After G20: the same on native.

For the crop of a photo or a logo, see "Avatar".

### Files of a record with a form

A file field of a form host keeps one row for each file in the collection that `files` of the host names. The value of the field is the id of that row, or a list of ids. The id of a row is the id of its file. `tests/fixtures/packages/formsstub` is the example.

```ts
// schema.ts
export const widgetFiles = collection(
    'widget_files',
    {
        widget: relation(() => widgets, { required: true, onDelete: 'cascade' }),
        field: text({ required: true }),
        name: text(),
        file: file(),
        size: int(),
        uploaded_by: relation(() => users),
    },
    {
        rules: {
            read: notGuest,
            create: row => and(notGuest(), eq(row.uploaded_by, user.id)),
            delete: notGuest,
        },
    }
)

```

- **`bindFormHost` binds the checks of the files** (see "Form hosts"). After a write of a client, a record names no file of another record or field and no row that is gone, and a file field names each of its rows (`invalid_file`). So a single field has one row, and of two people who change one field at the same time, the second is refused, tries again and loses no file of the first.
- **Give no `update` rule,** so that no row moves to another record. The rules say who reads and writes the files: write them as those of the record.
- **The stored record needs no code.** `FormRenderer` with a `recordId` shows the files and opens them. Each change saves at once, and not with the Save of the form: the upload, then one write of the row, the removal of the replaced row and the value. An upload goes on when the user leaves the record.
- **A new record needs `useSaveRecordWithFiles(host)`** of `@tinycld/core/client/ui/forms`, in the place of `saveNewRecord`: the picked files wait in the page, and the save uploads them and writes the record and the rows in one `atomic`. It takes `rows` for the lines of the record, as `saveNewRecord` does, but its `insert` must not call `atomic`. The comment of the hook has the call. `saveNewRecord` refuses a file that waits.
- **A host with no `files`** cannot have a File field: the builder does not offer it, and a saved form with one is refused.
- **The server does not check the types that the field takes (`accept`),** because a hook cannot read the data of a file. The app checks them before and after the upload. For a limit that the server must hold, give `types` and `maxBytes` to the `file` field of the collection.
- A field of a host has no size limit of its own: **Largest file (MB)** is for web forms.
- A column of `copyColumns` gets the value of the record when the row is made. A column whose value is an array or an object is not copied.

## Available at this pin

**The pin `3569d9f67`: delete the data directory of each clone.** A server on a data directory of an older pin stops with `storage: no such column: git` (the table `_package_lock`), and there is no upgrade path. Stop the servers of the clone, delete `../<clone>-data` (`../tinycld-data` for a clone with the name `tinycld`), and make it again with `pnpm run dev --port 0 --seed`. A live list can now be longer than 1,000 rows (G194). The operator can also install an app from a git repository.

**The pin `a30a320c8` (with `3b8d3f363` and `5ce0e86db` in it): delete the data directory of each clone.** A server on a data directory of an older pin stops with `storage error: the table _sessions has an older shape (no high_generation); start with a new data directory`, and there is no upgrade path. Do the steps of the next paragraph.

At this pin, a refresh of a session keeps the session after a lost answer (G114), the client keeps the last value of a token (G153), and a late close of an old socket ends no newer session (G163). On web, a sign-in does not wait for a refresh or a sign-out that hangs: it takes their place after at most 2 s, and `auth.signInWaiting` is true while it waits (G175). `auth.renewNow()` ends the wait after a failed refresh (G176), a sign-out after `refresh_superseded` ends the session in most cases (G177), and `connection.reconnectNow()` ends the wait of a reconnect (G178). Each implementation and each fake of `Connection` has `reconnectNow()`. An app screen can write settings, secrets and `requireMfa` with `@ferrobase/client/operator` (G16), and `serve` can upgrade operator packages on a schedule (G15). On web, `signOutAll()` stops the sign-out that hangs in each tab before it sends its own request, and `serverEnded` is true only when the server confirmed it (G186).

**The pin `fb8af7eb`: delete the data directory of each clone.** The server does not start on a data directory of an older pin (code `storage`), and there is no upgrade path. Stop the servers of the clone, delete `../<clone>-data` (`../tinycld-data` for a clone with the name `tinycld`), and make it again with `pnpm run dev --port 0 --seed`. Delete `../<clone>-build` too: `ferrobase build` refuses the format of an older pin. Then run `../ferrobase/ferrobase types --app .`.

**At this pin, a read of server code has bounds** (G123). A `db.find` with no `limit` fails with `too_many_rows` when more than 10,000 rows match: it never gives a part. Each `db.get` and `db.find` fails with `result_too_large` above a quarter of the memory of the call: 4 MiB in a job or a route, 32 MiB in a hook. So a read of many rows has a `limit` and pages by an `orderBy` cursor, and a read of large rows names its `fields`. The full rules are in "db.find" of the `README.md` of Ferrobase. The lint asks each `db.find` of server code for `limit` and `fields`. A read that must give every row, and fail above 10,000, has no `limit` and says why in a comment in its options: `// No limit: <reason>`.

The pin `6fcd7676` has these. No code of core uses them yet, but for the SQL read: `packages/core/server/internal/quota/use-by-user.ts` is an example of it. The lane that needs one uses it, and moves the text to a recipe. The full text is in the `README.md` of Ferrobase, in the section that each part names.

**In each clone, one time after the merge that brings this pin:**

1. Do the steps for a new pin in "The version pin" of `docs/v1/workspace.md`. Delete `../tinycld-data` (before 2026-12-24: `../data`) when it comes from `b2088dee`: the new server refuses it.
2. Run `../ferrobase/ferrobase types --app .`. Without it, the build stops, because the generated types are older than the schema.
3. Build new native debug binaries with `node scripts/native-debug.mjs`: the pin and the patch of Reanimated (G96) changed the fingerprint of both platforms. The debug fingerprints are now `4768871a3dd1abaf30d6` (iOS) and `197e67fb4a73ba25ab7e` (Android).
4. For the migration 0010 there is no other step: a migration is not in the fingerprint, and the next start of a test server makes a new seed snapshot.

### The native audit of records

**It does not replace `auditCollection` of core** (lane 1a, 2026-12-24): see the list. Do not use it for a collection that must show in the audit log of the settings. "The audit log" in the README. A package names its collections, and Ferrobase writes one row of the core collection `audit` for each changed record, in the transaction of the change and with the actor. It uses no time of a hook:

```ts
import { registries } from 'ferrobase:server'

registries.provide('ferrobase.audit', { collection: 'orders', fields: ['title', 'status'] })
```

- `collection` is the short name of a collection of your own package. A collection of core, such as `users`, cannot be there. A field with a read rule cannot be in `fields`.
- A row has `at`, `op`, `collection`, `record`, `parent`, `actor_kind`, `actor` and `changes`: `{ "<field>": [old, new] }`. In place of a value of more than 1 KiB, the row has `{"_truncated": <bytes>}`: no part of the value stays.
- Raw SQL and the rows that go with a parent give rows too, and `auditCollection` does not see the raw SQL.
- `db.withActor(userId)` gives a write of a job or of an `after` hook the name of a user.
- **It does not fit our audit screen yet.** A query names one `collection`. A user reads the rows of a record only while the user can read the record. After a delete, only a superuser reads them, or the readers of the record that `parent` names. There are no events of our own (`auditEvent`), and no redacted value.
- The server deletes a row after 180 days (`audit.keepDays`), and keeps 1,000 rows for each record (`audit.maxPerRecord`).

### Sign-in events

"Auth" in the README. The audit log of the settings shows them, with `auth.admin.events`. The log of the sign-ins, the resets and the changes of an account, in a function or in a route with a user:

```ts
import { rpc } from 'ferrobase:server'

export const signIns = rpc.define('widgets.signIns', async (args: { user: string }, ctx) => {
    const { events, next } = await ctx.auth.events({ user: args.user, event: 'sign_in', limit: 20 })
    return { events, next }
})
```

- The filter is `{ user?, event?, since?, until?, before?, limit? }`. For the next page, give `next` as `before`.
- The server decides what the caller sees: a superuser reads each event, a manager reads the view of a manager, and each other user gets `forbidden`. `ctx.admin` has no such read. A job, a hook and a seed cannot read the log.
- The app can also read it with no server code: `auth.admin.events`. The types are in `@ferrobase/client/auth/events`.
- One user can read it 600 times in 5 minutes.

### A SQL read as a user

For lane 1c. "Read SQL as a user" in the README. A SQL read of server code that sees only the rows and the fields that the user may read:

```ts
import { routes } from 'ferrobase:server'

routes.get('/orders/report', async (request, ctx) => {
    const rows = await ctx.db.read(async read => {
        const [o, a] = [read.alias('o'), read.alias('a')]
        const title = read.field('widgets/orders', 'title')
        const query = read.sql`SELECT ${o}.${title} AS title, ${a}.name AS author
            FROM ${read.table('widgets/orders')} AS ${o}
            LEFT JOIN ${read.table('users')} AS ${a} ON ${a}.id = ${o}.author
            WHERE ${o}.status = ${'open'}
            ORDER BY natural(${o}.${title})`
        return read.all<{ title: string; author: string | null }>(query, {
            timeoutMs: 5_000,
            signal: request.signal,
        })
    })
    return Response.json(rows)
})
```

- Each `${value}` that is no part of `read` is a bound value. A name of a table or a field in the text comes only from `read.table`, `read.field` and `read.alias`. Join parts with `read.join(parts, separator)`.
- **Your duty: no text of a user or of a stored record in the text of `db.read`.** Core cannot stop this, because a package can give `read.sql` any text. At this pin, a crafted text can read rows that the rules hide. So write each template in the code, bind each value, and use a name from a request or a record only to find an entry in a fixed list of your own.
- In a job or an `after` hook: `db.as(user).read(…)`. There is no `read` with full authority (use `db.sql`), in a `guard`, a `before` or a `beforeCommit` hook, and in a `db.transaction`.
- One `read` is one view of the data: each statement in it sees the same state.
- `read.all` holds all rows in memory: too many give `too_many_rows`. For a long result, `read.stream(query, { batch })` gives at most 1,000 rows at a time. One stream can be open at a time.
- A statement has at most 30 s (`timeoutMs`). A call can have 4 open reads.
- For a long list of ids, write `IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`.
- `read.explain(query)` gives the plan of the query.
- A field that the user may not read is null. The columns are `id` and the fields: there is no `_version`.
- A row that a rule hides is not there, and no error says so. So a sum or a list for a manager needs a check of the role first, and a test that this role reads each row.
- A `bool` field is 0 or 1 in the result.
- For an order or a comparison with no difference for a capital, use `fold(text)`. `NOCASE` knows only A to Z.

### Offboard

For lane 1a, and each package with rows that a user owns. "User delete and offboard" and "The offboard hooks" in the README. A delete of a user keeps the row in `users`. In the same transaction, each package gives the work of the leaver to a new owner, or cleans up. First read "What offboard may delete" in "The user and the server": it is the rule of the owner.

**A field that goes to the new owner.** Mark it in the schema. It needs no migration. Only a single relation to `users` can have the mark:

```ts
// Add it to the schema of the example
const notes = collection({
    fields: {
        title: text({ required: true }),
        owner: relation('users', { onDelete: 'setNull', offboard: 'reassign' }),
    },
    rules: { read: row => and(notGuest(), eq(row.owner, user.id)) },
})
```

Mark only the owner of a thing, never an author, a creator or an actor. For a table of memberships, use the hook.

**A guest is never the new owner** (owner decision, 2027-01-01). Core's `hooks.offboard` refuses one with `offboard_guest_heir`, so a package handles no guest there. A package with share links has one duty, also with no delete: its `findIn` gives `ownerCanHold` with `shareOwnerCanHold`. Without it, the links of disabled people and of guests stay open, and nobody can close them (see "A link of a guest or of a disabled person is closed" in "Share links").

**The hook.** At most one `hooks.offboard.before` and one `hooks.offboard` for each package. The first runs before the marked fields change, the second after:

```ts
import { hooks, reject } from 'ferrobase:server'

hooks.offboard(async ({ user, to, db }) => {
    if (to === null) return
    const canManage = to.role === 'owner' || to.role === 'admin'
    if (!canManage) throw reject('no_manager', 'Only an owner or an admin can take the orders.')
    await db.create('widgets/notes', { title: `The orders of ${user.name}`, owner: to.id })
    return { notesMade: 1 }
})
```

- The context is `{ user, to, actor, options, dryRun, self, db }`. `to` is null when there is no new owner. `db` has full authority. The hook gives nothing, or a record of counts.
- **The names of the counts are for the user.** The dialog that removes a member shows, before the delete, each count that is not zero, below the label of the `nav` of the package. A key shows as words: `keysHandedOver` is "Keys handed over". A marked field shows with the name of its collection. So give each count a name that a user understands, and give none that says nothing to a user.
- **Changed behavior: who can get the work.** The old server (`core/server/offboard/offboard.go`) looked only if the new owner exists and is not the leaver. So a guest or a disabled user could get the work. Core refuses a guest. Ferrobase refuses an unknown, a deleted or a disabled user, and the leaver (`transfer_target_invalid`, 400).
- **What your hooks know of `to`:** when it is not null, it is a live user at the time of the delete: an owner, an admin or a member. A hook of a package that runs before core's can still see a guest; core's refusal then takes its writes back. Core promises nothing for later, when that person can become a guest or leave too.
- **The message of a `reject` is for the user.** The dialog shows it alone, up to 500 characters. So say what the user must do first.
- **All or nothing.** A `throw`, a time-out or a refusal stops the whole delete. `fetch` and `mail` are not there, and `jobs.enqueue` waits for the commit.
- **Which hooks of a collection run in the delete** (`packages/core/server/offboard.test.ts` proves it). The README at the pin says that no `after` hook runs. That is wrong: Ferrobase confirms the behavior of the server, and corrects the text after the pin:

| Write | `before` | `beforeCommit` | `after` |
|---|---|---|---|
| The row in `users` gets `deleted` | No | No | Yes |
| A marked field goes to the new owner | No | No | Yes |
| A write of your `hooks.offboard` | Yes | No | Yes |

- **The `after` hooks run after the commit, and their `user` is the signed-in caller of the delete route** for all three rows of the table (G82, the same test). The `before` hook of a write of `hooks.offboard` gets null. An `after` hook of a write of an admin route on `users` also gets the manager (`packages/core/server/org-audit.test.ts`).
- **So an `after` hook that sends a mail or a notification also does it here,** for each row that goes to the new owner. Look at each `after` hook of a marked collection. The hook cannot know that the write is a part of an offboard. A mark for that is planned in Ferrobase.
- **What a `beforeCommit` hook keeps does not follow,** because no such hook sees these rows. Do that work in `hooks.offboard`, which is in the transaction. It runs after the marked fields change: a query there for the rows of the leaver finds none, and a query by the new owner also gets the rows that the new owner had before. So work for each record must read the rows in `hooks.offboard.before`. An `after` hook can run late and more than one time, so a `notifyUsers` in it needs a `key`: see "`after` is second choice" in the recipe of `notifyUsers`. This is so for a row that goes to the new owner and for a write of `hooks.offboard`. **No `notifyUsers` in a `beforeCommit` hook runs, so no such notification goes out, and no automation rule starts.** The audit log gets no entry for these rows. The storage counter of `registerStorageSources` stays with the leaver until the recount of the night: when a marked field is its `ownerField`, enqueue `storage-recount` in `hooks.offboard`.

**A part of core.** Core has one `hooks.offboard` too, in `packages/core/server/internal/offboard/index.ts`. So each part of core with rows of a user gives a function, and this hook calls it. The example is `offboardRules` in `packages/core/server/internal/automation/offboard.ts`, with its test `offboard.test.ts`:

```ts
import { hooks, jobs, reject } from 'ferrobase:server'
import { startCleanUp } from '@tinycld/core/server/internal/automation/deleted-owner'
import { offboardRules } from '@tinycld/core/server/internal/automation/offboard'
import { offboardNotifications } from '@tinycld/core/server/internal/notify/deleted-user'
import { offboardAccount } from '@tinycld/core/server/internal/offboard/account'
import { offboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'
import { removerOf } from '@tinycld/core/server/internal/offboard/remover'
import { offboardReports } from '@tinycld/core/server/internal/reports/offboard'

hooks.offboard(async ({ user, to, actor, self, db }) => {
    if (to !== null && !['owner', 'admin', 'member'].includes(to.role)) {
        throw reject('offboard_guest_heir', 'A guest cannot get the work of another person. …')
    }
    const remover = self ? await removerOf(user.id, db) : null
    // One start and one limit for all parts
    const deadline = offboardDeadline({ remover, to })
    // Each part first checks all that can refuse the delete, and writes nothing
    const writeRules = await offboardRules({ user, to, self, db, deadline })
    const writeReports = await offboardReports({ user, to, actor, self, db, deadline })
    const rules = await writeRules()
    const reports = await writeReports()
    // It takes a part of the time that is left, and a job does the rest of the work
    await startCleanUp(db, user.id, { jobs, deadline })
    deadline.check()
    await offboardNotifications({ user })
    deadline.check()
    await offboardAccount({ user, db, deadline })
    return { ...reports, ...rules }
})
```

- **Each part gets `deadline`, and calls `deadline.check()` after each piece of its work:** each read, each write of a large row, each batch. A part has no start and no limit of time of its own. All parts of core have 3.5 s together, from the start of this hook, and the rest of the 5 s is for the packages. Two kinds of hooks run before this start and use the same 5 s: the `hooks.offboard.before` of every package, and the `hooks.offboard` of each package with a name before `core`. A package with a name after `core` gets what is left: 1.5 s when core uses all its time and no other hook used any. `check` refuses the delete with one text for all parts (`offboard_refused`, reason `too_much_work`). When a new part of core has rows that a person can delete, name them in that text. For work that can wait for a job, `deadline.left()` gives the time that is left, in ms: use only a part of it, as `startCleanUp` does.
- **All checks of all parts come before the first write.** A part that can refuse the delete gives a function that does its writes, and refuses before that. Two refusals can still come after a write: the end of the time, and rules that have too many characters in all, which shows only at their writes. So the rules write before the reports. The rollback of the transaction protects both. `packages/core/server/internal/offboard/order.test.ts` proves the order.
- `offboardReports` gives the published and shipped reports to an owner or an admin when there is no new owner, and removes the direct shares of the leaver. Its tests are in `packages/core/server/internal/reports/offboard.test.ts`.
- **The drafts with no share are deleted** when there is no new owner (not published, not shipped, no row in `core/report_shares`). `packages/core/server/internal/reports/drafts.ts` has this work. The transaction of the delete takes at most 100 of them, in at most half of the time that is left, so the time of this work never refuses the removal. A delete of a draft that fails in this transaction fails the whole removal, and nothing changes. The job `reports-removed-drafts` deletes the rest, one in each write, and checks each one again. The dry run counts all of them (`draftsRemoved`). The dialogs do not use it: they call `core.removalDrafts` (`removal-drafts.ts`), which needs no fresh sign-in and holds no writer. It answers for the own account, or for a person whom the caller can remove. The audit log has one entry for each, with the person who did the removal. There is no second job that looks if the work ended: a draft that is left holds no secret, and nobody can read it.
- **An owner or an admin of the organization changes, unpublishes and deletes each published report,** also of another person. A shipped report is not deleted. An update rule of Ferrobase must pass on the stored row and on the new row, and an unpublish makes the new row a draft. So the rule asks for `published_by`: it is set exactly on a published report, a client cannot write it, and the server code that unpublishes clears it after the rules. `saved.ts` keeps this for each write, also of server code.
- **A shared draft that stays goes with its last share** (owner decision, 2026-12-25), when its owner is removed: the job `reports-last-shares`, in `drafts.ts`. A `beforeCommit` hook of `core/report_shares` makes one job for a write, also for shares that go with their group, and `offboardReports` makes it for the shares of the leaver. It reads all again, so it can come late and run more than one time. **Not an `after` hook for this:** Ferrobase stores one run for each row, in the transaction of the delete. 1,000 shares then gave 25 s of runs on the one writer, and in CI the delete of a group with 1,000 shares failed. A kept draft that somebody published stays while it is published. An unpublish with no share left deletes it: a `beforeCommit` hook of `core/reports` makes the same job. An admin who has a report only because it is published is asked before the unpublish. The rules do not let that person read the shares, so the text says what happens if there is none.
- **A report is only a definition,** with no result in it. Each reader runs it with their own rights, and the owner of the report counts for nothing, also a person who is a guest now: `packages/core/server/internal/reports/routes.test.ts` proves it.
- `offboardAccount` deletes the rows of `core/org_pkg_access` and clears `metadata` of the row in `users`.
- **A new relation to `users` in core** also needs its place in a list of `packages/core/server/internal/offboard/offboard.test.ts`: what goes, what moves, or what stays. The test fails until it is there. The test looks in each column of each table for the id of the leaver, also in a text and in the private tables of Ferrobase, so a new pin can change the lists. It writes a row only for a relation to `users`: for another column that keeps the id of a user, make a row in the test.
- The function takes only what it needs of the context, and gives counts. All the counts of core are in one object, so each name says its part: `orgRulesMoved`, not `moved`.
- The function decides if `to` can own its rows. A member cannot own a rule of the organization, so `offboardRules` then does the same as with no new owner, and counts it in `orgRulesNotMoved`.
- **Which work is in the transaction, and which in a job.** In the transaction: what another person must own or see at once, such as the rules of the organization. In a job: what only the leaver has, such as the personal rules. Work in a job cannot stop the delete, so a person with very many or very large rows can go. The example is `startCleanUp` in `packages/core/server/internal/automation/deleted-owner.ts`. For such a job:
  - **The delete must be safe with no job.** From the commit on, nothing may act as the leaver, and nobody may read a secret of the leaver. One check in the code gives that, not the job: `ruleActor` in `owner.ts` for each run, and `secretOfAction` in `stored-secret.ts` for each secret. Test each way while the rows are as before the job. One gap stays: `sendOnce` checks the owner in its transaction and sends after the commit of it. So a delete between the two lets that one message go. A send that did not have this commit does not start.
  - Do a small, fixed part in the transaction when it is cheap: about the first 1,000 secrets go with the delete, so almost nobody has one left.
  - Make the job with `jobs.enqueue` in the hook. It commits with the delete, and a refusal or a dry run drops it.
  - The job looks for what is left, so it can run again. Give each transaction a key with the id of its row. One row with a fault must not stop the others.
  - Make a second job in the hook, with a delay, that looks if the work ended. If not, it tells the administrators and tries again each day. A job that fails its last try, or a server that stops in it, says nothing in the app.
  - Give each count a name that is true at the commit: `personalRulesStopped`, not `personalRulesOff`.
  - Ferrobase never makes a deleted user active again.
- **Count first in `hooks.offboard`, and refuse with a reason.** This is for the work in the transaction. All offboard hooks of a delete have 5 s together. After that, the person sees only that an app could not do its part. So count the rows with `db.aggregate` before the first write, and above a limit `throw reject(…)` with a text that says what to do. See `OFFBOARD_LIMITS` in `packages/core/server/internal/automation/limits.ts`. The text has a form for the own account (`self`) and one for another person.
- **Do not read the rows.** A person can have more than the 10,000 rows of one `db.find`. And 20 rows with 1 MiB of small `json` values fill the 128 MiB of the hook. `idsOf` in `packages/core/server/internal/ids.ts` gives only the ids, and `idPartsOf` gives them in parts. A job that goes over all rows of a collection has the same problem: the off rules of one person stopped `automation-prune` and `automation-lost-runs` with `out_of_memory`, so these take their pages from `idPagesOf`. Give the collection an index of the fields of the filter and then `id`.
- **Write a large row with `{ record: false }`,** so that the hook does not get it back, and add up the sizes before the first write. One transaction may change 256 MiB (`writes.maxChangeBytes`), with the old and the new bytes of each row. Above it, the delete fails with `write_too_large`, which does not say what the person can do. `offboardRules` refuses the delete with a text when more than 5,000 rules of the organization need a write, or when the sum of their `size` is above 40 million.
- Use one `db.batch` for many rows. `_in` takes at most 100 values.
- **A `before` hook that keeps the owner of a row** sees the write of an offboard with `user` null, `authority` `full` and `origin` `hook`. The own write of a job has the origin `server`. A write of a `before` or `beforeCommit` hook looks the same as an offboard when no user made the first write. So also check the new owner, as `checkNewOwner` in `rules-guard.ts` does.
- **Work that acts as a user can be at work during the delete.** `db.as(user)` does not look if the user is deleted. Read the user again in the transaction of the write, as `markedTransaction` in `marked-tx.ts` does.

**The unread notifications of the leaver.** `offboardNotifications` makes a job in the transaction of the delete: a stop of the server does not lose it, and a refusal or a dry run drops it. It gives no counts. A feature package has nothing to do here.

**The calls**

| Who | Client | HTTP |
|---|---|---|
| A manager deletes a user | `auth.admin.remove(id, { transferTo?, options?, dryRun? })` | `DELETE /api/auth/admin/users/{id}?transferTo=<id>&dryRun=true` |
| A user deletes the own account | `auth.deleteAccount({ options?, dryRun? })` | `DELETE /api/auth/me?dryRun=true` |

- Both need a new proof of the user: see "A route that needs a proof". The delete of the own account has no `transferTo`.
- The answer is `{ reassigned, packages, dryRun }`, with the counts. `dryRun` does all the work and then takes it back, so a dialog can show the counts before the delete.
- `options` is an object of at most 4,096 bytes, only for the hooks and the log.
- Server code has `auth.admin.remove` and `auth.removeSelf`, in a route, a function or a listener with a signed-in user. `auth.admin.remove` asks for no proof there: your route must ask.
- `ferrobase auth delete-user` needs a running server. `ctx.users.delete` of a seed runs the hooks with no new owner, and then removes the row.
- **Bounds for a leaver with many reports.** The dry run refuses in the same way.
    - With no new owner, at most 3,000 published and shipped reports move (`offboard_refused`, with the reason `too_many_reports`). The drafts do not count: a shared one stays with the removed user, and one with no share is deleted. A new owner takes any number. All offboard hooks have 5 s together.
    - On a slower server, or for a person who also owns many rules of the organization, the 3.5 s of all parts of core can end first. Then the refusal has the reason `too_much_work`, and nothing moves. When the time ends at the moves of the reports, the log has the warning `reports.offboard` "the reports did not move in time", with `moved` and `reports`. The rest of the 5 s is for the offboard hooks of the packages: keep yours short. A dry run that passes does not promise that the delete passes too.
    - The bytes have no bound in core. A move does not parse the definition, and 100 MiB of them took 2.4 s and 335 MiB of server memory. Ferrobase counts the old and the new row of each change, with at most 256 MiB for one transaction (`writes.maxChangeBytes`). So more than about 128 MiB of definitions fail, with `write_too_large` (413) for a new owner and `offboard_failed` (500) with none, and nothing changes. No real person has so much: the largest old report has 40 KB.
    - Only server code, or an admin who removes a user, makes a person the owner of a shipped report: no client writes `shipped_key`, and no client changes `owner`. `packages/core/server/internal/reports/schema.test.ts` proves both ("the fields that only the server writes", "create and the owner").
- **The definition of a report** has at most 128 KiB and at most 10,000 parts, also from server code: `spec_too_large`, with a text that names the limit. Each value is a part, and each key of an object is one. The largest report of the old packages has 40 KB and 7,253 parts. Both limits are an interim:
    - The hooks of a write have 100 ms of CPU time, and the hook of core parses a new definition. The slowest definition inside the limits is saved with a limit of 14 ms on an M4 Pro (load average 15 to 25), a factor of 7. With 256 KiB and 20,000 parts it needed 33 ms, and saves failed on a CI runner. The parts set the time, not the bytes.
    - The job that checks the saved reports has 16 MiB. With the least free memory that CI permitted before the pin `c3f57962b`, it loads a statement with 21,631 parts, and not one with 26,906. So it sets a limit too, above the present one.
    - **A report inside the limits can still be too large to run.** The plan of the engine uses the 16 MiB of the route. A statement of 190 rows and 32 columns with no formula in a cell runs, and so do 5 columns with a sum of 250 values each. 13 such columns fail. `docs/v1/call-memory.md` has the need of more sizes. No `catch` can see the end of the memory. The route answers the code `out_of_memory`, and the client shows "This report is too large to run".
    - Check both in the client before you send, with `MOST_DEFINITION_BYTES` and `hasTooManyParts` of `@tinycld/core/shared/internal/reports/limits`.
    - On a slow server, a client that sends far more parts than the limit, below 128 KiB, can get `hook_timeout`, and not `spec_too_large`. It harms only that client.
- **A screen writes one report in each write,** also when a person deletes many. The hook of the audit log gets all changes of a write, and has 100 ms. At the pin `6fcd7676`, with 128 KiB of small objects in each, 5 renames in one write needed 180 ms, and 20 deletes needed 90 ms.
- A seed that deletes a user deletes that user's shared report drafts first. A shared draft keeps its owner, so the user row cannot go. The seed then fails, and the user stays marked deleted. The same is true for more drafts with no share than the delete takes itself (see above): the seed removes the row before the job runs.
- The same failure comes when a person deletes a seeded user who has such a draft, and the seed then runs again. The seed purges the deleted user before it makes the user again.
- To repair it, delete each draft whose owner has `deleted` true. Then run the seed again.

| Code | Cause |
|---|---|
| `transfer_target_invalid` (400) | The new owner is not there, is deleted or disabled, or is the leaver |
| `invalid_request` (400) | Wrong `options` or a wrong key, or `transferTo` for the own account |
| `not_allowed`, `reauth_required` (403) | No right over the user or an API token; no new proof |
| `conflict` (409) | A marked field clashes with a unique index. `detail` is `{ field, index, package }` |
| `offboard_refused` (409) | A package refused. `detail` is `{ package, reason, message }` |
| `last_owner`, `last_superuser` (409) | The last owner or the last superuser |
| `offboard_failed` (500) | A hook failed. The cause is only in the log of the server |
| `server_busy`, `offboard_unavailable` (503) | No place for the hooks: send it again; the command line with no server |

### A page in a frame of another website

For lane 1b and `boards`. "A page in a frame of another site" in the README, and `docs/v1/briefs/g11.md`. No other website can show a page of the app in a frame, but a package can permit it for some pages. Add the collection to the schema of the example:

```ts
// `origins` is 'any' or a list, such as ['https://www.example.com']. No client reads or writes a row
const embeds = collection({
    fields: { token: text({ required: true }), origins: json() },
    indexes: [{ fields: ['token'], unique: true }],
})
```

```ts
import { pages } from 'ferrobase:server'
import { z } from 'zod'

const originsSchema = z.union([z.literal('any'), z.array(z.string())])

pages.frameAncestors('/p/widgets/:token', async ({ params }, { admin }) => {
    const where = { token: { _eq: params.token } }
    const [embed] = await admin.db.find('widgets/embeds', { where, limit: 1 })
    return originsSchema.safeParse(embed?.origins).data ?? 'none'
})
```

- The answer is `'any'`, `'none'` or a list of at most 32 origins. A `throw`, a time-out or one wrong origin gives `'none'`. The function runs at each load of the page, with no user, and at most 4 run at one time: do one short read.
- The pattern has fixed parts and `:name`. Not permitted: `*name`, `/`, and a first part `api`, `ws`, `ota`, `assets` or `_test`.
- Test it with `test-server`. `dev` refuses each frame of another website.

**The rules for such a page:**

1. It has no link into the app. The policy holds only for the document that the server sent, and the server does not see where the page goes after that.
2. It offers no sign-in. In the frame of another website there is no session, so its data comes from a public route.
3. Each path that the pattern matches shows only this screen, also for a wrong token.
4. The list has only origins of other websites. A page on another subdomain of our own domain gets the session cookie.
5. In production, the list has only `https` origins.
6. A message can go to `'*'` only when it has a fixed type and at most a size or a public name, never a value of a person or of a record. The web forms of core send the height of the page and the `slug` of the form, which is a public name, so that a host page that sends no referrer still gets them in Firefox. Each other message goes to the origin of the host page (`location.ancestorOrigins[0]`, else the origin of `document.referrer`).

**The limits of a web form** (`server/internal/forms/web/limits.ts`). Behind a proxy that is not in `--trusted-proxy`, all visitors have the network of the proxy, and all of them then share the 5 submits of one network in 10 minutes. Many networks together, such as those of one IPv6 /48, can still use up the limits of a form.

**A slow upload** is ended by the server, not by the route: after 30 s, a body under 16 KiB for each second gets 408 `request_timeout`, and the call is cut from outside. Its `catch` and `finally` can run in full, in part or not at all. So a `stream` route cannot rely on them to free what it holds, and a test cannot rely on what it still holds after the cut. An upload of a web form holds its places (12 for a form, 4 for a network) as a lease of 60 s in `kv`, which it takes again while the body arrives. The page of the form gives the visitor the text of a slow upload (`client/internal/lib/web-forms/send-file.ts`).

### Another origin for the requests of the page

For each package whose client code calls another server. "Packages" in the README, `csp`. The policy of the page permits requests only to our server. The manifest adds at most 16 origins:

```ts
csp: { connectSrc: ['https://api.example.com', 'wss://push.example.com:8443'] }
```

- An origin has a scheme (`https` or `wss` in production), a host and an optional port. It has no path and no `*`. A wrong one is the error `manifest_csp`.
- The list is fixed in the manifest. An origin that the operator gives in a setting, such as the DSN of the error reports, still needs `FERROBASE_HTTP_CSP`.
- It changes only `connect-src`, not the pictures or the scripts.

## Imports between packages

"Imports between packages" is also a part of the README of Ferrobase. A package imports a module of another package only by its npm name, and only an entry of the `exports` in the `package.json` of that package. The build refuses each other way, such as `../../core/…` and `~/packages/core/…`.

**A required peer.** Core is one: it is in `peerVersions`. Write a normal import.

```ts
import { toDateString } from '@tinycld/core/shared/lib/dates'
```

**An optional peer.** The import has `?optional`, and gives `undefined` when the package is not present. The peer is in `peerVersions`, in `optionalPeers`, and with its npm name in `peerSources: { calendar: '@tinycld/calendar' }`.

```tsx
import calendar from '@tinycld/calendar/client/agenda?optional'

const useEvents = calendar ? calendar.useEvents : () => []

export function Agenda() {
    const events = useEvents()
    return calendar ? <calendar.EventList events={events} /> : null
}
```

- Permitted: `calendar.x`, `calendar?.x`, `<calendar.X />`, and a test of its presence (`? :`, `if`, `!calendar`, `calendar && …`).
- Refused: a named import, `import * as`, `import()` and a re-export (`package_import_optional_form`). Also `calendar ?? y`, `calendar || y`, `const { x } = calendar`, `calendar[name]`, and `calendar` as an argument (`package_import_optional_use`).
- Choose a hook at the top of the module, as here, and never in a component.

**Only a type.** `import type { EventRow } from '@tinycld/calendar/client/types'`. The build removes it, so it judges nothing: `tsc` finds a wrong path, and it needs the package to be present.

**Server code** imports only a pure module of another package: one that does not reach `ferrobase:server`, also through other files (`package_import_not_pure`). The module gets `db`, `hooks` and the like as arguments.

```ts
import { hooks } from 'ferrobase:server'
import { auditCollection } from '@tinycld/core/server/audit'

auditCollection({ hooks }, 'widgets/orders', { label: 'title' })
```

**Your own files.** Use a relative import, or your own npm name. Your own name reaches each file of the package, also one that `exports` does not have: `import { total } from '@tinycld/widgets/lib/total'`.

When client code uses a file of `shared/`, server code imports it by your own npm name. A relative import makes it server code, and the web build then stops with `server_code_imported`.

**To give modules to other packages,** write `exports` with one line for each public folder, with no extension. A target with an extension hides the `.web` and `.native` files from other tools.

```json
"exports": { "./client/*": "./client/*", "./shared/*": "./shared/*" }
```

A folder below a public one can be closed: `"./client/internal/*": { "types": "./client/internal/*" }`. The build refuses it, and only its types stay. Do not use `null` when your public files import that folder by the name of the package: `tsc` then does not find it in the project of the other package, and the types are `any`.

| Error | Cause |
|---|---|
| `package_not_a_peer` | The package is not in `peerVersions` |
| `package_import_optional` | An optional peer with no `?optional` |
| `package_import_unknown` | A `?optional` import of a package that `peerSources` does not name as an optional peer |
| `package_export_missing` | `exports` does not have the path, or it is internal |
| `client_cross_package_import`, `server_cross_package_import` | A path to a file of another package, not its name |

### Types of a feature

Each feature has its own TypeScript projects, because `ferrobase types` writes there which files its peers export. The project of the app has only the shell and core. A feature has two projects: one for its code, with no types of Node, and one for its tests, specs and configs, which run in Node.

Write `packages/<name>/tsconfig.json`, and commit it:

```json
{
    "extends": ["../../tsconfig.json", "./tsconfig.ferrobase.json"],
    "include": [".", "../../*.d.ts", "../core/ferrobase-slots.ts"],
    "exclude": ["node_modules", "**/dist", "tests", "**/*.test.ts", "**/*.test.tsx", "*.config.ts"]
}
```

Write `packages/<name>/tests/tsconfig.json` too, also when the feature has no test, and commit it:

```json
{
    "extends": ["../../../tsconfig.json", "../tsconfig.ferrobase.json"],
    "compilerOptions": { "types": ["react", "vite/client", "node"] },
    "include": ["..", "../../../*.d.ts", "../../core/ferrobase-slots.ts"],
    "exclude": ["../node_modules", "../**/dist"]
}
```

- `include` has the types of the app that core needs: `className` of the components, and the slots of core. Set no `paths` here: they replace all others.
- The second project reads all files of the feature. A test file can thus augment a module that only the code of the feature imports.
- Put a spec and a helper of a spec in `tests/`, and a config in the root of the feature: the first project leaves these out. In the code of the feature, `process`, `Buffer` and `node:fs` are errors of `tsc`.

`ferrobase types` writes these files, and their text depends on the packages that are present. Put them in the `.gitignore` of the feature, and commit it:

```gitignore
server/ferrobase-env.d.ts
server/ferrobase-fields.ts
server/tsconfig.json
ferrobase-slots.ts
tsconfig.ferrobase.json
ferrobase-optional.d.ts
```

- **The step "files of the features" of `pnpm run check` reads the files of each feature** (`scripts/feature-files.mjs`). It refuses a `tsconfig.json` or a `tests/tsconfig.json` that is not the one above. It refuses a `.gitignore` without a line above, or with a later `!` line that takes one back, and a committed file of those lines. It refuses a Go file, `pb-migrations/`, `pb-hooks/` and an import of `pbtsdb` or `pocketbase`. A Go file in `cli/` is permitted: the command line of a feature can stay in Go until G34.
- **Libraries in the `package.json` of a feature.** Do not name a library that the root `package.json` pins in `dependencies`, `devDependencies` or `optionalDependencies`. In `peerDependencies`, give it `"*"`. Give each other library an exact version, in all four fields: `1.2.3`, `npm:name@1.2.3` or `github:owner/repo#<commit of 40 characters>`. A `@tinycld/*` name is a member of the workspace, and has no such rule. In the text of your PR, name each npm package that the server code or the shared code of the feature imports.
- **In a new clone, `ferrobase types` stops when `tsconfig.ferrobase.json` is not there** (G99). `node scripts/lane.mjs add <repo>` and `pnpm run check` first write an empty one. When you clone by hand: write `{}` in it, then run `ferrobase types`.
- `pnpm run check` runs `tsc` for the two projects of each feature, and for its `server/`. By hand: `pnpm exec tsc --noEmit -p packages/<name>`, and the same with `-p packages/<name>/tests`.
- In a Vitest test, a `?optional` import has the same value as in the build. Run `ferrobase types` after you add or remove a package.
- **A package whose name is an export of `ferrobase:server`** (such as `jobs` or `log`) gets no types for its collections from `ferrobase types` (G216). Write the type files with `node scripts/type-files.mjs`, which renames the binding in `server/ferrobase-env.d.ts`, as `check`, `e2e` and `lane.mjs` do; after `ferrobase types`, `dev` or a test server, run it again before `tsc`.

### Fixture packages of a feature

A feature that other packages use (a peer) can have packages of its own for its tests, in `packages/<name>/tests/fixtures/packages/<fixture>/`. `scripts/fixture-links.mjs` links each one to `packages/<fixture>`, as the fixtures of core (`docs/v1/test-harness.md`, "Stub packages"). So:

- The name ends with `stub`, and no other fixture has it, also not one of core or of another feature.
- It has the files of a feature: `package.json`, `manifest.ts`, and the two `tsconfig.json` of "Types of a feature".
- In `packages/<name>/tests/tsconfig.json`, add `"fixtures/packages"` as the last entry of `exclude`. Without it, the project of the tests also compiles the fixtures, with the types of the feature and not those of each fixture, and in a new clone their generated files are not there.
- Write `packages/<name>/tests/fixtures/tsconfig.json`: `{ "extends": "../../../../tsconfig.json" }`. The build of Ferrobase reads it for the `../../tsconfig.json` of a fixture.
- Add each line of the `.gitignore` above a second time, after `tests/fixtures/packages/*/`, such as `tests/fixtures/packages/*/server/tsconfig.json`: `ferrobase types` writes these files into a linked fixture.
- A fixture with a `schema.ts` has its migrations. To make one, link the fixtures and run `ferrobase migrate generate --package <fixture> --name <what>`.

When they are linked:

| Command | Linked fixtures |
|---|---|
| `pnpm run check` | All, in the step "tsc of the fixture packages" |
| `pnpm run check --package <name>` | Those of the feature, in the same step |
| `pnpm run e2e` with a spec of core | All, of core and of each feature in `packages/` |
| `pnpm run e2e` with specs of features only | Those of these features |
| Vitest | None: use `makeFeatureApp` of "Server test of a package" |

## Rules on the collections of a peer

For a package whose rules must ask the same question as the rules of a required peer, such as "can this user read this part?". A schema file can import only `@ferrobase/client/schema` and the files of its own package, also when the peer exports the module (G211). So the package has a copy of the rules module of the peer.

1. **The source,** in `parts`: `schema/part-rules.ts`. It imports only `@ferrobase/client/schema`. It names each collection with `peerCollection`, also those of its own package, so that one text works in both packages. Its first line names the file itself.

```ts
// copy-of: @tinycld/parts/schema/part-rules.ts
import { and, eq, exists, peerCollection, user } from '@ferrobase/client/schema'

const access = peerCollection('parts/part_access', ['part', 'user'])

/** The signed-in user has access to the part `partId`. */
export const canReadPart = (partId: Parameters<typeof eq>[1]) =>
    exists(access, row => and(eq(row.part, partId), eq(row.user, user.id)))
```

The schema of `parts` uses it too: `rules: { read: row => canReadPart(row.id) }`.

2. **The copy,** in `widgets`: the same file, byte for byte, with the same first line. Keep it in `schema/`: server code must not import a file of `lib/`.
3. **The peer.** The manifest of `widgets` has `parts` in `peerVersions`, and not in `optionalPeers`.
4. **The schema** of `widgets`:

```ts
import { canReadPart } from './schema/part-rules'

const orders = collection({
    fields: { part: relation('parts/parts', { required: true, onDelete: 'cascade' }) },
    rules: { read: row => canReadPart(row.part) },
})
```

- `pnpm run check` compares each copy with its source (`scripts/core-layout.mjs`). An old copy can give a right that the source took away. The first line is the npm name of the source package (`name` of its `package.json`, with any scope or none), then the path from its root, with the file extension.
- With no package of that name in `packages/`, nothing is compared, and there is no error: a clone can lack the peer. **So a wrong npm name also gives no error.** Copy the first line from the source. Name the repo of the peer in `PEERS` of the CI of your feature: its job `check` then compares the copy. To see that the check reads your copy, change one character of it and run `node scripts/core-layout.mjs`.
- After a change of the source, copy it again in each package that has a copy.
- Test the rules of the copy in your own package, as each other rule.

## Imports of core

The import text of a file of core names its side. The rest of the path is the same as before:

| Text | What is there | Who imports it |
|---|---|---|
| `@tinycld/core/client/<path>` | Components, hooks, stores, client state | Client code only |
| `@tinycld/core/server/<path>` | Server code | Server code only |
| `@tinycld/core/shared/<path>` | Pure code: dates, colors, schemas, emoji | Both |

`@tinycld/core/e2e-helpers`, `@tinycld/core/playwright-config`, `@tinycld/core/server-test-helpers` and `@tinycld/core/vitest-config` have no side: only Node loads them. Only a server test imports `server-test-helpers`, because it needs Vitest.

**Rewrite the imports of a feature with the tool,** one time, before you change its code:

```sh
node scripts/rewrite-core-imports.mjs packages/<name>
```

It changes each `import`, `export … from`, `import()`, `require()`, type import and mock of a test. It exits with 1 when a text has no new one, and prints the file, the line, and the lane that brings the module back or what replaces it. The other texts are then rewritten. Correct the printed ones by hand, or wait for the lane. A file with a syntax error stays unchanged, and code that builds a text is only named. A second run changes nothing more.

- **Public** is each file of core with no `internal/` in its path. The lists in `packages/core/exports/` name the public modules, and all of `client/ui/` is public. A lane can move or change an internal file at any time.
- **When the file that you need is internal, or is not there:** ask the lane that owns it to publish it. Never import a path with `internal/`, and never copy the file. The build refuses the import, and `pnpm run check` also refuses an `import type`.
- **In core, server code imports `shared/` only as `@tinycld/core/shared/…`,** never with `../shared/…`. `pnpm run check` refuses the other forms.
- **Client code and server code meet only in `shared/`.** `pnpm run check` follows the imports through other files and shows the way. This also holds inside your feature: a file outside its `server/`, `migrations/`, `seed.ts`, `schema.ts`, `schema/`, `shared/` and `manifest.ts` is client code. For code that both sides need, make a folder `shared/`.
- To put a file in core, read "Add a file" in `docs/v1/core-layout.md`. Server code of core has two places:
    - **Hooks, routes and jobs** are in `server/internal/<area>/`, and `server/index.ts` imports them. Example: the route in `packages/core/server/internal/shell/public-config.ts`, with the line `import './internal/shell/public-config'` in `packages/core/server/index.ts`.
    - **A public pure function** is in `server/<area>/`, with a line in `packages/core/exports/<area>.txt`. Example: `packages/core/server/quota/storage-source.ts`, which lane 1f adds and a feature imports as `@tinycld/core/server/quota/storage-source`. It does not reach `ferrobase:server`: the hook of the feature gives it `ctx`. Only the type of `ctx` comes from there, with `import type { RouteContext } from 'ferrobase:server'`. `import { type RouteContext }` is refused.
- To prove import texts, write them in a file, one on each line, and run `node scripts/prove-imports.mjs <file>`. It builds a route of the shell and, for the texts of `server/` and `shared/`, the server code of core. The shell may import more than a feature: `packages/core/server/internal/package-imports.test.ts` shows what the build refuses to a feature.
- `pnpm run check` proves the texts of `packages/core/exports/` with the type check, the web build and the server build. In the CI, the job `import-proof` does this, and it also makes the iOS and Android bundles. The texts that only Node loads are in `scripts/import-texts-testing.txt`, and the job `import-proof-testing` proves them.
- **The proof checks the paths, not the names.** A path can be there without a name that your code imports. `tsc` shows it when the feature is in `packages/`.
- **A hook file is `use-thing.ts`,** also in a feature: Biome refuses `useThing.ts`. A component file is `ThingList.tsx`, and each other file is in kebab-case. The names of the functions stay. The files of core with a public path have new names:

| Old path, after `@tinycld/core/client/` | New path |
|---|---|
| `components/workspace/useBreakpoint` | `components/workspace/use-breakpoint` |
| `reports/hooks/usePanelTitle` | `reports/hooks/use-panel-title` |
| `reports/hooks/useReportCatalog` | `reports/hooks/use-report-catalog` |
| `ui/shortcut-button/useButtonShortcut` | `ui/shortcut-button/use-button-shortcut` |
| `ui/shortcut-button/usePressFlash` | `ui/shortcut-button/use-press-flash` |

## UI kit

| Old | New |
|---|---|
| `Image` of `expo-image` | `Image` of `@tinycld/core/client/components/Image`: `source` → `url`, `contentFit` → `fit`, `recyclingKey` and `cachePolicy` → `cacheKey`. `transition` and `contentPosition` have no match |
| `Image` of `react-native` for a file | The same `Image`: `source={{ uri }}` → `url`, `resizeMode` → `fit` |
| `ui/icon` | `lucide-react-native` |
| `ui/bottom-drawer` | `Sheet` of `@tinycld/core/client/ui/sheet` |
| `useThemePreference()` | It gives `{ preference, resolved, setPreference }`, and works only below `DataProvider`. Before the sign-in, use `useResolvedTheme('system')` |
| `NavigationThemeProvider` | It needs the prop `resolved` |
| `SidebarSlot` | The same component with the prop `name`: see "Client slot" |
| `FileField` | Not an import. `FormRenderer` draws it for a file field: see "Files of a record with a form" |
| `RelationRecordPicker` | Internal to core. It shows labels, members, and the records of a package that gives the slot `core.recordPickers`: see "A record that a rule names" in "Registry registration" |

**Pictures**

- `fit` is only `cover` (the default) or `contain`. The modes `stretch` and `center` of React Native have no match.
- The box of the picture must have a size, from `className` or `style`.
- `Image` has no prop for a load. Give `fallback`: it shows when there is no `url`, or when the picture does not load. `onError` runs one time for each `url` that does not load.
- A `cacheKey` is the name of one content. Use the id of the file, not the id of the person. The component adds the server and the user. The address of a file changes with each signature, and the key stays the same.
- On the web, the page policy refuses a picture of another origin.

**Motion and gestures**

- `useAnimatedStyle`, `useAnimatedProps`, `useDerivedValue`, `useAnimatedScrollHandler` and `useAnimatedReaction` have no dependency array. Remove the array of the old code: the native app shows a warning for it in development, and lint refuses it. The builds and the unit tests run the worklets transform, which finds the values that the hook reads.
- Drag and drop works on web, iOS and Android. This applies to `SortableList` and to each direct use of `react-native-drax`. The PR that adds the first screen with a `SortableList` adds an e2e test of the drag: `page.mouse` on the handle, in small steps.
- `SortableList` needs `DraxProvider` and `GestureHandlerRootView` above it.
- **A row of `SortableList` moves with a drag, a keyboard and a screen reader.** Give `labelOf`, the name of a row, and put `<SortableDragHandle/>` in `renderItem`. The handle takes the name from the list, so it has no `label`. It brings two buttons, "Move Shop up" and "Move Shop down", and on native the same two actions for a screen reader. After a step the focus stays on the item, and a screen reader says "Shop, position 2 of 5".
    - Put the handle at the start of the row. The fork of Drax adds the place of the handle in the row, so the dragged copy starts exactly on its row. No list with the handle at another place is tested.
    - The buttons use 88 px of a phone. Do not hide the handle to get the place back: the row then has no way to move.
    - `disabled` of the handle also disables the buttons and the actions. Use it while the order loads. Do not use it during a save: the button with the focus becomes disabled, and the focus is lost. A row for which `isDraggable` is false has no buttons. Another row can go across it, by a drag and by a step.
    - `onReorder` gets the full new array for each step, and the next step starts from that array. Save each one, and do one of these. Change `data` at once, and change it back when the save fails: an optimistic write does this. Or return the promise of the save: when it rejects, the list drops the order. Show the error yourself.
    - If you can, change `data` at once. A drag starts from `data`, so an order that still waits for its save is lost when the user drags a row.
- A callback of a gesture runs on the UI thread. Do not write `runOnJS(true)`. Call JS with `runOnJS(fn)()`.
- `useSwipeToDismiss` gives an empty style while it is disabled. Do not read a value from it.

**A page with a field**

- **A page with a field has `KeyboardScrollView` of `@tinycld/core/client/components/KeyboardScrollView` in place of `ScrollView`.** It takes the same props. With a plain `ScrollView`, the keyboard covers the end of the page on both platforms, and the first press on a button only closes the keyboard.
- On a phone it makes room for the keyboard, and it scrolls until the button or the error text below the field shows. For more than that below a field, such as a hint and a button, give it `spaceBelowField`. With pinned rows (`stickyHeaderIndices`) only the field shows. On the web it is a plain `ScrollView`. Add no `KeyboardAvoidingView` and no margin for the keyboard.
- `CoreSettingsScreen` brings it, but not with `isVirtualList`. **Remove the page `ScrollView` of a settings screen of core, with its padding**, or the screen has both two times.
- It fills its parent, so the parent must have a height. Do not put it inside another scroll view.
- These have it already: `CoreSettingsScreen` (not with `isVirtualList`), and `FormRenderer` with `scroll`. The screen of a package in `client.settings` brings its own.
- Not in a sheet or a dialog: use `Sheet.Body` and `Dialog.Body`. A sheet rises above the keyboard itself, and its body scrolls until the button below the field shows. For more than that below a field, such as the results of a search, give `Dialog.Body` a `spaceBelowField`. In a `Drawer` with a field, use it in place of `DrawerBody`, with `className="mb-6 mt-4 flex-1"`.
- A screen with an editor has `EditorScrollView`: see "Text editor".

**Other rules**

- An input in a dialog gets the focus with `autoFocus`. Remove `requestAnimationFrame` and timers.
- Do not add `StatusBar.currentHeight` to a measured position. The Android app is edge-to-edge.
- The root layout has the one `ToastRenderer`. A second one shows each message two times.
- `FAB` and the actions of `SwipeableRow` have the role `button`. Change a test that finds them in another way.
- A swipe action has a `tone` (`primary`, `danger`, `success`, `warning`, `info`) in place of `backgroundColor`. The component picks the fill and the text color.
- Shadows use the tokens of the theme. Remove a shadow with a color of its own.
- `action.href` of `EmptyState` has the type `Href` of `one`.
- On a phone in the browser, the names of the persons who reacted are in a popover, not in a tooltip.
- On Android, an underline can go away when a screen renders again. Do not make it the only sign of a link.

**Emoji.** Call `normalizeEmoji(text)` before you write an emoji to a table. It gives null for a text that is no emoji. Client code and server code import it from `@tinycld/core/shared/lib/emoji/normalize`.

**Behavior with no test now.** The owner ports or writes the test:

| Behavior | Owner |
|---|---|
| `Image` with `fallback` on the web | Base lane, Task 20. Done: `tests/e2e/avatar.spec.ts` |
| `PickMenu` | Lane 1d. Done: `tests/e2e/rules.spec.ts`, but not for a menu that is open when its button goes off |
| `PromptDialog` | Lane 1a |
| The return of the focus after a dialog | Lane 1a. Done: `tests/e2e/labels.spec.ts` |
| The form inputs of `@tinycld/core/client/ui/form` | Lane 1b. Done for the inputs that a public form draws: `tests/e2e/web-forms*.spec.ts`. The record modes, the row kinds and the host cells of `client/ui/forms`: `tests/e2e/forms-*.spec.ts` |

## Text editor

The app has one rich text editor, and each surface takes it when the user begins to type. A surface is one place with a text, such as the description of a record. Use `LazyEditor`. Call `useEditorNeeded()` in the layout of a section with editors, so that the first press does not wait.

| Name | Import from |
|---|---|
| `LazyEditor`, `useLazyEditor`, `LazyEditorSlots`, `pressPoint` | `@tinycld/core/client/components/editor/LazyEditor` |
| `EditorScrollView` | `@tinycld/core/client/components/editor/EditorScrollView` |
| `RichTextToolbar` | `@tinycld/core/client/components/editor/RichTextToolbar` |
| `useEditorNeeded`, `useDraft`, `useDraftStore`, `dropSurfaceDraft`, `SurfaceId` | `@tinycld/core/client/lib/editor/warm` |
| `editorScaleFor` | `@tinycld/core/shared/lib/editor/rich/editor-scale` |
| `useMutation` | `@tinycld/core/client/lib/mutations` |

```tsx
// The text first, and the toolbar below it
function BodyEditor({ EditorComponent, commands, toolbarState }: LazyEditorSlots) {
    return (
        <View>
            <EditorComponent />
            <RichTextToolbar commands={commands} toolbarState={toolbarState} />
        </View>
    )
}

const save = useMutation({
    mutationFn: function* (body: string) {
        yield notes.update(note.id, draft => {
            draft.body = body
        })
    },
})

<LazyEditor
    surfaceId={`notes:body:${note.id}`}
    value={note.body}
    contentFormat="markdown"
    canEdit={canEdit}
    commitOnDisplace
    onCommit={body => save.mutateAsync(body)}
    accessibilityLabel="Description"
    editorOptions={{ placeholder: 'Write a description' }}
    readView={<Body text={note.body} />}
    renderEditor={slots => <BodyEditor {...slots} />}
/>
```

- **`surfaceId`** is one text of one record. Two places on the screen never have the same one, and the same place keeps it after a new mount.
- **`onCommit`** returns the promise of the save. The edit ends at once. When the server refuses the text, the next edit shows it again. Without the promise, the text is lost then. The error message of `useMutation` is enough: do not show one more.
- **Return the promise of `mutateAsync`, not the transaction of `notes.update(…)`.** A transaction is not a promise, so the editor does not see its failure. The type of `onCommit` refuses it. The promise must end: a request without a time limit keeps the text in memory.
- **A record** has `commitOnDisplace`: a press on another surface saves the text.
- **A reply** never sends by itself. Leave `commitOnDisplace` out, and keep the text as a draft:

```tsx
const drafts = useDraftStore()
const draft = useDraft(surfaceId)

value={draft ?? ''}
onRelease={text => drafts?.stash(surfaceId, text)}
onCancel={() => drafts?.clear(surfaceId)}
onCommit={text => {
    drafts?.clear(surfaceId)
    return send.mutateAsync(text)
}}
```

- **Clear the draft** in `onCommit`, before the save, and in `onCancel`, as above. A cancel does not call `onRelease`, so without `onCancel` the text that the user dropped shows again. Call `dropSurfaceDraft(surfaceId)` only when the record is deleted, and never in `onCommit`: it also removes a text whose save still runs, and a refused text then does not come back. An open edit of that surface saves nothing at its end. A sign-out drops each draft and each text that is not saved, also the copies on the device.
- **Escape** drops what the user typed in this edit. A text that the server refused before stays for the next edit. The open list of a trigger closes first, and so does a dialog around the editor. Return true from `editorOptions.onEscape` to keep the edit open.
- **The toolbar must not move the text.** When the text moves at the start of the edit, the caret does not go where the user pressed. Put the toolbar below the text, or use `renderHeader` of `useLazyEditor` with a row that has the same height in both states. Give the read view the font size and the line height of the editor: `editorScaleFor`.
- **`accessibilityLabel`** names the editor and the button that starts the edit.
- **Files on the editor.** Each file of a drop or a paste goes to the editor or to a zone, or a message names it:
    - With `onImageDrop` in `editorOptions`, the editor gives you the images. The other files of the same drop go to the `DropZone` around the editor, and the images do not. With no enabled zone, a message names the other files.
    - With no enabled zone, the editor refuses a drag that has nothing for it, such as a document. The pointer shows that, the browser sends no drop, and so no message comes. When the browser does not tell the type during the drag, the drop comes, and so does the message.
    - No zone takes a paste, so the message names each file that the editor does not take.
    - A text beside the files goes in the editor. The names of the files are not a text. One image beside a text in HTML is only a picture of that text, and it goes away with no message: an office program gives both. The rules are at `shareFiles`.
    - A paste or a drop leaves out each picture whose address the page cannot load (`file:`, `blob:` or `cid:`). When no file comes for it, one message tells the user, with no names. An old text keeps such a picture when it opens.
    - A picture with its data in the address (`data:`) goes away with no message. Web pages use `data:` for icons and place holders, so a message would often be false.
    - The editor stops a drop that has something for it, or a text. A page with a drop handler of its own then gets nothing, and the message names the rest. A drop of only files that the editor does not take goes to that handler, when the page also takes the `dragover`.
    - On native, `onImageDrop` never runs, because the page of the editor cannot send a file. The message names the images too.
    - `onImageDrop` gets no `commands`. Until it does, keep those of `renderEditor` in a ref that you clear when the editor goes. A new edit fills the ref again, so a late upload can go into the wrong edit. So take the `commands` of the ref at the drop, and when the upload ends, insert only if the ref still has the same ones. With `stayOpenOnCommit`, a send keeps the same `commands`, so a late upload would go into the next message: count the sends in `onCommit`, and insert only if the count is the same too. Else show a message of your own.
- **A test** finds the editor with the role `textbox` and that name. A press on the read view, or the button `Edit: <name>` with the keyboard, starts the edit.

| Old | New |
|---|---|
| `onCommit` that returns nothing | It returns the promise of `mutateAsync` |
| `useWarmEditor`, `useEditorSingleton`, `EditorSingletonProvider` | `LazyEditor` or `useLazyEditor`. The root of the app has the provider |
| The role `button` on the read view | The button `Edit: <name>` beside the text |
| `header`, `body` and `handle` of `useLazyEditor` | The same, and `draftNotice` for the place below `body` |

**A text that is not saved** comes back after a reload of the page and after a new start of the app. The surface does this itself:

- The device gets a copy 1 s after the last change, 5 s after the first one at the latest, and when the user leaves the page or the app. The copy goes away when the server took the save, when the user cancels, and at a sign-out. After 30 days it goes too.
- **A record** shows its saved text and, below it, the row "You have text that is not saved." with "Continue" and "Discard". When the saved text changed in the meantime, the row says that, and it stays in the edit with "Use the saved text". `LazyEditor` shows the row. **A caller of `useLazyEditor` must show it:** it is `draftNotice`, and its place is below `body`.
- **A reply** gets its last text back from `useDraft`, with no row. A row shows for an older version (see below) and for two other texts: a message whose answer did not come ("You have a message that was perhaps not sent."), and a text that Markdown cannot hold. So a reply box needs `draftNotice` too. When the box has a newer text, the message comes back after that text is sent.
- **When the device does not take the last text,** because it is too long or the storage is full, the older copy stays and gets a mark. The row then says "You have an older version of text that is not saved." with "Continue" and "Discard", also in a reply box and in a surface that is open from the start. In an open surface, "Discard" is a cancel, so it calls `onCancel`. Until the user selects "Continue", types or saves, the surface does not save the older version, also not with `commitOnDisplace`: a leave puts it back with its mark. The next copy that the device takes has no mark. The mark needs no more space, so a full `localStorage` takes it. When the storage takes nothing at all, for example because the disk of a phone is full, the older copy stays with no mark, and it looks like the last text.
- **What holds the copy.** On the web, `localStorage`: a key for each draft. After a removal, no page can read the draft, also not after a new start of the browser. But a browser can keep the bytes in its own files for some time: Chromium still had them in `Local Storage/leveldb` after the removal and a new start. On native, each draft is a file in the folder `tinycld-drafts` of the private data of the app, and `One.Storage` has only the name of the file. The file goes away with the draft and at a sign-out. The files are not encrypted by the app, a backup of an iPhone can have them, and the system does not overwrite the bytes of a deleted file (G104). So do not say to a user that a removed text has left the disk. `draft-device.ts` and `draft-device.native.ts` are the only files that know this.
- **The copy belongs to `surfaceId`.** So the id must be the same after a reload. An id from `useId` or `newId()` never finds its text again.
- A save that the page did not see the end of counts as not saved. A message can then go out two times, if the user sends it again.
- Two known limits on native. When the page of the editor hangs after "Continue" and the user cancels, the dropped draft comes back in its row after 3 s, or after 20 s when the page hangs while it reads a Markdown. When the page stops after it took a refused message and before the app hears of it, the message can come back two times.
- Two more, when the page of the editor did not take a draft of a record and the user typed another text. While the save of the typed text runs, the draft is only in memory, so a page or an app that stops in that time loses it. When the server refuses the typed text, the draft stays only in memory too, behind the typed text, and "Discard" in the row then drops both. In a record with neither `commitOnDisplace` nor `onRelease`, the device keeps the draft, and the typed text is only in memory until the next edit.
- A shared document (`collab`) has no copy, because the server has each character. A text whose HTML has more than 200 K characters gets no new copy. A copy also has the Markdown and the saved text, so it can be some times longer. All copies of a user on one server together have 2 M characters, all parts counted: the oldest go first. During an impersonation there are none.
- A test finds the row and its buttons with `editor-draft`, `editor-draft-continue`, `editor-draft-discard`, `editor-draft-use-saved` and `editor-draft-copy`. `editor-draft-text` is the text of the user in the row, when the editor cannot show it.

**On native**, the editor is a web view that moves from surface to surface. The code of a surface is the same.

- **A screen with an editor** has `EditorScrollView` in place of `ScrollView`, also when the screen has other fields. Without it, the keyboard covers the line in which the user types.
- **What ends an edit:** a save or a cancel button of the screen, a press on another surface, or a change to another page. A phone has no Escape key, so each surface shows its own buttons to save and to cancel. A press outside and the back button of Android only close the keyboard, or do nothing.
- **Keep the surface of an open edit in one parent, and change only its styles**, for example for a wide window. In another parent, the web view moves.
- **Keys before the page has the focus** (after a press on a text, or during a move to another surface): see G22 in `FERROBASE-GAPS.md`. On Android, a hidden input (`EditorFocusInput`) takes the focus and these keys while the page has the focus or will get it, and the page then puts them in the text. A key that comes before the hidden input has the focus, 0.1 to 0.3 s after the press in a debug app, can still go into another text input or be lost. On iOS, the keyboard opens only with the focus of the page, so only the keys of a hardware keyboard and the keys during a move are lost. The trial on the emulator is good, but not complete. Until the block in "Open items" ends, the window of a native editor has no other text input, also not in the shell of the app. The correction does not work for an editor in a native `Modal`, which is another window: put no other text input in it, also after that.
- **`editable` of `useWebViewEditor` must be true only while the user can write.** The hidden input goes at once when it becomes false. An editor that waits outside the screen has `editable: false`.
- **A page of your own must answer each `focus` of the host with a `stateUpdate`**, also when its state is the same. The hidden input of Android waits for this answer. It must also handle `typed` (`APP_TYPED` in `rich/webview/protocol.ts`): a text that the user typed before that `focus`. Put it at the place that the caret had at the `focus`, before the keys that came since. A page that ignores it loses these keys.
- **A page of a feature**, for an editor with a schema of its own: put its `index.html` and its `entry.ts` in `packages/<name>/client/editor-page/`. The scripts of core then write `page.generated.ts` beside them, and `useWebViewEditor` shows its `editorHtml`. See "The page of the native editor" in `docs/v1/workspace.md`, also for the line in the `.gitignore` of the feature. The ask for the signed address of an image and the bridge for the list of a trigger are internal files of core, so the feature writes its own. Give the page only a signed address of a file that its text names, and never a session token. The page must stop each press on a link itself (`preventDefault` in a `click` listener for `a[href]`): on Android, a web view that gets no answer from the app in 250 ms loads the address, and the text is gone.

**A list of a trigger**, such as the people after `@`. Give `triggers` in `editorOptions`. On web, your component draws the list from the state that `onStateChange` gives. On native, the editor is a web view and its page cannot draw the list, so the page sends a message: the screen mounts `AnchoredOverlayController`, and the editor needs an `overlayKey`. **Without the three, a list shows on web and none on native.** The controller puts your list in a scroll view that fits beside the caret, so give it plain rows and no list that scrolls of its own.

```tsx
import {
    type TriggerPopoverPayload,
    type TriggerPopoverSelection,
    triggerPopoverKind,
} from '@tinycld/core/client/lib/editor/message-bus/popover-protocol'
import {
    AnchoredOverlayController,
    type AnchoredOverlayProps,
    useEditorOverlay,
} from '@tinycld/core/client/lib/editor/overlay'
import type { TriggerConfig } from '@tinycld/core/client/lib/editor/rich/triggers'

// The editor. `overlayKey` is one for each editor on the screen
const triggers: TriggerConfig[] = [
    {
        id: 'people',
        char: '@',
        allItems: people,
        insertTemplate: '[[@{id}]] ',
        insertsMentionNode: true,
        // Only web: your list draws from this state
        onStateChange: setPeopleList,
    },
]
const editorOptions = { triggers, overlayKey: `orders:note:${order.id}` }

// The list of native. The filter, the keys and the insert stay in the page
function PeopleChoice({ payload, respond }: AnchoredOverlayProps) {
    const { items, selectedIndex } = payload as TriggerPopoverPayload
    const pick = (itemId: string) => respond('select', { itemId } satisfies TriggerPopoverSelection)
    return <PeopleRows items={items} selectedIndex={selectedIndex} onPick={pick} />
}
const LISTS = { [triggerPopoverKind('people')]: PeopleChoice }

// At the root of the screen: on Android, a parent with a clip cuts the list off
function TriggerLists({ overlayKey }: { overlayKey: string }) {
    const editor = useEditorOverlay(overlayKey)
    if (editor === null) return null
    return (
        <AnchoredOverlayController
            webViewRef={editor.webViewRef}
            measureRef={editor.measureRef}
            editorInstanceId={editor.editorInstanceId}
            registry={LISTS}
        />
    )
}
```

**An image node of a feature.** The image of core is a block: an image in a line of Markdown moves to its own line. A feature that needs an image in the line, or more fields on it, builds an editor of its own with the extension list of core and its own node. The web editor and the native page use the same list, so a text is the same on both. `LazyEditor` and `useRichEditor` do not take a node: the native page of core is built before the app runs, and it does not have the node.

```ts
// packages/<name>/lib/editor-extensions.ts, for both. It imports nothing of React Native
import { buildRichEditorExtensions, EditorImage } from '@tinycld/core/client/lib/editor/rich/extensions'

const InlineImage = EditorImage.extend({ inline: true, group: 'inline' })
export const editorExtensions = () => buildRichEditorExtensions({ imageNode: InlineImage })
```

```ts
// Web, with `useEditor` of `@tiptap/react`
const editor = useEditor({ extensions: editorExtensions(), content, contentType: 'markdown' })
```

```ts
// Native, in packages/<name>/client/editor-page/entry.ts
new Editor({ element: root, extensions: editorExtensions(), content, contentType: 'markdown' })
```

- Extend `EditorImage`, and keep its name `image`. The list then reads the Markdown of an image correctly.
- Give the way to draw a stored file with `imageNodeView`, or with `addNodeView` of the node. Without it, the address of a stored file loads no picture.
- Read the Markdown with `getEditorMarkdown(editor)` of the same module, and not with `editor.getMarkdown()`: that one changes some texts.
- An image keeps the link and the marks around it, as in `[![a](/b)](/c)`. An image that is a block has them in its attribute `marks`, and an image in a line has them as its own marks. The editor does not show the link of an image.
- A mention keeps its bold, italic, strike and underline, and no link: `[[[@u1|Ada]]](/c)` cannot be read.
- A list with letters or roman numerals does not exist: Markdown has only numbers.
- The editor writes a character reference where Markdown would lose a character: `&#32;` for a space at the start of a line, `&lt;` for `<`, and in rare cases the letter beside a bold text. **A code that reads the text of a saved Markdown** changes them with `readReferences` of `@tinycld/core/shared/lib/markdown-references`. It does not remove the Markdown. Use it after the parser, on the parts that are text: before the parser, `&#42;` becomes a mark, and in a code a reference is only text. Its result has `<` and `&`, so it is not safe as HTML. A search index on the stored column cannot use it, so such a search does not find a word with a reference in it. The server has no function that makes a plain text from a Markdown.
- A punctuation at the edge of a bold, italic or struck text goes out of the mark when a letter is directly beside it: `**Note:**text` becomes `**Note**:text`. No reader of Markdown takes the first one as bold.
- Two different marks with no space between them can lose a mark, and the text then shows `*`: for example a bold text directly before a text that is bold and italic. The words stay.
- An edit that ends with the text with which it began saves nothing: `onCommit` of `LazyEditor` does not run, also without `onCancel`. Only a reply box sends its unchanged draft.
- HTML that the editor cannot show, such as `<!-- x -->`, and an address with no link to it, such as `[TODO]: fix`, show as text.
- When the editor cannot read a block, it shows the plain text of that block. A text that would stop the page, such as 50 KB of `*a ` or 200 quotes in each other, shows as it is, with a notice. Nobody can edit it, and `getEditorMarkdown` gives the same characters back. `isUnreadable` of the handle says so. Its limits are much larger than the ones of `MarkdownRenderer`. In both cases `onMarkdownError` of `buildRichEditorExtensions` gets an error with no text of the user. Without that option, the window gets the error.
- **A feature never fills a shared document (Yjs) from a Markdown with an `Editor` of its own.** When that editor cannot read the text, the document gets the block that nobody can edit, and the server then gives it to each person. The document stays locked for all of them, and two clients that fill it at the same time put the text in two times.
- When the user has a text on the device that is not saved, and the saved text is one that nobody can edit, the row of `LazyEditor` shows the text of the user, with "Copy" and "Discard".
- A message that nobody can edit, and that the server refused, comes back into its box as it was: alone, with no other refused message beside it, and still locked. It never takes the place of a text that the user typed since then. While it is in the box, the row has "Copy" and "Discard". The other refused messages come back after it, one empty box at a time.

## Live documents

A document that people edit at the same time is a `yjs` field. `tests/fixtures/packages/livestub` has all of this.

| Part | Use |
|---|---|
| Schema | `body: yjs({ text: { field: 'body_text', from: 'xmlFragment:prosemirror' } })` and `body_text: text({ derived: true })`. The read rule of the row gives who can read the document, and the update rule who can change it |
| Room | `useDocumentRoom(row.body)` of `@tinycld/core/client/lib/realtime/use-document-room`. Do not use `useYjsDocument` of the framework: it has no presence, and only one part of a page can use it |
| Editor | `useRichEditor({ collab: { document: room.doc, field: 'prosemirror', awareness: room.awareness, user: room.user }, editable: room.canEdit, … })`. Make the component with the editor only when `room.doc` and `room.user` are there |
| Presence | `<PresenceAvatars awareness={room.awareness} />`. It does not show the own user |
| State | `<DocumentStatus room={room} />` of `@tinycld/core/client/components/DocumentStatus` |
| Changes not taken | `<DocumentLostWork room={room} />` of `@tinycld/core/client/components/DocumentLostWork`. Each page with a live document must have it beside `DocumentStatus`, which says nothing while this one speaks |

- **An edit that the server has not acknowledged is in memory only.** A move to another page keeps it, and the room sends it. These lose it, with no message: a reload of the page, a stop of the app, a sign-out, and a change of the user or of the server. A new connection for the same user keeps it.
- **Undo of your own changes** in a document that is not the text of the rich editor (that one has its own): `useYUndoManager` of `@tinycld/core/client/lib/realtime/use-y-undo-manager`. It takes back only the changes that you write with `LOCAL_ORIGIN`, and it has the keys ⌘Z, ⌘⇧Z and ⌘Y. Give it `canEdit` of the room:

```tsx
const room = useDocumentRoom(sheet.body)
const { doc, canEdit } = room
const { canUndo, canRedo, undo, redo } = useYUndoManager(doc, {
    // The maps that hold your data. It depends only on `doc`
    scope: () => (doc ? [doc.getMap('cells')] : []),
    canEdit,
})

const writeCell = (key: string, value: string) =>
    doc?.transact(() => doc.getMap('cells').set(key, value), LOCAL_ORIGIN)
```

  The keys do nothing while a dialog, a sheet, a menu or a popover is above the document. Show buttons too: a phone has no such keys, and on iOS the keys of a hardware keyboard do not come to the hook.
- `room.isUnsaved` is true when edits are late, and normal typing does not set it: it is for what the screen shows. `room.hasPendingEdits()` is exact at the call: use it in a leave guard.
- **Presence is no proof of who is there.** Each client says its name and its cursor about itself, also one that can only read. Make no decision of access from it.
- All parts of a page that ask for one id have one room.
- A user can write a row only by its update rule, so who can edit the document can also change the other fields. Give a field rule to each field that only the owner can change.
- No user can read a derived field: the rows do not carry it. A package that shows the text reads it in server code.
- A visitor of a share link cannot open a live document yet (G164).
- A page whose record is not there yet shows `<PageLoading />` of `@tinycld/core/client/components/PageLoading`: it says when the device is offline.

### The field

```ts
body: yjs({ protectedKeys: ['clientAuthors'], text: { field: 'body_text', from: 'xmlFragment:prosemirror' } }),
body_text: text({ derived: true }),
```

- The value in the row is the id of the document. A `yjs` field has no field rule and is in no index.
- `protectedKeys` are root names that only server code changes, at most 32. A client that writes one is refused for good.
- `text` names a `derived` field and a root (`text:<root>`, `xmlFragment:<root>` or `map:<root>`). The server writes the text of the root into the field when no update comes for `yjs.textDelayMs` (10 s). Search can index it.

### Rules

```ts
rules: {
    read: row => or(eq(row.owner, user.id), eq(row.shared, true)),
    update: row => eq(row.owner, user.id),
},
fieldRules: { shared: { write: row => eq(row.owner, user.id) } },
```

- The read rule opens the document, and the update rule permits an edit. The server checks them again after each change that can change the answer, and at each append.
- There is no access control inside one document. For parts with other access, use more fields or more rows.
- Awareness (cursor and name) is no proof of who is there.

### Work after an edit

```ts
import { yjs } from 'ferrobase:server'

yjs.onAppend('docs/docs.body', async ({ target, seq, fromSeq }) => {}, { delayMs: 30_000 })
```

- The handler runs as a job when no append comes for `delayMs` (at least 1,000), and before the document parks. It has full authority.
- **It runs at least one time, so it must be safe to run two times.**
- The appends of the handler do not start it again.
- A package has one trigger for each of its own `yjs` fields.

### Versions

```ts
const target = { collection: 'docs/docs', id: docId, field: 'body' }
const version = await yjs.createVersion(target, { label: 'Before review' })
const list = await yjs.versions(target)
const { seq } = await yjs.state(target)
await yjs.restore(target, version.id, { expectSeq: seq })
await yjs.deleteVersion(target, version.id)
```

- Only server code makes, lists, deletes and restores versions. For automatic versions, call `createVersion` with `kind: 'auto'` in `onAppend`. The server removes no version by itself.
- A restore writes new edits, after it makes a version of kind `before_restore`. With `expectSeq`, it commits only at that sequence, else `stale_revision`.

### An update from server code

```ts
await yjs.apply(target, update, { expectSeq: seq, version: 'Before upload' })
```

- It appends one Yjs v1 update, and it can change protected keys. `version` keeps the state before it.
- An update over 262,144 bytes goes in slices. **It is then not atomic:** others see a part of it, and only the first slice checks `expectSeq`. A failure after the first slice is `partial_apply`: call `apply` again with the same update and no `expectSeq`, or restore the version. Do this only for the causes that the Ferrobase README names as transient. When the call limit of the caller ends during the slices, the error is `timeout`, not `partial_apply`, and the written slices stay. In `db.transaction`, such an update is `update_too_large`.

### Limits

| Limit (default) | Over it |
|---|---|
| One transfer: 64 MiB (`yjs.maxTransferBytes`) | `too_large` in the app |
| One document: 128 MiB (`yjs.maxStateBytes`), 1,000,000 structs | The change is refused |
| Open documents of one connection: 32 | `closed`, `too_many_documents` |
| Awareness ids of one user in one room: 32 | |

### Changes that the server does not take

```tsx
const room = useDocumentRoom(page.body, {
    title: page.title,
    getCopy: richTextCopy('prosemirror', page.title),
})

<DocumentStatus room={room} />
<DocumentLostWork room={room} />
```

- `getCopy` gives the file of "Save a copy". It gets the document only, and it can run after the page went away. `richTextCopy` of `@tinycld/core/client/lib/editor/rich/rich-text-copy` is for the rich text editor. With no `getCopy`, the user has no copy.
- `title` names the document in the notice of the shell, which comes when the user left the page.
- `DocumentStatus` says nothing while `DocumentLostWork` speaks of the changes of the room.
- `room.openAgain()` gives the room a new `doc` and `awareness`. `useRichEditor` makes a new editor for a new `collab.document`. A component that keeps the document in another way needs a `key` of `doc.guid`.
- A copy from a phone or a tablet never ends a notice by itself: the app does not know if the share sheet saved the file.

### Tests

- A spec needs no real document of a feature: `tests/fixtures/packages/livestub` shows the parts.
- `realtimeOutage(page)` of `tests/e2e/helpers.ts` cuts the connection of one page: `begin()`, then `await end()`.
- Prove by state, not by a wait: the text that the other page shows, the status text, the notice.

### From the old client

| Old | New |
|---|---|
| `useRealtimeRoom({ roomKind, roomID, … })` | `useDocumentRoom(row.body)`. The rules of the row decide, so there is no room kind |
| `RealtimeRoomHandle` | `DocumentRoom`. `isReady` is `doc !== null`, `isConnected` is `status` |
| `RealtimeClient` (`client.ts`) | Nothing: `@ferrobase/client` has the protocol |
| `realtimeProtocols` (`protocols.ts`) | Nothing: the connection signs in |
| The epoch of a document (`serverHello.docEpoch`) | Nothing: the server does not rebuild a document |
| `onFirstJoinerBootstrap`, `isEmpty` | Server code writes the first content with `yjs.apply`. A client must not fill a shared document |
| `serverSlot` | A channel, or a field of the row |
| `shareSession` | Not built (G164) |

## Date and number fields

| Old | New |
|---|---|
| `type: 'date', required: true` | `date({ required: true })` |
| `type: 'number'` | `int()` or `real()` |
| `new Date().toISOString()` as a value | `Date.now()` |
| `''` as an empty date | `null` |
| `formatDate(row.updated)` and the others of `lib/format-utils`, with a text | The same functions, of `@tinycld/core/shared/lib/format-utils`, with the number or null of a `date` field. For a `YYYY-MM-DD` text, use `fromDateString` of `@tinycld/core/shared/lib/dates` |
| `formatTimeAgo(iso, new Date())` | `formatTimeAgo(row.sent_at, Date.now())`. The second value can be left out |
| `formatMoney`, `textFromCents`, `centsFromText` and `MAX_STORED_AMOUNT` of `lib/money` of the reports | The same names, of `@tinycld/core/shared/lib/money`. `formatMoney(cents, currency)` writes the text of a report cell, also with no `Intl`. `formatCents` is not public: use `formatMoney` |

- A date is a number: milliseconds since 1970 UTC. For a day with no time, use a `text` field with `YYYY-MM-DD`.
- **Time zones.** The app has `Intl`. Server code has none (G51), so it cannot convert between a moment and a local time in a named zone. Store the moment (`date`) and the IANA name of the zone (`text`), such as `new Intl.DateTimeFormat('en-US').resolvedOptions().timeZone`. A whole-day `widgets` record that is a moment starts at 00:00 UTC of its first day and ends at 00:00 UTC after its last day.
- Code of both sides that needs local times goes in `shared/` and gets a clock as an argument: `occurrencesOf(widget, clock)`. The app gives a clock that is made with `Intl` (client code). The server gives a clock that reads each zone as UTC, so its result for a repeat after a time change is one hour wrong until G51.
- Hermes has no `formatToParts`: a clock for the app reads the text of `format`. A zone name from a device can be unknown to `Intl`, which then throws: fall back to UTC.
- **`NumberInput` keeps each typed text.** A text that is no number, such as `1,2,3`, stays in the field as a text, and a number outside `min` and `max` comes too. So the zod schema of the form must refuse both, with a text for the user: `z.number('Enter a number').min(0, 'Enter 0 or more')`. In the old app, the input dropped a wrong key, and the user could save another number. With `onChangeText` (`books`: `AdjustmentLineCells.tsx`), the caller must refuse a text that is no number and give `error`.
- A component of a form host (`BuiltinFieldProps`) gets `isInvalid` and `errorId`. Put them on its input for a screen reader: `{...invalidA11y(isInvalid ?? false, errorId)}`, of `@tinycld/core/client/lib/a11y-state`.
- In such a component, and from `form.watch` of a form of the engine, a value that is missing can be null, and not only `undefined`. Compare with `== null` or use `??`, and never `=== undefined`. A save gets no null that the user did not make.
- An empty optional field is null, not `''` or `0`.
- For a field that `docs/v1/schema-inventory.md` marks `(check)`, read what writes it, then choose `int` or `real`.
- `min`, `max` and `pattern` have no replacement in the schema. Put them in the zod schema of the form. `required` refuses null, but takes an empty text. To refuse an empty text, use `ne(row.title, '')` in the rule.
- `autodate` has no replacement. Declare `created` or `updated` only when a screen or a rule reads it. The id holds the time of creation, but the client makes the id, so it proves nothing.

## Ids

| Old | New |
|---|---|
| `newRecordId()` of `pbtsdb/core` | `newId()` of `@ferrobase/client` |

- An id is a ULID: 26 characters in upper case. The server refuses another text with `invalid_row`, also an old id of 15 characters. An insert with no id is refused.
- A create form uses one id for all its tries: `useNewRecordId()`, see "Mutation".
- Ids sort by the time of creation, and an id shows that time to each user who sees it.

## Open items

Work that is decided but not done. The PR that closes an item removes it here.

| Item | When, and by whom |
|---|---|
| At most 20 rules that are on for one web form (`MOST_ON_FOR_FORM` in `packages/core/server/internal/forms/web/rules.ts`): until run plans hold no copy of the answers | Lane 1b removes it when lane 1d stores the values of an event one time |
| An upload of a web form with a progress callback goes by `XMLHttpRequest`, and on web it carries the cookie of our own origin, also with `credentials: 'omit'`. No harm now: a public route never reads it | Lane 1b |
| **BLOCKS** the first lane that puts `LazyEditor` on a screen. On native, the rich text editor can lose keys when it moves or when the user presses on another text, and on Android it could put them in another text input (G22 in `FERROBASE-GAPS.md`). Core has a correction for the other input. On the emulator, no key went into the other input in 8 runs of three moves, and with the old code it got the focus in 3 of 3. Since 2026-12-31, the keys that the hidden input gets go into the text: good on the emulator after a press on a text; during a move with unit tests only. On iOS the keys during a move are still lost. With a press on another text while keys come, the other input got keys in 2 of 2 runs with the old code, and in 0 of 3 now. **Not good:** "New group" with an open reply box leaves the keyboard open, because the blur of the kit comes after its field is gone (lane 1a). In the first edit after a start of the app, a field above the text got the first 5 to 7 letters after the press, 5 of 5. The last form of the correction has unit tests only. Good on the emulator: a press in an open edit, and TalkBack in an open edit (Task 4j is closed: the test caused the stop). Not run yet: that correction, the arrow keys at the end of the text, "New group" with the corrected kit, and iOS (`docs/v1/native-trial.md`). The block ends when G22 is merged, or when these runs are good (lane 1e, Task 4h). **For the owner:** on Android, in the first edit after a start of the app, the letters that a fast typist with a hardware keyboard types in the first 0.8 to 2.1 s after the press could go into another field. With the correction of 2026-12-31 they go into the text, 2 of 2 on the emulator with the first key 0.35 s after the press. When another field already has the focus at the press, it can still get letters until the app handles the press | Before lane 1b, Task 15 (`RichTextField` of a form, which has other inputs beside it), then `boards`, `mail` and `books` |
| The kit, on Android with a hardware keyboard: a button can get the focus after a field goes away, and Space or Enter presses it. Seen on the emulator with a plain input in a dialog that closes by Enter, 2 of 2 (`docs/v1/native-trial.md`). **For the owner:** with a hardware keyboard on Android, Space or Enter after a field goes away can press a button | Lane 1a |
| Clear the picture cache of the device at a sign-out. The owner approved the delay | A later lane |
| Comments on a device did not run: the drawer and the field, and above all the keyboard. On web, the browser scrolls to the field with the focus and to the list of people. On a device, look if the keyboard covers the field of a reply at the end of a long list, and the list of people below it. If it does, the list must scroll to the field (`CommentDrawer.tsx`) | The next device turn of lane 1e |
| The dark layer behind a sheet does not cover the status bar. In light, a white strip stays at the top. Seen on iOS with the terms, More, "Frame your logo" and "Remove server?". `WorkspaceLayout.tsx` has the top inset outside of the host of the sheets. Lane 1a left it as it is for now, because the tab bar does not get dark either: see "Faults" in `docs/v1/native-trial.md` | Open: the lane of the shell |
| Must the automatic work of a package stop while its terms are not accepted: its rules, its data to an AI provider, its webhook sources? Today it runs. The owner decision of 2026-11-23 does not name this work | The owner answers |
| **Two admins can lose a change in the builder of the automation rules.** The same is true for one user on two devices. The builder takes the rule as it was at the opening (`use-rule-session.ts`, `use-rule-draft.ts`), and a save writes the whole draft over the stored rule (`use-rule-mutations.ts`). So a save puts back the old value of each field that another person changed since then, with no word. `useLiveForm` is for a flat form, and the builder is not one. The list of labels of the classifier (`use-taxonomy-form.ts`) is not one either, and has its own rule | Lane 1d |
| `NumberInput` does not read a number in the grouping of India: "12,34,567.5" shows an error (ruling 29). "1,234,567.5" works there | When a user needs it |
| `MarkdownRenderer` on Android, and on both platforms what changed after its native run. The rows to check are in "Markdown" in `docs/v1/native-trial.md` | The next native run on Android |
| `HtmlSurface` on a device, what the two runs of 2026-12-24 did not prove: "The document could not be shown." after the third end of the process, with the present code (step 10), the words that TalkBack says, the end of a document of 4 MB, and the name of the document in VoiceOver on iOS. See "A rendered document on Android" in `docs/v1/native-trial.md` | Lane 1f, in the next native run |
| Files on the text editor, by hand in real browsers, because the tests make the events themselves. In an editor with `onImageDrop` and in one without: (1) Word on a Mac and on Windows, in Chrome and Safari: paste a text, a text with a picture, and only a picture. The text comes one time. A picture that does not come gives a message. (2) Excel: paste some cells. No image comes. (3) Safari, Firefox and Chrome: drag an image from another page to the editor. It comes one time, or goes to the zone. No message names a file that came (Firefox can give a file item with no file). (4) Each browser: move an image in the text. No upload starts. (5) Safari: copy an image of a page, and paste it. Then copy a text with pictures from a web page, and paste it. The text comes, and a message tells of the pictures that do not come. (6) Each browser: drag a PDF to an editor with no zone. The pointer refuses it, and the browser does not open it. (7) iPad: drag a file to the native editor. The app stays open, and a message names the file if a drop comes | Before the switch |
| `HtmlSurface` on iOS when `html-surface.js` does not come: the sentence and **Try again** have unit tests and did not run on a device. The steps are in "A document that says nothing on iOS" of `docs/v1/native-trial.md` | Lane 1f, in the next native run |
| `HtmlSurface` in Safari and Firefox: the policy of a `srcdoc` frame, a link in MathML, and a document that loads in a hidden tab: it must not get the sentence. Only Chromium ran, and the browser of the specs cannot hide a tab | Before the switch |
| Underlined text on Android can go away | The PR that raises the pin to a commit with React Native 0.89 |
| `DEMO_SERVER`, `resolveEnvAddress`, `serverShortcuts` and `webShortcut` of the old sign-in are dropped for now | Later, decided by the owner |
| A demo environment of the seed, with its accounts. Core refuses the name `demo` today | Before a lane needs a demo |
| Too many rules on ONE trigger. A job has the ids and the small fields of all of them in memory. Measured at `6fcd7676`: 10,000 rules of the organization pass, and 20,000 do not. Of the personal rules, only those of the people of the event count, together: 20,000 pass, and 50,000 do not, but an event for one person works also with 50,000 on the trigger. Above that, the event starts no rule. The administrators get the notice "Some rules do not run", at most one time a day, and its text blames the app of the trigger. The server log has the numbers of the rules. The history: with too many rules of the organization, no rule has a line for the event. With too many personal rules, each rule of the organization has "The server could not find out if this event is for this rule.", and no personal rule has a line. The way: read the rules of the organization in parts, in the order of their position and id, with an index that has both | When an organization comes near these numbers |
| **Known state, which the owner accepts for now: one person can cause the refusal of a large import.** A write with more than 2,000 records that rules wait for is refused (see "A large write"). An owner or an admin can make a rule of the organization on each trigger. Each member can also make a personal rule, on each trigger that has an owner for its records (`owners`, or an owner field: `ownerField`, else `user`, `owner` or `author`). The server does not ask if the member may read the records, or if one of them is theirs. A guest can make no rule. So a rule of one member stops the import of another person, whose error does not say whose rule it is. It also stops a large delete of another person, for example of a parent whose cascade has more than 2,000 records. A package that writes at most 1,000 records in one transaction does not have the problem, if its collection has rules on at most two triggers of the same event | Nothing to do before the next pin. The PR that raises the pin to a commit with the durable `after` hooks (G88) closes it: the rules then start after the commit, and the bound goes away |
| A loop of mails between a rule and the automatic reply of another server. The check belongs in `mailproto.filters`, where `reject` or `junk` stops a mail before it is stored. It reads `input.headers['auto-submitted']` and `input.headers['x-tinycld-loop']`. Each mail of a rule has the second one. At the pin `a30a320c8` the filters run for a received mail that no earlier step refused or stopped. The lane decides which mails are a loop: `Auto-Submitted` alone is not sufficient, because a receipt has it too. The input after the delivery has no headers. Fields after the first 64 KiB are left out, so the header can be missed, and the limit of mails for each rule in an hour stays the last guard. A mail that a person sends gives `autoSubmitted: 'no'` | `mail` lane. See G14 in `FERROBASE-GAPS.md` |
| A new try of an email of a rule. Today each failure of a send is final, and the history of the rule shows it. A new try is safe after the error `mail_deferred`, and after `rate_limited`. After `mail_failed` it is not: the mail was possibly sent. Such a try can need some minutes, and the next actions and rules of an event wait for a step. So the new try is a job of its own, with a later time | Automation. The codes are there since the pin `fb8af7eb`, and the new try is not built |
| Push on a real phone, on iOS and on Android. The steps are in "Notifications of the phone" in `docs/v1/native-trial.md`. They need the credentials of Apple and Google | Before the switch, with the owner |
| On Android, a press on a push opens the app and not the page, and an open app shows no push (G128). Old pushes can stay on the lock screen after a sign-out. After a sign-out with no network, the server keeps the phone until the session ends | The pin that has G128: see "Next pin raise" in `FERROBASE-GAPS.md` |
| The release build must refuse a linked fixture package, as the builds of `scripts/` do (`linksProblem` of `scripts/fixture-links.mjs`). A run that was killed leaves the links, and a release built then has the stubs in it. There is no production build script for v1 yet; the old `Dockerfile` builds the old stack | The switch |
| The updates of the native app on Android: the trial of a good update, a bad update and `ferrobase ota rollback`, and the hand checks of the settings. The steps are in "The updates of the app" in `docs/v1/native-trial.md`. On iOS they ran | The next native run on Android |
| A `tinycld://` link that comes while the app starts is lost (G49). The user gets the start page, and a second tap on the link works. A link that starts a stopped app works. The measurements are in "A link that does nothing on Android" in `docs/v1/native-trial.md` | Nobody: owner decision of 2026-12-23. A test or a hand step sends a link only to a stopped app, or to one whose first page shows |
| The report of G96 to the Reanimated project. The text is in "The text of the report" in `docs/v1/native-trial.md` | The owner files it |
| After a turn of a phone with the keyboard open, the focused field stays in view in a sheet and a dialog. A page with `KeyboardScrollView` was not tested for this | The next native run |
| **Open question for the owner, for the web and native together.** When the server changes to a new version, the app starts again at once (native) or the page loads again (web), and a text that is not saved is lost. Only a text of the text editor comes back (see "Text editor"). Also a change of only the connection does this: `reopenStaleDb` closes the `Db` of the same user, so each screen starts again, and a name in Settings, then Profile, that is typed or waits for its save is lost with no message. Another way is possible: `onStale` shows a notice, and the app calls `checkAfterStale()` later (a button, or when the app goes to the back). Its limits: a refused connection takes no write, so the user can only copy the text. And the app learns only in that call that an update failed on this device. The native app also tries again by itself after a failed check. Such a later try can start the app again, or open the connection again and start each screen again, while the user copies text. Until the owner decides, both platforms start again at once. Decided by the owner: an update must never delete the local draft of the text editor, in each of the two ways | Open: the owner decides |
| A change that the user makes just before a load of the page can be lost with no message: the server drops a write whose connection closes before its answer. Measured in Chromium with an old form of `tests/e2e/avatar.spec.ts` (2026-12-23): the page sent five colors, one after the other, and loaded again 11 ms after the last one, before any answer. The row then had the second color, so the last three writes were not done. The spec now waits for the answer to the last write. The app has no such wait: it does not hold the page while a write has no answer | Open: the owner decides if the app or Ferrobase corrects it |
| Help: a screen that installs, upgrades or removes a package, in `installing-packages.md`. Today there is only the command | Lane 1g, Task 23 (G16) |
| Passkeys, the list of sign-in methods | Lane 1a |
| A proof for a user who has no password: `useReauth` asks them to sign in again. A new sign-in with the other service in the dialog needs the screens of the sign-in methods | Later, with the list of sign-in methods |
| Push in a browser does not work: Ferrobase sends none (G8). The old client, the panel of the keys and their test stay in `legacy/`, and `public/sw.js` waits for them. The client also needs the public key: the old app read it from the build (`vapidPublicKey` of the core config), and `client/lib/core-config` has it no more | Lane 1e, at the pin that has G8 |
| A new file for a new document, and the render, compare, snapshot and restore of a version (the Go packages `blankfile` and `versionhooks`) | Lane 1e, after G5 |
| Live documents ran on the simulator and the emulator on 2026-12-31 (`docs/v1/native-trial.md`). Not run: a real phone, the speech of VoiceOver and of TalkBack, and a file that another app takes from the share sheet | A real phone |
| Live documents for a visitor of a share link (G164) | A later pin, then `drive`, `text` and `calc` |
| `onImageDrop` of the editor gives no `commands`. An upload that ends after the edit puts its image in no text, and no message shows | Lane 1e |
| Two behaviors of `ResponsiveToolbar` have no test: its items are not visible and take no press until the row is measured, and an item with a new key is measured again. The component holds both, not `fit-toolbar-items.ts`, so only a browser can show them | Lane 1e |
| The four conversions between Markdown or HTML and a document on the server (the Go package `markdown`, and the rest of `html`). The same converter as that of the editor misses the size target in the server | The owner answers. Then with G57, in the `boards` lane |
| Check with two builds and `ferrobase serve` that an open page loads again after a release that changes only client files. The page now sends its build (G72, `packages/core/client/internal/lib/running-build.ts`), but a test server does not compare builds, so no test covers the reload | Before the switch |
| Upload the source maps to the error-report service, for the release `tinycld@<build>`. Without them, the stack of a web report has the names of the build. `tests/e2e/source-maps.spec.ts` shows that the maps of a build are right | Before the switch, with the release work |
| `hooks/useAutoVersions.ts` of `drive` writes `auto_versions_default` in `settings`. It is a value of the organization too: the same control | `drive` lane |
| The security checks of the old stack | Before the switch. See "Open before the switch" in `docs/v1/README.md` |
| Forms have no Rich text and Markdown field (Task 15 of lane 1b). No custom field has these kinds, and a built-in of these kinds shows "This field is not available yet.". So a package cannot put these fields in a form | Rich text and Markdown wait for G22 |
| Two answers of `files.put` of the upload route of a web form have no test: `too_large` for the limit of the server, and `limit_exceeded` (`upload-route.ts`) | Lane 1b, when a test server applies `files.maxUploadMb` to `files.put` |
| The builder of a form: when another admin deletes the form, the draft goes, with no text about the changes that are lost | Lane 1b |
| The builder of a form: after the notice that the form changed elsewhere, "Save" writes the whole definition over the changes of the other admin | Lane 1b |
| The column `ip_hash` of `core/form_submissions` stays empty: no code stores an address of a visitor | Nobody: it stays empty, and `address-limits.test.ts` requires that |
| The number field shows a point in a region with a decimal comma, and "1.234" alone stays 1.234 | The owner of the UI kit |
| The schema of a form host takes any text as a shortcut (`insertShortcuts` of `packages/core/shared/lib/forms/host.ts`) | Lane 1b |
| `useBlocker` of `one` 2.24.0 is faulty on web: it calls `go(1)` also for Forward, the event still reaches the router, and `proceed` calls `pushState` with no render. Core has its own guard (`packages/core/client/lib/use-leave-guard.web.ts`). The fault is not sent to the `one` project yet | The owner files it |
| **The owner wants this limit gone:** a rule has at most 100 actions, 1,500 values and 65,536 characters (`RULE_LIMITS`). The `before` hook of a rule has 100 ms of CPU time, and the work of our own hook is most of the time of a write. Measured at `661dfb358` on a Mac (2026-12-31): an empty `before` hook on a row as large as the largest rule passes with a limit of 1 ms. All 25 tests of `largest-rule.test.ts` pass with a limit of 12 ms while the machine is not busy (4 of 4 runs). At a load of 55 to 290 they need 17 ms (4 of 4 runs), and 12 ms is too little. A save with 100 new secrets takes about 5.5 ms in our hook, and about 2.7 ms of that is the write of the secrets, one row for each action | A slow machine needs much more time, so the limits stay. To raise them, store the secrets of a rule in one row: measured, that write then takes 1.0 ms and not 2.7 ms. It needs a migration |
| A new order of many rules is one write, and it can fail with `hook_timeout`: nothing changes, the app says so, and the client does not send the write again. Measured at `661dfb358` on a Mac, one write, the largest number of rules that passed and a number that failed. Rules with 5 actions: 500 and 1,000; with a third of the CPU limits 200 and 350; with a sixth 100 and 200. Largest rules: 200 and 350; with a third 50 and 100; with a sixth, fewer than 50 failed | Open. It stays one write: with half of an order, rules run in an order that nobody chose |

**Note for the `mail` lane: shared mailbox state.** Decided by the owner (2026-12-22):

- All state of a mailbox is shared. There is no personal mode and no setting.

The mail package of Ferrobase (`mailproto`) has these rules from `92881167` on:

- Each mailbox shares one state between its members: seen, flags, labels, folders, Sent, snooze and mute.
- A draft is shared too. Each member who can write reads and changes every draft of the mailbox. A `reader` reads them.
- A state row with `thread` null is a draft.
- The draft of a person who leaves stays in the mailbox, and it counts in the quota.
- A guest reads nothing of a mailbox.
- For a member with the role `reader`, an IMAP `SELECT` acts as `EXAMINE`: it changes nothing.
- A group address does not change.

Work for the lane: rewrite the help topics and the specs that describe a state for each member.
