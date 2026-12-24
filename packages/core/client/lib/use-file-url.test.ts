// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { onlineManager } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import type { Db } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import type { ServerFetch } from '@tinycld/core/client/lib/server-fetch'
import { useFileUrl } from '@tinycld/core/client/lib/use-file-url'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

// The one-minute pause between two renewals, which a spec cannot wait for. `tests/e2e/avatar.spec.ts` has the picture.

const HOUR_MS = 60 * 60 * 1000

beforeEach(() => {
    vi.useFakeTimers()
})

afterEach(() => {
    cleanup()
    vi.useRealTimers()
})

/** A user whose server signs each file, for one hour. `asked` has the id of each request. */
function makeUser() {
    const asked: string[] = []
    const fetch: ServerFetch = async (_path, init) => {
        const [id] = JSON.parse(String(init?.body)).ids
        asked.push(id)
        const url = `https://files.test/api/files/${id}?exp=1&sig=${asked.length}`
        return Response.json({ urls: { [id]: url }, expiresAt: Date.now() + HOUR_MS })
    }
    // The hook reads no record, so the context has no connection
    const db = {
        url: 'https://files.test',
        queryClient: createQueryClient(),
        context: {},
        isClosed: false,
        closed: new AbortController().signal,
        fetch,
    } as unknown as Db
    return { db, asked }
}

const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

async function show({ db }: { db: Db }, id: string) {
    const view = renderHook((props: { id: string }) => useFileUrl(props.id), {
        initialProps: { id },
        wrapper: ({ children }: { children: ReactNode }) =>
            createElement(DbProvider, { db }, children),
    })
    await after(100)
    expect(view.result.current.url).toContain(`/api/files/${id}?`)
    const renew = async () => {
        let given: string | null | undefined
        act(() => {
            view.result.current.renew().then(url => {
                given = url
            })
        })
        await after(0)
        return given
    }
    return { ...view, renew }
}

test('a second renewal waits for the end of the minute, and another file does not', async () => {
    const user = makeUser()
    const { result, rerender, renew } = await show(user, 'a')
    expect(user.asked).toEqual(['a'])
    await renew()
    expect(user.asked).toEqual(['a', 'a'])
    await after(100)
    expect(result.current.url).toContain('sig=2')

    await after(58_900)
    await renew()
    expect(user.asked).toHaveLength(2)
    await after(2_000)
    await renew()
    expect(user.asked).toEqual(['a', 'a', 'a'])

    rerender({ id: 'b' })
    await after(100)
    await renew()
    expect(user.asked).toEqual(['a', 'a', 'a', 'b', 'b'])
})

test('a renewal gives the new URL, or null when it does not ask', async () => {
    const { renew } = await show(makeUser(), 'a')
    expect(await renew()).toContain('sig=2')
    expect(await renew()).toBeNull()
})

test('a renewal that fails does not start the minute', async () => {
    const user = makeUser()
    let isBroken = false
    const fetch: ServerFetch = async (path, init) => {
        if (!isBroken) return user.db.fetch(path, init)
        user.asked.push('failed')
        throw new FerrobaseError('not_found', 'no file')
    }
    const { result } = await show({ db: { ...user.db, fetch } }, 'a')
    isBroken = true
    const given: (string | null)[] = []
    const renew = async (ms: number) => {
        act(() => void result.current.renew().then(url => given.push(url)))
        await after(ms)
    }
    // The query has its own tries, which end in this time
    await renew(30_000)
    expect(user.asked).toContain('failed')
    // Not the old URL, which does not work
    expect(given).toEqual([null])

    isBroken = false
    await renew(100)
    expect(given[1]).toMatch(/sig=(?!1$)/)
    // This one came, so the minute starts
    await renew(100)
    expect(given[2]).toBeNull()
})

test('with no network, it tells that the request waits, and the URL comes when the network is back', async () => {
    const user = makeUser()
    const { result } = await show(user, 'a')
    expect(result.current.isPaused).toBe(false)
    onTestFinished(() => onlineManager.setOnline(true))
    onlineManager.setOnline(false)
    const given: (string | null)[] = []
    const renew = async () => {
        act(() => void result.current.renew().then(url => given.push(url)))
        await after(100)
    }
    await renew()
    await renew()
    expect(result.current.isPaused).toBe(true)
    expect(given).toEqual([])

    act(() => onlineManager.setOnline(true))
    await after(100)
    expect(result.current.isPaused).toBe(false)
    // One request for the two calls
    expect(user.asked).toEqual(['a', 'a'])
    expect(given).toEqual([expect.stringContaining('sig=2'), expect.stringContaining('sig=2')])
})

test('with no URL, each renewal asks: only a person starts it then', async () => {
    const user = makeUser()
    let isBroken = true
    const fetch: ServerFetch = async (path, init) => {
        if (!isBroken) return user.db.fetch(path, init)
        user.asked.push('failed')
        throw new FerrobaseError('not_found', 'no file')
    }
    const db: Db = { ...user.db, fetch }
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(DbProvider, { db }, children)
    const { result } = renderHook(() => useFileUrl('a'), { wrapper })
    // The query has its own tries
    await after(60_000)
    expect(result.current).toMatchObject({ url: null, isError: true })
    for (const isLast of [false, true]) {
        isBroken = !isLast
        const count = user.asked.length
        act(() => void result.current.renew())
        await after(60_000 / 2)
        expect(user.asked.length).toBeGreaterThan(count)
    }
    expect(result.current.url).toContain('/api/files/a?')
})

test('each place that shows a file shares its minute, also one that mounts later', async () => {
    const user = makeUser()
    const first = await show(user, 'a')
    const second = await show(user, 'a')
    await first.renew()
    await second.renew()
    expect(user.asked).toEqual(['a', 'a'])

    first.unmount()
    second.unmount()
    const later = await show(user, 'a')
    await later.renew()
    expect(user.asked).toEqual(['a', 'a'])

    const other = makeUser()
    const ofOther = await show(other, 'a')
    await ofOther.renew()
    expect(other.asked).toEqual(['a', 'a'])
})
