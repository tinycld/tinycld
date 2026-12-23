import type { Shortcut } from '@tinycld/core/client/lib/shortcuts/types'
import { useRegisterShortcuts } from '@tinycld/core/client/lib/shortcuts/use-register'
import {
    useCallback,
    useEffect,
    useEffectEvent,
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
    // The Y types that undo works on: most callers give the top-level maps that hold their data. The hook calls it only
    // when it builds a manager, so a new function on each render keeps the undo stack.
    scope: () => UndoScope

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

// Whether undo/redo may fire while a text field has focus. Not on web: the
// keys are global and the screen that registers them stays registered after
// the user leaves it (`freezeOnBlur`), and web shortcuts read a key typed in a
// field before the field does. Taking ⌘Z there would undo the hidden document and
// cancel the field's own undo on every screen. So a web field keeps its own
// undo; iOS fires the document's undo also from a native field.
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
// has to wrap its screen in a useShortcutScope. They fire from a text
// field on iOS only; see UNDO_IN_INPUTS. The toolbar buttons are the
// in-app alternative where no hardware keyboard is attached.
export function useYUndoManager(
    doc: Y.Doc | null,
    options: UseYUndoManagerOptions
): UndoManagerState {
    const { scope, captureTimeoutMs = 500 } = options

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

    // Not a dependency of the effect: a new function must not build the manager again and lose its stack
    const readScope = useEffectEvent(scope)

    useEffect(() => {
        if (doc == null) return

        const targets = readScope()
        if (targets.length === 0) return

        const manager = new Y.UndoManager(targets, {
            captureTimeout: captureTimeoutMs,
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
    }, [doc, captureTimeoutMs])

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

    const { canUndo, canRedo } = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

    // Stable callbacks: identity survives re-renders and manager
    // rebuilds because they read from the ref. A consumer wiring
    // these into a memoized Toolbar won't invalidate the memo on
    // every parent render.
    const undo = useCallback(() => {
        managerRef.current?.undo()
    }, [])
    const redo = useCallback(() => {
        managerRef.current?.redo()
    }, [])

    // Register Cmd-Z / Cmd-Shift-Z / Cmd-Y through the shared shortcut
    // registry (allowInInputs: see UNDO_IN_INPUTS); scope: 'global'
    // means no caller has to wrap the consuming screen in a
    // useShortcutScope. The shortcuts memo depends only on the stable
    // undo/redo callbacks so it re-registers exactly once per mount.
    const shortcuts = useMemo<Shortcut[]>(
        () => [
            {
                id: 'undo-manager.undo',
                keys: '$mod+z',
                scope: 'global',
                group: 'Edit',
                description: 'Undo',
                allowInInputs: UNDO_IN_INPUTS,
                run: undo,
            },
            {
                id: 'undo-manager.redo-shift',
                keys: '$mod+Shift+z',
                scope: 'global',
                group: 'Edit',
                description: 'Redo',
                allowInInputs: UNDO_IN_INPUTS,
                run: redo,
            },
            {
                id: 'undo-manager.redo-y',
                keys: '$mod+y',
                scope: 'global',
                group: 'Edit',
                description: 'Redo (Windows alt)',
                allowInInputs: UNDO_IN_INPUTS,
                run: redo,
            },
        ],
        [undo, redo]
    )
    useRegisterShortcuts(shortcuts)

    return { canUndo, canRedo, undo, redo }
}
