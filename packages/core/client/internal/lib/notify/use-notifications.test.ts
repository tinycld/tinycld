// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import {
    unreadText,
    useNewestNotifications,
    useNotificationMutations,
    useUnreadCount,
} from '@tinycld/core/client/internal/lib/notify/use-notifications'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { MANY_UNREAD } from '@tinycld/core/server/internal/notify/seed-rows'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'

let server: TestServer
beforeAll(async () => {
    server = await startCoreServer('test-notifications')
})
afterAll(() => server?.stop())

let notices: ErrorNotice[]
let stopNotices: () => void
beforeEach(() => {
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})
afterEach(() => {
    cleanup()
    stopNotices()
})

async function openAs(email: string) {
    const { id, token } = await server.signInAs(email)
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db: Db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const write = vi.spyOn(db.connection, 'write')
    /** The text of the bell in each render. */
    const bellTexts: string[] = []
    const view = renderLiveHook(
        () => {
            const unread = useUnreadCount()
            bellTexts.push(unreadText(unread))
            return {
                unread,
                list: useNewestNotifications(),
                ...useNotificationMutations(),
            }
        },
        { db }
    )
    await view.until(({ list }) => expect(list.isReady).toBe(true))
    return { ...view, write, bellTexts }
}

test.each([
    [0, ''],
    [1, '1'],
    [99, '99'],
    [100, '99+'],
    [101, '99+'],
])('the text of %i unread rows is "%s"', (count, text) => {
    expect(unreadText(count)).toBe(text)
})

// One test, because the seed has the rows for one user, and the order counts
test('the reads have a limit, and "Mark all read" reaches the rows after it', async () => {
    const { until, result, write, bellTexts } = await openAs('collaborator@tinycld.org')
    await until(({ unread }) => expect(unreadText(unread)).toBe('99+'))
    const { rows } = result.current.list
    expect(rows).toHaveLength(50)
    const times = rows.map(({ created_at }) => created_at)
    expect(times).toEqual(times.toSorted((a, b) => b - a))

    const [newest, second] = rows
    bellTexts.length = 0
    act(() => result.current.dismiss.mutate(newest.id))
    await until(({ list, dismiss }) => {
        expect(dismiss.isSuccess).toBe(true)
        expect(list.rows[0].id).toBe(second.id)
        expect(list.rows).toHaveLength(50)
    })
    // The next row comes from the server only later, and the bell must not count one less until then
    expect(new Set(bellTexts)).toEqual(new Set(['99+']))

    write.mockClear()
    act(() => result.current.markAllRead.mutate(second.created_at))
    await until(({ unread, markAllRead }) => {
        expect(markAllRead.isSuccess).toBe(true)
        expect(unread).toBe(0)
    })
    const sizes = write.mock.calls.map(([operations]) => operations.length)
    expect(sizes).toEqual([200, MANY_UNREAD - 1 - 200])
    expect(result.current.list.rows).toHaveLength(50)
    expect(notices).toEqual([])
})

test('a row that comes after the press stays unread, and a row that is gone gives no error', async () => {
    const { until, result } = await openAs('user@tinycld.org')
    const [row, second] = result.current.list.rows
    // As a press before the newest row came
    act(() => result.current.markAllRead.mutate(second.created_at))
    await until(({ unread, markAllRead }) => {
        expect(markAllRead.isSuccess).toBe(true)
        expect(unread).toBe(1)
    })
    expect(result.current.list.rows[0]).toMatchObject({ id: row.id, is_read: false })

    act(() => {
        result.current.dismiss.mutate(row.id)
        result.current.markRead.mutate('01JRVE5SEEDEDRVE000000000Z')
    })
    await until(({ dismiss, markRead }) => {
        expect(dismiss.isSuccess).toBe(true)
        expect(markRead.isSuccess).toBe(true)
    })
    expect(notices).toEqual([])
})
