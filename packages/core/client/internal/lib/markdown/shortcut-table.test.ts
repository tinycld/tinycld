import { looksLikeShortcutTable } from '@tinycld/core/client/internal/lib/markdown/shortcut-table'
import { createElement } from 'react'
import { expect, it } from 'vitest'

const cell = (text: string) => [createElement('span', { key: text }, [text])]
const table = (...first: string[]) => first.map(text => [cell(text), cell('What it does')])

it.each([
    ['the glyphs', table('⌘S', '⇧Tab', '⌥T')],
    ['the names of the keys', table('Ctrl+S', 'Shift+Tab', 'Alt+T')],
    ['one row with no key', table('⌘S', '⌘Z', 'Double-click')],
    ['one row', table('⌘S')],
])('finds a table with %s', (_label, rows) => {
    expect(looksLikeShortcutTable(rows)).toBe(true)
})

it.each([
    ['no rows', []],
    ['two rows with no key', table('⌘S', 'Name', 'Email')],
    ['one row with no key at all', table('Name')],
    ['a word that has the name of a key in it', table('Shifted', 'Altitude')],
    ['one column', [[cell('⌘S')]]],
])('does not take a table with %s', (_label, rows) => {
    expect(looksLikeShortcutTable(rows)).toBe(false)
})

it('reads the text of cells in cells, numbers, and nothing', () => {
    const deep = createElement('i', null, createElement('b', null, 1, null, false, ['⌘', 'S']))
    expect(looksLikeShortcutTable([[deep, 'Save']])).toBe(true)
    expect(looksLikeShortcutTable([[null, 'Save']])).toBe(false)
})
