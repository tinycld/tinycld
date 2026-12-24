import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
    createDraftStorage,
    type DeviceDraft,
    type KeyValues,
    MAX_DRAFT_LENGTH,
    MAX_TOTAL_LENGTH,
} from './draft-storage'

const DAY = 24 * 60 * 60 * 1000
const ada = { url: 'https://one.example', userId: 'ada' }
const bob = { url: 'https://one.example', userId: 'bob' }

/** The storage of one device. */
function newDevice() {
    const values = new Map<string, string>()
    const store: KeyValues = {
        keys: () => [...values.keys()],
        getItem: key => values.get(key) ?? null,
        setItem: vi.fn((key: string, value: string) => {
            values.set(key, value)
        }),
        removeItem: key => {
            values.delete(key)
        },
    }
    return { values, store }
}

const draft = (surfaceId: string, more: Partial<DeviceDraft> = {}): DeviceDraft => ({
    kind: 'text',
    surfaceId,
    id: `id of ${surfaceId}`,
    html: '<p>typed</p>',
    text: 'typed',
    began: { value: 'saved', written: 'saved' },
    at: Date.now(),
    isOlder: false,
    ...more,
})

let device = newDevice()
let onFailure = vi.fn()
/** A tab, or a start of the app. Two of them share the device. */
const openTab = () => createDraftStorage(() => device.store, onFailure)

beforeEach(() => {
    device = newDevice()
    onFailure = vi.fn()
    // The clock stands, so each write of a test is in the same millisecond
    vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

test('a draft comes back after a new start, for its own user', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    // The id of a surface can have each character
    const first = draft('notes:body: 1 ü\n')
    expect(tab.write(ada, first)).toBe(true)
    expect(openTab().list(ada)).toEqual([first])
    expect(openTab().list({ ...ada, url: 'https://two.example' })).toEqual([])
    expect(openTab().list(bob)).toEqual([])
})

test('each draft has an entry of its own, and the last one that writes wins', () => {
    const [one, two] = [openTab(), openTab()]
    one.setUser(ada.url, ada.userId)
    one.write(ada, draft('a'))
    two.write(ada, draft('b'))
    two.write(ada, draft('a', { id: 'second', text: 'newer' }))
    // Oldest first: the last write is the one of "a"
    expect(one.list(ada).map(({ surfaceId, text }) => [surfaceId, text])).toEqual([
        ['b', 'typed'],
        ['a', 'newer'],
    ])
})

/** Writes three messages and gives the order in which another tab lists them. */
function orderOfMessages(beforeEachWrite: () => void) {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    // Not in the order of the names
    for (const id of ['m2', 'm3', 'm1']) {
        beforeEachWrite()
        tab.write(ada, draft('a', { kind: 'sent', id }))
    }
    return openTab()
        .list(ada)
        .map(({ id }) => id)
}

test('drafts of one millisecond are in the order of their writes', () => {
    // A browser gives the keys in an order of its own
    const { keys } = device.store
    device.store.keys = () => keys().sort()
    expect(orderOfMessages(() => {})).toEqual(['m2', 'm3', 'm1'])
})

test('a clock that goes back changes no order: the last write is the last draft', () => {
    expect(orderOfMessages(() => vi.setSystemTime(Date.now() - DAY))).toEqual(['m2', 'm3', 'm1'])
})

test('two tabs that write at the same moment have the same number, and each read gives one order', () => {
    const [one, other] = [openTab(), openTab()]
    one.setUser(ada.url, ada.userId)
    const { keys, setItem } = device.store
    // The other tab writes between the read of the numbers and the write of this one
    device.store.setItem = (key, value) => {
        device.store.setItem = setItem
        other.write(ada, draft('a'))
        setItem(key, value)
    }
    one.write(ada, draft('b'))
    const orders = [...device.values.values()].flatMap(raw => /"order":\d+/.exec(raw) ?? [])
    expect(orders).toEqual(['"order":1', '"order":1'])
    const names = () => one.list(ada).map(({ surfaceId }) => surfaceId)
    expect(names()).toEqual(['a', 'b'])
    device.store.keys = () => keys().reverse()
    expect(names()).toEqual(['a', 'b'])
    // The next write is after both
    one.write(ada, draft('a'))
    expect(names()).toEqual(['b', 'a'])
})

test('a write reads each draft of the user one time', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    for (const name of ['a', 'b', 'c']) tab.write(ada, draft(name))
    const getItem = vi.spyOn(device.store, 'getItem')
    tab.write(ada, draft('a'))
    const read = getItem.mock.calls.map(([key]) => key).filter(key => /^tinycld_draft /.test(key))
    expect(read.map(key => key.at(-1)).sort()).toEqual(['a', 'b', 'c'])
})

test('the end of an older edit does not remove the text of a newer one', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    tab.write(ada, draft('a', { id: 'newer' }))
    tab.remove(ada, draft('a', { id: 'older' }))
    expect(tab.list(ada)).toHaveLength(1)
    tab.remove(ada, draft('a', { id: 'newer' }))
    expect(tab.list(ada)).toEqual([])
})

