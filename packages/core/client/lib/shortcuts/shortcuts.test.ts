import {
    handleKey,
    type KeyFacts,
    keyPhase,
} from '@tinycld/core/client/internal/lib/shortcuts/dispatch'
import { log } from '@tinycld/core/client/lib/logger'
import { helpGroups, useShortcutHelpStore } from '@tinycld/core/client/lib/shortcuts/help-list'
import { createMatcher, isScopeActive } from '@tinycld/core/client/lib/shortcuts/matcher'
import { useShortcutRegistry } from '@tinycld/core/client/lib/shortcuts/registry'
import {
    activeScopeEntries,
    currentScopeId,
    nextScopeId,
    popScope,
    pushScope,
    resetScopes,
    topScopeEntry,
} from '@tinycld/core/client/lib/shortcuts/scopes'
import type { Shortcut } from '@tinycld/core/client/lib/shortcuts/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('one', () => ({ useFocusEffect: () => {} }))

function register(shortcut: Shortcut) {
    useShortcutRegistry.getState().register(shortcut)
}

function unregister(id: string) {
    useShortcutRegistry.getState().unregister(id)
}

function clearRegistry() {
    const state = useShortcutRegistry.getState()
    for (const id of Array.from(state.shortcuts.keys())) state.unregister(id)
}

