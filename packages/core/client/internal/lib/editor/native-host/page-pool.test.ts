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

test('another color keeps the page, and the page still ends with its editor', () => {
    const { pool, view, remove } = setup()
    pool.attach('a', 1, view)
    pool.restyle('a', 'black')
    expect(pool.get()[0]).toMatchObject({ boot: 1, source: { backgroundColor: 'black' } })
    expect(pool.post('a', 'x')).toBe(true)
    remove()
    expect(pool.get()).toEqual([])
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
