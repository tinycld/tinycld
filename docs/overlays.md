# Overlays: Dialog, Sheet, Popover, Menu

Everything that floats above the screen — a dialog, a bottom sheet, a dropdown
menu, a context menu, an anchored picker, the search palette — is one of three
surfaces on one engine. A package never touches the engine; it writes the
surface's content and the engine owns everything the content used to get wrong.

| Surface | Import | Use it for |
|---|---|---|
| `Dialog` | `@tinycld/core/client/ui/dialog` | Forms, confirms, prompts, managers, pickers with a footer, lightboxes |
| `Popover` | `@tinycld/core/client/ui/popover` | Anything anchored to a trigger or a point that is not a list of commands: a date grid, a color grid, a comment thread |
| `Menu` | `@tinycld/core/client/ui/menu` | A list of commands: dropdowns, context menus, pickers whose rows are choices |

There is no exported `Modal`, `ModalContent`, `Menu.Portal`, `Menu.Overlay` or
`Menu.Content`. If a layout cannot be expressed with the surfaces below, the
surface is missing a feature — add it to core, do not hand-roll around it.

## Why one engine

Every overlay bug the app has shipped came from the same place: a primitive
exported the *mechanism* (a backdrop, a content box, a portal) and left the
*policy* (layout, dismissal, placement, platform presentation) to each call
site. Thirty-nine dialogs each chose their own header, width, height cap and
footer, and got them wrong in thirty-nine ways. Sixty-one menus each wrote the
same portal boilerplate while the hard parts leaked out of the engine: the
ScrollView that clipped submenus, the overlay that stole their clicks, the
slot at the wrong origin, the keyboard-opened menu with no measured trigger,
the custom keyframe that froze dialog size on web.

The engine (`core/client/ui/overlay/`, not for a package) owns:

- **The layer host.** One RN `Modal` per layer on native (full-screen, status
  bar translucent, so `measureInWindow` and the layer share a coordinate
  space); one portal into the app root on web. Layers stack in mount order, so
  a menu inside a dialog inside a dialog needs no z-index.
- **Contexts on native.** A Dialog, a Sheet and a phone Popover render in a host
  at the app root, so the declaring screen's React contexts do not reach them
  there. A package whose layer content reads its own context registers it once
  with `carryIntoOverlays(MyContext)` from `@tinycld/core/client/ui/overlay/carried-contexts`;
  the portal reads the value where the layer is declared and provides it again
  inside. A provider that sets more contexts from the same value gives its own
  component as the second argument. Web portals keep every context and need nothing. An overlay `Drawer`
  (gluestack's own portal) carries the same registered contexts, on every
  platform.
- **Dismissal.** Outside `pointerdown` in the capture phase, scoped to the
  surface's own subtree so a submenu or a nested popover reads as inside;
  Escape as a capture-phase key listener (react-native-web's TextInput
  swallows Escape on the way up, so a bubble-phase listener never sees it
  from inside a field); the Android back button; the backdrop on native. A
  surface opts into or out of each. One press dismisses one layer, the
  topmost.
- **The keyboard.** A Dialog or Sheet pushes the `modal` shortcut scope, so
  the screen's own shortcuts (a list's j/k) are muted while it is up. A
  Popover or Menu does NOT: a picker open over a list still yields to `j`,
  which moves the focus ring and closes it. A menu's own keys (arrows,
  Home/End, typeahead) are handled on its surface and stop there.
- **Focus.** Trap inside a dialog, restore to the trigger on close, and the
  initial focus of a surface that has an input: give the input `autoFocus`, and
  no timer. On the web, Reanimated hides a surface until its enter animation
  starts, and the browser gives no focus to a hidden element, so the engine
  waits for that start. When a row of one layer closes it and opens another (the
  help search opens the help drawer), the second one gives the focus back to the
  element that opened the first. When a row of a menu in a dialog closes both and
  opens a third layer, that is the element that opened the dialog.
- **Animation.** Only predefined Reanimated animations. A custom keyframe
  makes Reanimated pin the element's width and height on web after it runs,
  which is why dialogs could not grow with their content. An animated style of
  your own has no dependency array (`CONTRIBUTING.md`, the plugin table).

## Dialog

```tsx
<Dialog isOpen={isOpen} onClose={close} title="Project settings" size="sm">
    <Dialog.Body>…fields…</Dialog.Body>
    <Dialog.Footer>
        <Dialog.CancelButton onPress={close} />
        <Dialog.ActionButton label="Save" onPress={save} isDisabled={!canSave} />
    </Dialog.Footer>
</Dialog>
```

