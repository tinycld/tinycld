import type { NotificationKind } from '@tinycld/core/server/notify/registry'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const self = {
    type: 'notestub_ready',
    package: 'notestub',
    access: 'self',
    isMutable: true,
} as const
const shared: NotificationKind = {
    ...self,
    type: 'notestub_shared',
    access: 'record',
    canRead: async () => true,
}
const mention = (pkg: string): NotificationKind => ({
    ...shared,
    type: 'comment_mention',
    package: pkg,
})

type Registry = typeof import('@tinycld/core/server/notify/registry') &
    typeof import('@tinycld/core/server/internal/notify/entries')
let registry: Registry

// The list is made one time for each start of the server code
beforeEach(async () => {
    vi.resetModules()
    registry = {
        ...(await import('@tinycld/core/server/notify/registry')),
        ...(await import('@tinycld/core/server/internal/notify/entries')),
    }
})

const provide = (kinds: readonly NotificationKind[], pkg = 'notestub') =>
    registry.provideNotificationKinds(pkg, kinds)

test('the kinds of a package are found by the package and the type', () => {
    provide([self, shared])
    expect(registry.kindOf('notestub', 'notestub_ready')).toBe(self)
    expect(registry.kindOf('notestub', 'notestub_shared')).toBe(shared)
    expect(registry.kindOf('notestub', 'notestub_gone')).toBeUndefined()
    expect(registry.kindOf('notestub', 'constructor')).toBeUndefined()
    expect(registry.kindOf('other', 'notestub_ready')).toBeUndefined()
})

test('the kinds of core are there without a call', () => {
    expect(registry.kindOf('core', 'automation')).toMatchObject({ access: 'self' })
    expect(registry.kindOf('core', 'automation_disabled')).toMatchObject({ access: 'self' })
    expect(registry.kindOf('core', 'core.web_form.delivery_failed')).toMatchObject({
        access: 'administrators',
    })
})

test('each package gives the shared type with its own answer', () => {
    const ofNotes = mention('notestub')
    const ofCards = mention('cards')
    provide([ofNotes])
    provide([ofCards], 'cards')
    expect(registry.kindOf('notestub', 'comment_mention')).toBe(ofNotes)
    expect(registry.kindOf('cards', 'comment_mention')).toBe(ofCards)
})

describe('an error stops the load', () => {
    test('a package cannot take a type of core', () => {
        const ofCore = { ...self, type: 'automation' }
        expect(() => provide([ofCore])).toThrow(/^notestub: .*'automation'/)
    })

    // The prefix alone does not find this one
    test('also not when its own name starts the type', () => {
        const ofCore = { ...self, type: 'automation_disabled', package: 'automation' }
        expect(() => provide([ofCore], 'automation')).toThrow(
            "automation: 'automation_disabled' is a type of core"
        )
    })

    test.each([
        ['a type of another package', { ...self, type: 'cards_ready' }, /'cards_ready'.*notestub_/],
        ['a type that is only the prefix', { ...self, type: 'notestub_' }, /'notestub_'/],
        ['a kind of another package', { ...self, package: 'cards' }, /'cards'/],
        ['the shared type with no record', { ...self, type: 'comment_mention' }, /comment_mention/],
        [
            'an unknown access',
            { ...self, access: 'all' } as unknown as NotificationKind,
            /'notestub_ready'.*'all'/,
        ],
        [
            'a record kind with no answer',
            { ...shared, canRead: undefined } as unknown as NotificationKind,
            /'notestub_shared'.*canRead/,
        ],
    ])('%s', (_name, kind, message) => {
        expect(() => provide([kind])).toThrow(message)
    })

    test('two kinds with one type', () => {
        expect(() => provide([self, { ...self, isMutable: false }])).toThrow(
            "notestub: two kinds have the type 'notestub_ready'"
        )
    })

    test('a name that is no package name', () => {
        const kind = { ...self, type: 'note_stub_ready', package: 'note_stub' }
        expect(() => provide([kind], 'note_stub')).toThrow("'note_stub' is no package name")
    })

    test('a second call of one package, and a call in the name of core', () => {
        provide([self])
        expect(() => provide([shared])).toThrow('notestub is registered')
        expect(() => provide([], 'core')).toThrow('core is registered')
    })

    test('a call after the first read', () => {
        registry.kindOf('notestub', 'notestub_ready')
        expect(() => provide([self])).toThrow(/^notestub: .*while the server code loads/)
    })

    test('the error names each problem, and nothing is added', () => {
        const foreign = { ...self, type: 'cards_ready' }
        expect(() => provide([self, foreign, { ...self, package: 'cards' }])).toThrow(
            /cards_ready[\s\S]*'cards'/
        )
        provide([self])
        expect(registry.kindOf('notestub', 'cards_ready')).toBeUndefined()
    })
})
