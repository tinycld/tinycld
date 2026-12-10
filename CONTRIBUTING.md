# Project Guidelines

## Documentation drift

When you change a code-style or data-access rule also update the matching task page in the `web` repo at `web/src/content/docs/tasks/<file>.md`. The two are the canonical source for their respective audiences (devs and coding agents read this file during development; human contributors read the website at https://tinycld.org/docs), and they must not drift.

## Overview
The `tinycld/` repo is the runnable Expo + PocketBase app shell, and it is the
workspace-root directory itself (there is **no** separate top-level `app/`
directory — the app shell lives at the `tinycld/` repo root). `@tinycld/core` is
**nested inside this same repo** at `tinycld/core/` (its own `package.json`,
imported by package name as `@tinycld/core`), the result of the app+core merge
cutover that folded the old top-level `app/` shell and the old sibling `core/`
repo into one `tinycld/` repo. The ecosystem is a pnpm workspace rooted at
`~/code/tinycld/`; the app shell (`tinycld`), core (`tinycld/core`),
`@tinycld/package-scripts` (`tinycld/package-scripts`), and every feature
sibling (`@tinycld/contacts`, `@tinycld/mail`, `@tinycld/calendar`,
`@tinycld/drive`, `@tinycld/calc`, `@tinycld/text`, `@tinycld/boards`,
`@tinycld/google-takeout-import`) are workspace members listed in
`pnpm-workspace.yaml`, which the install writes from the member dirs on disk. `pnpm install` at the workspace root runs the postinstall,
whose `link-members` step creates `node_modules/@tinycld/<name>` symlinks for
every present member (pnpm only links depended-on members itself, so
link-members covers the feature siblings nothing depends on).

The Go side of core is module `tinycld.org/core` (at `tinycld/core/server/`),
exporting `coreserver` (registration orchestrator) plus subsystems `notify`,
`push`, `mailer`, `audit`, `textextract`, `thumbnails`, `render`, `realtime`,
`sharelink`. Core's PocketBase migrations live at
`tinycld/core/server/pb_migrations/`. The app server (`tinycld/server/main.go`)
is module `tinycld.org/tinycld` and consumes core via
`replace tinycld.org/core => ../core/server` (rewritten into
`tinycld/server/go.work` by the generator).

Each feature sibling lives in its own git repo (`tinycld/<name>` on GitHub) at
`~/code/tinycld/<slug>/`, with its source at `<slug>/tinycld/<slug>/`, and is
gitignored at the workspace root. The package generator
(`tinycld/scripts/generate.ts`) walks `getPackages()` (defined in the
workspace-root `tinycld.packages.ts`) and wires installed members into the
routes, registry, Go server, and PocketBase migrations.

Validate changes from inside the member you touched: `pnpm exec tinycld-pkg check`
(biome + tsc + vitest, scoped to that member, and, for a member with e2e specs,
a load check of the specs with `playwright test --list`). For an ecosystem-wide sweep,
run from `tinycld/`: `pnpm run pkg:check` (every member) or `pnpm run checks`
(biome + app typecheck + core-isolation and fork-drift checks). The Go side runs `pnpm run test:server`, which uses
the `no_ui` build tag so PocketBase's admin UI routes are skipped during tests
(PB v0.37+ panics on duplicate route registration when an `OnServe` handler
binds a fixed pattern across multiple test scenarios that share an app). The
shipped server binary is still built without `no_ui` so the admin UI is
available in production.

## Code Style & Patterns

- Strive for simplicity and clarity
- Keep JSX minimal: No complex ternary operators, map functions, or calculations inside the return statement.
- Move logic out: All state management, event handling, and data processing must be in custom hooks (useFeatureName) or helper functions outside the main component function.
- Co-locate, don't embed: If logic is used only in the component, define it just above the JSX, keep the JSX clean of declarations and other logic
- Extract: If a sub-section of a function or JSX is complex, break it into separate, smaller parts.
- Conditional visibility: Instead of hiding/showing large blocks using `{condition && <Component />}`, have the component accept an `isVisible` prop and return null when it shouldn't render.
- Comments: Only add comments that explain "why", not "what". Avoid trivial comments like `// Delete users` before `deleteFrom('user')` or `// Create profile` before `insertInto('profile')`. If the code is self-explanatory, no comment is needed.
- Testing: Write unit tests for new features. Only mock through the shared stubs in `tests/` (the `*-stub.cjs` files that `vitest.config.ts` aliases in), do not mock out any of our own components or actions.
- Run quality checks after any changes:
   - From inside the member: `pnpm exec tinycld-pkg check` (biome + tsc + vitest, scoped, and, for a member with e2e specs, a load check of the specs)
   - From `tinycld/` for an ecosystem-wide sweep: `pnpm run checks` (biome + tsc + core-isolation and fork-drift checks) and `pnpm run pkg:test:unit` (vitest across all members)
- Embrace Type Inference: Do not over-specify types, allow TypeScript to infer types whenever possible.
  - DO NOT USE `any` to pass type checks, even with biome ignore comments.
- Biome enforces 4-space indentation, single quotes, ES5 trailing commas, and no superfluous semicolons.
- Components export PascalCase React components (`CustomerList.tsx`), hooks use camelCase with a `use` prefix, and utility modules use kebab-case file names.
- This app supports both light and dark modes. Do not use raw hex color values — use `className` with semantic Tailwind tokens (e.g., `className="text-foreground bg-background"`) or `useThemeColor('foreground')` for non-className contexts (Lucide icons, RN Pressable style props).
- **A control with a state must set its ARIA attribute too.** react-native-web does not map `accessibilityState` to ARIA, so a `radio`, `checkbox` or `switch` role with only `accessibilityState={{ checked }}` reaches the browser with no `aria-checked`. Screen readers and Playwright's `getByRole(..., { checked })` then see it as unchecked. Spread a helper from `@tinycld/core/lib/a11y-state` (`core/lib/a11y-state.ts`), which sets the native state and the ARIA attribute together:
  - `choiceA11y(role, checked, disabled?)` — a radio, checkbox or switch (`aria-checked`).
  - `selectedA11y(selected, disabled?)` — the selected tab, row or option of a set (`aria-selected`).
  - `pressedA11y(pressed, disabled?)` — a toggle button such as Bold or a filter chip (`aria-pressed`).

  The lint rule `biome-plugins/a11y-state-on-web.grit` enforces this as an error on every `*.tsx` file (tests excluded). It flags a radio, checkbox, switch, `menuitemcheckbox` or `menuitemradio` role with no `aria-checked`, and an `accessibilityState` with `selected` but no `aria-selected`, `aria-pressed`, `aria-current` or `aria-checked`.
- **Use only the Intl features that Hermes has.** The native app runs on Hermes, which has no `formatToParts` on iOS, no `formatRange`, and no `PluralRules`, `RelativeTimeFormat`, `ListFormat`, `Segmenter`, `DisplayNames` or `Locale`. The browser has them all, so web and e2e runs pass and the app then throws on the phone. Build the text from `format()` instead (see `formatCents` and `dayInZone` in `core/reports/lib/`). The lint rule `biome-plugins/hermes-intl.grit` makes each of these an error in every `*.ts` and `*.tsx` file except web-only files (`*.web.ts`, `*.web.tsx`), tests and scripts.
- **Use `Platform.OS === 'web'` to find the web, not `typeof window` or `typeof document`.** On native these globals exist but are not the DOM. React Native sets `window` to the global object, which has no `location`, `innerWidth` or DOM events. A crypto library sets `document` to a stub, so `document.activeElement`, `createElement`, `addEventListener` and `body` are undefined. `navigator` has no `userAgent` or `clipboard`. A `typeof` check passes on the phone, the web branch runs, and the first DOM call throws. For an address the user opens, use `window.location.origin` on the web and the server address (`PB_SERVER_ADDR`) on native. The lint rule `biome-plugins/no-typeof-dom-global.grit` makes `typeof window`, `typeof document`, `typeof navigator` and `typeof location` an error, except in the same expression after `Platform.OS === 'web' &&` or `Platform.OS !== 'web' ||` (a guard for unit tests). It skips web-only files, tests, scripts, the WebView editor sources and `lib/polyfill-dom-shim.ts`.
- Keep hooks pure and side-effect free; call them at the top level of React components.
- **Avoid `useState` and `useEffect`** — almost always there is a better primitive:
  - Form fields → `useForm` + zod (see **Forms** section)
  - Server/async data → `useLiveQuery` (`useMyLiveQuery` when filtering my own rows)
  - Mutations → `useMutation` from `@tinycld/core/lib/mutations`
  - Derived values → use `.select()` on liveQuery expressions to return computed values
  - Responding to prop/state changes → compute during render (not `useEffect` + `setState`)
  - DOM refs / imperative handles → `useRef`
  - Shared UI state (sidebar, dialogs, popovers, compose mode) → Zustand stores (see **Zustand Stores** section)
  - Only reach for `useState` when you have genuinely local, synchronous UI state (e.g. a modal open/closed toggle, an accordion expanded state) that no other component needs. If you find yourself pairing `useState` with `useEffect` to sync or transform data, that's a signal to use a better pattern.
- Use React Hook Form + Zod for forms — see the **Forms** section below for details.
- Captured exceptions should captured using `captureException` which can be imported from `@tinycld/core/lib/errors`
- Do not embed logic inside JSX. Prefer early return, assignment to variable that's inserted into JSX or other patterns to keep the code clean.
- Do not edit types/pbSchema.ts or types/pbZodSchema.ts, they are auto-generated whenever the database is migrated and edits will not be saved
- After developing a feature, offer to add it to the website's docs and feature sections 

## Data Queries & Mutations
- **ALWAYS use pbtsdb** for all PocketBase data queries and mutations - never use PocketBase directly in components
- Import collections with `useStore('collection1', 'collection2')` from `pbtsdb` - it uses variadic arguments and returns a tuple array
  - Example: `const [tagsCollection] = useStore('tags')`
  - Example: `const [jobsCollection, addressesCollection] = useStore('jobs', 'addresses')`
- **Use `useLiveQuery`** from `@tanstack/react-db` for data queries. Single-org deployment: the process IS one org, so there is nothing to scope by except the caller's identity. When a query filters **my own rows**, use **`useMyLiveQuery`** from `@tinycld/core/lib/use-my-live-query`: it injects a guaranteed-non-empty `userId` and disables the query until the user id is known. A query on a hot render path (one that re-renders on each keystroke or row change) takes an explicit identity: `useLiveQuery({ queryKey: [...], query })`, or `useMyLiveQuery(fn, { queryKey: [...] })`, which adds the user id to the key. The key must name every value the query captures; a value it leaves out does not re-run the query when it changes.
  ```ts
  const { data: items } = useMyLiveQuery((query, { userId }) =>
      query.from({ item: itemsCollection }).where(({ item }) => eq(item.user, userId))
  )
  ```
- **Combine related data in ONE query** with `.join()` + `.select()` rather than running separate `useLiveQuery` calls and stitching results with JS `Map`s — a join resolves optimistic local writes immediately. `mail/tinycld/mail/hooks/useMailboxes.ts` is the reference example. A join condition is an equality or an `and()` of equalities (`and(eq(a.x, b.x), eq(a.y, b.y))`, TanStack DB 0.12); push any other predicate (`role = 'owner'`) into a subquery and join that.
- **Render a record you hold only the id of with `useRecord(collection, id)`** from `@tinycld/core/lib/use-record`. It returns `{ record, isLoading }`, is disabled while the id is empty, and when the row is already in the store (another query or a parent's relation filed it) pbtsdb serves it with no request. Never render from `collection.get(id)`: `get()` is a one-time, non-owning read — the component does not re-render when the row changes, and the row can leave the store while it is shown, because a row stays only while some live query holds it. Use `get()` only in an event handler, a mutation, or code inside the scope whose live query holds the row.
- Use TanStack DB operators (`eq`, `and`, `or`, `gt`, `lt`, etc.) from `@tanstack/db` for type-safe filtering
- **An unfiltered `useLiveQuery` fetches the whole collection.** Every collection is `syncMode: 'on-demand'` + `realtime: 'query'`, so a query with no `where` downloads every row the list rule allows and holds a whole-collection realtime subscription for as long as it is mounted. A list over a table that grows — history, notifications, an org roster, a search — must either filter or page (`orderBy` + `limit`, grown a page at a time). `app/a/(app)/settings/audit-log.tsx` is the reference example. An unfiltered read is only defensible when the collection is a fixed-size catalog or a single-row singleton, and it earns a comment saying which.
- **Prefer the positive form over `not()` in a live query.** `not(...)` compiles by pushing the negation down (`not(eq)` → `!=`, `not(inArray)` → `&&` of `!=`, `not(like)` → `!~`, `not(isNull)` → `!= null`, De Morgan over `and`/`or`). Where a positive form exists it reads the same as the filter it sends — `inArray(u.role, ['owner', 'admin', 'member'])` for "not a guest", `eq(u.disabled, false)` for "not disabled" — so use it. To exclude one known row (the current user, the member being offboarded), run the bounded query and drop that single id in JS. `core/lib/groups/use-groups-admin.ts` and `core/components/settings/account/OffboardDialog.tsx` are the worked examples.
- **Return `null` from a query whose `inArray` list can be empty.** An empty `inArray` compiles to a never-match (`1 = 2`) and an empty `not(inArray(...))` to an always-match. An empty list is the ordinary case whenever the ids come from other rows (nobody is mentioned yet, no row is selected), and a query that cannot match anything should not open a request or a realtime subscription at all — return `null` from the query callback. `core/lib/comments/use-mention-names.ts` is the worked example.
- **`like(field, term)` compiles to `field ~ "term"`, and supplying your own `%` changes what `~` means.** PocketBase's `wrapLikeParams` (`third_party/pocketbase/tools/search/filter.go`) wraps a `~` operand in `%` — making it a contains-match — *only* when the operand contains no unescaped `%` of its own. Supply your own wildcards and you get plain SQL LIKE semantics instead, and you also opt out of PocketBase's automatic `_`/`%` escaping. So: write `` `${term}%` `` for a prefix search and `` `%${term}%` `` for a contains search, decide deliberately which one a screen wants, and debounce the term (`useDebouncedValue`) so each keystroke does not open a new subscription. Also strip backslashes from a user-supplied term first — pbtsdb's `escapeValue` escapes `"` but not `\`, so a term containing `\"` compiles to an unterminated filter literal and PocketBase answers 400.
- Query syntax: `.from()`, `.where()`, `.orderBy()`, `.join()`, `.select()` - follows TanStack DB patterns
- **Prefer inline queries** — write `useStore` + `useLiveQuery` directly in the screen component rather than wrapping them in custom hooks. This keeps the data flow visible where it's used. Only extract a shared hook when the exact same query is needed in 3+ screens.
- **Mutations** — use `useMutation` from `@tinycld/core/lib/mutations` (not directly from `@tanstack/react-query`). It supports generator-based mutation functions that automatically await pbtsdb `Transaction` objects:
  ```ts
  const create = useMutation({
      mutationFn: function* (data) {
          yield contactsCollection.insert({ id: newRecordId(), ...data })
      },
      onSuccess: () => router.back(),
      onError: handleMutationErrorsWithForm({ setError, getValues }),
  })
  ```
- A mutation that fails without an explicit `onError` surfaces a **default error toast + Sentry capture**, so optimistic updates never revert silently. Provide `onError` only to handle the failure better (a form via `handleMutationErrorsWithForm`, inline UI); pass a no-op only when a failure is genuinely fine to swallow, with a comment saying why.
- For multi-step mutations, yield each Transaction sequentially, or yield an array for parallel execution. These are N independent requests: if a later step fails, the earlier steps stay saved.
- **Atomic mutations** — when a partial result is a defect (a document and its lines, a move between two rows), wrap the writes in `atomic` from `@tinycld/core/lib/mutations`. Every mutation made in the callback goes to the server in one request and one database transaction: all are saved, or none, and every optimistic change rolls back on failure.
  ```ts
  const save = useMutation({
      mutationFn: (values: FormValues) =>
          atomic(() => {
              ordersCollection.update(id, draft => { draft.note = values.note })
              for (const line of values.lines) linesCollection.insert(line)
          }),
      onError: handleMutationErrorsWithForm({ setError, getValues, collection: 'orders' }),
  })
  ```
  Give `handleMutationErrorsWithForm` the `collection` the form edits: rows of several collections can have a field of the same name, so a field error of the failed row goes on the form only when that row is of this collection, and to a toast otherwise. The callback is synchronous — never `await` in it; the calls only record the mutations. A mutation that is one atomic write needs no generator. In a generator, `yield atomic(() => { ... })` waits for the one request. `atomic` does not detect a stale editor, a file upload cannot be part of it, and one batch holds at most 1,100 operations.
- **Show now, send in order** — when the server must receive the calls in the order the user made them (a number the server gives out on arrival) and the user must not wait for an earlier call, use `useStagedMutation` from `@tinycld/core/lib/mutations`. Its `stage` callback holds the collection writes of one call and runs when `mutate` is called, so the rows show at once. Calls with the same `scope.id` then send one `atomic` request each, one at a time, in call order. A plain `useMutation` with a `scope` keeps the order too, but its rows show only after the earlier request returns.
  ```ts
  const create = useStagedMutation({
      scope: { id: `cards.create.${boardId}` },
      stage: (input: { title: string }) => {
          const id = newRecordId()
          cardsCollection.insert({ id, board: boardId, title: input.title })
          return id
      },
  })
  ```
- Use `performMutations` from `@tinycld/core/lib/mutations` when you need to await Transactions inside an async function
- Core collections are configured in `tinycld/core/lib/pocketbase.ts`; each feature registers its own in `collections.ts` (via the manifest's `collections.register`). **Every collection is `syncMode: 'on-demand'` + `realtime: 'query'`** (core spreads a shared `onDemand` const into each one): only the rows a live query asks for enter the store, and the realtime subscription carries that same filter, so a filtered view stays correct across updates — the server emits a delete to a subscription a row leaves. Nothing holds a whole collection in memory, so a `.toArray` / `readCollectionCached` read answers "among the rows we hold", not "among all rows".
- `relations` declares where PocketBase's expanded records are filed — rows never carry `expand`, so read a relation from its own collection with `materialize()` or a join inside the live query that needs it. A join or `materialize()` over an on-demand target **batch-loads that target by id, once per query** (not once per row), and nothing at all for rows already held. A filed row lives only as long as a parent row in the store files it: it leaves when the last parent filing it leaves, or when a parent fetch no longer expands it. Add `alwaysFetchRelations` (expanded on every request of the parent) only when the parent collection is the sole path by which rows enter the target — a target no query of its own loads; otherwise it only enlarges every parent request. `collection.fetchRelations('<path>')` expands a path for the one query that reads through it.
- **Writing server rows yourself** (a custom endpoint's response): `await collection.accept(rows)` lands rows the server returned, `collection.evict(ids)` removes rows the server deleted, and `collection.reload()` refetches every live query's subset. `core/lib/server-rows.ts` wraps the first two for a write the server has already committed. Invalidating the React Query cache does not reach a pbtsdb collection. The app shell reloads every live collection when the app resumes or reconnects (`core/lib/use-reload-on-resume.ts`); a failed load retries with backoff instead of erroring.
- **Load a parent with its children in one request** through a back-relation. The generated `Schema` names every back-relation (`boards_comments_via_card`); declare it under the parent's `relations` and read the parent through `parent.fetchRelations('<child>_via_<fk>')` on an **on-demand** parent: PocketBase returns the children with the parent, pbtsdb files them into their own on-demand collection and records that the subset for that parent is complete, and an include whose only predicate is that single foreign-key equality (`eq(comment.card, card.id)`) is served from the store — no request per child collection. A second predicate (`and(...)`, another field) turns the include back into a server request, so filter the rest in JS. PocketBase caps a back-relation expand at 1000 rows per parent; past that the include falls back to its own filtered request. `boards/tinycld/boards/collections.ts` and `hooks/useCardDetail.ts` are the reference.
- Reference documentation:
   - Expo Router: https://docs.expo.dev/router/introduction/
   - pbtsdb: https://github.com/nathanstitt/pbtsdb/blob/main/llms.txt
   - TanStack DB: https://tanstack.com/db/latest/docs/overview

## Zustand Stores (UI State)
- Use Zustand stores for **shared UI state** — sidebar open/closed, dialog targets, compose mode, popover state, visible calendar IDs, active sections. Do NOT use Zustand for server data (use `useLiveQuery`), form state (use `useForm`), mutations (use `useMutation`), or URL state (use Expo Router params).
- Import `create` and persistence helpers from `@tinycld/core/lib/store`:
  ```ts
  import { create, persist, asyncStorage } from '@tinycld/core/lib/store'
  ```
- Store files live in `tinycld/core/lib/stores/` (shared) or `<sibling>/tinycld/<slug>/stores/` (package-scoped).
- Existing core stores: `workspace-store.ts` (sidebar, drawer, active package), `auth-store.ts` (user session). Theme preference is stored in PocketBase via `useThemePreference()` from `lib/use-theme-preference.ts`, not in a Zustand store.
- Existing package stores (inside each sibling repo): `mail/stores/` (compose, thread list), `drive/stores/` (UI dialogs, search), `calendar/stores/` (popover, visible calendars).
- Use `persist` middleware with `partialize` when only some fields need AsyncStorage persistence:
  ```ts
  export const useMyStore = create<MyState>()(
      persist(
          (set) => ({
              persisted: true,
              transient: false,
              toggle: () => set((s) => ({ persisted: !s.persisted })),
          }),
          {
              name: 'tinycld_my_store',
              storage: asyncStorage,
              partialize: (s) => ({ persisted: s.persisted }),
          }
      )
  )
  ```
- Use selectors for granular subscriptions — `useMyStore(s => s.field)` only re-renders when `field` changes.
- Keep mutations in React hooks (not in stores) — they need reactive data from `useLiveQuery` and TanStack Query's `isPending`/`isError` tracking. Compose stores + mutation hooks in a slim `useFeature()` hook when a component needs both.
- Do NOT use React Context for new shared UI state — use a Zustand store instead.

## Per-app state (one process may run many apps)

A process can run several apps. State that belongs to one app lives on that
app, never in a package-level variable.

- Put per-app state in the app store with `appstate.NewKey[T]("<pkg>.<field>")`.
  `GetOrInit`'s init runs under the store lock: it must not touch the same
  app's store (that includes `appstate.ID`).
- A function that reads per-app state takes `app core.App`. Do not carry the
  app in a `context.Context` to avoid the parameter; log routing
  (`logging.WithApp`) is the one exception.
- Limiters and maps that live outside the store key by
  `appstate.Scoped(app, key)`, or use `ratelimit.NewPerApp`.
- A package-level variable may hold only code-level data that is the same for
  every app. A repeated registration from a second app is idempotent: no
  panic, no duplicate.
- Run per-app goroutines through `background.For(app, pkg).Run`. A bare
  goroutine starts with `defer background.Recover(app, pkg, name)`.
- Prove a new per-app value with a two-app test (`multiapptest.NewApps`,
  or two `rlstest.NewMigratedApp` apps).

## Logging

**Client → `log` from `@tinycld/core/lib/logger`.** Every call becomes a Sentry
breadcrumb; calls at or above `coreConfig.logLevel` (default `warn` in release,
`debug` in dev) additionally become Sentry events.

```ts
import { log } from '@tinycld/core/lib/logger'

log.debug('mail.compose', 'draft saved', { draftId })
log.warn('mail.imap', 'reconnect attempt', { attempt })
log.error('mail.send', err, { messageId })
```

`context` is a short stable dotted string Sentry groups on (e.g.
`'mail.openDraft.fetchBody'`); `extra` is variable detail. Levels are `debug`,
`info`, `warn`, and `error` — `error` takes the error itself rather than a
message, so Sentry gets the real stack instead of a stringified one.

- **Errors → `log.error(context, error, extra?)`.** Rethrow when the caller must
  handle it; swallow only when the surface recovers, with a comment saying why.
  ```ts
  try {
      await pb.collection('example').create(data)
  } catch (err) {
      log.error('example.create', err, { id: data.id })
      throw err
  }
  ```
  `captureException` from `@tinycld/core/lib/errors` is retained for the many
  existing call sites and simply delegates to `log.error`. New code uses
  `log.error`.
- **Form validation failures → `handleMutationErrorsWithForm`** (as the
  mutation's `onError`). Don't log these — they aren't bugs.
- **Never `console.*` in runtime code.** Biome enforces this as an error
  (`noConsole`), including a `__DEV__`-guarded call — the guard is not an
  exemption. The rule is off only under `scripts/`, `tests/`, `*.test.ts(x)`,
  `package-scripts/`, and the handful of logging-infrastructure files that must
  reach the console directly (`core/lib/logger.ts`, `core/lib/sentry.ts`,
  `core/lib/debug-trace.ts`, `core/components/AppErrorBoundary.tsx`, and the
  webview bundler's `build.ts`).

**Server → `logging.ForPackage("<slug>")` from `tinycld.org/core/logging`.**
Returns an `*slog.Logger` stamped with a `pkg` attribute. Records fan out to
stderr (`info`+), the PocketBase `_logs` table (`info`+), and Sentry (`warn`+).

```go
log := logging.ForPackage("boards")
log.WarnContext(ctx, "refusing to flush a card from another board", "cardID", id)
```

Prefer the `*Context` variants when a `ctx` is in scope — the per-request Sentry
hub carries the user id, so those calls get user attribution for free. Calls
without a `ctx` still log and still reach Sentry, just unattributed. Don't add a
`ctx` parameter to a function solely to log, and don't write manual `"boards: "`
message prefixes — the `pkg` attribute replaces them.

## Scripts Reference
- `pnpm run dev` starts Expo + PocketBase together (generator runs first). It reuses whatever is in `tinycld/server/pb_data` — it does not seed.
- Dev and e2e servers build with `-tags classifierfake`, so AI classification uses a local fake (key `test-key`; put `[jev:<label>]` in a subject to choose a label). Set `TINYCLD_CLASSIFIER_REAL=1` to call OpenRouter.
- `pnpm run db:reset` wipes `tinycld/server/pb_data`, re-runs migrations, and seeds a test user + org. **Run this once on a fresh checkout to get something to log in with.** It prints a boxed login summary at the end (see "Logging in for local dev" below).
- `pnpm run db:seed` seeds into the current database without wiping it; also prints the login summary.
- `pnpm run typecheck` runs `tinycld-pkg typecheck` (tsc for this member).
- `pnpm run checks` runs `lint`, `typecheck`, `check:core-isolation`, and `check:fork-drift` in sequence (ecosystem-wide biome + app tsc + the two isolation/drift guards below).
- `pnpm run lint` (or `pnpm run lint:fix`) runs a single Biome pass over the app and every present member from the curated argument list (run it from `tinycld/`). Biome is **3-tier** (see the **Biome configuration** section below): `tinycld/biome.json` is the canonical config (`root: false`, all the rules), a `root: true` copy of it sits at the workspace root (gitignored, written by bootstrap/generator), and a member adds its own `biome.json` only to override a rule. `pnpm run lint` walks the member dirs at their real workspace-root filesystem paths.
- `pnpm run check:core-isolation` verifies core names no package (see "Cross-package coupling" in the root `CLAUDE.md`).
- `pnpm run check:fork-drift` runs the fork review-window check described in **Dependency security scanning** below.
- `pnpm run pkg:check`, `pnpm run pkg:test:unit`, `pnpm run pkg:test:e2e` run the corresponding `tinycld-pkg` command across every present member.
- `pnpm run test:e2e` and `pnpm run test:server` cover the Playwright suite and supporting services.
   - never start or kill servers when running Playwright. It will manage it's own service and test data. If you see network errors or other issues, stop and ask for advice
- `pnpm run test:e2e -- <test file>` runs a single spec file and starts the dev server for it. The `--` separator is necessary: without it, the file argument is ignored and the full suite runs. Put Playwright flags after the separator too, for example `pnpm run test:e2e -- tests/e2e/search-palette.spec.ts -g "reopening" --reporter=list`.
- `pnpm exec tinycld-pkg test:e2e <spec file>...` runs named spec files of one or more members in one call, from any directory in the workspace. Give each file as a path from the current directory or from the workspace root, before the `--` separator: `pnpm exec tinycld-pkg test:e2e tinycld/tests/e2e/help.spec.ts contacts/tests/e2e/boots.spec.ts -- --reporter=list`. The command does one Playwright run for all the files: one server start, one web export, one fixture seed, and one result count. Each member is a project of that run (`contacts`, or `books:<project>` for a member that has its own projects) and keeps its test dir, timeout and project settings; the members share the one seeded database, as the spec files of one member do. Use this form, not one command for each file or member: each command starts the servers, builds the export and seeds again. A member that starts its own servers cannot join and is refused. `--skip-export` (on this form or on a plain `tinycld-pkg test:e2e`) serves the bundle in `dist/` and builds no export; use it only when no source file changed since the last export.
- `pnpm exec tinycld-pkg test <test file>...` (from inside a member) runs only the named vitest files of that member. Give each file as a path from the current directory or from the workspace root, before the `--` separator. A missing file, or a file of another member, stops the command. Put vitest arguments, such as a `-t "<name>"` filter, after `--`. With no files, the command runs the member's whole vitest suite.
- Off CI, an e2e run prints one dot per test and then each failure in full. The output of the server, its build, the web export and the fixture seed goes to `tinycld/tmp/e2e-serve-<port>.log` and `tinycld/tmp/e2e-seed-<port>.log`, and the end of a log is printed when its step fails. `TINYCLD_E2E_VERBOSE=1` prints that output inline, and `--reporter=list` names each test. CI keeps the `list` reporter and the inline output.

**Waiting in e2e: gate on the rendered screen, never on the URL.** A URL changes
the moment the router *accepts* a navigation — before the target's lazy chunk has
loaded, let alone committed. Gating on it is slower (a poll on something already
true) and wrong in both directions: it can return while the screen is still
mounting, and when the route shape shifts underneath it, it hangs for the full
timeout while the app works perfectly. That second mode has bitten this repo
twice — a leftover `/a/<org>` pattern after the single-org migration, and a
`LANDED_URL` whose hardcoded package list stopped matching when CI assembled a
leaner shell. Use these instead, from `tests/e2e/helpers.ts` (re-exported as
`@tinycld/core/e2e-helpers`):

- `appShell(page)` — the authenticated shell mounted, whichever chrome the
  viewport renders (`PackageRail` on desktop/tablet, `MobileTabBar` on mobile).
- `packageScreen(page, slug)` — that package's screen is mounted, via the
  `pkg-active-<slug>` testID the workspace layout stamps from `activePkgSlug`
  *after* the route commits. `settings` and `help` are chrome, not packages, and
  deliberately have no marker — gate those on their heading.
- Otherwise assert the element the test is about to interact with. Playwright
  auto-waits for it, so an explicit wait beforehand is usually redundant.

A URL wait is right only when the URL itself is the observable under test — see
`drive/tests/open-in-app.spec.ts`, where a query param is how the stub opener
signals it ran.

**An e2e test's time is its screen changes, not its assertions.** Each navigation,
dialog or server round is a wait of most of a second, on CI and on a fast machine
alike. Keep the setup of a test short:

- A spec that needs a member of its own (its rows apart from every other spec's)
  imports `test` from `tests/e2e/member-fixtures.ts` (also in
  `@tinycld/core/e2e-helpers`). `shareMember(label, seed)` at the top of the file
  makes one member and runs the seed once; each test gets `p`, its own page signed
  in as that member. A test that changes the rows other tests read takes
  `freshMember`. `createInvitedUser` is for a test of the invite itself, or one
  that needs the owner's page after it.
- Seed all the rows of a test in one save where the screen has a form for it (the
  reports stub has `seedStub`), not one form round for each row.

**CI runs only the specs a pull request can break.** `scripts/e2e-select.ts` maps
changed files to specs: a change inside reports or inside forms runs the specs of
that area (forms also runs reports, which imports it), a change to documents runs
none, and any other change runs the whole suite, in shards. A push to `main` always
runs the whole suite. When a file outside an area starts to import from it, or an
area gains a directory, update `AREAS` in that script.

- `pnpm run export:web` runs `expo export --platform web` for production web builds.
- `pnpm run export:ios` and `pnpm run export:android` produce platform-specific exports (used by the docker/EAS build pipelines, not for local launch).

## PocketBase Notes
- Local data lives in `tinycld/server/pb_data/`; reset via `pnpm run db:reset` (or `db:reset:demo`) and re-seed with `pnpm run db:seed` when fixtures fall out of sync.
- Keep migrations in `tinycld/server/pb_migrations/` (and per-package `pb-migrations/`, symlinked in by the generator) and describe manual steps in the PR body.
- Create api routes only as a last resort and after discussion. Prefer to create records using standard useMutation with pbtsdb stores.  If needed we can use golang hooks to observe and modify records as they're created/modified
- Go server code uses SDK methods that bypass PocketBase API rules. The DAV protocol servers (`core/server/{webdav,caldav,carddav}`) evaluate the collections' own rules via `app.CanAccessRecord`, so those can't drift — but some Go paths mirror rules manually (e.g. `core/server/driveshare` mirrors the `drive_items` rules). When changing API rules on a collection, check whether a Go mirror also encodes that predicate and update it to match.
- Go writes use a validated save (`app.Save` / `tx.Save`), so field checks and hooks run. A raw SQL write (`INSERT`, `UPDATE`, `DELETE` on a collection table) or `SaveNoValidate` is allowed only for (1) derived rows, copied or computed from rows that were already validated, or (2) a write for a user whom the code has verified to be an admin or owner, who may change any record regardless of rules, or (3) a superuser job such as the demo reset. Speed is never a reason. Each such site has a comment that says what is skipped and why it is safe. A raw SQL write fires no hooks, so it also calls `changesignal.Touch` (see `docs/packages.md`).

## Logging in for local dev
- After `pnpm run db:reset` (or `pnpm run db:seed`) the script prints a boxed summary of the credentials to use — you don't need to read the seed script.
- Two accounts exist: the **app user** `user@tinycld.org` (what you sign in to TinyCld with) and the **PocketBase superuser** `admin@tinycld.org` (the `/_/` admin UI and the `/a/setup/recovery` superuser console).
- Both passwords are **generated randomly on first create** and printed in the box. To pin known passwords (e.g. to match an existing `.env` or share across resets), set `TEST_USER_PW` (app user) and `ADMIN_USER_PW` (superuser) in `tinycld/.env`, or pass `--user-pw`. CI sets both so logins are deterministic — don't change that contract.
- Override the login emails with `TEST_USER_LOGIN` / `ADMIN_USER_LOGIN` in `tinycld/.env`.
- There's no first-run setup code locally: `db:reset` creates the superuser up front (so it can seed), so PocketBase isn't on its first run. The setup code (printed in the server log with a `/a/setup?code=…` link) is only for an empty self-hosted instance, where it claims the server and creates the owner. The superuser recovery console is at `/a/setup/recovery`.

## Users & Roles
- **Single-org deployment: the process IS one org.** There is no `orgs` collection and no `user_org` junction — a user's role lives directly on their `users` auth record. (A managed deployment runs many orgs, each its own process and DB; none of that is visible from inside the app.)
- Roles are `owner` / `admin` / `member` / `guest` (`users.role`). Read the current user's role with `useCurrentRole()` from `@tinycld/core/lib/use-current-role` — it returns `{ role, isOwner, isAdmin, isMember, isGuest, canManageOrg, canManageMembers }` (`isAdmin` includes owners).
- Use `useAuth()` for the current user and `useCurrentRole()` for their role. `useOrgInfo()` is the one org-named survivor and returns deployment BRANDING only (`{ org }` — the name behind `/api/org-info`); it carries no id or slug, because there is no server-side org to identify.

## Routing & Navigation
- **Routes are bare** — no org segment ever appears in the URL: `/a/contacts`, `/a/mail`, `/a/settings/profile` (the `/a/` prefix is the app group, added by `useOrgHref()`). The deployment IS the org, so there is nothing to put there.
- Use `useOrgHref()` from `@tinycld/core/lib/org-routes` for navigation. Paths are app-root-relative; the hook is retained (rather than raw strings) so the ~200 call sites keep one shape:
  ```tsx
  const orgHref = useOrgHref()
  router.push(orgHref('contacts/new'))
  router.push(orgHref('contacts/[id]', { id: contact.id }))
  router.push(orgHref('mail', { folder: 'sent' }))
  <Link href={orgHref('mail/[id]', { id: threadId })} />
  ```
- **Never** use `as OneRouter.Href` casts for app routes — always use `useOrgHref()`
- For dynamic package navigation where the slug is a runtime value (e.g. rail/tab bar), pass it through the same hook: `orgHref(pkg.slug)` (see `CoreShortcuts.tsx`)
- **Read the current URL with `useUrl()`** from `@tinycld/core/lib/use-url`: `{ pathname, params, href }` from one snapshot. Biome refuses expo-router's `usePathname`, `useGlobalSearchParams`, `useSearchParams`, `useSegments`, `useUnstableGlobalHref`, `useRootNavigationState` and `useCurrentRouteInfo`. After a deep-linked child route is closed, expo-router's global params keep the closed route's params ([expo/expo#32241](https://github.com/expo/expo/issues/32241)), and its pathname and params can disagree.
- For the params of the route a component is mounted in, use `useLocalSearchParams`. A screen lower in a stack stays mounted, and it must keep its own record when another screen is pushed over it.

## Package System
- Feature packages live in **sibling git repos** at `~/code/tinycld/{contacts,mail,calendar,drive,calc,text,boards,google-takeout-import}/` (source at `<slug>/tinycld/<slug>/`) and are **pnpm workspace members** (listed in `pnpm-workspace.yaml`) of a workspace root at `~/code/tinycld/`. `@tinycld/core` is **not** a separate sibling repo — it is nested at `tinycld/core/` inside the merged `tinycld` repo (still a workspace member, listed as `tinycld/core`), alongside `@tinycld/package-scripts` at `tinycld/package-scripts/`. The postinstall's `link-members` step creates `node_modules/@tinycld/<name>` symlinks for every member; pnpm itself only links depended-on members, so this covers the rest.
- `tinycld.packages.ts::getPackages()` (at the workspace root) enumerates the workspace members that carry a `manifest.ts` — that set is the source of truth. To add a feature package, clone it as a sibling at the workspace root and run `pnpm install` at the **workspace root** (`~/code/tinycld/`). There is no `packages:link`/`packages:install` — the workspace install does the linking.
- `pnpm run packages:generate` (runs as the workspace-root `postinstall`, and before `dev`) wires linked feature packages into the app. It is a **thin** step; most wiring is derived at runtime. It:
  - Re-exports package screens into `tinycld/app/a/(app)/{slug}/` (app routes) and public routes into `tinycld/app/p/<path>` (Expo Router needs files on disk).
  - Writes `tinycld.config.ts` (the installed-package source of truth — a typed `definePackageEntry` array) and `tinycld.seeds.ts` (Node-only seed list, kept out of the app bundle).
  - Writes `tinycld/lib/generated/package-help.ts` (frontmatter-parsed help topics) and `tinycld/lib/generated/uniwind-sources.css` (Tailwind `@source` roots).
  - Symlinks migrations/hooks into `tinycld/server/pb_migrations/` and `tinycld/server/pb_hooks/`, and generates the Go server wiring. Core's migrations are symlinked in via a separate explicit pass (core has no `manifest.ts`).
  - Collections, the registry, sidebars, providers, settings and seeds are not generated files — they are derived at runtime from `tinycld.config.ts` (see `tinycld/core/lib/packages/{derive-stores,static-registry,derive-components,derive-seeds}.ts`).
- Each feature package provides: `manifest.ts`, optionally `types.ts` (schema types), `collections.ts`, `screens/`, `public-screens/`, `pb-migrations/`, `pb-hooks/`, `seed.ts`, `tests/`, `settings/` (settings-panel contributions).
- Manifest fields `routes`, `publicRoutes`, and `nav` are all optional — a package can contribute only a settings panel (see `@tinycld/google-takeout-import`) with none of these.
- The type system is fully integrated — package `types.ts` exports a `{PascalSlug}Schema` type. `scripts/gen-config.ts` composes these into `MergedPackageSchema` (a literal intersection), which `pocketbase.ts` intersects with core's `Schema` so `useStore('packageCollection')` is strongly typed end-to-end. (The literal intersection — not a `typeof tinycldConfig` derivation — avoids a circular type reference through `coreStores`.)
- Package screens run in the app's bundle context and can import from the host app using `~/` and from core using `@tinycld/core/...`.
- `tinycld/lib/generated/`, `tinycld/app/a/(app)/*/`, and `tinycld/app/p/*/` are gitignored; the app-owned route dirs `tinycld/app/a/(app)/settings/`, `tinycld/app/a/(app)/help/`, `tinycld/app/a/(app)/admin/`, plus `tinycld/app/a/(app)/_layout.tsx` and `tinycld/app/p/_layout.tsx`, are hand-written and tracked (`.gitignore` carve-outs).
- **Install at the workspace root (`~/code/tinycld/`), never inside a sibling** — see the **Assembling & installing a workspace** and **The duplicate-react hazard** sections below for the why and the recovery.
- Metro bundler resolves workspace members via a `watchFolders` entry for the workspace root in `tinycld/metro.config.cjs`. The 388-line custom resolver is gone — npm's `node_modules/@tinycld/*` symlinks + Metro's default resolver handle member subpaths (`.ts`/`.tsx`/dir-index) with no singleton pins. Vitest still needs `@tinycld/core/*` path aliases because Vite's exports resolution lacks Metro's directory-index fallback.
- **Tailwind/Uniwind class scanning across linked packages is wired up by the generator.** Tailwind v4's scanner respects `.gitignore`, and the symlinks (and `node_modules` installs) for linked packages live inside gitignored paths. Without help, any utility class used **only** inside a linked package (e.g. `mr-3`, `bg-green-500`) silently produces no CSS rule — the className lands on the DOM element but has no styles. The generator writes one absolute `@source "<package-real-path>";` line per linked package into `tinycld/lib/generated/uniwind-sources.css`, which `global.css` imports. The file regenerates on every `pnpm run packages:generate` (which the workspace-root `pnpm install` postinstall runs), so newly-linked packages (siblings, `node_modules`-installed third-party, or arbitrary checkouts) work automatically. Diagnose missing styles by checking `document.styleSheets` in DevTools for a `.your-class { ... }` rule; if missing, run `pnpm run packages:generate` and inspect `tinycld/lib/generated/uniwind-sources.css`.
- Sibling-package tests run inside each sibling via its own `pnpm exec tinycld-pkg test` / `tinycld-pkg test:e2e` (each sibling has a `vitest.config.ts` and optional `playwright.config.ts` that merge with the canonical configs at the `tinycld/` repo root). From `tinycld/` you can run them across every present member with `pnpm run pkg:test:unit` / `pnpm run pkg:test:e2e`. To run named spec files of several members in one Playwright run, give them all to one `pnpm exec tinycld-pkg test:e2e <spec file>...`.
- Runtime hooks: `usePackages()` and `usePackage(slug)` from `@tinycld/core/lib/packages/use-packages`.
- **Core must not name a package** — no slug, scope, collection or route of any feature in `core/`, `app/`, `cli/`, `scripts/` or `server/`. When core needs to know something about a package, the package registers it from its Go `Register(app)` (`oauth.RegisterPackage`, `search.RegisterSources`, `quota.RegisterSources`, `offboard.RegisterReassignable`, …) and core reads the registry at runtime. `pnpm run check:core-isolation` (part of `pnpm run checks`) derives the installed packages from the workspace and fails on any reference; its allowlist is a shrinking debt register, not a place to add to. Full rationale and the registry table: `docs/packages.md`, "Registries: how core learns what a package provides".
- Full documentation: `tinycld/docs/packages.md` (in this repo).

## Assembling & installing a workspace

A workspace root is assembled per-developer by `@tinycld/bootstrap` — it is not a git repo of its own, just a directory holding the chosen members plus a handful of root coordination files. Assemble and boot it like this:

```sh
mkdir ~/code/tinycld && cd ~/code/tinycld
npx @tinycld/bootstrap@latest --assemble-only --with mail --with contacts   # writes root files + clones the members
pnpm install                     # links members + runs the generator (postinstall)
cd tinycld && pnpm run dev       # boots Expo + PocketBase
```

`pnpm` comes from corepack, which runs the version the root `package.json` pins in `packageManager`. pnpm 12 needs corepack 0.34.5 or later. Node 25 and later do not bundle corepack, so install it with `npm install -g corepack@latest`. An older corepack fails with `Cannot find module …/bin/pnpm.cjs`. That failed run leaves a broken cache entry, so after you upgrade corepack, delete `~/.cache/node/corepack/v1/pnpm/12.9.1` (or `$COREPACK_HOME/v1/pnpm/12.9.1`).

Add a feature later with `npx @tinycld/bootstrap@latest --assemble-only --with <slug>` (it skips members already present), then `pnpm install`. Remove one by deleting its sibling dir and running `pnpm install` again. pnpm silently ignores absent member dirs, so a partial assembly installs and runs cleanly — the app boots as a lean shell with whatever feature set happens to be present.

### Pinning members to a branch or tag (and why CI does)

`--with <name>@<ref>` pins that member's clone to a branch or tag; `tinycld` itself accepts the same form (`--with tinycld@next`). Without a ref, every member is cloned at its **default branch**.

That default is the right one for a developer and the wrong one for cross-repo work, which is worth understanding before it costs you an afternoon. **Coordinated changes span repos on the same branch name** — the single-org migration lived on one branch name in nine repos at once. A feature repo whose CI assembles `tinycld` from `main` then typechecks the branch's code against a core that predates it: the APIs the branch depends on are simply absent, and the errors look like defects in the PR (`Property 'userId' does not exist on type 'OrgScope'`) rather than a mismatched workspace. It reads as "this PR is broken" when nothing is.

So each feature repo's `ci.yml` resolves sibling refs before assembling: prefer a branch matching the PR's HEAD, fall back to the default branch when none exists. Ordinary single-repo PRs are unaffected — they assemble against released siblings, which is what you want. `text` and `calc` pin `drive` the same way, since they clone it too.

If you are ever debugging a feature repo that is red in CI but green locally, check this first: the assembly is the most common difference between the two.

### Vendor version pins

`core/package-versions.json` is the source of truth for the ecosystem's pinned vendor versions. Its `//` comment names four classes of entry:

1. **Native and framework pins.** The shared framework/native/styling stack (`react`, `react-native`, `expo`, `expo-router`, `uniwind`, `@tanstack/db`, …) plus **every native module compiled into the EAS binary**, even ones only one feature uses (`@shopify/flash-list`, the `react-native-drax` fork). Bump these in lockstep with each native (EAS) build. Feature-specific pure-JS libraries don't belong here — a feature declares those itself in its own `peerDependencies`.
2. **Advisory floors** on transitive dependencies that no member declares by name (for example `postcss`, `js-yaml`, deep under expo, `@expo/cli`, metro and the React Native CLI). The `overrides:` block is the only place that can set a floor on them. Bump one when a security advisory requires it, not with a native build.
3. **Holds** below a release with a known regression (`@babel/parser` is held at 7.29.12). Remove a hold when upstream ships a fix.
4. **Test tooling held to one exact copy:** `playwright` and `@playwright/test`. `@tinycld/package-scripts` imports an undocumented Playwright file matcher (`playwright/lib/util`) that a minor release may move. Bump the two together, and run the package-scripts tests (the shell's vitest run includes `package-scripts/tests/`: `pnpm exec vitest run package-scripts/tests` from `tinycld`).

`scripts/write-workspace-root.ts` is the single writer of every workspace-root coordination file — `package.json`, `pnpm-workspace.yaml` (including its pnpm `overrides:` block), a root `package-versions.json` copy, `biome.json`, `.watchmanconfig`, and `.npmrc` — derived from that table. It runs twice in the lifecycle: once from `@tinycld/bootstrap` right after cloning (bare `node`, before any install exists), and again from `pnpm run packages:generate`, which the root postinstall runs. pnpm skips the postinstall when it finds the install "Already up to date", so after a pin change run `pnpm run packages:generate` in `tinycld` yourself (see "To bump a pin"). Bootstrap itself carries no version pins or root-file formats — it just clones and delegates.

**Forked vendors.** `@shopify/flash-list` and `react-native-drax` are pinned to forks under `github.com/nathanstitt/` by commit (`github:<owner>/<repo>#<sha>`). The pin reaches every member through the `overrides:` block, so no member declares them. FlashList's fork lives on the `main` branch of `nathanstitt/flash-list`: an upstream release plus open upstream PRs we need, each its own commit, and the fixes tinycld needs, each merged by pull request with a commit carrying the built `dist/` (a git pin installs without building). To change it, open a pull request on that repository whose last commit rebuilds `dist/`, merge it into `main`, and move the pin to the merged SHA. Never repoint a forked pin at an npm version — that drops the fixes. Every fork needs a review window in `.github/security-ignores.yml` (`forkReviews`); `pnpm run check:fork-drift` fails when one is missing or stale.

**To bump a pin:** edit `core/package-versions.json` (and core's own `peerDependencies` if the compatible range moved), then commit — one commit in this repo. A forked vendor's `github:` spec is written in three places, which all move together: `core/package-versions.json`, core's `peerDependencies` in `core/package.json`, and the app shell's `dependencies` in `package.json`. Every developer picks it up with `git pull`, then `pnpm run packages:generate` in `tinycld` (it rewrites the root `package-versions.json` and the `overrides:` block), then `pnpm install` at the workspace root. A `pnpm install` alone is not enough: with no lockfile change pnpm reports "Already up to date", skips the postinstall, and keeps the old version in `node_modules`. The bump then rides the next `@tinycld/core` release and the next EAS build.

Server-triggered OTA rebuilds set `TINYCLD_SERVER_REBUILD=1` (`ServerRebuildEnv` in `core/server/pkgbuild/pipeline.go`) on their `pnpm install`. Under that flag the root-writer leaves the pin files alone — a rebuild must keep the versions the active build's embedded native binary actually shipped with, not whatever `core/package-versions.json` says today. The one exception: when the target moves to a new native runtime lane (`expo.version` in `app.json` changes), the Go rebuild writes the target's own `core/package-versions.json` into the build first (`pkgbuild.AdoptTargetPins`), because that build's OTA bundles go only to the new lane's binaries.

**Run `pnpm install` only at the workspace root, never inside a member.** The root postinstall runs three steps in order, and the order matters (the `//postinstall` note in the root `package.json` explains it):

1. **`link-members.ts`** runs first. It creates the `node_modules/@tinycld/*` symlinks for every present member (notably `@tinycld/core`), because the generator's package-build step imports `@tinycld/core/...` by package name.
2. The **generator** (`pnpm run packages:generate`) runs next. It materializes `tinycld/lib/generated/`, including the `package.json` that turns that directory into the `@tinycld/app-generated` package.
3. **`link-members.ts`** runs again to add the `@tinycld/app-generated` link, whose target exists only after step 2. That package is not a workspace member, so pnpm won't link it on its own; link-members covers it (and any feature sibling nothing depends on). The script is idempotent and skips `app-generated` when it is absent, so the first pass is harmless.

`TINYCLD_WS_ROOT` overrides the scanned root, which is how the generator's tests point it at a fixture tree instead of the real workspace.

## The duplicate-react hazard

This is the concrete reason behind "install only at the root." Running an install **inside a member** creates a duplicate copy of `react` / `react-native` / `pbtsdb` / `@tanstack/db` in that member's own `node_modules/`. TypeScript then sees two copies of every type and emits hundreds of confusing "Type X is not assignable to type X" errors (the two `X`es are structurally identical but come from different copies of the same package). If one slips through, recover by deleting the stray install:

```sh
rm -rf <member>/node_modules <member>/package-lock.json <member>/pnpm-lock.yaml
```

Siblings avoid this by declaring framework deps as `peerDependencies` and carrying **no `dependencies` of their own**. Under pnpm's `nodeLinker: hoisted` the whole dependency graph flattens into the **workspace-root** `node_modules/` (an npm-like flat tree), so member files resolve `react`, `expo-router`, `@tinycld/core/*`, etc. by walking up to the root — there is only ever one copy. Metro watches the workspace root for the same reason, and Vitest mirrors the resolution via aliases. `@tinycld/core` declares its full peer set so that it still typechecks standalone.

## Generated output — never commit it

The generator (`tinycld/scripts/generate.ts`, run by the postinstall and by `pnpm run packages:generate`) walks `getPackages()` and emits the following, all **gitignored in the `tinycld` repo**. Treat every path here as machine-owned — never hand-edit or commit it:

- `tinycld.config.ts` — the typed `definePackageEntry` array plus the `MergedPackageSchema` literal intersection; the runtime source of truth that the helpers in `tinycld/core/lib/packages/` derive stores/registry/components/seeds from. Plus `tinycld.seeds.ts`, the Node-only seed list kept out of the app bundle.
- `tinycld/app/a/(app)/<slug>/**` — app route re-exports — and `tinycld/app/p/<path>` — public routes.
- `tinycld/lib/generated/*` — including the `package.json` that makes it the `@tinycld/app-generated` package, plus `tinycld-config.ts`, `package-help.ts`, `package-icons.ts`, and `uniwind-sources.css`.
- `tinycld/server/package_extensions.go`, `tinycld/server/go.work`, `tinycld/server/form_hosts.json` (the form-host registry core's `forms` package reads), and the `tinycld/server/pb_migrations/*` + `tinycld/server/pb_hooks/*` symlinks.

The `node_modules/@tinycld/*` symlinks written by `link-members.ts` are likewise local-only. And don't edit `tinycld/core/types/pbSchema.ts` / `pbZodSchema.ts` either — they're gitignored and regenerated on every install from the on-disk PocketBase migrations, which are the actual source of truth.

## Biome configuration

Biome runs in **three tiers**, because Biome only searches *upward* for its config and the canonical config is a *sibling* of the members rather than an ancestor:

1. **Canonical config — `tinycld/biome.json`.** This holds all the rules and is `root: false`. It is the one place to change a rule for the whole ecosystem.
2. **Workspace-root config — `~/code/tinycld/biome.json`.** A `root: true` copy of the canonical config, with its globs and plugin paths re-rooted one directory up (`scripts/write-workspace-root.ts`). It is a copy, not an `extends`, because a file-path `extends` silently drops `plugins` (biome #8488/#8524), which would turn off the GritQL lint plugins in `biome-plugins/` (the pbtsdb rules, `a11y-state-on-web.grit`, `hermes-intl.grit` and `no-typeof-dom-global.grit`). It is written by bootstrap on assemble and re-written by the generator on every install — **gitignored, never committed**. Because it sits above every member, it is what lets a raw `biome check .` (and the editor's Biome LSP, and single-file checks) resolve the right rules from inside any member directory.
3. **Per-member overrides — optional.** A member ships **no `biome.json` by default** and inherits the canonical rules through the root config. A member adds its own only to override a specific rule, and it must extend the workspace-root config and be committed in that member's repo: `{ "root": false, "extends": "//", <overrides> }`. Do not write `"extends": ["../tinycld/biome.json"]`: Biome then fails to load the GritQL plugins.

Biome skips generated artifacts in two ways. The canonical config's `files.includes` negations exclude `server`, `lib/generated`, `core/types/pb*Schema.ts`, `pb-migrations`, `pb-hooks`, `dist`, `test-results`, and so on. The config also sets `vcs.useIgnoreFile: true`, so Biome skips every path in `.gitignore`; that is how the route re-exports (`app/a/(app)/<slug>/`, `app/p/<path>/`) are skipped. **When you add a new kind of generated file, make sure one of the two covers it** (a gitignored file needs no `biome.json` change), or Biome will start linting machine-owned output.

**The Biome version in `tinycld/package.json` is pinned exactly (`"2.5.1"`, no `~` or `^`) — leave it that way.** CI installs with `--no-frozen-lockfile`, and it has to: bootstrap assembles a fresh workspace whose member set the lockfile cannot match. A range therefore floats to whatever patch is newest at run time, while a developer keeps whatever the lockfile pinned. Biome patches change formatting, so the two disagree — and the failure is maddening: `tinycld-pkg check` passes locally and fails in CI, on files the PR never touched, with no version stated anywhere in the error. It is not fixable by reformatting either, since the versions disagree in both directions. Upgrading Biome is fine; do it deliberately, in one commit, with the reformat it implies.

## Dependency security scanning

`.github/workflows/security.yml` runs on every pull request, on push to `main`, and on a weekly schedule (an advisory can be published against code that has not changed). It has four jobs, each using the one tool that can actually see its ecosystem:

- **`npm-audit`** — `pnpm audit` on production npm dependencies, against a lockfile generated in CI. No lockfile is committed anywhere in the ecosystem (the workspace root is bootstrap-assembled per developer), so the job assembles `tinycld` + `core`, installs, and audits the tree that install produced.
- **`go-vuln`** — `govulncheck` per Go module. It does reachability analysis: it reports a vulnerability only if our code can actually reach the affected symbol, not every advisory in the module graph. This is what makes it safe to block on.
- **`image-scan`** — builds the Dockerfile's `runtime-base` stage (the Debian base, our OS packages with Debian security updates, Node, and npm 11) and runs Trivy in `image` mode on the result. The scan covers the OS packages and global Node tooling we ship, not the upstream image, which can lag Debian's security fixes by weeks. `scan-type: config` was tried and rejected: it scans the Dockerfile text for misconfigurations and reports zero CVEs, because it never looks at what the base image contains. The scan reads `.trivyignore` (the `trivyignores` input in `security.yml`). It now ignores only the `tar` CVEs in the copy of node-tar that npm bundles: no npm release bundles the fixed `tar` yet, and the Go server runs `npm pack`, so npm stays in the image. Each line has an `exp:` date, so an entry stops working when it expires; remove the lines when npm ships the fix.
- **`fork-drift`** — checks review windows on the forked dependencies no scanner above can see at all. See below.

### Adopting the scan in a package

The shared logic is a composite action, `.github/actions/security-scan`. A package adopts it as **its own job** in its `ci.yml` — the same assembly its other jobs do, then the audit step after `pnpm install`:

```yaml
  security:
    name: Security audit
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      # ... the same checkout / sibling-refs / assemble / setup-node /
      # setup-go / install steps this repo's other jobs already use ...
      - name: Audit dependencies
        uses: ./ws/tinycld/.github/actions/security-scan
        with:
          severity: high
          working-directory: ws
```

`calc/.github/workflows/ci.yml` is the reference adoption.

**Make it a job, not a step inside an existing one.** GitHub's checks list shows one entry per job, so an audit added as a step to a typecheck job runs correctly but is invisible on the pull request — the PR reports its usual checks with no sign a scan happened. It also cannot then be a required status check in branch protection, and a real finding surfaces under the host job's name ("Typecheck & Unit failed") rather than its own. The extra assembly and install costs a couple of minutes and buys a check you can see, require, and read a failure from. calc was adopted the wrong way first; this is what that cost.

This matters because a package's dependencies are its own. Core's workflow assembles app + core, so it never sees a dependency that reaches the tree through a feature — calc's `hyperformula`, `numfmt`, `expo-print`, `expo-sharing` and the `expo-file-system` path behind native CSV export are invisible to it. A package's CI assembles `tinycld` + that package, so adopting the action audits exactly the surface core cannot reach.

Note a package adopting through its `ci.yml` gets the audit on its own pull requests and pushes, but not core's weekly `schedule` run — an advisory published against unchanged package code surfaces on that package's next PR rather than within the week.

### Scope limits

- Core's own `npm-audit` run covers only app + core production dependencies. A vulnerability reachable only from a feature package is that package's CI to find, once it adopts the action.
- `devDependency` findings are reported (a separate, `always()` step) but never block. A dev dependency reaches neither the shipped bundle nor the runtime image.
- `go-vuln` scans all four Go modules — `server`, `cli`, `core/server` and `core/server/backup/format`. It assembles and installs the workspace first, because `cli` and `server` cannot compile without it: `cli/cli_extensions.go` and `server/go.work` are generated by the install. `govulncheck` exits non-zero both for a reachable vulnerability and for a module it could not load, so the log is worth reading — a module that failed to build is not a module that was found clean.

### Adding an ignore entry

Suppress an advisory in `.github/security-ignores.yml`, under `ignores:`. Every entry needs three fields: `id` (the GHSA id), `reason`, and `expires`. CI fails the entry if it is expired, has no reason, or has no expiry — a suppression cannot quietly become permanent. Renewing one is a new pull request with a fresh reason.

The file currently holds 2 real entries: `node-forge` and `braces` have no published fix at all (the advisory's `patched_versions` is null).

### The fork blind spot

Five dependencies are invisible to every scanner above, and this is the part most likely to be missed: a Go `replace` directive removes the upstream version from the module graph entirely, and an npm dependency pinned to a bare git SHA resolves to no published version. Neither `pnpm audit` nor `govulncheck` reports these as safe — they do not report them at all. If upstream ships a security fix for one of these forks, nothing else in this workflow says so.

That is what `fork-drift` exists for, and why a fully green scan is not full coverage. It cannot match an upstream advisory onto code that has since diverged, so instead of a CVE count it checks a review window: `forkReviews:` in `.github/security-ignores.yml` records who last compared a fork to upstream, and how many days that review is good for. The job fails when a window lapses, or when a new fork appears with no entry — never on vulnerability content it has no way to evaluate.

A fork that is vendored in-tree and upgraded on purpose from pristine upstream releases has no separate fork to drift, so it goes under `forkExemptions:` instead, with a `reason`. PocketBase is the one such entry: it lives in `third_party/pocketbase` and is upgraded on the `vendor/pocketbase` branch (see `third_party/pocketbase/FORK.md`). An entry with no reason, an unknown field, or a fork that is also in `forkReviews` fails the job.

## In-app help
- Packages contribute help via a `help/` directory of `<id>.md` files. Each file is a markdown document with a YAML frontmatter block (`title`, `summary` required; `tags: [..]` and `order: N` optional). The filename (without `.md`) is the topic ID. Declare it in `manifest.ts` with `help: { directory: 'help' }`. The generator writes `tinycld/lib/generated/package-help.ts`; topics surface in the global hub at `/a/help`, the per-package help screen, and the right-slide drawer.
- `@tinycld/core` contributes baseline topics from `tinycld/core/help/`. The generator includes core explicitly the same way it symlinks core's migrations.
- **Whenever you implement or significantly change a user-facing feature, add or update a help topic for it.** The feature is not "done" until a user can find out how to use it from inside the app.
- Open the drawer to a specific topic from anywhere with `openHelp('<pkg>:<id>')` from `@tinycld/core/lib/help/open-help`. Render `<HelpIcon topic="<pkg>:<id>" />` from `@tinycld/core/components/help/HelpIcon` next to UI controls. Cross-link between topics inside markdown bodies with `[label](help://<pkg>:<id>)` — the renderer intercepts that scheme and reopens the drawer instead of navigating away.
- Permalinks: `/a/help/[pkg]/[topic]` is a real route — shareable in conversation. The hub has full-text search (substring, weighted: title > tags > summary > body).
- **Deployment tokens:** write `{{server-host}}` wherever a body needs the deployment's hostname (connection settings, example URLs) — the viewer substitutes the hostname the app actually talks to (`core/lib/help/tokens.ts`). It is a whole-body text replacement, so it works inside code spans and fenced blocks. Never hand-author an example hostname like `mail.example.com` for a value the reader must copy. Write `{{mail-host}}` for the host mail apps connect to (IMAP/SMTP server settings): it is the web host unless the deployment names another host (`mailhost` in core's Go server, read on the client with `useMailHost()`).
- **Images:** put image files (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`) anywhere under the package's `help/` directory, conventionally `help/images/<topic-id>-<n>.png`, and reference them relative to `help/`: `![Create an invoice](images/invoices-1.png)`. The generator bundles them as Metro assets (web and native), so no hostname or path ends up in a topic. To support dark mode, ship `x.dark.png` next to `x.png`; the viewer picks it when the app theme is dark and falls back to `x.png` when it is absent. A missing file or a `..` segment fails `pnpm run packages:generate`. Absolute URLs (`https:`, `data:`) are left alone. Write a meaningful alt text: search matches it, and it is the accessibility label. Add a screenshot only where the screen is not obvious.

## Forms and other components
- All form UI components live in `@tinycld/core/ui/form/` (barrel at `tinycld/core/ui/form/index.ts`) and are imported from `@tinycld/core/ui/form`
- The barrel export re-exports `useForm`, `Control`, `Controller`, `zodResolver`, and `z` so screens only need one import:
  ```tsx
  import { useForm, zodResolver, z, TextInput, FormErrorSummary } from '@tinycld/core/ui/form'
  ```
- Available components: `TextInput`, `TextAreaInput`, `NumberInput`, `ButtonGroup`, `Toggle`, `FormErrorSummary`
- Each input accepts a generic `control` and type-safe `name` via `Path<T>` — pass the `control` from `useForm()` and field names are autocompleted
- Define a Zod schema per form, pass it via `zodResolver(schema)` to `useForm()`, and let TypeScript infer the form type from `defaultValues` — do not manually specify the generic
- Use `mode: 'onChange'` for real-time validation as the user types
- Show `<FormErrorSummary errors={errors} isEnabled={isSubmitted} />` above fields to surface all errors after first submit
- **Always use `useMutation` from `@tinycld/core/lib/mutations`** for form submissions — this ensures pbtsdb errors bubble up to the form via `onError`:
  ```ts
  const create = useMutation({
      mutationFn: function* (data) {
          yield collection.insert({ id: newRecordId(), ...data })
      },
      onSuccess: () => router.back(),
      onError: handleMutationErrorsWithForm({ setError, getValues }),
  })
  const onSubmit = handleSubmit((data) => create.mutate(data))
  ```
- Use `create.isPending` to disable the submit button and show loading state
- Error utilities in `@tinycld/core/lib/errors`: `errorToString()`, `extractValidationErrors()`, `handleMutationErrorsWithForm()`, `captureException()`
- Do NOT use manual `useState` for form fields — always use `useForm` + the form components
- **All validation lives in the zod schema.** No hand-rolled checks: no `useState` error strings, no trim/regex/length checks in a submit handler, no `canSubmit` derived from field values (use `formState.isValid`), no manual `setError` for client-side rules. Cross-field rules use `.refine()` / `.superRefine()`; server errors go through `handleMutationErrorsWithForm`. Exception: an inline quick-add or rename input where an empty value cancels.
- For a "type X to confirm" field guarding a destructive action, use `confirmTextSchema(expected, { ignoreCase })` from `@tinycld/core/ui/form`.
- For complex forms, extract a `useFeatureForm()` hook that wraps `useForm` with schema, defaults, and submit logic
- See `@tinycld/contacts`'s `screens/new.tsx` (in the contacts sibling repo) for a reference implementation
- When developing a feature for a package, consider if the components you are adding would be of use to other packages. If so add them to core's shared `tinycld/core/components/` (or `tinycld/core/ui/`) and offer to update other packages to use them.
- **UI Framework: Gluestack UI + Uniwind (Tailwind v4 for React Native)**
  - Use React Native primitives (`View`, `Text`, `Pressable`, `ScrollView`) with Tailwind `className` for styling via Uniwind.
  - Complex UI components (Modal, ActionSheet, AlertDialog) are built with Gluestack UI's headless `create*` factories in `tinycld/core/ui/` — they use `@gluestack-ui/core` internally and are styled with Uniwind + `tva()`.
  - **Dialogs: use `Dialog` from `@tinycld/core/ui/dialog`** (there are no raw modal parts to reach for). It gives every dialog the same title row (with a close button), a `Dialog.Body` that scrolls once the dialog reaches 90% of the viewport, and a `Dialog.Footer` whose buttons stay put (`Dialog.CancelButton`, `Dialog.ActionButton`). Anything that must not scroll — a segmented control, a search field — goes between the two as an ordinary child. `ConfirmDialog` and `PromptDialog` are built on it. Do not hand-roll a header, a `ScrollView` with a fixed `maxHeight`, or a button row inside `ModalContent` — that layout is exactly what kept getting cut off.
  - **`ServerActionButton` from `@tinycld/core/ui/button`** — the button for an action that sends a change to the server: Save, Send, Create, Delete, Invite, Approve/Deny. Same props as `Button`. While a write cannot reach the server (offline, or the server unreachable — `useWritesAvailable`), it disables itself and sets its `accessibilityHint` to the reason; the connection notice at the top of the app says the same thing on screen. Use plain `Button` for anything that stays on the device: open a dialog, cancel, navigate, toggle local state, a read-only preview/dry-run.
    - `Dialog.ActionButton`, `PromptDialog`, and `ConfirmDialog` already swap to `ServerActionButton` internally via a `requiresServer` prop that **defaults to `true`**. Pass `requiresServer={false}` only when that dialog's primary action does not write to the server (e.g. a "Done" or "Open" confirm). Do not add a separate plain `Button` next to these for the same action.
    - `SetupContinueButton` (setup wizard) follows the same pattern: `requiresServer` defaults to `true`; a step whose Continue only navigates (no save) passes `requiresServer={false}`.
    - When introducing a new shared button-ish component that wraps a server write (like `SaveRow` in `panel-chrome.tsx`), build it on `ServerActionButton`, not `Button` — do not hand-roll the disabled/hint logic again.
    - **`ShortcutButton` from `@tinycld/core/ui/shortcut-button`** — for an action button that has a keyboard shortcut. It registers the shortcut (described by its label in the `?` overlay), shows the keys while ⌘/Ctrl is held, and names them in a tooltip. Pass `serverAction` for a server write. Do not register a button's shortcut separately with `useRegisterShortcut`. See `core/docs/keyboard-shortcuts.md`, "Shortcut buttons".
    - **`useServerActionState` from `@tinycld/core/lib/use-writes-available`** — for a server-write action whose visual can't be a plain `Button` (an icon-only row action, a list-row pill, a toggle row with a `Switch`). It merges your own `isDisabled`/`accessibilityHint` with `useWritesAvailable()` the same way `ServerActionButton` does internally, so drive your custom `Pressable`'s `disabled`/`accessibilityHint` (and opacity) from its result instead of re-deriving the outage logic at each call site. An instant-apply selector (a role radio, an access-level chip, an app-enable toggle) is a different pattern and is left plain, matching the existing role/access pickers.
  - Every surface animates in with a **predefined** Reanimated animation on purpose: a custom keyframe (`ZoomIn.withInitialValues(...)`) makes Reanimated pin the element's width and height on web after the animation, so a dialog can never grow with its content again.
  - **Overlays** — every floating surface is one of `Dialog` (`core/ui/dialog`), `Popover` (`core/ui/popover`), `Menu` (`core/ui/menu`) or `Sheet` (`core/ui/sheet`), all on one internal engine (`core/ui/overlay`, never imported by a package). `Menu` takes a `trigger` element and prop-based rows (`Menu.Item label icon onSelect`, `Menu.CheckboxItem`, `Menu.Sub`, `Menu.Section`, `Menu.Separator`, `Menu.Custom`); a `Popover` is the same anchored surface with arbitrary content; both become sheets on the mobile breakpoint. Full reference: `docs/overlays.md`.
  - Layout: `View` + `className="flex-row"` replaces XStack; plain `View` is column by default (replaces YStack).
  - **Toolbars: use `ResponsiveToolbar`** (`core/components/ResponsiveToolbar`) for any row of actions — a screen header's controls, a selection bar, a formatting strip. It measures its items with `onLayout` on web and native alike and folds whatever does not fit into a ⋮ "More actions" `Menu`, so a row never overflows or scrolls sideways. Items are data: `button` (icon + label + onPress), `menu` (rows in a `Menu`, optionally with the caller's own `trigger`), `separator`, `spacer` (a flexible gap; what follows sits at the right edge and folds first), and `custom` (any element). A `custom` item folds according to its `overflow`: `{ label, onPress }` becomes a menu row, `{ label, children }` a submenu of `Menu.*` rows, `'hide'` simply drops (status chrome), and omitting `overflow` pins the item to the row; a pinned title or breadcrumb that truncates declares `minWidth`, the floor it may shrink to before anything folds. `rightItems` are pinned at the right edge; `moreMenu` holds permanent `Menu.*` rows (a board's or card's own actions) so the More button is always there and overflowed items land above them; `moreTrigger` lets the row keep its own button style. A row that already has a "…" menu becomes the toolbar's `moreMenu`; a control whose popover holds a widget rather than rows (a filter panel) stays pinned, since a folded trigger has nothing to anchor to. Leave alone: menubars, navigation tabs, wrapping filter chips, content scrollers (attachments, sheet tabs), and single per-row kebab menus.
  - Text: `Text` + `className="text-sm text-foreground"` — use semantic color tokens (`text-foreground`, `text-muted`, `text-accent`, `text-danger`).
  - Colors via className: `bg-background`, `bg-surface-secondary`, `border-border`, `text-muted`, `bg-accent`, `text-accent-foreground`, `bg-danger-soft`, `text-danger`.
  - Colors via hook (for non-className contexts like Lucide icons, RN style props): import `useThemeColor` from `@tinycld/core/lib/use-app-theme`. This provides both built-in tokens (`foreground`, `background`, `muted-foreground`, etc.) and custom app tokens (`rail-background`, `rail-text`, `rail-active-text`, `sidebar-background`, `active-indicator`, `hover-background`).
  - Tuple form for multiple colors: `const [fg, bg] = useThemeColor(['foreground', 'background'])`.
  - Custom theme tokens are defined in `global.css` under `@variant light` / `@variant dark`.
  - Do not use `StyleSheet.create` — prefer `className` or inline `style` objects.
  - **Prefer `className` over `useThemeColor` + inline `style`.** When both work, the className form is shorter, declarative, and survives token renames. Reach for `useThemeColor` only when className isn't an option:
    - Props that take a literal color string (Lucide icons' `color`, `<RefreshControl tintColor>`, gradient stops, `shadowColor`).
    - Computed colors with opacity, e.g. `` `${activeIndicator}12` `` for a semi-transparent overlay (NativeWind's `bg-primary/10` covers many cases — use it when it does).
    - Style-callback APIs that don't accept className (`Pressable`'s `style={({ pressed }) => …}`).
    - Animated styles via reanimated where the value must be a JS string.

## Documentation & Support
- Gluestack UI: https://v5.gluestack.io/llms.txt
- Uniwind (Tailwind for RN): https://docs.uniwind.dev
- Expo documentation: https://docs.expo.dev/llms-full.txt
- PocketBase reference: https://raw.githubusercontent.com/Suryapratap-R/pocketbase-llm-txt/refs/heads/main/llms-full.txt
- PocketBase TS helper docs: https://raw.githubusercontent.com/satohshi/pocketbase-ts/refs/heads/master/README.md

## Project Structure & Module Organization
The app shell is the `tinycld/` repo root. Expo routes live under `tinycld/app/`, with signed-in screens in `tinycld/app/a/(app)/` (generated package re-exports plus the hand-written `settings/`, `help/`, and `admin/` dirs), public screens in `tinycld/app/p/`, and shared layouts in `_layout.tsx`. Most shared UI, hooks, and domain utilities live in `@tinycld/core` (nested at `tinycld/core/`): `tinycld/core/components/`, `tinycld/core/ui/`, `tinycld/core/lib/`. Static assets stay in `tinycld/assets/` and `tinycld/public/`. PocketBase data, migrations, and hooks live under the app server at `tinycld/server/pb_data/`, `tinycld/server/pb_migrations/`, and `tinycld/server/pb_hooks/`. Tests and automation land in `tinycld/tests/`, covering Playwright, Vitest, and Docker helpers.