describe('matcher', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        clearRegistry()
        resetScopes()
        vi.useRealTimers()
    })

    it('fires a single global combo', () => {
        const run = vi.fn()
        register({ id: 't.a', keys: 'a', scope: 'global', description: 'a', run })
        const m = createMatcher()

        const consumed = m.feedAtom('a', { inInput: false })
        expect(consumed).toBe(true)
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('fires a $mod combo atom', () => {
        const run = vi.fn()
        register({
            id: 't.send',
            keys: '$mod+Enter',
            scope: 'compose',
            description: 'send',
            allowInInputs: true,
            run,
        })
        const scopeId = pushScope('compose')
        const m = createMatcher()

        expect(m.feedAtom('$mod+Enter', { inInput: true })).toBe(true)
        expect(run).toHaveBeenCalledTimes(1)
        popScope(scopeId)
    })

    it('fires a "g i" sequence when atoms arrive in order', () => {
        const run = vi.fn()
        register({ id: 't.gi', keys: 'g i', scope: 'global', description: 'go inbox', run })
        const m = createMatcher()

        expect(m.feedAtom('g', { inInput: false })).toBe(true)
        expect(run).not.toHaveBeenCalled()
        expect(m.feedAtom('i', { inInput: false })).toBe(true)
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('resets the sequence after timeout', () => {
        const run = vi.fn()
        register({ id: 't.gi', keys: 'g i', scope: 'global', description: 'go inbox', run })
        const m = createMatcher()

        m.feedAtom('g', { inInput: false })
        // Advance past the 1s sequence window.
        vi.advanceTimersByTime(1500)
        expect(m.getSequence()).toEqual([])
        // A trailing "i" now should not fire.
        m.feedAtom('i', { inInput: false })
        expect(run).not.toHaveBeenCalled()
    })

    it('restarts sequence when an unknown atom interrupts', () => {
        const run = vi.fn()
        register({ id: 't.gi', keys: 'g i', scope: 'global', description: 'go inbox', run })
        const m = createMatcher()

        m.feedAtom('g', { inInput: false })
        // "z" doesn't match the g-prefix, so the sequence resets — but z itself
        // also doesn't match any shortcut, so feedAtom returns false.
        expect(m.feedAtom('z', { inInput: false })).toBe(false)
        expect(m.getSequence()).toEqual([])
        // A fresh "g i" should still fire.
        m.feedAtom('g', { inInput: false })
        m.feedAtom('i', { inInput: false })
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('ignores list-scope shortcuts when modal is on top', () => {
        const run = vi.fn()
        register({ id: 't.j', keys: 'j', scope: 'list', description: 'next', run })
        const listId = pushScope('list')
        const modalId = pushScope('modal')
        const m = createMatcher()

        expect(m.feedAtom('j', { inInput: false })).toBe(false)
        expect(run).not.toHaveBeenCalled()

        popScope(modalId)
        expect(m.feedAtom('j', { inInput: false })).toBe(true)
        expect(run).toHaveBeenCalledTimes(1)
        popScope(listId)
    })

    // A screen frozen by `freezeOnBlur` keeps its shortcuts registered, so two
    // packages can hold the same key at the same scope. Only the one owned by
    // the scope instance on top may fire.
    it('fires the live screen’s shortcut when a frozen screen shares its key', () => {
        const frozen = vi.fn()
        const live = vi.fn()
        const frozenId = pushScope('list')
        register({
            id: 'frozen.j',
            keys: 'j',
            scope: 'list',
            description: 'frozen next',
            scopeId: frozenId,
            run: frozen,
        })
        const liveId = pushScope('list')
        register({
            id: 'live.j',
            keys: 'j',
            scope: 'list',
            description: 'live next',
            scopeId: liveId,
            run: live,
        })
        const m = createMatcher()

        expect(m.feedAtom('j', { inInput: false })).toBe(true)
        expect(live).toHaveBeenCalledTimes(1)
        expect(frozen).not.toHaveBeenCalled()

        // Returning to the other screen hands its own shortcut back.
        popScope(liveId)
        expect(m.feedAtom('j', { inInput: false })).toBe(true)
        expect(frozen).toHaveBeenCalledTimes(1)
        expect(live).toHaveBeenCalledTimes(1)
        popScope(frozenId)
    })

    // The help overlay lists exactly what isScopeActive admits, so a list's
    // keys must disappear from it while a dialog (a 'modal' scope) is open —
    // otherwise it advertises keys that cannot fire, and duplicates every
    // entry the two screens share.
    it('reports only the scope holding the keyboard as active', () => {
        const listKey: Shortcut = {
            id: 'notes.x',
            keys: 'x',
            scope: 'list',
            description: 'archive',
            run: () => {},
        }
        const jumpKey: Shortcut = {
            id: 'core.jump',
            keys: 't m',
            scope: 'global',
            description: 'jump',
            run: () => {},
        }
        const listId = pushScope('list')
        expect(isScopeActive(listKey)).toBe(true)

        const modalId = pushScope('modal')
        expect(isScopeActive(listKey)).toBe(false)
        // A global shortcut stays reachable from inside a modal.
        expect(isScopeActive(jumpKey)).toBe(true)

        popScope(modalId)
        expect(isScopeActive(listKey)).toBe(true)
        popScope(listId)
    })

    it('skips shortcuts when focus is in an input (default)', () => {
        const run = vi.fn()
        register({ id: 't.j', keys: 'j', scope: 'global', description: 'next', run })
        const m = createMatcher()

        expect(m.feedAtom('j', { inInput: true })).toBe(false)
        expect(run).not.toHaveBeenCalled()
    })

    it('fires input-aware shortcuts regardless of focus', () => {
        const run = vi.fn()
        register({
            id: 't.esc',
            keys: 'Escape',
            scope: 'global',
            description: 'close',
            allowInInputs: true,
            run,
        })
        const m = createMatcher()

        expect(m.feedAtom('Escape', { inInput: true })).toBe(true)
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('honors when() guards', () => {
        const run = vi.fn()
        let allow = false
        register({
            id: 't.g',
            keys: 'g',
            scope: 'global',
            description: 'guarded',
            when: () => allow,
            run,
        })
        const m = createMatcher()

        expect(m.feedAtom('g', { inInput: false })).toBe(false)
        expect(run).not.toHaveBeenCalled()

        allow = true
        expect(m.feedAtom('g', { inInput: false })).toBe(true)
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('unregister removes the shortcut', () => {
        const run = vi.fn()
        register({ id: 't.a', keys: 'a', scope: 'global', description: 'a', run })
        unregister('t.a')
        const m = createMatcher()

        expect(m.feedAtom('a', { inInput: false })).toBe(false)
    })

    // Core's global `/` (search) is registered at app start, before any package
    // screen mounts, so it is first in the registry. A package's scoped `/`
    // must still win while its scope holds the keyboard.
    it('a scoped shortcut beats a global one with the same keys while its scope is active', () => {
        const runGlobal = vi.fn()
        const runScoped = vi.fn()
        register({
            id: 't.search',
            keys: '/',
            scope: 'global',
            description: 'search',
            run: runGlobal,
        })
        const listId = pushScope('list')
        register({
            id: 't.filter',
            keys: '/',
            scope: 'list',
            scopeId: listId,
            description: 'filter',
            run: runScoped,
        })
        const m = createMatcher()

        expect(m.feedAtom('/', { inInput: false })).toBe(true)
        expect(runScoped).toHaveBeenCalledTimes(1)
        expect(runGlobal).not.toHaveBeenCalled()

        popScope(listId)
        expect(m.feedAtom('/', { inInput: false })).toBe(true)
        expect(runGlobal).toHaveBeenCalledTimes(1)
        expect(runScoped).toHaveBeenCalledTimes(1)
    })
})

// Regression: a blurred-but-mounted screen must keep stamping its OWN scope id.
//
// On web `freezeOnBlur` only sets `display: none`, so a blurred screen's live
// queries keep emitting and its memoised shortcut array keeps changing identity
// — which re-runs its register effect while ANOTHER package holds the keyboard.
// Deriving the stamp from the scope stack at that moment (`currentScopeId`,
// which answers "who holds this scope now") gave the blurred screen the focused
// screen's id. Both then looked live to the matcher, and the one earlier in the
// registry's insertion order won — firing one package's `j` for a keypress
// meant for another, which read to the user as a dropped keystroke.
describe('scope stamping', () => {
    beforeEach(() => {
        resetScopes()
        clearRegistry()
    })

    it('currentScopeId returns the TOP holder, not the caller — why the stamp is passed in', () => {
        const blurredId = pushScope('list')
        const focusedId = pushScope('list')

        // Both screens are mounted at 'list'; the stack cannot distinguish them.
        expect(currentScopeId('list')).toBe(focusedId)
        expect(currentScopeId('list')).not.toBe(blurredId)
    })

    it('a blurred screen re-registering keeps its own id and stays inactive', () => {
        const blurred = vi.fn()
        const focused = vi.fn()
        const blurredId = pushScope('list')
        const focusedId = pushScope('list')

        // Insertion order matters: the blurred screen registered first, so the
        // matcher visits it first and a wrong stamp would win outright.
        register({
            id: 'blurred.j',
            keys: 'j',
            scope: 'list',
            description: 'blurred next',
            scopeId: blurredId,
            run: blurred,
        })
        register({
            id: 'focused.j',
            keys: 'j',
            scope: 'list',
            description: 'focused next',
            scopeId: focusedId,
            run: focused,
        })

        // The blurred screen re-registers (a live query emitted). It stamps with
        // its OWN id — the value its useShortcutScope returned — rather than
        // re-reading the stack, which would hand it `focusedId`.
        register({
            id: 'blurred.j',
            keys: 'j',
            scope: 'list',
            description: 'blurred next',
            scopeId: blurredId,
            run: blurred,
        })

        const m = createMatcher()
        expect(m.feedAtom('j', { inInput: false })).toBe(true)
        expect(focused).toHaveBeenCalledTimes(1)
        expect(blurred).not.toHaveBeenCalled()
    })

    // The three stamp states, which isScopeActive must keep distinct.
    it('treats an undefined stamp as legacy scope-only', () => {
        pushScope('list')
        const legacy: Shortcut = {
            id: 'legacy.j',
            keys: 'j',
            scope: 'list',
            description: 'legacy',
            run: () => {},
        }
        expect(isScopeActive(legacy)).toBe(true)
    })

    // A null stamp means "my owner held no scope entry when I registered", which
    // arises two ways that must NOT be conflated.

    // A dialog mounting inside an already-focused route never re-runs
    // useFocusEffect, so its owner never receives an id and every one of its
    // shortcuts is stamped null. They must still fire, or Escape stops closing
    // dialogs.

    it('re-stamping a blurred screen from the live stack fires the WRONG handler', () => {
        const blurred = vi.fn()
        const focused = vi.fn()
        pushScope('list')
        const focusedId = pushScope('list')

        // The pre-fix behavior, pinned so a regression is unambiguous: the
        // blurred screen re-registers and picks up whatever currentScopeId says.
        register({
            id: 'blurred.j',
            keys: 'j',
            scope: 'list',
            description: 'blurred next',
            scopeId: currentScopeId('list'),
            run: blurred,
        })
        register({
            id: 'focused.j',
            keys: 'j',
            scope: 'list',
            description: 'focused next',
            scopeId: focusedId,
            run: focused,
        })

        const m = createMatcher()
        m.feedAtom('j', { inInput: false })
        expect(blurred).toHaveBeenCalledTimes(1)
        expect(focused).not.toHaveBeenCalled()
    })
})

// The scope stamping block above resets only before each test, so these blocks
// clear the registry, the scope stack and the help store on both sides.
function resetShortcutState() {
    clearRegistry()
    resetScopes()
    useShortcutHelpStore.getState().close()
}

// Web dispatch runs each key through two window bindings: a capture one that
// sees the key before the focused element, and a bubble one as before. One
// decision per key (keyPhase) says which binding feeds the matcher.
describe('dispatch', () => {
    beforeEach(resetShortcutState)
    afterEach(resetShortcutState)

    it('keyPhase sends modified keys and text-field keys to capture, yields Escape to a layer', () => {
        // No open layer takes Escape.
        expect(
            keyPhase({
                key: 'Enter',
                ctrlKey: false,
                metaKey: true,
                altKey: false,
                inInput: false,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('capture')
        expect(
            keyPhase({
                key: 'Enter',
                ctrlKey: true,
                metaKey: false,
                altKey: false,
                inInput: false,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('capture')
        expect(
            keyPhase({
                key: 'x',
                ctrlKey: false,
                metaKey: false,
                altKey: true,
                inInput: false,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('capture')
        expect(
            keyPhase({
                key: 'Enter',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: false,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('bubble')
        expect(
            keyPhase({
                key: ' ',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: false,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('bubble')
        expect(
            keyPhase({
                key: 'j',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: false,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('bubble')
        expect(
            keyPhase({
                key: '?',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: false,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('bubble')
        expect(
            keyPhase({
                key: 'Escape',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: false,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('bubble')
        expect(
            keyPhase({
                key: 'j',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: true,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('capture')
        expect(
            keyPhase({
                key: 'Enter',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: true,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('capture')
        expect(
            keyPhase({
                key: 'Escape',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: true,
                layerTakesEscape: false,
                menuOpen: false,
            })
        ).toBe('capture')

        // An open layer takes Escape, and only Escape.
        expect(
            keyPhase({
                key: 'Escape',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: false,
                layerTakesEscape: true,
                menuOpen: false,
            })
        ).toBeNull()
        expect(
            keyPhase({
                key: 'Escape',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: true,
                layerTakesEscape: true,
                menuOpen: false,
            })
        ).toBeNull()
        expect(
            keyPhase({
                key: 'Escape',
                ctrlKey: false,
                metaKey: true,
                altKey: false,
                inInput: false,
                layerTakesEscape: true,
                menuOpen: false,
            })
        ).toBeNull()
        expect(
            keyPhase({
                key: 'Enter',
                ctrlKey: false,
                metaKey: true,
                altKey: false,
                inInput: false,
                layerTakesEscape: true,
                menuOpen: false,
            })
        ).toBe('capture')
        expect(
            keyPhase({
                key: 'j',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: false,
                layerTakesEscape: true,
                menuOpen: false,
            })
        ).toBe('bubble')
    })

    it('consumes only a key that an active shortcut matches', () => {
        const post = vi.fn()
        const open = vi.fn()
        const save = vi.fn()
        const next = vi.fn()
        const composeId = pushScope('compose')
        register({
            id: 't.post',
            keys: '$mod+Enter',
            scope: 'compose',
            scopeId: composeId,
            description: 'Post',
            allowInInputs: true,
            run: post,
        })
        register({
            id: 't.open',
            keys: 'Enter',
            scope: 'compose',
            scopeId: composeId,
            description: 'Open',
            run: open,
        })
        register({
            id: 't.save',
            keys: '$mod+s',
            scope: 'compose',
            scopeId: composeId,
            description: 'Save draft',
            allowInInputs: true,
            when: () => false,
            run: save,
        })
        register({ id: 't.next', keys: 'j', scope: 'global', description: 'Next', run: next })
        const matcher = createMatcher()

        const modEnterInField: KeyFacts = {
            key: 'Enter',
            ctrlKey: false,
            metaKey: true,
            altKey: false,
            inInput: true,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(
            handleKey({ matcher, atom: '$mod+Enter', facts: modEnterInField, phase: 'capture' })
        ).toBe(true)
        expect(post).toHaveBeenCalledTimes(1)
        expect(
            handleKey({ matcher, atom: '$mod+Enter', facts: modEnterInField, phase: 'bubble' })
        ).toBe(false)
        expect(post).toHaveBeenCalledTimes(1)

        const modEnterOnButton: KeyFacts = {
            key: 'Enter',
            ctrlKey: false,
            metaKey: true,
            altKey: false,
            inInput: false,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(
            handleKey({ matcher, atom: '$mod+Enter', facts: modEnterOnButton, phase: 'capture' })
        ).toBe(true)
        expect(post).toHaveBeenCalledTimes(2)

        const modB: KeyFacts = {
            key: 'b',
            ctrlKey: false,
            metaKey: true,
            altKey: false,
            inInput: false,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(handleKey({ matcher, atom: '$mod+b', facts: modB, phase: 'capture' })).toBe(false)

        const modS: KeyFacts = {
            key: 's',
            ctrlKey: false,
            metaKey: true,
            altKey: false,
            inInput: true,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(handleKey({ matcher, atom: '$mod+s', facts: modS, phase: 'capture' })).toBe(false)
        expect(save).not.toHaveBeenCalled()

        const enterOnButton: KeyFacts = {
            key: 'Enter',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            inInput: false,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(handleKey({ matcher, atom: 'Enter', facts: enterOnButton, phase: 'capture' })).toBe(
            false
        )
        expect(open).not.toHaveBeenCalled()
        expect(handleKey({ matcher, atom: 'Enter', facts: enterOnButton, phase: 'bubble' })).toBe(
            true
        )
        expect(open).toHaveBeenCalledTimes(1)

        const jInField: KeyFacts = {
            key: 'j',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            inInput: true,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(handleKey({ matcher, atom: 'j', facts: jInField, phase: 'capture' })).toBe(false)
        expect(handleKey({ matcher, atom: 'j', facts: jInField, phase: 'bubble' })).toBe(false)
        expect(next).not.toHaveBeenCalled()
    })

    it('leaves Escape to an open layer', () => {
        const cancel = vi.fn()
        const composeId = pushScope('compose')
        register({
            id: 't.cancel',
            keys: 'Escape',
            scope: 'compose',
            scopeId: composeId,
            description: 'Cancel',
            allowInInputs: true,
            run: cancel,
        })
        const matcher = createMatcher()

        const layerEscapeInField: KeyFacts = {
            key: 'Escape',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            inInput: true,
            layerTakesEscape: true,
            menuOpen: false,
        }
        const layerEscapeOutside: KeyFacts = {
            key: 'Escape',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            inInput: false,
            layerTakesEscape: true,
            menuOpen: false,
        }
        expect(
            handleKey({ matcher, atom: 'Escape', facts: layerEscapeInField, phase: 'capture' })
        ).toBe(false)
        expect(
            handleKey({ matcher, atom: 'Escape', facts: layerEscapeInField, phase: 'bubble' })
        ).toBe(false)
        expect(
            handleKey({ matcher, atom: 'Escape', facts: layerEscapeOutside, phase: 'capture' })
        ).toBe(false)
        expect(
            handleKey({ matcher, atom: 'Escape', facts: layerEscapeOutside, phase: 'bubble' })
        ).toBe(false)
        expect(cancel).not.toHaveBeenCalled()

        const escapeInField: KeyFacts = {
            key: 'Escape',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            inInput: true,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(handleKey({ matcher, atom: 'Escape', facts: escapeInField, phase: 'capture' })).toBe(
            true
        )
        expect(cancel).toHaveBeenCalledTimes(1)

        const escapeOutside: KeyFacts = {
            key: 'Escape',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            inInput: false,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(handleKey({ matcher, atom: 'Escape', facts: escapeOutside, phase: 'capture' })).toBe(
            false
        )
        expect(handleKey({ matcher, atom: 'Escape', facts: escapeOutside, phase: 'bubble' })).toBe(
            true
        )
        expect(cancel).toHaveBeenCalledTimes(2)
    })

    it('keeps sequences working through the bubble binding', () => {
        const run = vi.fn()
        register({ id: 't.gi', keys: 'g i', scope: 'global', description: 'go inbox', run })
        const gKey: KeyFacts = {
            key: 'g',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            inInput: false,
            layerTakesEscape: false,
            menuOpen: false,
        }
        const iKey: KeyFacts = {
            key: 'i',
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            inInput: false,
            layerTakesEscape: false,
            menuOpen: false,
        }

        const matcher = createMatcher()
        expect(handleKey({ matcher, atom: 'g', facts: gKey, phase: 'capture' })).toBe(false)
        expect(handleKey({ matcher, atom: 'g', facts: gKey, phase: 'bubble' })).toBe(true)
        expect(run).not.toHaveBeenCalled()
        expect(handleKey({ matcher, atom: 'i', facts: iKey, phase: 'bubble' })).toBe(true)
        expect(run).toHaveBeenCalledTimes(1)

        // The capture call must feed nothing, or this "i" would finish "g i".
        const other = createMatcher()
        expect(handleKey({ matcher: other, atom: 'g', facts: gKey, phase: 'capture' })).toBe(false)
        expect(handleKey({ matcher: other, atom: 'i', facts: iKey, phase: 'bubble' })).toBe(false)
        expect(run).toHaveBeenCalledTimes(1)
    })

    // Core menus and popovers push no shortcut scope, so the screen's scope
    // stays on top under them. Before the capture binding, the menu's search
    // field and its focused trigger stopped ⌘↵; a capture-phase dispatch would
    // run the screen's Post from inside an open menu.
    it('an open menu keeps the old path', () => {
        expect(
            keyPhase({
                key: 'Enter',
                ctrlKey: false,
                metaKey: true,
                altKey: false,
                inInput: false,
                layerTakesEscape: true,
                menuOpen: true,
            })
        ).toBe('bubble')
        expect(
            keyPhase({
                key: 'Enter',
                ctrlKey: false,
                metaKey: true,
                altKey: false,
                inInput: true,
                layerTakesEscape: true,
                menuOpen: true,
            })
        ).toBe('bubble')
        expect(
            keyPhase({
                key: 'j',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: true,
                layerTakesEscape: true,
                menuOpen: true,
            })
        ).toBe('bubble')
        expect(
            keyPhase({
                key: 'Escape',
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                inInput: false,
                layerTakesEscape: true,
                menuOpen: true,
            })
        ).toBeNull()

        const post = vi.fn()
        const composeId = pushScope('compose')
        register({
            id: 't.post',
            keys: '$mod+Enter',
            scope: 'compose',
            scopeId: composeId,
            description: 'Post',
            allowInInputs: true,
            run: post,
        })
        const matcher = createMatcher()
        const modEnterInMenuField: KeyFacts = {
            key: 'Enter',
            ctrlKey: false,
            metaKey: true,
            altKey: false,
            inInput: true,
            layerTakesEscape: true,
            menuOpen: true,
        }
        expect(
            handleKey({ matcher, atom: '$mod+Enter', facts: modEnterInMenuField, phase: 'capture' })
        ).toBe(false)
        expect(post).not.toHaveBeenCalled()
    })

    // A react-native-web text field stops every key before the bubble binding,
    // so before the capture binding a global `allowInInputs` shortcut never
    // fired from a field (the field's own handler, such as a find box, kept
    // it). Capture takes only the screen's scoped keys from a field; a global
    // key there stays on the bubble path.
    it('a global shortcut keeps the old path from a text field', () => {
        const find = vi.fn()
        const post = vi.fn()
        register({
            id: 't.find',
            keys: '$mod+f',
            scope: 'global',
            description: 'Find',
            allowInInputs: true,
            run: find,
        })
        const composeId = pushScope('compose')
        register({
            id: 't.post',
            keys: '$mod+Enter',
            scope: 'compose',
            scopeId: composeId,
            description: 'Post',
            allowInInputs: true,
            run: post,
        })
        const matcher = createMatcher()

        const modFInField: KeyFacts = {
            key: 'f',
            ctrlKey: false,
            metaKey: true,
            altKey: false,
            inInput: true,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(handleKey({ matcher, atom: '$mod+f', facts: modFInField, phase: 'capture' })).toBe(
            false
        )
        expect(find).not.toHaveBeenCalled()
        expect(handleKey({ matcher, atom: '$mod+f', facts: modFInField, phase: 'bubble' })).toBe(
            true
        )
        // A contenteditable surface lets the key through, as before.
        expect(find).toHaveBeenCalledTimes(1)

        const modEnterInField: KeyFacts = {
            key: 'Enter',
            ctrlKey: false,
            metaKey: true,
            altKey: false,
            inInput: true,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(
            handleKey({ matcher, atom: '$mod+Enter', facts: modEnterInField, phase: 'capture' })
        ).toBe(true)
        expect(post).toHaveBeenCalledTimes(1)
        expect(
            handleKey({ matcher, atom: '$mod+Enter', facts: modEnterInField, phase: 'bubble' })
        ).toBe(false)
        expect(post).toHaveBeenCalledTimes(1)

        // Outside a text field a modified key feeds every shortcut in capture.
        const modFOnButton: KeyFacts = {
            key: 'f',
            ctrlKey: false,
            metaKey: true,
            altKey: false,
            inInput: false,
            layerTakesEscape: false,
            menuOpen: false,
        }
        expect(handleKey({ matcher, atom: '$mod+f', facts: modFOnButton, phase: 'capture' })).toBe(
            true
        )
        expect(find).toHaveBeenCalledTimes(2)
        expect(handleKey({ matcher, atom: '$mod+f', facts: modFOnButton, phase: 'bubble' })).toBe(
            false
        )
        expect(find).toHaveBeenCalledTimes(2)

        // The matcher's `only` filter: 'scoped' skips global shortcuts and
        // 'global' skips scoped ones.
        expect(createMatcher().feedAtom('$mod+f', { inInput: true, only: 'scoped' })).toBe(false)
        expect(createMatcher().feedAtom('$mod+Enter', { inInput: true, only: 'global' })).toBe(
            false
        )
        expect(find).toHaveBeenCalledTimes(2)
        expect(post).toHaveBeenCalledTimes(1)
    })
})

describe('help list', () => {
    beforeEach(resetShortcutState)
    afterEach(resetShortcutState)

    it('the help floor names the stack below a scope that is not pushed yet', () => {
        const composeId = pushScope('compose')
        const floor = nextScopeId()
        expect(nextScopeId()).toBe(floor)
        expect(pushScope('modal')).toBe(floor)

        expect(topScopeEntry()).toEqual({ id: floor, scope: 'modal' })
        expect(topScopeEntry(floor)).toEqual({ id: composeId, scope: 'compose' })
        expect(topScopeEntry(1)).toBeNull()

        const post: Shortcut = {
            id: 't.post',
            keys: '$mod+Enter',
            scope: 'compose',
            scopeId: composeId,
            description: 'Post',
            run: () => {},
        }
        const close: Shortcut = {
            id: 't.close',
            keys: 'Escape',
            scope: 'modal',
            scopeId: floor,
            description: 'Close',
            run: () => {},
        }
        // The live top is the modal; an explicit entry overrides it.
        expect(isScopeActive(post)).toBe(false)
        expect(isScopeActive(post, topScopeEntry(floor))).toBe(true)
        expect(isScopeActive(close)).toBe(true)
        expect(isScopeActive(close, topScopeEntry(floor))).toBe(false)
    })

    it('leaves out a global shortcut that an active scoped one with the same keys shadows', () => {
        register({
            id: 't.search',
            keys: '/',
            scope: 'global',
            description: 'Search',
            group: 'Navigation',
            run: () => {},
        })
        const listId = pushScope('list')
        register({
            id: 't.find',
            keys: '/',
            scope: 'list',
            scopeId: listId,
            description: 'Find in list',
            group: 'List',
            run: () => {},
        })
        const shortcuts = useShortcutRegistry.getState().shortcuts

        const shadowed = helpGroups(shortcuts, null)
        expect(Object.keys(shadowed)).toEqual(['List'])
        expect(shadowed.List.map(s => s.id)).toEqual(['t.find'])

        popScope(listId)
        const unshadowed = helpGroups(shortcuts, null)
        expect(Object.keys(unshadowed)).toEqual(['Navigation'])
        expect(unshadowed.Navigation.map(s => s.id)).toEqual(['t.search'])
    })

    it('lists the shortcuts of the screen under the ⇧? overlay', () => {
        const listId = pushScope('list')
        register({
            id: 't.next',
            keys: 'j',
            scope: 'list',
            scopeId: listId,
            description: 'Next',
            group: 'List',
            run: () => {},
        })
        const composeId = pushScope('compose')
        register({
            id: 't.post',
            keys: '$mod+Enter',
            scope: 'compose',
            scopeId: composeId,
            description: 'Post',
            group: 'Transfer',
            allowInInputs: true,
            run: () => {},
        })
        register({
            id: 't.jump',
            keys: 't m',
            scope: 'global',
            description: 'Jump to notes',
            group: 'Navigation',
            run: () => {},
        })
        register({
            id: 't.help',
            keys: 'Shift+?',
            scope: 'global',
            description: 'Show keyboard shortcuts',
            group: 'Help',
            run: () => {},
        })

        const floorBeforeOpen = nextScopeId()
        useShortcutHelpStore.getState().open()
        const { scopeFloor } = useShortcutHelpStore.getState()
        expect(scopeFloor).toBe(floorBeforeOpen)

        // The overlay's LayerEscape mounts after open() and stamps its own Close.
        const modalId = pushScope('modal')
        register({
            id: 't.close',
            keys: 'Escape',
            scope: 'modal',
            scopeId: modalId,
            description: 'Close',
            allowInInputs: true,
            run: () => {},
        })
        const shortcuts = useShortcutRegistry.getState().shortcuts

        const underOverlay = helpGroups(shortcuts, scopeFloor)
        expect(Object.keys(underOverlay).sort()).toEqual(['Navigation', 'Transfer'])
        expect(underOverlay.Transfer.map(s => s.id)).toEqual(['t.post'])
        expect(underOverlay.Navigation.map(s => s.id)).toEqual(['t.jump'])

        const liveTop = helpGroups(shortcuts, null)
        expect(Object.keys(liveTop).sort()).toEqual(['General', 'Navigation'])
        expect(liveTop.General.map(s => s.id)).toEqual(['t.close'])
        expect(liveTop.Navigation.map(s => s.id)).toEqual(['t.jump'])

        useShortcutHelpStore.getState().close()
        expect(useShortcutHelpStore.getState().scopeFloor).toBeNull()

        const floorBeforeToggle = nextScopeId()
        useShortcutHelpStore.getState().toggle()
        expect(useShortcutHelpStore.getState().isOpen).toBe(true)
        expect(useShortcutHelpStore.getState().scopeFloor).toBe(floorBeforeToggle)
        useShortcutHelpStore.getState().toggle()
        expect(useShortcutHelpStore.getState().isOpen).toBe(false)
        expect(useShortcutHelpStore.getState().scopeFloor).toBeNull()
    })

    describe('when', () => {
        function formShortcut(id: string, keys: string, description: string, scopeId: number) {
            return {
                id,
                keys,
                scope: 'compose',
                scopeId,
                description,
                group: 'Invoice',
                allowInInputs: true,
                run: () => {},
            } satisfies Shortcut
        }

        const listedIds = (groups: Record<string, Shortcut[]>) =>
            Object.values(groups)
                .flat()
                .map(s => s.id)
                .sort()

        it('lists a lone shortcut whatever its when returns, so a focus-gated key stays listed', () => {
            const composeId = pushScope('compose')
            register({
                ...formShortcut('t.row-delete', '$mod+Backspace', 'Delete line', composeId),
                when: () => false,
            })
            register({
                ...formShortcut('t.post', '$mod+Enter', 'Post', composeId),
                when: () => true,
            })
            register(formShortcut('t.cancel', 'Escape', 'Cancel', composeId))

            const groups = helpGroups(useShortcutRegistry.getState().shortcuts, null)
            expect(listedIds(groups)).toEqual(['t.cancel', 't.post', 't.row-delete'])
        })

        it('lists only the shortcut whose when is true, once, when the same keys are registered twice', () => {
            const composeId = pushScope('compose')
            register({
                ...formShortcut('t.save-guard', '$mod+s', 'Save draft', composeId),
                when: () => false,
            })
            register({
                ...formShortcut('t.save', '$mod+s', 'Save draft', composeId),
                when: () => true,
            })

            const groups = helpGroups(useShortcutRegistry.getState().shortcuts, null)
            expect(groups.Invoice?.map(s => s.id)).toEqual(['t.save'])
        })

        it('lists a same-keys group as before when every when in it is false', () => {
            const composeId = pushScope('compose')
            register({
                ...formShortcut('t.add-item', 'Alt+Enter', 'Add line', composeId),
                when: () => false,
            })
            register({
                ...formShortcut('t.add-note', 'Alt+Enter', 'Add note', composeId),
                when: () => false,
            })

            const groups = helpGroups(useShortcutRegistry.getState().shortcuts, null)
            expect(groups.Invoice?.map(s => s.description)).toEqual(['Add line', 'Add note'])
        })

        it('leaves out a same-keys shortcut whose when throws beside one whose when is true, and warns', () => {
            const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
            const composeId = pushScope('compose')
            register({
                ...formShortcut('t.broken', '$mod+s', 'Save draft', composeId),
                when: () => {
                    throw new Error('no form')
                },
            })
            register({
                ...formShortcut('t.save', '$mod+s', 'Save draft', composeId),
                when: () => true,
            })

            const groups = helpGroups(useShortcutRegistry.getState().shortcuts, null)
            expect(listedIds(groups)).toEqual(['t.save'])
            expect(warn).toHaveBeenCalledWith(
                'shortcuts.help',
                expect.any(String),
                expect.objectContaining({ id: 't.broken' })
            )
            warn.mockRestore()
        })
    })

    // A guard registration (a ⌘S that only stops the browser's Save page while
    // the form offers no Save draft) fires but is not an action to list.
    describe('isUnlisted', () => {
        function saveGuard(scopeId: number) {
            return {
                id: 't.save-guard',
                keys: '$mod+s',
                scope: 'compose',
                scopeId,
                description: '',
                isUnlisted: true,
                allowInInputs: true,
                run: () => {},
            } satisfies Shortcut
        }
        const saveDraft = (scopeId: number) =>
            ({
                id: 't.save',
                keys: '$mod+s',
                scope: 'compose',
                scopeId,
                description: 'Save draft',
                group: 'Invoice',
                allowInInputs: true,
                run: () => {},
            }) satisfies Shortcut
        const listedIds = (groups: Record<string, Shortcut[]>) =>
            Object.values(groups)
                .flat()
                .map(s => s.id)

        it('lists nothing for a lone unlisted registration', () => {
            const composeId = pushScope('compose')
            register(saveGuard(composeId))
            expect(listedIds(helpGroups(useShortcutRegistry.getState().shortcuts, null))).toEqual(
                []
            )
        })

        it('lists the offered action once beside an unlisted guard of the same keys', () => {
            const composeId = pushScope('compose')
            register(saveGuard(composeId))
            register(saveDraft(composeId))
            expect(listedIds(helpGroups(useShortcutRegistry.getState().shortcuts, null))).toEqual([
                't.save',
            ])
        })

        it('still shadows a global of the same keys, as the matcher does', () => {
            const composeId = pushScope('compose')
            register({
                id: 't.global-save',
                keys: '$mod+s',
                scope: 'global',
                description: 'Save page',
                run: () => {},
            })
            register(saveGuard(composeId))
            expect(listedIds(helpGroups(useShortcutRegistry.getState().shortcuts, null))).toEqual(
                []
            )
        })
    })
})

// A scope can opt in to stay active under a newer scope (a list screen that
// keeps its own keys while an inline form on it holds the keyboard). On a key
// both own the newest scope wins; the older scope's other keys still fire. A
// scope that does not opt in keeps the old rule: only the top entry is active.
describe('scope active under a newer scope', () => {
    beforeEach(resetShortcutState)
    afterEach(resetShortcutState)

    const ids = (entries: { id: number }[]) => entries.map(e => e.id)

    function listShortcut(id: string, keys: string, scopeId: number | undefined, run = vi.fn()) {
        return {
            id,
            keys,
            scope: 'list',
            scopeId,
            description: `List ${id}`,
            group: 'Rows',
            run,
        } satisfies Shortcut
    }

    function composeShortcut(id: string, keys: string, scopeId: number, run = vi.fn()) {
        return {
            id,
            keys,
            scope: 'compose',
            scopeId,
            description: `Form ${id}`,
            group: 'Form',
            run,
        } satisfies Shortcut
    }

    const listedIds = (groups: Record<string, Shortcut[]>) =>
        Object.values(groups)
            .flat()
            .map(s => s.id)
            .sort()

    describe('activeScopeEntries', () => {
        it('one entry is the whole active chain', () => {
            const listId = pushScope('list')
            expect(ids(activeScopeEntries())).toEqual([listId])
        })

        it('a lower entry without activeUnder is inactive under a newer entry', () => {
            pushScope('list')
            const composeId = pushScope('compose')
            expect(ids(activeScopeEntries())).toEqual([composeId])
        })

        it('a lower entry active under compose stays active under a compose entry, newest first', () => {
            const listId = pushScope('list', { activeUnder: ['compose'] })
            const composeId = pushScope('compose')
            const entries = activeScopeEntries()
            expect(ids(entries)).toEqual([composeId, listId])
            expect(entries.map(e => e.scope)).toEqual(['compose', 'list'])
        })

        it('a modal above the compose entry leaves only the modal active', () => {
            pushScope('list', { activeUnder: ['compose'] })
            pushScope('compose')
            const modalId = pushScope('modal')
            expect(ids(activeScopeEntries())).toEqual([modalId])
        })

        it('a floor below the modal gives the compose entry and the lower entry', () => {
            const listId = pushScope('list', { activeUnder: ['compose'] })
            const composeId = pushScope('compose')
            const floor = nextScopeId()
            pushScope('modal')
            expect(ids(activeScopeEntries(floor))).toEqual([composeId, listId])
        })

        it('an empty stack has no active entries', () => {
            expect(activeScopeEntries()).toEqual([])
        })
    })

    describe('isScopeActive', () => {
        it('a stamped shortcut of an opted-in lower entry is active under compose and not under a modal; one without the option stays inactive', () => {
            const plainId = pushScope('list')
            const listId = pushScope('list', { activeUnder: ['compose'] })
            pushScope('compose')
            const optedIn = listShortcut('t.opted', 'n', listId)
            const plain = listShortcut('t.plain', 'n', plainId)

            expect(isScopeActive(optedIn)).toBe(true)
            // The default does not change: an entry that did not opt in stays
            // shadowed by the newer scope.
            expect(isScopeActive(plain)).toBe(false)

            const modalId = pushScope('modal')
            expect(isScopeActive(optedIn)).toBe(false)

            popScope(modalId)
            expect(isScopeActive(optedIn)).toBe(true)
        })

        it('a legacy shortcut of the lower entry’s scope is active through the chain', () => {
            pushScope('list', { activeUnder: ['compose'] })
            pushScope('compose')
            const legacy = listShortcut('t.legacy', 'n', undefined)
            expect(isScopeActive(legacy)).toBe(true)
        })
    })

    describe('matcher', () => {
        it('a key both own runs the newer scope’s shortcut when the older registered first; the older one’s own key still fires', () => {
            const listEnter = vi.fn()
            const listNext = vi.fn()
            const formEnter = vi.fn()
            const listId = pushScope('list', { activeUnder: ['compose'] })
            register(listShortcut('t.list-enter', 'Enter', listId, listEnter))
            register(listShortcut('t.list-next', 'n', listId, listNext))
            const composeId = pushScope('compose')
            register(composeShortcut('t.form-enter', 'Enter', composeId, formEnter))
            const m = createMatcher()

            expect(m.feedAtom('Enter', { inInput: false })).toBe(true)
            expect(formEnter).toHaveBeenCalledTimes(1)
            expect(listEnter).not.toHaveBeenCalled()

            expect(m.feedAtom('n', { inInput: false })).toBe(true)
            expect(listNext).toHaveBeenCalledTimes(1)
        })

        it('a key both own runs the newer scope’s shortcut when the older registered last', () => {
            const listEnter = vi.fn()
            const listNext = vi.fn()
            const formEnter = vi.fn()
            const listId = pushScope('list', { activeUnder: ['compose'] })
            const composeId = pushScope('compose')
            register(composeShortcut('t.form-enter', 'Enter', composeId, formEnter))
            register(listShortcut('t.list-enter', 'Enter', listId, listEnter))
            register(listShortcut('t.list-next', 'n', listId, listNext))
            const m = createMatcher()

            expect(m.feedAtom('Enter', { inInput: false })).toBe(true)
            expect(formEnter).toHaveBeenCalledTimes(1)
            expect(listEnter).not.toHaveBeenCalled()

            expect(m.feedAtom('n', { inInput: false })).toBe(true)
            expect(listNext).toHaveBeenCalledTimes(1)
        })

        it('a modal on top runs neither scope’s keys', () => {
            const listEnter = vi.fn()
            const listNext = vi.fn()
            const formEnter = vi.fn()
            const listId = pushScope('list', { activeUnder: ['compose'] })
            register(listShortcut('t.list-enter', 'Enter', listId, listEnter))
            register(listShortcut('t.list-next', 'n', listId, listNext))
            const composeId = pushScope('compose')
            register(composeShortcut('t.form-enter', 'Enter', composeId, formEnter))
            const modalId = pushScope('modal')
            const m = createMatcher()

            expect(m.feedAtom('Enter', { inInput: false })).toBe(false)
            expect(m.feedAtom('n', { inInput: false })).toBe(false)
            expect(formEnter).not.toHaveBeenCalled()
            expect(listEnter).not.toHaveBeenCalled()
            expect(listNext).not.toHaveBeenCalled()

            // Closing the modal gives the keys back to the chain under it.
            popScope(modalId)
            expect(m.feedAtom('n', { inInput: false })).toBe(true)
            expect(listNext).toHaveBeenCalledTimes(1)
        })

        it('a global with the same key as the older scope’s shortcut loses to it', () => {
            const globalNext = vi.fn()
            const listNext = vi.fn()
            register({
                id: 't.global-next',
                keys: 'n',
                scope: 'global',
                description: 'Global next',
                run: globalNext,
            })
            const listId = pushScope('list', { activeUnder: ['compose'] })
            register(listShortcut('t.list-next', 'n', listId, listNext))
            const composeId = pushScope('compose')
            register(composeShortcut('t.form-enter', 'Enter', composeId))
            const m = createMatcher()

            expect(m.feedAtom('n', { inInput: false })).toBe(true)
            expect(listNext).toHaveBeenCalledTimes(1)
            expect(globalNext).not.toHaveBeenCalled()
        })
    })

    describe('helpGroups', () => {
        it('lists the newer scope’s shortcut for a shared key and the older scope’s own keys, live and under the overlay', () => {
            const listId = pushScope('list', { activeUnder: ['compose'] })
            register(listShortcut('t.list-enter', 'Enter', listId))
            register(listShortcut('t.list-next', 'n', listId))
            const composeId = pushScope('compose')
            register(composeShortcut('t.form-enter', 'Enter', composeId))
            const shortcuts = useShortcutRegistry.getState().shortcuts

            expect(listedIds(helpGroups(shortcuts, null))).toEqual(['t.form-enter', 't.list-next'])

            // The overlay's own modal entry is pushed after open() reads the floor.
            useShortcutHelpStore.getState().open()
            const { scopeFloor } = useShortcutHelpStore.getState()
            const modalId = pushScope('modal')
            register({
                id: 't.overlay-close',
                keys: 'Escape',
                scope: 'modal',
                scopeId: modalId,
                description: 'Close',
                run: () => {},
            })

            expect(
                listedIds(helpGroups(useShortcutRegistry.getState().shortcuts, scopeFloor))
            ).toEqual(['t.form-enter', 't.list-next'])
        })
    })

    // React runs a child's effects before its parent's, so an opted-in entry
    // (a list) can be pushed after the entry of a scope it names (the document
    // it holds). It must go under that entry, or it shadows the document's keys.
    describe('pushed after an entry of a scope it names', () => {
        it('goes under the compose entry on top, and both scopes’ keys fire', () => {
            const formCopy = vi.fn()
            const listNext = vi.fn()
            const composeId = pushScope('compose')
            register(composeShortcut('t.form-copy', 'c', composeId, formCopy))
            const listId = pushScope('list', { activeUnder: ['compose'] })
            register(listShortcut('t.list-next', 'j', listId, listNext))

            expect(topScopeEntry()?.id).toBe(composeId)
            expect(ids(activeScopeEntries())).toEqual([composeId, listId])

            const m = createMatcher()
            expect(m.feedAtom('c', { inInput: false })).toBe(true)
            expect(formCopy).toHaveBeenCalledTimes(1)
            expect(m.feedAtom('j', { inInput: false })).toBe(true)
            expect(listNext).toHaveBeenCalledTimes(1)
        })

        it('goes under the whole run of compose entries on top', () => {
            const lowerComposeId = pushScope('compose')
            const upperComposeId = pushScope('compose')
            const listId = pushScope('list', { activeUnder: ['compose'] })

            expect(topScopeEntry()?.id).toBe(upperComposeId)

            // With the list under both, the next entry down is the other compose.
            popScope(upperComposeId)
            expect(topScopeEntry()?.id).toBe(lowerComposeId)
            expect(ids(activeScopeEntries())).toEqual([lowerComposeId, listId])
        })

        it('goes under a run of two different scopes it names', () => {
            const threadId = pushScope('thread')
            const composeId = pushScope('compose')
            const listId = pushScope('list', { activeUnder: ['compose', 'thread'] })

            expect(topScopeEntry()?.id).toBe(composeId)

            popScope(composeId)
            expect(topScopeEntry()?.id).toBe(threadId)
            expect(ids(activeScopeEntries())).toEqual([threadId, listId])
        })

        it('goes under a modal on top, and then under the compose entry it names', () => {
            const composeId = pushScope('compose')
            const modalId = pushScope('modal')
            const listId = pushScope('list', { activeUnder: ['compose'] })

            expect(topScopeEntry()?.id).toBe(modalId)
            expect(ids(activeScopeEntries())).toEqual([modalId])

            popScope(modalId)
            expect(topScopeEntry()?.id).toBe(composeId)
            expect(ids(activeScopeEntries())).toEqual([composeId, listId])
        })

        it('an entry without activeUnder goes on top of the compose entry, as before', () => {
            pushScope('compose')
            const listId = pushScope('list')

            expect(topScopeEntry()?.id).toBe(listId)
            expect(ids(activeScopeEntries())).toEqual([listId])
        })

        it('popping the compose entry afterwards leaves the list on top', () => {
            const composeId = pushScope('compose')
            const listId = pushScope('list', { activeUnder: ['compose'] })

            popScope(composeId)
            expect(topScopeEntry()?.id).toBe(listId)
            expect(ids(activeScopeEntries())).toEqual([listId])
        })
    })

    // React runs a child's effects before its parent's, so a dialog that mounts
    // in the same commit as its screen pushes its `modal` entry before the
    // screen's entry. The dialog must stay on top, or ⌘↵ in it runs the screen's ⌘↵.
    describe('pushed after a modal', () => {
        function modalShortcut(id: string, keys: string, scopeId: number, run = vi.fn()) {
            return {
                id,
                keys,
                scope: 'modal',
                scopeId,
                description: `Dialog ${id}`,
                allowInInputs: true,
                run,
            } satisfies Shortcut
        }

        it('a compose entry goes under the modal, so the dialog’s ⌘↵ runs and the screen’s does not', () => {
            const dialogSend = vi.fn()
            const formSave = vi.fn()
            const modalId = pushScope('modal')
            register(modalShortcut('t.dialog-send', '$mod+Enter', modalId, dialogSend))
            const composeId = pushScope('compose')
            register({
                ...composeShortcut('t.form-save', '$mod+Enter', composeId, formSave),
                allowInInputs: true,
            })

            expect(topScopeEntry()?.id).toBe(modalId)
            expect(ids(activeScopeEntries())).toEqual([modalId])

            const m = createMatcher()
            expect(m.feedAtom('$mod+Enter', { inInput: true })).toBe(true)
            expect(dialogSend).toHaveBeenCalledTimes(1)
            expect(formSave).not.toHaveBeenCalled()

            popScope(modalId)
            expect(topScopeEntry()?.id).toBe(composeId)
        })

        it('goes under the whole run of modal entries on top', () => {
            const lowerModalId = pushScope('modal')
            const upperModalId = pushScope('modal')
            const composeId = pushScope('compose')

            expect(topScopeEntry()?.id).toBe(upperModalId)
            popScope(upperModalId)
            expect(topScopeEntry()?.id).toBe(lowerModalId)
            popScope(lowerModalId)
            expect(topScopeEntry()?.id).toBe(composeId)
        })

        it('a modal pushed after a compose entry goes on top, as before', () => {
            const composeId = pushScope('compose')
            const modalId = pushScope('modal')

            expect(topScopeEntry()?.id).toBe(modalId)
            popScope(modalId)
            expect(topScopeEntry()?.id).toBe(composeId)
        })

        it('a modal pushed after a modal goes on top of it', () => {
            pushScope('modal')
            const upperModalId = pushScope('modal')

            expect(topScopeEntry()?.id).toBe(upperModalId)
        })

        it('a non-modal entry under a non-modal top goes on top, as before', () => {
            pushScope('compose')
            const threadId = pushScope('thread')

            expect(topScopeEntry()?.id).toBe(threadId)
        })
    })
})
