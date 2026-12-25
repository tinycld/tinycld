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

- **The layer host.** A view at the app root for a Dialog; a Sheet has its own
  above the tab bar of a phone. On native, a Popover and a Menu use an RN
  `Modal` (full-screen, status bar translucent, so `measureInWindow` and the
  layer share a coordinate space). On iOS it is in no host. On Android it is in the
  root host, only so that it goes after its blur. Layers stack in
  mount order, so a menu inside a dialog inside a dialog needs no z-index.
  A sheet that opens while a layer above the tab bar is open (a centered Dialog,
  a Drawer, on web also a Popover) goes to the root host, so the last surface to
  open is on top, also when it is not declared in the other one. It keeps that
  host until its next open, also while `keepsDraft` hides it. Limits:
  - On native, a Sheet or a Dialog that opens from a Popover or a Menu with
    `presentation="popover"` is below it. Close the Popover first.
  - A sheet that opens in the same render as the centered Dialog around it is
    below it. Open the outer one first.
  - A sheet that `keepsDraft` hides stays below a centered Dialog that opens in
    that time and is still open on the way back. Escape asks the sheet first.
- **The notices.** The messages (toasts) and the notice of the connection have a
  host above all the layers. The user can read and press them above each one, and
  a press on them closes no layer. A package shows a message with the toast store
  and never draws in this host. Limit: on native, a Popover or a Menu that is not
  a sheet covers them, because its `Modal` is a window of its own.
- **The screen reader.** While a Dialog, a Sheet or a Drawer is open on native, a
  screen reader reaches only the front one, and the messages and notices of the
  app. A package adds nothing for this. In the frame of the app, each bar beside
  the page is in a `FrameBar` (`WorkspaceLayout.tsx`), so a bar that comes when a
  phone turns below an open sheet is out of reach too, also on web. A panel that
  a package draws over its page by hand does not hide the page: use a surface of
  the kit.
