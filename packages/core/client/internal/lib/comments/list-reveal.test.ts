import { offsetForPart } from '@tinycld/core/client/internal/lib/comments/list-reveal'
import { expect, test } from 'vitest'

// A list from 100 to 500 in the window, after the keyboard made it smaller
const list = { viewTop: 100, viewBottom: 500, offset: 200 }

test('a part below the list scrolls into view', () => {
    expect(offsetForPart({ ...list, top: 450, bottom: 600 })).toBe(312)
})

test('a part that shows stays', () => {
    expect(offsetForPart({ ...list, top: 200, bottom: 350 })).toBeNull()
})

test('a part that is taller than the list keeps its top in view', () => {
    // The top goes to 12 below the edge of the list, and not out of it
    expect(offsetForPart({ ...list, top: 300, bottom: 900 })).toBe(388)
})
