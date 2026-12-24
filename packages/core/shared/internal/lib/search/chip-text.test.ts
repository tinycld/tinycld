import {
    chipsToText,
    createPickQueue,
    rawTextAfter,
    runHandlerFor,
} from '@tinycld/core/shared/internal/lib/search/chip-text'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'
import { describe, expect, it, vi } from 'vitest'

describe('chipsToText', () => {
    it('renders one chip as a single colon-space prefix', () => {
        expect(chipsToText(['gizmos'])).toBe('gizmos: ')
    })

    it('renders multiple chips in order, each with its own colon-space', () => {
        expect(chipsToText(['gizmos', 'cogs'])).toBe('gizmos: cogs: ')
    })

    it('renders no chips as an empty string', () => {
        expect(chipsToText([])).toBe('')
    })
})

describe('rawTextAfter', () => {
    const NAMES = ['gizmos', 'cogs']
    const after = (last: string, next: string) => rawTextAfter({ last, next, names: NAMES })

    it('takes the last name away with one backspace', () => {
        expect(after('gizmos: ', 'gizmos:')).toBe('')
        expect(after('gizmos: cogs: ', 'gizmos: cogs:')).toBe('gizmos: ')
        expect(after('gizmos:', 'gizmos')).toBe('')
    })

    it('keeps each other change', () => {
        expect(after('gizmos: b', 'gizmos: ')).toBe('gizmos: ')
        expect(after('gizmos: ', 'gizmos: b')).toBe('gizmos: b')
        // The cursor was not at the end
        expect(after('gizmos: ', 'gizos: ')).toBe('gizos: ')
        expect(after('gizmos: ', '')).toBe('')
        // Not the name of a package
        expect(after('other: ', 'other:')).toBe('other:')
        expect(after('', '')).toBe('')
    })
})

const row: SearchRow = { package: 'gizmos', id: 'm1', title: 'Q3 Budget', at: null }

// The palette closes only when a handler ran. If not, Enter on a row of a package with no handler looks like a selection
// that worked.
describe('runHandlerFor', () => {
    it('runs the matching handler and reports that one ran', () => {
        const onSelect = vi.fn()
        const ran = runHandlerFor(row, { gizmos: onSelect })

        expect(onSelect).toHaveBeenCalledWith(row)
        expect(ran).toBe(true)
    })

    it('does nothing and reports false when no handler is registered for the package', () => {
        const onSelect = vi.fn()
        const ran = runHandlerFor(row, { cogs: onSelect })

        expect(onSelect).not.toHaveBeenCalled()
        expect(ran).toBe(false)
    })

    it('reports false against an empty handler map', () => {
        expect(runHandlerFor(row, {})).toBe(false)
    })
})

describe('createPickQueue', () => {
    it('runs a pick at once when the package has a handler', () => {
        const queue = createPickQueue()
        const onSelect = vi.fn()
        expect(queue.register('gizmos', onSelect)).toBe(false)
        expect(queue.pick(row)).toBe(true)
        expect(onSelect).toHaveBeenCalledWith(row)
    })

    it('holds a pick until its package registers, then runs it once', () => {
        const queue = createPickQueue()
        const onSelect = vi.fn()
        expect(queue.pick(row)).toBe(false)
        const other = vi.fn()
        expect(queue.register('cogs', other)).toBe(false)
        expect(other).not.toHaveBeenCalled()
        expect(queue.register('gizmos', onSelect)).toBe(true)
        expect(onSelect).toHaveBeenCalledTimes(1)
        expect(onSelect).toHaveBeenCalledWith(row)
        // Registering again (a re-render) does not replay the pick.
        expect(queue.register('gizmos', onSelect)).toBe(false)
        expect(onSelect).toHaveBeenCalledTimes(1)
    })

    it('keeps only the latest held pick', () => {
        const queue = createPickQueue()
        const onSelect = vi.fn()
        const later = { ...row, id: 'r2' }
        queue.pick(row)
        queue.pick(later)
        queue.register('gizmos', onSelect)
        expect(onSelect).toHaveBeenCalledTimes(1)
        expect(onSelect).toHaveBeenCalledWith(later)
    })

    it('does not open a row that the user left', () => {
        const queue = createPickQueue()
        const onSelect = vi.fn()
        queue.pick(row)
        queue.forget()
        expect(queue.register('gizmos', onSelect)).toBe(false)
        expect(onSelect).not.toHaveBeenCalled()
    })
})
