// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup, waitFor } from '@testing-library/react'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { useSeatUsage } from '@tinycld/core/client/lib/quota/use-seat-usage'
import { useStorageHeadroom } from '@tinycld/core/client/lib/quota/use-storage-headroom'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

// The order of the reads, which a spec cannot hold still

let server: TestServer
let db: Db

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

beforeEach(async () => {
    const { id, token } = await server.signIn({ role: 'owner' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
})

afterEach(() => {
    cleanup()
    db.close()
    vi.restoreAllMocks()
})

describe('useStorageHeadroom', () => {
    const free = (availableBytes: number) => ({ limited: true, availableBytes, scope: 'user' })

    /** Holds the calls: the test gives the answers. */
    function holdCalls() {
        const answers: ((value: unknown) => void)[] = []
        vi.spyOn(db.connection, 'call').mockImplementation(
            () => new Promise(resolve => answers.push(resolve))
        )
        return answers
    }

    test('a refresh during the first read gives the value after the write', async () => {
        const answers = holdCalls()
        const { result } = renderLiveHook(() => useStorageHeadroom(), { db })
        expect(answers).toHaveLength(1)

        await act(async () => result.current.refresh())
        await waitFor(() => expect(answers).toHaveLength(2))
        // The old read answers last
        await act(async () => answers[1]?.(free(10)))
        await act(async () => answers[0]?.(free(100)))
        await waitFor(() => expect(result.current.availableBytes).toBe(10))
    })

    test('a refresh during a later read gives the value after the write', async () => {
        const answers = holdCalls()
        const { result } = renderLiveHook(() => useStorageHeadroom(), { db })
        await act(async () => answers[0]?.(free(100)))
        await waitFor(() => expect(result.current.availableBytes).toBe(100))

        await act(async () => result.current.refresh())
        await act(async () => result.current.refresh())
        await waitFor(() => expect(answers).toHaveLength(3))
        await act(async () => answers[2]?.(free(10)))
        await act(async () => answers[1]?.(free(50)))
        await waitFor(() => expect(result.current.availableBytes).toBe(10))
    })
})

describe('useSeatUsage', () => {
    // The limit is there before the users are
    beforeEach(() => void vi.spyOn(db.connection, 'call').mockResolvedValue({ limit: 1 }))

    const unknown = { used: null, isAtLimit: false }

    test('has no number until the users are there', async () => {
        const { result, until } = renderLiveHook(() => useSeatUsage(), { db })
        expect(result.current).toMatchObject(unknown)
        await until(({ used }) => expect(used).toBeGreaterThan(0))
        await until(value => expect(value).toMatchObject({ limit: 1, isAtLimit: true }))
    })

    test('has no number when the users can no longer be read', async () => {
        const { until } = renderLiveHook(() => useSeatUsage(), { db })
        await until(({ isAtLimit }) => expect(isAtLimit).toBe(true))
        await until(
            value => expect(value).toMatchObject({ ...unknown, limit: 1 }),
            async () => db.close()
        )
    })
})
