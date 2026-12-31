import { topLayer } from '@tinycld/core/client/ui/overlay/layer-stack'
import { type ReactNode, useEffect, useRef } from 'react'
import { tinykeys } from 'tinykeys'
import { atomsForShortcuts, createMatcher } from '../../../lib/shortcuts/matcher'
import { useShortcutRegistry } from '../../../lib/shortcuts/registry'
import { handleKey, type KeyFacts } from './dispatch'
import { watchModifierHeld } from './modifier-held'

export interface ShortcutsProviderProps {
    children: ReactNode
}

/**
 * Did this key event come from a text input? The matcher skips most shortcuts
 * when it did (unless `allowInInputs` is set on the shortcut).
 *
 * Decided from the event TARGET, not `document.activeElement`. The two
 * disagree in exactly the case that matters: an editor whose Escape handler
 * blurs or unmounts it. React flushes discrete-event updates synchronously
 * while the event is still propagating, so by the time a plain key reaches
 * the bubble-phase window listener the editor is gone and `activeElement` is
 * BODY — and a shortcut like the Escape of a side panel would fire on the very
 * keystroke the editor already handled, closing the panel on the FIRST Escape
 * instead of the second. The target is immutable for the dispatch, so it
 * still names the input the key was actually typed into. (`isContentEditable`
 * is computed from layout and reads false on a node React has already
 * detached, hence the attribute fallback beside it.)
 */
export function isInputKeyEvent(event: KeyboardEvent): boolean {
    const targets = [
        event.target as HTMLElement | null,
        document.activeElement as HTMLElement | null,
    ]
    for (const el of targets) {
        if (!el || typeof el.closest !== 'function') continue
        const tag = el.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
        if (el.isContentEditable) return true
        if (el.closest('[contenteditable="true"], [contenteditable=""], .ProseMirror')) return true
    }
    return false
}

// One reading per key, taken by the capture listener and reused by the bubble
// listener. A handler between the two can move focus or open a layer; judging
// the key again then could feed it twice or drop it.
const factsByEvent = new WeakMap<KeyboardEvent, KeyFacts>()

function factsOf(event: KeyboardEvent): KeyFacts {
    const known = factsByEvent.get(event)
    if (known) return known
    // A panel (an overlay Drawer) holds the screen's own content and pushes no
    // shortcut scope, so its keys are read as if no layer were open: ⌘↵ in a
    // drawer field still takes the capture path, and a screen's Escape in a
    // field (allowInInputs) still runs before the stack closes the drawer.
    const top = topLayer()
    const layer = top?.isPanel ? null : top
    const facts: KeyFacts = {
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        isRepeat: event.repeat,
        inInput: isInputKeyEvent(event),
        layerTakesEscape: layer?.dismissOnEscape === true,
        menuOpen: layer !== null && !layer.isModal,
    }
    factsByEvent.set(event, facts)
    return facts
}

/**
 * The tinykeys bindings for one atom. On a Mac, Option changes the character a
 * key types (⌥M types µ) and the browser reports that character as
 * `event.key`, so an `Alt` atom that ends in a letter or a digit also binds
 * the physical key `event.code` names (`KeyM`, `Digit5`). Both are literal
 * keys: tinykeys builds a regex key with the RegExp `v` flag, which Safari
 * before 17 does not have, so a regex binding would throw on mount. A key that
 * reports its plain letter matches both bindings; the provider runs the atom's
 * handler once per event.
 */
export function tinykeysBindings(atom: string): string[] {
    const parts = atom.split(/\b\+/)
    const last = parts.pop() ?? ''
    if (!parts.includes('Alt')) return [atom]
    let code: string | null = null
    if (/^[a-z]$/i.test(last)) code = `Key${last.toUpperCase()}`
    else if (/^[0-9]$/.test(last)) code = `Digit${last}`
    if (!code) return [atom]
    return [atom, [...parts, code].join('+')]
}

type KeyHandler = (event: KeyboardEvent) => void

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'])

/** Runs `handler` at most once per event, however many of its bindings match. */
function oncePerEvent(handler: KeyHandler): KeyHandler {
    const seen = new WeakSet<KeyboardEvent>()
    return event => {
        if (seen.has(event)) return
        seen.add(event)
        handler(event)
    }
}

/** Adds `handler` under each binding; two atoms that share a binding both run. */
function bindAll(into: Record<string, KeyHandler>, bindings: string[], handler: KeyHandler) {
    for (const binding of bindings) {
        const earlier = into[binding]
        into[binding] = earlier
            ? event => {
                  earlier(event)
                  handler(event)
              }
            : handler
    }
}

export function ShortcutsProvider({ children }: ShortcutsProviderProps) {
    const matcherRef = useRef(createMatcher())

    useEffect(() => watchModifierHeld(window, document), [])

    // Rebind tinykeys whenever the set of unique single atoms changes. We
    // diff by the sorted atom list so adding or removing a shortcut that
    // shares atoms with an existing one doesn't force a rebind.
    const atomsKey = useShortcutRegistry(state => {
        return atomsForShortcuts(state.shortcuts.values()).sort().join('|')
    })

    useEffect(() => {
        const atoms = atomsKey ? atomsKey.split('|') : []
        if (atoms.length === 0) return

        // Two listeners, and `handleKey` (dispatch.ts) decides which one
        // offers a key to which shortcuts, so no shortcut is offered a key
        // twice: capture for a key held with a modifier and for a scoped
        // shortcut's key typed in a text field (no menu open), bubble for the
        // rest.
        const capture: Record<string, KeyHandler> = {}
        const bubble: Record<string, KeyHandler> = {}
        const bound = new WeakSet<KeyboardEvent>()
        for (const atom of atoms) {
            const bindings = tinykeysBindings(atom)
            const onCapture = oncePerEvent(event => {
                bound.add(event)
                const matcher = matcherRef.current
                if (!handleKey({ matcher, atom, facts: factsOf(event), phase: 'capture' })) return
                // The focused element must not see a key a shortcut took: a
                // Pressable would press itself, a field would type it.
                event.preventDefault()
                event.stopPropagation()
            })
            const onBubble = oncePerEvent(event => {
                const matcher = matcherRef.current
                if (handleKey({ matcher, atom, facts: factsOf(event), phase: 'bubble' })) {
                    event.preventDefault()
                }
            })
            bindAll(capture, bindings, onCapture)
            bindAll(bubble, bindings, onBubble)
        }

        const unbindCapture = tinykeys(window, capture, { capture: true })
        const unbindBubble = tinykeys(window, bubble)
        // tinykeys calls us only for bound keys, so any other key must end a
        // pending sequence here: typed text "t o t" ran "t t". Registered
        // after the capture bindings, so `bound` is filled when it runs.
        const endSequence = (event: KeyboardEvent) => {
            if (!bound.has(event) && !MODIFIER_KEYS.has(event.key)) matcherRef.current.reset()
        }
        window.addEventListener('keydown', endSequence, true)
        return () => {
            unbindCapture()
            unbindBubble()
            window.removeEventListener('keydown', endSequence, true)
        }
    }, [atomsKey])

    return <>{children}</>
}
