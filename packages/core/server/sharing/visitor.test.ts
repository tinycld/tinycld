import { shareVisitorKind } from '@tinycld/core/server/sharing/visitor'
import { expect, test } from 'vitest'

test('a member with an own right is a member', () => {
    for (const role of ['owner', 'admin', 'member']) {
        expect(shareVisitorKind({ role }, 'viewer'), role).toBe('member')
    }
})

test('a guest with an own right is a guest', () => {
    expect(shareVisitorKind({ role: 'guest' }, 'editor')).toBe('guest')
})

test('a person with no own right is a visitor, with each role', () => {
    for (const role of ['owner', 'admin', 'member', 'guest']) {
        expect(shareVisitorKind({ role }, null), role).toBe('visitor')
    }
})

test('an empty role of the package is no right', () => {
    for (const role of ['owner', 'admin', 'member', 'guest']) {
        expect(shareVisitorKind({ role }, ''), role).toBe('visitor')
    }
})

// A deleted user has the role ''
test('a role that is not known gives a visitor', () => {
    for (const role of ['', 'superhero']) {
        expect(shareVisitorKind({ role }, 'editor'), role).toBe('visitor')
    }
})
