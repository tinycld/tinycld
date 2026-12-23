// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import type { Db } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import type { ServerFetch } from '@tinycld/core/client/lib/server-fetch'
import { useFileUrl } from '@tinycld/core/client/lib/use-file-url'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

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
        act(() => view.result.current.renew())
        await after(0)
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
