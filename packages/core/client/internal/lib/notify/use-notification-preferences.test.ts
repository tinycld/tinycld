// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { useNotificationPreferences } from '@tinycld/core/client/internal/lib/notify/use-notification-preferences'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { openDb } from '@tinycld/core/client/lib/data'
import { useUserPreference } from '@tinycld/core/client/lib/use-user-preference'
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
    server = await startCoreServer()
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

type User = Awaited<ReturnType<TestServer['signIn']>>

/** One tab of the user. */
async function openTab({ id, token }: User) {
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const write = vi.spyOn(db.connection, 'write')
    const view = renderLiveHook(
        () => ({ ...useNotificationPreferences(), other: useUserPreference('core', 'other', '') }),
        { db }
    )
    await view.until(({ isReady }) => expect(isReady).toBe(true))
    const settled = async () => {
        // A mutation sends its write some microtasks after the call, so at first there is nothing to wait for
        await act(() => new Promise(done => setTimeout(done)))
        await act(() => Promise.allSettled(write.mock.results.map(({ value }) => value)))
    }
    const set = (type: string, isOn: boolean) => view.result.current.setTypeOn(type, isOn)
    const off = () => [...view.result.current.offTypes].toSorted()
    return { ...view, settled, set, off }
}

test('each type is on, and two fast changes of two types both stay', async () => {
    const user = await server.signIn()
    const tab = await openTab(user)
    expect(tab.off()).toEqual([])
    act(() => {
        tab.set('automation', false)
        tab.set('comment_mention', false)
    })
    await tab.until(({ offTypes }) => expect(offTypes.size).toBe(2))
    await tab.settled()
    const later = await openTab(user)
    expect(later.off()).toEqual(['automation', 'comment_mention'])
    act(() => later.set('automation', true))
    await tab.until(({ offTypes }) => expect([...offTypes]).toEqual(['comment_mention']))
    expect(notices).toEqual([])
})

test('fast changes of one type end with the last one', async () => {
    const user = await server.signIn()
    const tab = await openTab(user)
    act(() => {
        for (const isOn of [false, true, false]) tab.set('automation', isOn)
    })
    await tab.settled()
    expect((await openTab(user)).off()).toEqual(['automation'])
    expect(notices).toEqual([])
})

test('two tabs that make the same change give no error', async () => {
    const user = await server.signIn()
    const tabs = [await openTab(user), await openTab(user)]
    for (const isOn of [false, true]) {
        act(() => {
            for (const tab of tabs) tab.set('automation', isOn)
        })
        for (const tab of tabs) await tab.settled()
        for (const tab of tabs) {
            await tab.until(({ offTypes }) => expect(offTypes.has('automation')).toBe(!isOn))
        }
    }
    expect(notices).toEqual([])
})

test('other preferences are no switch, and another user has own switches', async () => {
    const tab = await openTab(await server.signIn())
    act(() => {
        tab.result.current.other[1]('off:automation')
        tab.set('automation_disabled', false)
    })
    await tab.until(({ offTypes }) => expect([...offTypes]).toEqual(['automation_disabled']))
    await tab.settled()
    expect((await openTab(await server.signIn())).off()).toEqual([])
})