test('messages that did not go out are beside the text of their box', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    tab.write(ada, draft('a', { kind: 'reply' }))
    tab.write(ada, draft('a', { kind: 'sent', id: 'm1' }))
    tab.write(ada, draft('a', { kind: 'sent', id: 'm2' }))
    tab.write(ada, draft('b'))
    expect(tab.list(ada)).toHaveLength(4)
    tab.removeSurface(ada, 'a')
    expect(tab.list(ada).map(({ surfaceId }) => surfaceId)).toEqual(['b'])
})

test('the end of a session removes each draft of the user, and a late write brings none back', () => {
    const [one, other] = [openTab(), openTab()]
    one.setUser(ada.url, ada.userId)
    one.write(ada, draft('a'))
    other.write(ada, draft('b'))
    one.setUser(ada.url, null)
    expect(device.values.size).toBe(0)
    // The other tab did not hear of the sign-out yet
    expect(other.write(ada, draft('b'))).toBe(false)
    one.setUser(bob.url, bob.userId)
    expect(other.write(ada, draft('b'))).toBe(false)
    expect(other.list(bob)).toEqual([])
    expect([...device.values.keys()].join()).not.toContain('ada')
})

test('another user of the same server removes the drafts of the one before', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    tab.write(ada, draft('a'))
    tab.setUser(bob.url, bob.userId)
    expect(tab.list(ada)).toEqual([])
    expect(JSON.stringify([...device.values])).not.toContain('typed')
})

test('the end of a session on one server keeps the drafts of another server', () => {
    const tab = openTab()
    const elsewhere = { url: 'https://one.example:8443', userId: 'ada' }
    for (const { url, userId } of [ada, elsewhere]) tab.setUser(url, userId)
    tab.write(ada, draft('a'))
    tab.write(elsewhere, draft('a'))
    tab.setUser(ada.url, null)
    expect(tab.list(ada)).toEqual([])
    expect(tab.list(elsewhere)).toHaveLength(1)
})

test('the start removes what is older than 30 days, and what has another form', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    tab.write(ada, draft('old'))
    const [oldKey] = [...device.values.keys()].filter(key => key.endsWith('old'))
    vi.advanceTimersByTime(29 * DAY)
    tab.write(ada, draft('new'))
    const [newKey] = [...device.values.keys()].filter(key => key.endsWith('new'))
    const written = device.values.get(newKey) ?? ''
    device.values.set(`${newKey}1`, 'no json')
    device.values.set(`${newKey}2`, JSON.stringify({ ...JSON.parse(written), form: 0 }))
    device.values.set(`${newKey}3`, JSON.stringify({ ...JSON.parse(written), html: 5 }))
    device.values.set(`${newKey}4`, 'null')
    device.values.set('of another part', 'no json')

    openTab().clean()
    expect([...device.values.keys()].filter(key => key.includes('new'))).toEqual([newKey])
    expect(device.values.has(oldKey)).toBe(true)
    vi.advanceTimersByTime(2 * DAY)
    expect(
        openTab()
            .list(ada)
            .map(({ surfaceId }) => surfaceId)
    ).toEqual(['new'])
    openTab().clean()
    expect(device.values.has(oldKey)).toBe(false)
    expect(device.values.has('of another part')).toBe(true)
    expect(onFailure).not.toHaveBeenCalled()
})

const textsOf = (tab: ReturnType<typeof openTab>) =>
    tab.list(ada).map(({ surfaceId, text, isOlder }) => [surfaceId, text, isOlder])

test('a text that is too long leaves the copy of before, which is older now', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    tab.write(ada, draft('a'))
    tab.write(ada, draft('b'))
    const html = 'x'.repeat(MAX_DRAFT_LENGTH + 1)
    expect(tab.write(ada, draft('a', { html }))).toBe(false)
    expect(tab.write(ada, draft('a', { html }))).toBe(false)
    expect(textsOf(openTab())).toEqual([
        ['a', 'typed', true],
        ['b', 'typed', false],
    ])
    expect(onFailure.mock.calls).toEqual([['too long']])
    expect(tab.write(ada, draft('a', { text: 'shorter' }))).toBe(true)
    expect(textsOf(tab)).toContainEqual(['a', 'shorter', false])
})

test('a full storage takes the mark of the older copy, because the mark needs no space', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    // The kind of a reply changes with its text
    tab.write(ada, draft('a', { kind: 'reply', text: 'older "é"\n' }))
    // As a browser: it still takes a value that is not longer than the one of before
    vi.mocked(device.store.setItem).mockImplementation((key, value) => {
        if (value.length > (device.values.get(key) ?? '').length) {
            throw new DOMException('full', 'QuotaExceededError')
        }
        device.values.set(key, value)
    })
    expect(tab.write(ada, draft('a', { text: null, html: 'more'.repeat(50) }))).toBe(false)
    expect(textsOf(tab)).toEqual([['a', 'older "é"\n', true]])
})

test('a storage that takes nothing at all keeps the copy, with no mark', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    tab.write(ada, draft('a', { text: 'older' }))
    vi.mocked(device.store.setItem).mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError')
    })
    expect(tab.write(ada, draft('a'))).toBe(false)
    expect(textsOf(tab)).toEqual([['a', 'older', false]])
    expect(onFailure.mock.calls).toEqual([['QuotaExceededError']])
})

