# Contributing

The rules for work on `v1` are in [CLAUDE.md](CLAUDE.md). Read that file first. This file has only the detail that it links: users and roles, lint, forms, the UI kit, and dependency scans.

The files of core move from `legacy/core/` to `packages/core/`, one area after the other. If a path below `packages/core/client/`, `server/` or `shared/` does not exist yet, the file is in `legacy/core/`, at the path without that folder.

## Users and roles

- One server is one organization. No collection holds the organization, and no row points to it.
- The role of a user is `users.role`: `owner`, `admin`, `member` or `guest`. The list is in the key `ferrobase.auth` of `package.json`. Owners and admins manage users.
- In a component, read the role with `useCurrentRole()` from `@tinycld/core/client/lib/use-current-role`. It gives `role`, `isReady`, `isOwner`, `isAdmin` (also true for an owner), `isMember`, `isGuest`, `canManageOrg` and `canManageMembers`. `role` is `null` while the row loads, so wait for `isReady` before a redirect. Otherwise an admin who opens a deep link is sent away. When the read fails, `isError` is true and `isReady` stays false: show the failure, with a button that calls `retry`.
- Read the user with `useAuth()` from `@tinycld/core/client/lib/auth`.
- A role check in a component only hides a control. The rule in `schema.ts` protects the data: `inList(user.role, ['owner', 'admin'])`.
- The server reads the role when a client connects. A user with a new role gets it at the next connection.
- Read the name and the logo of the organization with `useOrgInfo()` from `@tinycld/core/client/lib/use-org-info`. It also works with no user, and it gives no id. `org` is `null` before the server answers, and when there is no name and no logo. Show the logo with `OrgLogo` from `@tinycld/core/client/components/OrgLogo`.
- In core, when your code changes a value of `/api/core/public-config`, call `refreshPublicConfig()` from `@tinycld/core/client/internal/lib/use-public-config` after the save. Without it, the screens keep the old value until the next load of the app.

## Lint and format

`biome.json` in the root of this repo is the one configuration, with `root: true`. It also applies to the feature clones in `packages/`.

- **Biome does not read `.gitignore`** (`vcs.useIgnoreFile` is `false`), because git ignores the feature clones here and Biome must check them. A new ignored or generated directory thus needs a line in `.gitignore` and a line in `files.includes` of `biome.json`.
- A warning fails `pnpm run check`.
- Biome also checks the scripts `scripts/**/*.mjs`.
- Client code cannot use the global `fetch`. Files in `packages/*/server/` can: there it is the `fetch` of Ferrobase.
- The version of Biome is exact in `package.json`. A patch of Biome can change the format, and a range then gives one result on your machine and another in CI. Upgrade it in one commit, with the new format of all files.

Six plugins in `biome-plugins/` find errors that web and e2e runs do not show:

