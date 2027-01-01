# Keyboard shortcuts

`@tinycld/core/client/lib/shortcuts` runs the keyboard shortcuts on the web and on iOS with a hardware keyboard. On Android it renders its children and reads no key: a view that captures keys at the app root takes the focus from each text field, and the soft keyboard then does not open.

## Register a shortcut

```tsx
import { type Shortcut, useRegisterShortcut, useShortcutScope } from '@tinycld/core/client/lib/shortcuts'

export function MyList({ refresh }: { refresh: () => void }) {
    const owner = useShortcutScope('list')
    const shortcut = useMemo<Shortcut>(
        () => ({
            id: 'notes.list.refresh',
            keys: 'r',
            scope: 'list',
            group: 'Notes',
            description: 'Refresh the list',
            run: refresh,
        }),
        [refresh]
    )
    useRegisterShortcut(shortcut, owner)
}
```

Keep the object stable with `useMemo` or at module level. `useRegisterShortcuts` takes an array. Call `useShortcutScope` and the registration in the same component: the effect of a child runs before the effect of its parent, so a registration in a child without the owner gets the wrong scope.

| Field | Meaning |
|---|---|
| `id` | A stable name that starts with the package. The same id replaces the earlier entry |
| `keys` | The syntax of tinykeys: `j`, `Shift+F`, `$mod+Enter`, `t i`. `$mod` is ⌘ on Apple platforms and Ctrl on others |
| `scope` | `global` (always active), or `list`, `thread`, `compose`, `modal` (active only at the top of the scope stack) |
| `description`, `group` | The text in the help list. Two shortcuts for one action need different text: add `(alt)` to the second |
| `allowInInputs` | Default `false`. `true` also runs it while a text field has the focus |
| `when` | A guard. The shortcut runs only when it returns true |
| `isUnlisted` | Default `false`. `true` hides it from the help list. Use it for a guard that only holds a key |

A sequence such as `t i` is two presses with less than one second between them. On the web, a key that no shortcut uses ends the sequence, so typed text does not run one.

## Shortcut buttons

An action button that has a shortcut is a `ShortcutButton`. Do not register its shortcut separately.

```tsx
import { ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'

function ComposeFooter({ send }: { send: () => void }) {
    const scopeOwner = useShortcutScope('compose')
    return (
        <ShortcutButton
            label="Send"
            shortcut={{ keys: '$mod+Enter', scope: 'compose', allowInInputs: true }}
            scopeOwner={scopeOwner}
            onPress={send}
            serverAction
        />
    )
}
```

- The keys press the button. They do nothing while the button is disabled or, with `serverAction`, while a write cannot reach the server.
- The label is the description in the help list.
- A held key presses the button one time. The first press can open a dialog, and a repeat must not answer it. The app still takes the key, so the browser does not. A shortcut that is not of a button, such as undo or an arrow, repeats.
- Outside a dialog, a button that is not `global` needs `scopeOwner`, or a `ScopeProvider` above it. Without the owner it never fires. A `Dialog` and a `Sheet` give the owner to their content.
- On the web, the button shows its keys while ⌘ or Ctrl is held alone for 400 ms, with no change of size. A tooltip shows the label and the keys, and the button has `aria-keyshortcuts`.
- On native there is no hint, because React Native does not report a modifier that is held alone. `accessibilityHint` names the shortcut.
- In a dialog, pass the shortcut to `Dialog.ActionButton`: `shortcut={DIALOG_SUBMIT_SHORTCUT}` from `@tinycld/core/client/ui/dialog`. `ConfirmDialog` and `PromptDialog` do this already.

## The keys of a package

`t` then a letter opens a package. The package gives the letter in the slot `core.packageKey`: see "The key of a package" in `CONVERSION.md`. Core registers these keys for the signed-in user, as `global` shortcuts of the group "Navigation". So `t` is not the first key of a shortcut of a package.

The keys do nothing while a dialog or a sheet is open, and also while a drawer or, on the web, a menu or a popover is open (`isPageCovered` of `ui/overlay/front-layer.tsx`): a change of page closes it, and an unsaved draft is lost. The other `global` shortcuts do not change.

## Layers

- A dialog and a sheet push the `modal` scope, so the shortcuts of the screen below do not run. A menu and a popover push no scope.
- Escape closes the top layer from `ui/overlay/layer-stack.ts`. The shortcuts provider leaves Escape to it while a layer is open.
- While a layer closes, its buttons do not act on their keys.

## How a key is read on the web

`provider.web.tsx` listens on `window` two times, in the capture phase and in the bubble phase. `dispatch.ts` decides which phase offers a key to a shortcut, so no shortcut gets a key two times.

- **Capture:** a key in a text field, and a key with Ctrl, ⌘ or Alt. react-native-web stops these keys in a `TextInput` or on a focused `Pressable`, so a bubble listener does not see them.
- **Bubble:** each other key. The focused element answers first: Enter presses a focused button.
- **A menu, popover or search palette is open:** each key goes to the bubble phase, so that the layer keeps its keys.
- **A `global` shortcut and a key in a text field:** the bubble phase. A screen that the user left can still have a `global` shortcut, and capture would let it take keys from each field.

On a Mac, Option changes the character of a key (⌥M types µ). So on the web a shortcut with `Alt` and a letter or a digit also matches the physical key, and runs one time for each press.

## The help list

`ShortcutHelp` shows the shortcuts that can fire now, not all that are registered. `help-list.ts` makes the list when the overlay opens. It leaves out a `global` shortcut when an active scoped one has the same keys, and it lists a single shortcut also when its `when()` returns false.

## Tests

The unit tests are beside the code, in `packages/core/client/lib/shortcuts/`. They cover the matcher, the phases, the scopes and the help list. An e2e spec of a feature covers its own keys.
