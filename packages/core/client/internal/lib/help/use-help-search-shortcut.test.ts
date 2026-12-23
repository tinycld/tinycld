// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { useHelpSearchShortcut } from '@tinycld/core/client/internal/lib/help/use-help-search-shortcut'
import { ShortcutsProvider } from '@tinycld/core/client/internal/lib/shortcuts/provider.web'
import { useHelpSearchStore } from '@tinycld/core/client/lib/help/search-store'
import { helpGroups } from '@tinycld/core/client/lib/shortcuts/help-list'
import { useShortcutRegistry } from '@tinycld/core/client/lib/shortcuts/registry'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'

function Shortcut() {
    useHelpSearchShortcut()
    return null
}

const isOpen = () => useHelpSearchStore.getState().isOpen

function press(target: Element, init: KeyboardEventInit) {
    const event = new KeyboardEvent('keydown', {
        key: '/',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
        ...init,
    })
    // As a browser: tinykeys asks the event for its modifiers
    const held: Record<string, boolean | undefined> = {
        Control: event.ctrlKey,
        Shift: event.shiftKey,
    }
    Object.defineProperty(event, 'getModifierState', {
        value: (name: string) => held[name] ?? false,
    })
    target.dispatchEvent(event)
    return event
}

beforeEach(() => {
    render(createElement(ShortcutsProvider, null, createElement(Shortcut)))
})

afterEach(() => {
    cleanup()
    useHelpSearchStore.getState().close()
    document.body.replaceChildren()
})

it('opens and closes the search', () => {
    expect(press(document.body, {}).defaultPrevented).toBe(true)
    expect(isOpen()).toBe(true)
    press(document.body, {})
    expect(isOpen()).toBe(false)
})

it('works while an editor has the focus', () => {
    const editor = document.createElement('div')
    editor.setAttribute('contenteditable', 'true')
    document.body.appendChild(editor)
    press(editor, {})
    expect(isOpen()).toBe(true)
})

it('works on a keyboard that types / with Shift', () => {
    press(document.body, { shiftKey: true })
    expect(isOpen()).toBe(true)
})

it('is one line in the list of the shortcuts', () => {
    const groups = helpGroups(useShortcutRegistry.getState().shortcuts, null)
    const lines = Object.values(groups).flat()
    expect(lines.map(({ id, description }) => [id, description])).toEqual([
        ['core.help-search', 'Search the help'],
    ])
})

it('leaves a / alone that the user types', () => {
    expect(press(document.body, { ctrlKey: false }).defaultPrevented).toBe(false)
    expect(isOpen()).toBe(false)
})
