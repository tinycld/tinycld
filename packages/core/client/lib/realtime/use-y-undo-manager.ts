import { topScope } from '@tinycld/core/client/lib/shortcuts/scopes'
import type { Shortcut } from '@tinycld/core/client/lib/shortcuts/types'
import { useRegisterShortcuts } from '@tinycld/core/client/lib/shortcuts/use-register'
import { isListLayerOnTop } from '@tinycld/core/client/ui/overlay/layer-stack'
import { useFocusEffect } from 'one'
import {
    useCallback,
    useEffect,
    useEffectEvent,
    useId,
    useMemo,
    useRef,
    useSyncExternalStore,
} from 'react'
import { Platform } from 'react-native'
import * as Y from 'yjs'

// A change of the user of this client. A writer gives it to `doc.transact`, so that undo takes back only those changes.
export const LOCAL_ORIGIN: unique symbol = Symbol('realtime:local')

// From the constructor of yjs, because its types are invariant: an own list of types refuses a `Y.Map<unknown>[]`
type UndoScope = Extract<ConstructorParameters<typeof Y.UndoManager>[0], unknown[]>

export interface UseYUndoManagerOptions {
    // The Y types that undo works on: most callers give the top-level maps that hold their data. The hook reads it only
    // when `doc` changes, so a new function on each render keeps the undo stack. For this reason it must depend only on
    // `doc`, and must not be empty for a doc: the hook does not see a later change.
    scope: () => UndoScope

    // Whether the user can change the document now: `canEdit` of the room. Without it an undo would make a change that the
    // server does not take, so the keys, `undo` and `redo` do nothing.
    canEdit: boolean

    // captureTimeout groups successive edits made within this many
    // milliseconds into one undo step. Default 500 — typing a cell
    // value isn't separate undo steps per keystroke.
    captureTimeoutMs?: number
}

export interface UndoManagerState {
    canUndo: boolean
    canRedo: boolean
    undo: () => void
    redo: () => void
}

// Whether undo/redo may fire while a text field has focus. Not on web: a web
// field keeps its own undo. On Android, Ctrl+Z in a field undoes the document.
// On iOS the keys do not come here at all: `react-native-external-keyboard`
// 2.0.2 reports Control and not Command, so ⌘Z never matches `$mod+z`.
const UNDO_IN_INPUTS = Platform.OS !== 'web'

// Frozen empty snapshot for SSR / no-doc cases. Module-level so
// useSyncExternalStore's getServerSnapshot returns a stable reference.
const EMPTY_SNAPSHOT: { canUndo: boolean; canRedo: boolean } = Object.freeze({
    canUndo: false,
    canRedo: false,
})

// computeNextSnapshot returns either the existing cached snapshot (when
// the booleans haven't changed) or a fresh object with the new values.
// Pulled out so the snapshot-identity contract — same object reference
// when nothing changed — is testable in isolation.
//
// useSyncExternalStore reads the snapshot every render; if the getter
// allocates a new object each time, React thinks state changed every
// render and loops forever. Caching by field equality is the documented
// fix.
export function computeNextSnapshot(
    cached: { canUndo: boolean; canRedo: boolean },
    canUndo: boolean,
    canRedo: boolean
): { canUndo: boolean; canRedo: boolean } {
    if (cached.canUndo === canUndo && cached.canRedo === canRedo) return cached
    return { canUndo, canRedo }
}