| Plugin | It refuses | Reason, and what to use |
|---|---|---|
| `a11y-state-on-web.grit` | A radio, checkbox, switch or selected item with no ARIA state | `accessibilityState` does not reach the browser, so a screen reader and `getByRole(..., { checked })` see the control as unchecked. Spread a helper of `@tinycld/core/client/lib/a11y-state`: `choiceA11y(role, checked, disabled?)` for a radio, checkbox or switch; `selectedA11y(selected, disabled?)` for the selected tab, row or option; `pressedA11y(pressed, disabled?)` for a toggle button |
| `animated-hook-dependencies.grit` | `useAnimatedStyle`, `useAnimatedProps`, `useDerivedValue`, `useAnimatedScrollHandler` or `useAnimatedReaction` with a dependency array | The builds and Vitest run the worklets transform, which finds the values that the hook reads. Native ignores the array and shows a warning for it in development. Remove the array. Before an adapter of `useAnimatedProps`, write `null` |
| `choice-by-hand.grit` | A pressable with the role of a radio, checkbox or switch | On the web, the `Pressable` of React Native Web does nothing on Space for these roles. Use `ChoiceGroup` or `PressableChoice`: see [Choices](#choices). A list in the plugin has the files that do not use them yet: these have only the Space key |
| `hermes-intl.grit` | `formatToParts`, `formatRange`, `PluralRules`, `RelativeTimeFormat`, `ListFormat`, `Segmenter`, `DisplayNames`, `Locale` | Hermes does not have them on each platform, so the app throws on the phone. Build the text from `format()`. Web-only files, tests, scripts and server code are free |
| `live-query-key.grit` | `useLiveQuery`, `useLiveSuspenseQuery`, `useLiveInfiniteQuery` or `useMyLiveQuery` with no `queryKey`, or with an empty one | Each render then builds the query again. The key has the name of the query and each value that it uses, and no secret. A value that is absent in the key gives old rows. Tests are free |
| `no-typeof-dom-global.grit` | `typeof` of `window`, `document`, `navigator` or `location` | These globals exist on native but are not the DOM. Use `Platform.OS === 'web'`. A `typeof` is permitted in the same expression after that check |

Plugins also hold rules of the app. The message of each says what to use.

| Plugin | It refuses |
|---|---|
| `banned-imports.grit` | An import that core replaces (`Image`, `Modal` and `KeyboardAvoidingView` of `react-native`, `useMutation` of TanStack Query, `zustand`, `useYjsDocument`, `test` and `expect` of Playwright in a spec), and each Expo module |
| `form-rules.grit` | `rules` on a `Controller` or in `useController`, a `canSubmit` that does not read `isValid`, `z.coerce` and `z.preprocess` in client and shared code (`tsc` finds a `transform` to another type) |
| `secure-input.grit` | An input with `secureTextEntry` and no `textContentType`: `password`, `newPassword`, or `none` for a secret that is no password of a user |
| `users-read.grit` | `ferrobaseSchema.users`: use `useUsers()` |
| `raw-colors.grit` | In UI code, a color value (`#…`, `rgb()`, `hsl()`, or a named color in a prop) and a class of the Tailwind palette, such as `bg-white`: use a token or `useThemeColor` |
| `sideways-scroll.grit` | `horizontal` on a `ScrollView` or a list, and a class `overflow-x-auto` or `overflow-x-scroll`. A table never scrolls sideways; the list in the plugin has the two places that are no table |
| `jsx-return.grit` | In the returned JSX: a `.map()`, a child `cond && <X />`, a ternary child whose arm is a fragment, an element with elements in it, or a component of ours, and such a ternary as a prop whose other arm is `null` or `undefined`. Make the list above the return, and give the component an `isVisible` prop |
| `own-mocks.grit` | `vi.mock` of a module of TinyCld: a relative path, `~/` or `@tinycld/`. The list in the plugin has the test files that still do it. It only gets shorter |
| `spec-skips.grit` | A skipped test. Only `test.skip(!isPackageLinked(…), …)`, for an optional peer, is permitted |
| `ferrobase/` | The generic usage rules of Ferrobase, until `ferrobase lint` ships them (G184): the clock of the machine in a seed, an inner, right or full join in a live query, a schema rule that refuses a role by name, SQL text that is no tagged template, a `find` of server code with no `limit` or no `fields` (a read that must give every row and fail above the limit of Ferrobase has `// No limit: <reason>` in its options); in an e2e spec, a sleep, `networkidle`, `waitForURL`, a longer limit, a retry, a serial run, a worker fixture or a server of the spec |

**File names:** components `CustomerList.tsx`, hook files `use-thing.ts`, other modules in kebab-case. The rule `useFilenamingConvention` of Biome refuses a name that is neither kebab-case nor PascalCase. It does not see a hook file with a PascalCase name.

`scripts/gap-numbers.mjs` (a step of `pnpm run check`, also with `--package`) refuses, in core and in each feature: a comment with "interim" and no gap number, and a gap number with no file in `docs/v1/gaps/`, and a gap file with a wrong front matter. "Gap files" in `FERROBASE-GAPS.md` has the format.

`scripts/spec-rules.mjs` (a step of `pnpm run check`, also with `--package`) refuses in a spec and its helpers what needs a reason in a comment, which a plugin cannot read. Write the comment above the statement, or above a statement that holds it:

| In a spec | Comment |
|---|---|
| `goto` of an address that is not `'/'`: a public page, a link from a mail, a second server, a reload that the test is about | `// full load: <reason>` |
| `toHaveURL`, only when the address is what the test proves. To wait, use what the screen shows | `// the address is the subject: <reason>` |
| A write with no UI ([Raw writes](docs/v1/test-harness.md)) | `// raw write: <reason>` |

`scripts/app-text.mjs` (a step of `pnpm run check`, also with `--package`) refuses, in core and in each feature: a word for something outside the repo that serves more than one organization, a link to a help topic that does not exist or whose package can be absent, an example host for the server in a help topic, and `Ctrl` or `Cmd` there.

## Forms

- All form components are in `packages/core/client/ui/form/`. Import them from `@tinycld/core/client/ui/form`.
- The same module exports `useForm`, `useFieldArray`, `useWatch`, `Control`, `Controller`, `zodResolver` and `z`, so a screen needs one import:
  ```tsx
  import { useForm, zodResolver, z, TextInput, FormErrorSummary } from '@tinycld/core/client/ui/form'
  ```
- Do not import `useForm`, `useController`, `Controller` or `useFieldArray` from `react-hook-form`: Biome refuses it. The first three of the kit note that the user left the form, so a late refusal of the server shows as a message. `useFieldArray` of the kit does not move the focus to a new row.
- A submit with a bad value gives the focus to the first bad field and brings it into view, on web and native. Each input of the kit does this. A form that saves with no button (when the user leaves a field, or at each change) sets `shouldFocusError: false`, or it takes the user back.
- Components: `TextInput`, `TextAreaInput`, `NumberInput`, `SelectInput`, `MultiSelectInput`, `RadioInput`, `ButtonGroup`, `Toggle`, `PasswordRevealButton`, `FormErrorSummary`.
- Each input accepts a generic `control` and type-safe `name` via `Path<T>` — pass the `control` from `useForm()` and field names are autocompleted
- Define a Zod schema per form, pass it via `zodResolver(schema)` to `useForm()`, and let TypeScript infer the form type from `defaultValues` — do not manually specify the generic
- Use `mode: 'onChange'` for real-time validation as the user types
- Show `<FormErrorSummary errors={errors} isEnabled={isSubmitted} />` above fields to surface all errors after first submit
- Submit with `useMutation` from `@tinycld/core/client/lib/mutations`, so a refusal of the server reaches the form through `onError`:
  ```ts
  const create = useMutation({
      mutationFn: function* (values: Values) {
          yield contacts.insert({ id: newId(), ...values })
      },
      onSuccess: close,
      onError: handleMutationErrorsWithForm({ setError, getValues }),
  })
  const onSubmit = handleSubmit(values => create.mutate(values))
  ```
- When the mutation writes rows of more than one collection, give `handleMutationErrorsWithForm` the `collection` that the form edits. Two collections can have a field with the same name, and an error of the other one then goes to a toast, not to the wrong field.
- Use `create.isPending` to disable the submit button and show loading state
- The helpers for errors are in `@tinycld/core/client/lib/errors`: `errorToString()` and `handleMutationErrorsWithForm()`.
- All validation is in the zod schema. Cross-field rules use `.refine()` or `.superRefine()`. To enable a button only for a valid form, use `formState.isValid`, not a check of the values.
- For a "type X to confirm" field guarding a destructive action, use `confirmTextSchema(expected, { ignoreCase })` from `@tinycld/core/client/ui/form`.
- For complex forms, extract a `useFeatureForm()` hook that wraps `useForm` with schema, defaults, and submit logic

## UI kit

The kit is Gluestack UI (headless parts) with Uniwind (Tailwind 4 for React Native). It is in `packages/core/client/ui/` and `packages/core/client/components/`. When a component of a feature can be useful to other packages, put it in core.

### Styles and colors

- Use React Native primitives (`View`, `Text`, `Pressable`, `ScrollView`) with Tailwind `className` for styling via Uniwind.
- Layout: `View` + `className="flex-row"` is a row; a plain `View` is a column.
- Text: `Text` + `className="text-sm text-foreground"` — use semantic color tokens (`text-foreground`, `text-muted`, `text-accent`, `text-danger`).
- Colors via className: `bg-background`, `bg-surface-secondary`, `border-border`, `text-muted`, `bg-accent`, `text-accent-foreground`, `bg-danger-soft`, `text-danger`.
- Colors via hook (for non-className contexts like Lucide icons, RN style props): import `useThemeColor` from `@tinycld/core/client/lib/use-app-theme`. This provides both built-in tokens (`foreground`, `background`, `muted-foreground`, etc.) and custom app tokens (`rail-background`, `rail-text`, `rail-active-text`, `sidebar-background`, `active-indicator`, `hover-background`).
- `useThemeColor` takes one color and gives one string. For two colors, call it two times: `const fg = useThemeColor('foreground')`, then `const bg = useThemeColor('background')`.
- Custom theme tokens are defined in `global.css` under `@variant light` / `@variant dark`.
- The class scan of the native build reads the whole directory of `global.css`. A new top-level directory with text that is not app code needs a line `@source not "./<directory>"` there.
- Do not use `StyleSheet.create` — prefer `className` or inline `style` objects.
- **Prefer `className` over `useThemeColor` + inline `style`.** When both work, the className form is shorter, declarative, and survives token renames. Reach for `useThemeColor` only when className isn't an option:
  - Props that take a literal color string (Lucide icons' `color`, `<RefreshControl tintColor>`, gradient stops, `shadowColor`).
  - Computed colors with opacity, e.g. `` `${activeIndicator}12` `` for a semi-transparent overlay (the class `bg-primary/10` covers many cases, so use it when it does).
  - Style-callback APIs that don't accept className (`Pressable`'s `style={({ pressed }) => …}`).
  - Animated styles via reanimated where the value must be a JS string.

### Choices

For a field of a form, use an input of `ui/form`. For a choice with a look of its own, use `@tinycld/core/client/ui/choice`. It has the role, the state for a screen reader, the focus ring and the keys on the web.

- `ChoiceGroup` is a group of radio buttons. Give `label`, `options` (`value`, `label`, `content` and more), `value` and `onChoose`. Tab stops one time in the group, on the chosen option.
- `arrowKeys` tells what an arrow key, Home and End do:
  - `choose`: the key moves the focus and chooses. Use it when a choice on the way does no harm, such as a theme or a field that is not saved yet.
  - `move`: the key only moves the focus, and Space or Enter chooses. Use it when each choice saves at once and has an effect on other persons, such as a role.
- `PressableChoice` is one checkbox or switch (`kind`). For the usual switch, use `Switch` of `@tinycld/core/client/ui/switch`.

### Dialogs and other overlays

- **Overlays** — every floating surface is one of `Dialog` (`@tinycld/core/client/ui/dialog`), `Popover` (`@tinycld/core/client/ui/popover`), `Menu` (`@tinycld/core/client/ui/menu`) or `Sheet` (`@tinycld/core/client/ui/sheet`), all on one internal engine (`packages/core/client/ui/overlay`, never imported by a package). `Menu` takes a `trigger` element and prop-based rows (`Menu.Item label icon onSelect`, `Menu.CheckboxItem`, `Menu.Sub`, `Menu.Section`, `Menu.Separator`, `Menu.Custom`); a `Popover` is the same anchored surface with arbitrary content; both become sheets on the mobile breakpoint. Full reference: `docs/overlays.md`.
- **Dialogs: use `Dialog` from `@tinycld/core/client/ui/dialog`** (there are no raw modal parts to reach for). It gives every dialog the same title row (with a close button), a `Dialog.Body` that scrolls once the dialog reaches 90% of the viewport, and a `Dialog.Footer` whose buttons stay put (`Dialog.CancelButton`, `Dialog.ActionButton`). Anything that must not scroll — a segmented control, a search field — goes between the two as an ordinary child. `ConfirmDialog` and `PromptDialog` are built on it. Do not hand-roll a header, a `ScrollView` with a fixed `maxHeight`, or a button row inside `ModalContent` — that layout is exactly what kept getting cut off.
- Every surface animates in with a **predefined** Reanimated animation on purpose: a custom keyframe (`ZoomIn.withInitialValues(...)`) makes Reanimated pin the element's width and height on web after the animation, so a dialog can never grow with its content again.

### Pictures and addresses

- Show a picture with `Image` from `@tinycld/core/client/components/Image`: `url`, `cacheKey`, `fallback`, `fit` (`cover` or `contain`). It has no prop for a load or an error: give the `fallback` that shows when there is no `url` or when the picture does not load, for example the initials of a person.
- The device keeps a picture by its key. Without a `cacheKey`, the key is the address. For a file of our server it is the address with no query, so a new signature of a file loads nothing again. Give a `cacheKey` when the rest of the address changes too. One key is one content: when the picture changes, the key must change, so use the id of the file and not the id of the person. The key is only for the current server and user. On the web, the policy of the server refuses a picture of another origin.
- Read the address with `useUrl()` from `@tinycld/core/client/lib/use-url`. The lint refuses the hooks of One for this in a component.

### Messages

- A failed `useMutation` with no `onError` shows one message at the edge of the screen. Do not add a second one. For a message of your own, use `useToastStore` from `@tinycld/core/client/lib/stores/toast-store`.
- The user sees the text of a refusal of the server (`FerrobaseError`) and of a `UserError` from `@tinycld/core/client/lib/user-error`. The message of any other error goes to the log, and the user gets a general text. So throw a `UserError` when your own code has a text for the user.

### Import paths

The import text of a file of core names its side: `@tinycld/core/client/…`, `@tinycld/core/server/…` or `@tinycld/core/shared/…`. Where a new file goes, and what a feature may import: [The layout of core](docs/v1/core-layout.md).

`node scripts/prove-imports.mjs <file or directory>` proves a list of import texts (one on each line) with the type check and with the web, server, iOS and Android builds. Use `--testing` for texts that only Node loads, and `--web` for no iOS and no Android build. `pnpm run check` runs it with `--web` for the lists in `packages/core/exports/`, and the CI job `import-proof` runs all of them, in place of that step of `check`. See [Imports of core](docs/v1/workspace.md#imports-of-core).

### Buttons that write to the server

- **`ServerActionButton` from `@tinycld/core/client/ui/button`** — the button for an action that sends a change to the server: Save, Send, Create, Delete, Invite, Approve/Deny. Same props as `Button`. While a write cannot reach the server (offline, or the server unreachable — `useWritesAvailable`), it disables itself and sets its `accessibilityHint` to the reason; the connection notice at the top of the app says the same thing on screen. Use plain `Button` for anything that stays on the device: open a dialog, cancel, navigate, toggle local state, a read-only preview/dry-run.
  - `Dialog.ActionButton`, `PromptDialog`, and `ConfirmDialog` already swap to `ServerActionButton` internally via a `requiresServer` prop that **defaults to `true`**. Pass `requiresServer={false}` only when that dialog's primary action does not write to the server (e.g. a "Done" or "Open" confirm). Do not add a separate plain `Button` next to these for the same action.
  - `SetupContinueButton` (setup wizard) follows the same pattern: `requiresServer` defaults to `true`; a step whose Continue only navigates (no save) passes `requiresServer={false}`.
  - When introducing a new shared button-ish component that wraps a server write (like `SaveRow` in `panel-chrome.tsx`), build it on `ServerActionButton`, not `Button` — do not hand-roll the disabled/hint logic again.
  - **`ShortcutButton` from `@tinycld/core/client/ui/shortcut-button`** — for an action button that has a keyboard shortcut. It registers the shortcut (described by its label in the `?` overlay), shows the keys while ⌘/Ctrl is held, and names them in a tooltip. Pass `serverAction` for a server write. Do not register a button's shortcut separately with `useRegisterShortcut`. See `docs/keyboard-shortcuts.md`, "Shortcut buttons".
  - **`useServerActionState` from `@tinycld/core/client/lib/use-writes-available`** — for a server-write action whose visual can't be a plain `Button` (an icon-only row action, a list-row pill, a toggle row with a `Switch`). It merges your own `isDisabled`/`accessibilityHint` with `useWritesAvailable()` the same way `ServerActionButton` does internally, so drive your custom `Pressable`'s `disabled`/`accessibilityHint` (and opacity) from its result instead of re-deriving the outage logic at each call site. An instant-apply selector (a role radio, an access-level chip, an app-enable toggle) is a different pattern and is left plain, matching the existing role/access pickers.

### Toolbars

- **Toolbars: use `ResponsiveToolbar`** (`@tinycld/core/client/components/ResponsiveToolbar`) for any row of actions — a screen header's controls, a selection bar, a formatting strip. It measures its items with `onLayout` on web and native alike and folds whatever does not fit into a ⋮ "More actions" `Menu`, so a row never overflows or scrolls sideways. Items are data: `button` (icon + label + onPress), `menu` (rows in a `Menu`, optionally with the caller's own `trigger`), `separator`, `spacer` (a flexible gap; what follows sits at the right edge and folds first), and `custom` (any element). A `custom` item folds according to its `overflow`: `{ label, onPress }` becomes a menu row, `{ label, children }` a submenu of `Menu.*` rows, `'hide'` simply drops (status chrome), and omitting `overflow` pins the item to the row; a pinned title or breadcrumb that truncates declares `minWidth`, the floor it may shrink to before anything folds. `rightItems` are pinned at the right edge; `moreMenu` holds permanent `Menu.*` rows (a board's or card's own actions) so the More button is always there and overflowed items land above them; `moreTrigger` lets the row keep its own button style. A row that already has a "…" menu becomes the toolbar's `moreMenu`; a control whose popover holds a widget rather than rows (a filter panel) stays pinned, since a folded trigger has nothing to anchor to. Leave alone: menubars, navigation tabs, wrapping filter chips, content scrollers (attachments, sheet tabs), and single per-row kebab menus.

## Dependency scans

`pnpm audit --prod --audit-level high` checks the npm packages that we ship. The CI of `v1` runs it in the job `check-run` (the check `check` gives its result).

- The audit of this repo sees only the dependencies of the app and of core. The CI of a feature audits the libraries that the feature adds.
- A finding in a development dependency does not block: it is not in the app and not on the server.
- `.github/security-ignores.yml` is the record of each advisory that can wait. Each entry has `id` (the GHSA id), `reason` and `expires`. To extend one, open a PR with a new reason. No check of `v1` reads this file yet.

### Forked libraries

`@shopify/flash-list` and `react-native-drax` are forks below `github.com/nathanstitt/`, pinned to a commit in `package.json`.

- **No scanner sees a fork.** A pin to a commit has no published version, so `pnpm audit` does not report it as safe: it does not report it at all. When upstream corrects a security problem, nothing tells us.
- Thus a person compares each fork with upstream. `forkReviews` in `.github/security-ignores.yml` has the date of the last comparison and the number of days that it is good for. Each new fork needs an entry.
- Nothing on `v1` enforces the review window of a fork today (see "Open before the switch: security checks" in `docs/v1/README.md`).
- Never replace the pin with an npm version. This drops our fixes.
- The `main` branch of `nathanstitt/flash-list` is an upstream release, plus open upstream PRs that we need, plus our fixes. To change it, open a PR there. Its last commit builds `dist/` again, because a pin to a commit installs with no build. Merge it, then change the pin here to the merged commit, and `pnpm-lock.core.yaml` with it.

A correction that is only a few lines can be a patch in `patches/` in place of a fork.

## References

- Gluestack UI: https://v5.gluestack.io/llms.txt
- Uniwind: https://docs.uniwind.dev
- TanStack DB: https://tanstack.com/db/latest/docs/overview