- `title` is required; `description` is one sentence under it. Pass `header`
  to replace the whole title row with your own (the file preview's toolbar).
- `size`: `sm` 360 · `md` 420 · `lg` 480 · `xl` 640 · `full`. Widths are the
  only widths; a dialog is never wider than 90% of the viewport.
- `Dialog.Body` scrolls once the dialog reaches 90% of the viewport height.
  Header and footer never move. Anything that must not scroll — a segmented
  control, a search field — goes between them as an ordinary child.
- `Dialog.Footer` is the button row. `Dialog.CancelButton` and
  `Dialog.ActionButton` (`isDestructive`, `isDisabled`, `testID`) are the
  buttons; other content is allowed (a left-aligned "Add people").
- `presentation`: `auto` (default), `dialog`, `sheet`. On the mobile
  breakpoint `auto` renders the same title, body and footer as a bottom sheet
  with a drag handle. Pin `dialog` only for something that must stay centered
  on a phone (a confirm).
- `placement="top"` is for a search with a list below its field, with
  `presentation="dialog"`: the field keeps its place while the list changes, and
  the keyboard of a phone does not cover it. The dialog is at most 55% of the
  viewport height, and it has no enter animation, so the first key after a
  shortcut reaches the field. Give the field `autoFocus`.
- `hasCloseButton={false}` for a dialog that must be answered. Escape and the
  backdrop still dismiss.
- `onRestoreFocus` moves the focus on close in place of the default restore to
  the opener, for a dialog whose opener may be gone by then (an action that
  re-renders the screen). It is called one frame after the dialog closes or
  unmounts. On web it follows the same rules as the default restore: it runs
  only when the focus is then on the body, on nothing, or still inside the
  closing dialog (a Sheet sliding out), and also when the opener is gone.
  Native has no default restore, and there it always runs. A change of
  `initialFocusRef` while the dialog stays open does not call it. It also runs
  when the owner unmounts with the dialog still open (browser Back), when the
  next screen may already be up, so it must focus only refs of its own
  screen, never an element found by a query. An error it throws is logged
  (`core.overlay.focus`) and goes no further. The Sheet presentation takes
  the same prop.
- `ConfirmDialog` and `PromptDialog` are Dialogs; use them rather than
  building a third.

## Popover

```tsx
<Popover trigger={<DueChip due={due} />} placement="bottom-start" width={300}>
    <MiniCalendar selectedDate={due} onDateSelect={pick} />
</Popover>
```

- `MiniCalendar` has no natural width, so a Popover that holds it needs a
  `width`.

- `trigger` is cloned with `onPress` and a ref; it must be a Pressable-like
  element. Controlled use: `isOpen`, `onOpenChange`, and `anchor` — a trigger
  ref, or `{ x, y }` for a point (a context menu, a cell of a
  grid).
- `placement`: `top|bottom|left|right` × `start|center|end`. The engine flips
  to the side with more room and caps height to what that side has; the
  content scrolls internally.
- On the mobile breakpoint a Popover renders as a sheet unless
  `presentation="popover"` is pinned. The edge that sheet rests on is derived
  from the measured anchor — a trigger in the top half of the viewport gets a
  top sheet, one in the bottom half a bottom sheet — so a surface opens from
  the edge nearest the control that opened it. `sheetSide` (`top|bottom`)
  overrides that; there is normally no reason to pass it.
- `width` is **popover-only**. A sheet is as wide as the screen, and
  `Sheet.Body` stretches its content to fill it, so a body fills by default. A
  body that wants a fixed width in a popover and a fluid one in a sheet reads
  `usePopoverContext().isSheet` and drops its own width — the emoji grid is the
  worked example. Do not size sheet content with `width`.

Placement is a pure function, `placePopover()` in `core/client/ui/popover/place.ts`,
with unit tests. Do not put positioning arithmetic anywhere else.

## Menu

```tsx
<Menu trigger={<IconButton icon={MoreHorizontal} label="List actions" />} placement="bottom-end">
    <Menu.Item label="Rename list" icon={Pencil} onSelect={rename} />
    <Menu.Item label="Move left" icon={ArrowLeft} onSelect={moveLeft} isDisabled={!canMoveLeft} />
    <Menu.Sub label={`Status: ${categoryLabel(selected)}`}>
        <Menu.Item label="Backlog" leading={<CategoryGlyph category="backlog" />} isSelected onSelect={…} />
    </Menu.Sub>
    <Menu.Separator />
    <Menu.Item label="Delete list" icon={Trash2} isDestructive onSelect={confirmDelete} />
</Menu>
```

A Menu is a Popover with menu semantics: `role="menu"`, arrow keys and
typeahead, Home/End, Enter and Space, one submenu level, and items that close
the whole chain when chosen.

- `Menu.Item`: `label`, `icon` (Lucide) or `leading` (any node) or `colorDot`,
  `onSelect`, `href` (renders an anchor on web), `shortcut` (`⌘B`, shown
  right-aligned as written), `isSelected` (a check mark),
  `isDisabled`, `isDestructive`, `indent` (levels of leading space, for a
  hierarchy; `SelectInput` passes a `SelectOption`'s `indent`), `testID`.
  There is no children form: a row is
  a label, and a Sheet renders the same props as touch rows.
- `Menu.CheckboxItem`: `label`, `isChecked`, `onToggle`, `colorDot`. Does not
  close the menu.
- `Menu.Section` (`label`) groups items with a heading; `Menu.Separator`
  draws a rule.
- `Menu.Sub` (`label`, `icon`) opens on hover, click, Enter and ArrowRight,
  and closes on ArrowLeft and Escape. One level only.
- `Menu.Custom` holds a non-row child (a color grid, a search field) for the
  few menus that mix rows and widgets. Prefer a Popover when nothing in the
  surface is a row.
- Controlled use and `anchor` work as on Popover. `ContextMenu` wraps a Menu
  in the right-click (web) and long-press (native) gestures; the menubar and
  the menus of a grid are controlled Menus in the single-open registry.
- On the mobile breakpoint a Menu renders its items as a sheet hanging from
  the edge nearest its trigger, derived from the measured anchor exactly as a
  Popover's is. Pin `presentation="popover"` for a menu of two or three items
  beside its trigger, where a sheet would be heavier than the choice.

## Sheet

`Sheet` is the edge surface the other three render on a phone: it rests on the
bottom edge by default, or hangs from the top with `side="top"` (which Popover
and Menu derive from where the trigger sits). The corners, the border, the drag pill and the dismiss gesture all
face away from that edge. Packages use it directly only for something that is
a sheet on every breakpoint (the mobile More menu, the notification drawer,
the file picker). `Sheet.Body` stretches its content to the sheet's full width,
so a body authored around a popover's narrow box fills it rather than hugging
the left edge. It replaces `BottomDrawer`, keeps its gesture and its "rests
on the tab bar" behavior, and adds the title/body/footer structure so a Dialog
rendered as a sheet looks like a sheet, not a dialog squashed to the bottom
edge.

## Drawer (the right-edge panel)

`Drawer` (`core/client/ui/drawer`) predates this engine and is not built on it — it is
gluestack's modal creator with an `anchor` prop. It is listed here because it is
the one edge a `Sheet` cannot cover: `Sheet` is `top | bottom` only, and every
`Drawer` in the ecosystem is `anchor="right"` (help, comments, members, the
detail panel of a file). If you need a right-edge panel, use `Drawer` — do not
hand-roll a third one.

On native it can be swiped toward its own edge to dismiss, via
`useSwipeToDismiss` (`core/client/ui/swipe-dismiss`), which a panel of a feature can
use too. The hook is anchor-aware, so a drawer on any edge gets the gesture
from the anchor it already declares. Its thresholds and spring match `Sheet`'s
so every edge surface settles identically, and `should-dismiss.ts` holds the
threshold as a pure function because the gesture's `onEnd` is a UI-thread
worklet and cannot call one.

A `Drawer` draws below each Dialog, and an open Dialog makes it inert. The help
drawer can open from a dialog, so `HelpDrawer` has a portal of its own in the
root host. Another drawer that opens from a dialog needs the same.

Migrating `Drawer` onto the overlay engine is still open; until then it keeps
its own Escape handling and its own hard unmount on close.

## Testing

- `packages/core/client/ui/popover/place-popover.test.ts` pins the placement
  function: flip, clamp, cap, alignment, submenu offset.
- `packages/core/client/ui/overlay/overlay-dismiss.test.ts` pins the dismissal
  predicate: inside the surface, inside a nested surface, on the trigger,
  outside.
- No unit test renders a surface. Every package's e2e suite is the acceptance
  test; the migration plan
  (`docs/plans/overlay-engine.md`) lists the specs that pin each surface.