// useYUndoManager wires Cmd-Z / Cmd-Shift-Z / Cmd-Y to a Y.UndoManager
// scoped over the supplied Y types AND surfaces { canUndo, canRedo,
// undo, redo } so callers can render toolbar buttons backed by the
// same manager instance the keyboard shortcuts drive. The UndoManager
// only captures LOCAL_ORIGIN updates: the updates of the room have
// another origin, so undoing my edits never reverts a peer's edits, and
// the first sync doesn't show up as a single giant undo step.
//
// Consumers must wrap their own writes in `doc.transact(fn,
// LOCAL_ORIGIN)` for the captures to work.
//
// Shortcuts register through the shared shortcut registry (powered by
// tinykeys via ShortcutsProvider) with `scope: 'global'`, so no caller
// has to wrap its screen in a useShortcutScope. For text fields and for iOS
// see UNDO_IN_INPUTS. Buttons of the caller are the way on a device with no
// keys.
//
// A screen below another one stays mounted, so each hook has its own ids,
// and its keys fire only while its screen has the focus and it has a
// manager. They also do nothing while a dialog, a sheet, a menu or a popover is
// above the document: the change would be behind it. A `Drawer` beside the
// document does not stop them. With two documents on one focused screen, the one that
// registered first gets the keys. The focus comes from `useFocusEffect`,
// which does nothing with no navigation above it: there the keys do not
// fire, the same limit as `useShortcutScope`.
export function useYUndoManager(
    doc: Y.Doc | null,
    options: UseYUndoManagerOptions
): UndoManagerState {
    const { scope, canEdit, captureTimeoutMs = 500 } = options
    // Read by the callbacks, which keep their identity
    const canEditRef = useRef(canEdit)
    canEditRef.current = canEdit

    // Holds the live manager so the snapshot getter, subscribe
    // function, and stable undo/redo callbacks can all read from one
    // place without recreating themselves on every render.
    const managerRef = useRef<Y.UndoManager | null>(null)
    // Cached snapshot — see computeNextSnapshot above. Initialized to
    // EMPTY_SNAPSHOT so the very first render returns a stable
    // reference even before the manager is constructed.
    const snapshotRef = useRef<{ canUndo: boolean; canRedo: boolean }>(EMPTY_SNAPSHOT)
    // Subscribers passed in by useSyncExternalStore. Held in a ref so
    // the manager-construction effect can notify them when a doc swap
    // tears down the old manager and builds a new one (and React
    // needs to re-read the snapshot against the new manager).
    const subscribersRef = useRef<Set<() => void>>(new Set())

    // Not dependencies of the effect: a new value must not build the manager again and lose its stack
    const readScope = useEffectEvent(scope)
    const readCaptureTimeout = useEffectEvent(() => captureTimeoutMs)

    useEffect(() => {
        if (doc == null) return

        const targets = readScope()
        if (targets.length === 0) return

        const manager = new Y.UndoManager(targets, {
            captureTimeout: readCaptureTimeout(),
            // Allowlist: only LOCAL_ORIGIN updates produce undo
            // entries. Any other origin is excluded by virtue of not
            // being in the set.
            trackedOrigins: new Set<unknown>([LOCAL_ORIGIN]),
        })
        managerRef.current = manager

        const notify = () => {
            for (const cb of subscribersRef.current) cb()
        }

        manager.on('stack-item-added', notify)
        manager.on('stack-item-popped', notify)
        manager.on('stack-cleared', notify)
        manager.on('stack-item-updated', notify)

        // The manager just changed identity — fire once so any active
        // subscriber re-reads the snapshot against the new instance
        // (canUndo/canRedo both reset to false on a fresh manager).
        notify()

        return () => {
            manager.off('stack-item-added', notify)
            manager.off('stack-item-popped', notify)
            manager.off('stack-cleared', notify)
            manager.off('stack-item-updated', notify)
            manager.destroy()
            managerRef.current = null
            // Notify so subscribers re-read and observe the now-null
            // manager (snapshot collapses back to {false,false}).
            for (const cb of subscribersRef.current) cb()
        }
    }, [doc])

    useEffect(() => {
        const manager = managerRef.current
        if (manager) manager.captureTimeout = captureTimeoutMs
    }, [captureTimeoutMs])

    const subscribe = useCallback((cb: () => void) => {
        subscribersRef.current.add(cb)
        return () => {
            subscribersRef.current.delete(cb)
        }
    }, [])

    const getSnapshot = useCallback(() => {
        const m = managerRef.current
        const canUndo = m?.canUndo() ?? false
        const canRedo = m?.canRedo() ?? false
        snapshotRef.current = computeNextSnapshot(snapshotRef.current, canUndo, canRedo)
        return snapshotRef.current
    }, [])

    const getServerSnapshot = useCallback(() => EMPTY_SNAPSHOT, [])

    const stacked = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
    const canUndo = canEdit && stacked.canUndo
    const canRedo = canEdit && stacked.canRedo

    // Stable callbacks: identity survives re-renders and manager
    // rebuilds because they read from the ref. A consumer wiring
    // these into a memoized Toolbar won't invalidate the memo on
    // every parent render.
    const undo = useCallback(() => {
        if (canEditRef.current) managerRef.current?.undo()
    }, [])
    const redo = useCallback(() => {
        if (canEditRef.current) managerRef.current?.redo()
    }, [])

    // Register Cmd-Z / Cmd-Shift-Z / Cmd-Y through the shared shortcut
    // registry (allowInInputs: see UNDO_IN_INPUTS); scope: 'global'
    // means no caller has to wrap the consuming screen in a
    // useShortcutScope. The shortcuts memo depends only on stable values,
    // so it re-registers exactly once per mount.
    const id = useId()
    const isFocusedRef = useRef(false)
    useFocusEffect(
        useCallback(() => {
            isFocusedRef.current = true
            return () => {
                isFocusedRef.current = false
            }
        }, [])
    )

    const shortcuts = useMemo<Shortcut[]>(() => {
        // Not `canUndo`: with an empty stack the key would go to another document
        const when = () =>
            isFocusedRef.current &&
            managerRef.current != null &&
            canEditRef.current &&
            topScope() !== 'modal' &&
            !isListLayerOnTop()
        const shared = {
            scope: 'global',
            group: 'Edit',
            allowInInputs: UNDO_IN_INPUTS,
            when,
        } as const
        return [
            {
                ...shared,
                id: `undo-manager.undo.${id}`,
                keys: '$mod+z',
                description: 'Undo',
                run: undo,
            },
            {
                ...shared,
                id: `undo-manager.redo-shift.${id}`,
                keys: '$mod+Shift+z',
                description: 'Redo',
                run: redo,
            },
            {
                ...shared,
                id: `undo-manager.redo-y.${id}`,
                keys: '$mod+y',
                description: 'Redo (Windows alt)',
                run: redo,
            },
        ]
    }, [id, undo, redo])
    useRegisterShortcuts(shortcuts)

    return { canUndo, canRedo, undo, redo }
}