test('a message that the device does not take changes nothing of its box', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    tab.write(ada, draft('a', { kind: 'reply' }))
    vi.mocked(device.store.setItem).mockImplementationOnce(() => {
        throw new DOMException('full', 'QuotaExceededError')
    })
    expect(tab.write(ada, draft('a', { kind: 'sent', id: 'm1' }))).toBe(false)
    expect(textsOf(tab)).toEqual([['a', 'typed', false]])
})

test('a write that fails takes the place of no other draft', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    const html = 'x'.repeat(MAX_DRAFT_LENGTH)
    const count = Math.floor(MAX_TOTAL_LENGTH / MAX_DRAFT_LENGTH)
    for (let at = 1; at <= count; at++) tab.write(ada, draft(`surface ${at}`, { html }))
    const before = tab.list(ada).length
    vi.mocked(device.store.setItem).mockImplementationOnce(() => {
        throw new DOMException('full', 'QuotaExceededError')
    })
    expect(tab.write(ada, draft('one more', { html }))).toBe(false)
    expect(tab.list(ada)).toHaveLength(before)
})

test('a tab that is late writes nothing while another user takes the place', () => {
    const [one, late] = [openTab(), openTab()]
    one.setUser(ada.url, ada.userId)
    one.write(ada, draft('a'))
    const { removeItem } = device.store
    const wrote: boolean[] = []
    device.store.removeItem = key => {
        removeItem(key)
        if (key.endsWith(' a')) wrote.push(late.write(ada, draft('late')))
    }
    one.setUser(bob.url, bob.userId)
    expect(wrote).toEqual([false])
    expect([...device.values.keys()].join()).not.toContain('ada')
})

test('all drafts of a user have a limit, and the oldest goes first', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    const html = 'x'.repeat(MAX_DRAFT_LENGTH)
    const count = Math.floor(MAX_TOTAL_LENGTH / MAX_DRAFT_LENGTH) + 1
    for (let nth = 1; nth <= count; nth++) {
        // Not in the order of the names, and the clock goes back
        const draftOfNow = draft(`surface ${count - nth}`, { html, at: Date.now() - nth })
        expect(tab.write(ada, draftOfNow)).toBe(true)
    }
    const names = tab.list(ada).map(({ surfaceId }) => surfaceId)
    expect(names).not.toContain(`surface ${count - 1}`)
    expect(names).toContain('surface 0')
    const length = [...device.values.values()].join('').length
    expect(length).toBeLessThanOrEqual(MAX_TOTAL_LENGTH + ada.userId.length)
})

test('a new write of a long draft does not count its own copy of before', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    // One copy and the other draft are below the limit, and two copies are above it
    const text = 'x'.repeat(MAX_TOTAL_LENGTH * 0.6)
    expect(tab.write(ada, draft('other'))).toBe(true)
    expect(tab.write(ada, draft('long', { text }))).toBe(true)
    expect(tab.write(ada, draft('long', { text }))).toBe(true)
    expect(tab.list(ada).map(({ surfaceId }) => surfaceId)).toEqual(['other', 'long'])
})

test('a full storage is one failure, until a write works again', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    const full = () => {
        throw new DOMException('Setting the value of "typed" exceeded', 'QuotaExceededError')
    }
    vi.mocked(device.store.setItem).mockImplementationOnce(full).mockImplementationOnce(full)
    expect(tab.write(ada, draft('a'))).toBe(false)
    expect(tab.write(ada, draft('a'))).toBe(false)
    // The name of the error only: its message can have the value in it
    expect(onFailure.mock.calls).toEqual([['QuotaExceededError']])
    expect(tab.write(ada, draft('a'))).toBe(true)
    vi.mocked(device.store.setItem).mockImplementationOnce(full)
    tab.write(ada, draft('a'))
    expect(onFailure).toHaveBeenCalledTimes(2)
})

test('a storage that the browser blocks is one failure, and nothing throws', () => {
    const tab = createDraftStorage(() => {
        throw new DOMException('denied', 'SecurityError')
    }, onFailure)
    tab.clean()
    tab.setUser(ada.url, ada.userId)
    expect(tab.write(ada, draft('a'))).toBe(false)
    expect(tab.list(ada)).toEqual([])
    tab.remove(ada, draft('a'))
    tab.removeSurface(ada, 'a')
    expect(onFailure.mock.calls).toEqual([['SecurityError']])
})

test('a key names its draft', () => {
    const tab = openTab()
    tab.setUser(ada.url, ada.userId)
    tab.write(ada, draft('a b', { kind: 'sent', id: 'm1' }))
    const key = [...device.values.keys()].find(name => name.endsWith('a b')) ?? ''
    expect(tab.placeOf(ada, key)).toEqual({ kind: 'sent', id: 'm1', surfaceId: 'a b' })
    expect(tab.placeOf(bob, key)).toBeNull()
    expect(tab.placeOf(ada, 'tinycld_servers')).toBeNull()
})
