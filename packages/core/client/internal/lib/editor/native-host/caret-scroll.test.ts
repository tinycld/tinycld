import { expect, test } from 'vitest'
import { offsetForCaret } from './caret-scroll'

// The part of the screen between 100 and 400, scrolled by 50
const view = { viewTop: 100, viewBottom: 400, offset: 50 }

test('a caret that shows does not move the text', () => {
    expect(offsetForCaret({ ...view, top: 200, bottom: 220 })).toBeNull()
})

test('a caret below the keyboard comes above it, with a gap', () => {
    expect(offsetForCaret({ ...view, top: 500, bottom: 520 })).toBe(50 + 120 + 12)
    // It shows, but it touches the keyboard
    expect(offsetForCaret({ ...view, top: 375, bottom: 395 })).toBe(50 + 7)
})

test('a caret above the view comes back, and never above the start of the content', () => {
    expect(offsetForCaret({ ...view, top: 90, bottom: 110 })).toBe(50 - 22)
    expect(offsetForCaret({ ...view, top: 20, bottom: 40 })).toBe(0)
})

test('a view with less room than the caret needs shows its lower end', () => {
    const low = { viewTop: 100, viewBottom: 110, offset: 0 }
    expect(offsetForCaret({ ...low, top: 100, bottom: 120 })).toBe(22)
})
