import { expect, test, vi } from 'vitest'
import { createPagePool } from './page-pool'

function setup() {
    const pool = createPagePool()
    const onMessage = vi.fn()
    const onLost = vi.fn()
    const view = { postMessage: vi.fn(), requestFocus: vi.fn() }
    const remove = pool.add({ key: 'a', html: '', scrollEnabled: false, onMessage, onLost })
    return { pool, onMessage, onLost, view, remove }
}

test('a message goes to the web view, and nowhere while there is none', () => {
    const { pool, view } = setup()
    expect(pool.post('a', 'x')).toBe(false)
    pool.attach('a', 1, view)
    expect(pool.post('a', 'x')).toBe(true)
    expect(pool.post('b', 'x')).toBe(false)
    expect(view.postMessage.mock.calls).toEqual([['x']])
})

test('an edit runs until the last page ends its own', () => {
    const { pool } = setup()
    const heard = vi.fn()
    pool.subscribe(heard)
    expect(pool.isEditing()).toBe(false)
    const endFirst = pool.startEdit()
    const endSecond = pool.startEdit()
    expect(pool.isEditing()).toBe(true)
    endFirst()
    endFirst()
    expect(pool.isEditing()).toBe(true)
    heard.mockReset()
    endSecond()
    expect(pool.isEditing()).toBe(false)
    expect(heard).toHaveBeenCalledOnce()
})

test('a message counts only from the page of the editor', () => {
    const { pool, onMessage } = setup()
    // iOS, and the two forms of Android
    for (const url of ['about:blank', 'null', '']) pool.receive('a', 1, url, url)
    pool.receive('a', 1, 'https://example.com/', 'bad')
    pool.receive('a', 1, 'about:srcdoc', 'bad')
    expect(onMessage.mock.calls).toEqual([['about:blank'], ['null'], ['']])
})

test('a page that stopped starts again, and nothing of the old one counts', () => {
    const { pool, onMessage, onLost, view } = setup()
    pool.attach('a', 1, view)
    pool.lose('a', 1)
    expect(pool.get()[0]?.boot).toBe(2)
    expect(pool.post('a', 'x')).toBe(false)
    pool.lose('a', 1)
    pool.receive('a', 1, 'about:blank', 'late')
    pool.attach('a', 1, view)
    expect(pool.post('a', 'x')).toBe(false)
    expect(onLost).toHaveBeenCalledOnce()
    expect(onMessage).not.toHaveBeenCalled()
})

test('a page that goes away and comes back at once is a new one', () => {
    const { pool, view, remove, onMessage, onLost } = setup()
    pool.attach('a', 1, view)
    remove()
    pool.add({ key: 'a', html: '', scrollEnabled: true, onMessage, onLost })
    const boot = pool.get()[0]?.boot ?? 0
    expect(boot).toBeGreaterThan(1)
    // The old web view ends after that
    pool.attach('a', 1, null)
    pool.receive('a', 1, 'about:blank', 'late')
    expect(onMessage).not.toHaveBeenCalled()
    pool.attach('a', boot, view)
    expect(pool.post('a', 'x')).toBe(true)
    pool.lose('a', boot)
    expect(pool.get()[0]?.boot).toBeGreaterThan(boot)
})

test('another color keeps the page, and the page still ends with its editor', () => {
    const { pool, view, remove } = setup()
    pool.attach('a', 1, view)
    pool.restyle('a', 'black')
    expect(pool.get()[0]).toMatchObject({ boot: 1, source: { backgroundColor: 'black' } })
    expect(pool.post('a', 'x')).toBe(true)
    remove()
    expect(pool.get()).toEqual([])
})

test('an editor hears of the layout of its own web view', () => {
    const { pool, onMessage, onLost } = setup()
    const onLayout = vi.fn()
    pool.add({ key: 'b', html: '', scrollEnabled: false, onMessage, onLost, onLayout })
    pool.noteLayout('a')
    expect(onLayout).not.toHaveBeenCalled()
    pool.noteLayout('b')
    expect(onLayout).toHaveBeenCalledOnce()
})

test('the end of an editor is no page that stopped', () => {
    const { pool, onLost, view, remove } = setup()
    pool.attach('a', 1, view)
    remove()
    pool.lose('a', 1)
    expect(pool.get()).toEqual([])
    expect(pool.post('a', 'x')).toBe(false)
    expect(onLost).not.toHaveBeenCalled()
})