- **Contexts on native.** A Dialog, a Sheet and a phone Popover, and on Android
  each Popover and Menu, render in a host at the app root, so the declaring
  screen's React contexts do not reach them there. A package whose layer content
  reads its own context registers it once with `carryIntoOverlays(MyContext)`
  from `@tinycld/core/client/ui/overlay/carried-contexts`;
  the portal reads the value where the layer is declared and provides it again
  inside. A provider that sets more contexts from the same value gives its own
  component as the second argument. Web portals keep every context and need nothing. An overlay `Drawer`
  (gluestack's own portal) carries the same registered contexts, on every
  platform.
- **A change of the user or the server.** The page and its layers go. A new sheet
  host does not draw the layers of the tree before it. A layer in the root host can
  render one time more with the data of the old user. So a query in a layer takes
  the user id from `useFerrobase()`, which is of the same user as the data, and not
  from `useAuth()`: with the new id, it would read on the closed connection.
- **Errors.** An error in the content of a surface goes to the error boundary
  around the place where the surface is declared, on every platform. A native host,
  and the portal of a `Drawer` also on web, is above all boundaries, so the kit
  catches the error there and throws it again in the surface
  (`overlay/error-relay.tsx`). A package adds nothing for this.
- **Dismissal.** Outside `pointerdown` in the capture phase, scoped to the
  surface's own subtree so a submenu or a nested popover reads as inside;
  Escape as a capture-phase key listener (react-native-web's TextInput
  swallows Escape on the way up, so a bubble-phase listener never sees it
  from inside a field); the Android back button; the backdrop on native. A
  surface opts into or out of each. One press dismisses one layer, the
  topmost.
- **Navigation.** An open Dialog, Sheet, Drawer, Popover or Menu asks its owner
  to close (`onClose`, `onOpenChange(false)`) when the path of the address
  changes. On native a page stays mounted below the next one, so its dialog
  would stay on the screen of the new page.
  - The owner can refuse, as a form does while it saves. The surface then hides,
    and does not show again when the user comes back. It asks again after the
    owner renders, so it closes when the save ends. There is a pause between two
    questions. It grows from 100 ms to 1.6 s, so after a long save that shows its
    progress the surface closes not later than 1.6 s after the end. An open of the
    same surface in this time is lost. An error of the save that comes in this
    time shows as a message, not in the hidden form.
  - A refusal must change nothing. `if (isPending) return` is correct. When the
    question itself renders the owner and the surface stays open, the questions
    do not end: one each 1.6 s. After 20 questions (about 25 s) the surface logs
    one warning (`core.overlay.navigate`). A save with progress that is as long
    gives the same warning, and is no defect.
  - `onClose` must be safe to call again before `isOpen` is false: an owner that
    closes later (after an animation or a request) gets more than one call.
  - A landing page that sends the user on with `useLandingRedirect` is a step of
    the app, not of the user. A surface that is open then, such as the user menu,
    stays open, and closes at the next change of the path. A surface of the
    landing page itself goes away with its page.
  - A surface opened from the content of a hidden one stays hidden with it.
  - A surface that a page opens while another page has the focus (the late
    answer of a save opens the next drawer) does not show. Its owner is asked to
    close at once, so it does not open when the user comes back. A surface
    outside of all pages, as in the root layout, opens always.
  - The page must have the focus when it opens the surface. `router.back()` and
    `setIsOpen(true)` for the page before, in one event handler, do not show it:
    the focus comes in a later render. The page opens it itself when it has the
    focus (`useFocusEffect`), for example from a parameter of its path.
  - The same is true for a page that mounts below another one with `isOpen` true:
    its surface does not show, also not later. A surface whose open state is in
    the path of the page passes `closesOnNavigate={false}`.
  - `PromptDialog` shows an `errorMessage` that comes after the user left as a
    message.
  - A Popover or a Menu does not keep its content while it is hidden. Put a form
    that saves in a Dialog. When the form is declared above a Popover, a late
    error of the save shows nowhere: the fields are gone, and a form with no
    fields on the screen can also be one that the user still sees.
  - When the path itself closes the surface (its `isOpen` is read from the
    path), `onClose` does not run.
  - `keepsDraft` of a Dialog is for a form with changes that are not saved. On
    another page the dialog hides and does not ask its owner to close. It shows
    again with its content on the way back. The page keeps the draft and its
    `useLeaveGuard`, not the content of the dialog: on native the content has no
    route, and the guard throws there. `RuleBuilder.tsx` is the example. When
    `keepsDraft` becomes false on the other page, the owner is asked to close.
  - `closesOnNavigate={false}` is for a surface that its route owns: it goes with
    its route, and its `onClose` may navigate. It is also for one that must stay
    until the user answers it, on any page. In a hidden surface it hides too,
    and `onClose` does not run.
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
  opens a third layer, that is the element that opened the dialog. When a press on
  the backdrop opens a question, "Keep editing" gives the focus to the surface
  below the question, and not to the field that had it.
  When the page changes while a surface is open, the surface closes and the new
  page gets the focus, not the opener (`page-focus.ts`). An opener in the page that
  is still there gets it, but not when a row of the surface opened a page with
  another main heading. An input or an editor of the page that opened the surface
  always gets it. While the files of the new page load, the opener waits: it gets
  the focus only when that page does not come. `onRestoreFocus` of the owner comes
  first, and the page takes the focus only when that puts it outside the page. So a
  surface needs no code for a row that opens a page.
  When the opener is deleted, hidden, inert or disabled at the close, the start of
  the page gets the focus: the main heading, or else the main region. A page with
  neither (a public page with no frame) leaves it on `body`, and so does a surface
  that opened while nothing had the focus. New content (`ContentHeading`) comes
  before the start. Above another open surface, that surface gets the focus, on
  the element that takes it when the surface opens.
  Limit: the engine looks at the opener only at the close. When the opener goes
  away later, for example after a slow delete, the focus falls to `body`. An opener
  that is disabled at the close and on again after it, as a button during a save,
  does not get the focus back: the start of the page keeps it. So close the surface
  after the change, or give it an `onRestoreFocus`.
- **Focus on native.** A surface that opens takes the focus from the field that
  has it, so that no key goes to a hidden field. The keyboard closes, or it stays
  for a field with `autoFocus` in the surface. When the surface closes, the
  keyboard stays closed: the field of the page does not get the focus back. Two
  surfaces leave the focus in the field while the user types: a tooltip
  (`pointerTransparent`), and the list of names of an editor, which is not in the
  kit.
  Limit: this is for a text input of React Native. An editor is a web view, and
  the kit takes no focus from it: its keyboard can stay open below a surface with
  no field, and the keys can go to the hidden text. A blur in the page of the
  editor is not a way out, because it can cut the page off from the keyboard of
  Android. The device steps are in `docs/v1/native-trial.md`.
  A surface that starts to close takes the focus from a text input in it, so that
  the keyboard closes. An input of the page below, or of a surface above, keeps
  the focus. A drawer does this when it accepts a swipe, before it slides away. An
  inline Drawer does none of this. The iOS simulator (iOS 26.5) and the Android
  emulator (API 37) show that the keyboard closes with the surface. The state of
  each case is in `docs/v1/native-trial.md`.
- **A hardware keyboard on Android.** After a blur, Android still gives the keys to
  the last input. And when the view with the focus goes away, or no view has it at
  the first key, Android gives the focus to the first view that takes it, which can
  be a button: Space or Enter would press it. So each surface but a Popover, which
  is a window of its own, has a hidden input that holds the focus when no field of
  the surface takes it. And the app starts with a hidden view that takes the focus
  and does nothing (`overlay/focus-holder.tsx`). The results on a device are in
  `docs/v1/native-trial.md`. Before API 30 there is no hidden input, because a
  `ScrollView` there would use the first press only to take the focus from it. The
  hidden input is a choice: a `View` with `hasTVPreferredFocus` could hold the focus
  too. The focus does not go back to the button that opened the surface. Known
  limits, both accepted:
  - While a surface is open and no field is in use, a key can open the soft keyboard
    with no field. In `v1`, before the kit, the key went to the page below, and text
    was saved in a hidden field.
  - After a surface closed with a touch, a key can open the soft keyboard with no
    field. The hidden input helps only while a surface is open, so `v1` before the
    kit did the same.

  With a USB keyboard that `uinput` simulated, only the small button of Gboard
  showed. No real USB keyboard ran.
- **A field that opens from a menu on Android.** A Menu and a Popover are a window
  of their own. A field with `autoFocus` in a Dialog that opens from one asks for
  the keyboard while that window still has the focus, and Android ignores it. So
  the kit asks again when the window of the app has the focus
  (`overlay/keyboard-after-window.ts`). The event of the window can come before the
  one of the field, so the kit then waits for the next field that takes the focus.
  A touch or a new loss of the window ends the wait. A package adds nothing for
  this. A hidden input that opens the keyboard for another view is no field of the
  user: its owner calls `markAsNoUserField` (`overlay/user-field.ts`). A menu takes
  the focus from the field of the page when it opens. So a row that gives it back
  (**Custom…** of a schedule, `TriggerCard.tsx`) opens the keyboard too. The
  results on a device are in `docs/v1/native-trial.md`. Known limits:
  - When the field with the focus goes away, Android can choose another field by
    itself. The kit cannot see the difference, so that field asks too.
  - A web editor does not ask: React Native knows only the focus of a `TextInput`.
    Its hidden input for the keyboard does not call `markAsNoUserField` yet, so the
    kit can take the focus from the editor when a menu closes.
  - A touch in the moment before the event of the field comes ends the wait. The
    keyboard then stays closed until a touch on the field.
- **The wrong order of the focus events on Android.** When a Dialog opens, its
  hidden input takes the focus first and its field with `autoFocus` second. In some
  openings JavaScript gets the events of the field before the ones of the hidden
  input. `TextInput.State` then says that no input has the focus, and the keyboard
  does not open after a menu. The logs of a device show this. After each such
  opening, a field of the page had the focus at the next start: probably the kit did
  not blur the field of the Dialog when it closed. The events of a new view wait
  until it is mounted, for each view on its own (read in the source of React Native).
  Why the field sometimes comes first is not known. So at the blur of a hidden
  input, the kit gives the state back to the field whose own blur did not come
  (`overlay/keyboard-after-window.ts`). Known limits:
  - When two fields of the user with `autoFocus` open at the same time, the state can
    stay wrong.
  - The kit also asks for the keyboard when it gives the state back. So a Dialog that
    closes at once after it opens can show the keyboard for a moment.
- **A removed layer on Android.** React Native sends a blur at the end of the JS
  task, and the removal of a view in the same task can come before it, also from a
  microtask or an effect. So the content of each layer that goes away stays until a
  later task (`afterBlur`). A Sheet that closes (also a Dialog on a phone) shows the
  children of its last open render until then, so an owner can give `null` when its
  record is gone. A component in the content that takes its field away by its own
  state or store has no such help. A form that opens another surface at its save
  must close (`isOpen`) and not get a new `key`. At a change of the user or the
  server, the content goes at once (`overlay/kept-content.ts`). Known limits: the
  main thread can stop for a full JS task between the two queues of React Native
  (`dispatchMountItems`), and the removal then goes first. A field with `autoFocus`
  that closes before its focus event comes gets no blur. The sidebar of a phone goes
  at once when its package goes away, or when a turn makes the screen wide, while it
  is open.
- **A small room.** On a phone on its side, the keyboard can leave about 120 of the
  height. The title row and the footer of a Dialog and a Sheet then get small, and
  below 160 the title row goes away. The backdrop is then the "Close" of a screen
  reader. A header of your own does not change by itself.
- **One "Close".** The backdrop of a Sheet with no title is a button "Close" for a
  screen reader. When the content has a close button of its own, pass `hasOwnClose`.
- **Animation.** Only predefined Reanimated animations. A custom keyframe
  makes Reanimated pin the element's width and height on web after it runs,
  which is why dialogs could not grow with their content. An animated style of
  your own has no dependency array (`CONTRIBUTING.md`, the plugin table).
  On web, Reanimated plays an `exiting` animation on a copy of the element, and
  only the end event of the browser takes the copy away. So each element of the
  kit with an `exiting` (the Drawer, and the backdrops of the Drawer and the
  Dialog) has the ref of `useExitLimit` (`overlay/exit-limit.ts`). It makes the
  copy `inert`, so a press during the exit goes to what is below. When the event
  does not come, it takes the copy away about 100 ms after the exit. On a slow
  machine it waits for an exit that still moves, up to five times its length.
  A Sheet has a timer of its own, and a Popover and a Menu have no exit.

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
  only widths; a dialog is never wider than 90% of the viewport. A `full` dialog
  is wider: 95%. On the mobile breakpoint it is the whole window when it has
  `presentation="dialog"`, or when it was open before the window became narrow;
  else it is a sheet, as each other dialog. It keeps its content clear of the
  notch and the system bars itself, so add no inset.
- `Dialog.Body` scrolls once the dialog reaches 90% of the viewport height.
  Header and footer never move. Anything that must not scroll — a segmented
  control, a search field — goes between them as an ordinary child.
- On native, a centered dialog stays between the status bar and the soft
  keyboard: it rises, and its body scrolls. A `full` dialog does not rise: it ends
  above the keyboard.
- `Dialog.Footer` is the button row. `Dialog.CancelButton` and
  `Dialog.ActionButton` (`isDestructive`, `isDisabled`, `testID`) are the
  buttons; other content is allowed (a left-aligned "Add people"). While a
  change cannot reach the server, an action button shows the reason before it.
  With two such actions, give `showsReason={false}` to the second one.
- `presentation`: `auto` (default), `dialog`, `sheet`. On the mobile
  breakpoint `auto` renders the same title, body and footer as a bottom sheet
  with a drag handle. Pin `dialog` only for something that must stay centered
  on a phone (a confirm). The width at the opening decides: an open dialog keeps
  its form until it closes, also when the device turns or the window changes its
  size. Another form would mount the content again: its state and the typed text
  would go, the focus would go, and the keyboard would close. So the content must
  fit in both forms at both sizes: put it in `Dialog.Body`, or measure the room.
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
  only when the focus is then on the body, on nothing, on a backdrop, or still
  inside the closing dialog (a Sheet sliding out), and also when the opener is gone.
  When one answer closes a question and the layer below it, the `onRestoreFocus`
  of the lower layer runs, one time; without one, the opener of the lower layer
  gets the focus. This is also true when the lower layer closes first and its
  content goes later, with the question in it. When both have one, do not rely on which of the two runs: let
  both go to the same place.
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
  overrides that; there is normally no reason to pass it. As with a Dialog, the
  width at the opening decides, until the close.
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
  surface is a row. From a search field, ArrowDown goes to the first row, and
  ArrowUp goes back from there. While an input method is open, the arrows are
  for its words.
- The name of the menu for a screen reader is `label`, or else `title`, or else
  the name that the props of the trigger give: its `accessibilityLabel`, `label`
  or text. Pass a `label` or a `title` when none of these is there: a menu with
  an `anchor`, or a trigger that writes its text itself.
- Controlled use and `anchor` work as on Popover. `ContextMenu` wraps a Menu
  in the right-click (web) and long-press (native) gestures; the menubar and
  the menus of a grid are controlled Menus in the single-open registry.
- On the mobile breakpoint a Menu renders its items as a sheet hanging from
  the edge nearest its trigger, derived from the measured anchor exactly as a
  Popover's is. The keys are the same there. With a finger, a row of the sheet is
  44 px high. Pin `presentation="popover"` for a menu of two or three items
  beside its trigger, where a sheet would be heavier than the choice.

## Sheet

`Sheet` is the edge surface the other three render on a phone: it rests on the
bottom edge by default, or hangs from the top with `side="top"` (which Popover
and Menu derive from where the trigger sits). The corners, the border, the drag pill and the dismiss gesture all
face away from that edge. Packages use it directly only for something that is
a sheet on every breakpoint (the mobile More menu, the file picker), or for a
list that is a `Drawer` in a wide window (the notifications). `Sheet.Body` stretches its content to the sheet's full width,
so a body authored around a popover's narrow box fills it rather than hugging
the left edge. It replaces `BottomDrawer`, keeps its gesture and its "rests
on the tab bar" behavior, and adds the title/body/footer structure so a Dialog
rendered as a sheet looks like a sheet, not a dialog squashed to the bottom
edge. An open sheet stays in the host where it opened: the host above the tab bar
of a phone stays until its last sheet closes, also when the width changes.

## Drawer (the right-edge panel)

`Drawer` (`core/client/ui/drawer`) predates this engine and is not built on it — it is
gluestack's modal creator with an `anchor` prop. It is listed here because it is
the one edge a `Sheet` cannot cover: `Sheet` is `top | bottom` only, and every
`Drawer` in the ecosystem is `anchor="right"` (help, comments, members, the
detail panel of a file). If you need a right-edge panel, use `Drawer` — do not
hand-roll a third one.

On native it can be swiped toward its own edge to dismiss, via
`useSwipeToDismiss` (`core/client/ui/swipe-dismiss`), which a panel of a feature can
use too. When the owner refuses the close, the panel comes back. So close in
`onClose` itself: when the owner closes later, for example after a request, the
panel comes back and then closes. The hook is anchor-aware, so a drawer on any
edge gets the gesture from the anchor it already declares. Its thresholds and
spring match `Sheet`'s so every edge surface settles identically. The gesture's `onEnd` is a worklet: it
runs on the UI thread, and there it can call only other worklets.
`shouldDismissSwipe` (`should-dismiss.ts`) has the `'worklet'` mark for this
reason, so all the gestures and the unit test use the same threshold.

On web, do not render `DrawerContent` again in the 200 ms of its enter animation.
Reanimated then keeps the place of that moment, and a close in this time slides
out from there, which can be off the screen. A render of a component in its
content does no harm.

A Drawer closes when the path changes, as the other surfaces do (see
"Navigation" above). A drawer that its route owns, for example the detail panel
of a record in the address, passes `closesOnNavigate={false}`. It goes with its
route, and its `onClose` navigates: a close on the change of the path would
navigate a second time.

A `Drawer` draws below each centered Dialog, and below a Sheet that is in the root
host (one that opened above such a dialog or above a drawer). These also make it
inert. The help drawer can open from a dialog, so `HelpDrawer` has a portal of its
own in the root host. Another drawer that opens from one of them needs the same.
On Android each `Drawer` is in the root host, for the rule "A removed layer on
Android": there, the last layer to open is on top.

Migrating `Drawer` onto the overlay engine is still open; until then it keeps
its own Escape handling and its own hard unmount on close.

## Testing

- `packages/core/client/ui/popover/place-popover.test.ts` pins the placement
  function: flip, clamp, cap, alignment, submenu offset.
- `packages/core/client/ui/overlay/overlay-dismiss.test.ts` pins the dismissal
  predicate: inside the surface, inside a nested surface, on the trigger,
  outside.
- `packages/core/client/ui/overlay/layer-order.test.ts` pins that the last surface to
  open is on top and closes first, for each pair on a phone.
- `packages/core/client/ui/overlay/front-layer.test.ts` pins what a screen reader
  reaches on native, in the frame of the app.
- `packages/core/client/ui/overlay/blur-on-close.test.ts` pins which input loses the
  focus on native when a surface closes.
- `packages/core/client/ui/overlay/change-of-user.test.ts` pins that no layer
  mounts again after a change of the user or the server, on web and on native.
- `packages/core/client/ui/overlay/blur-on-open.test.ts` pins which input loses the
  focus on native when a surface opens.
- `packages/core/client/ui/overlay/notices.test.ts` pins that the messages and the
  notice of the connection are above each layer, and that a press on them closes
  none.
- `packages/core/client/ui/dialog/dialog-navigation.test.ts` pins what each
  surface does when the path changes, on web and on native.
- Every package's e2e suite is the acceptance test; the migration plan
  (`docs/plans/overlay-engine.md`) lists the specs that pin each surface.
