// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup } from '@testing-library/react'
import { useNotificationPreferences } from '@tinycld/core/client/internal/lib/notify/use-notification-preferences'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { openDb } from '@tinycld/core/client/lib/data'
import { useNotificationType } from '@tinycld/core/client/lib/notify/use-notification-type'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, expect, onTestFinished, test } from 'vitest'

let server: TestServer
beforeAll(async () => {
    server = await startCoreServer()
})
afterAll(() => server?.stop())
afterEach(() => {
    cleanup()
})

test('a type is on until the user switches it off, and the answer is live', async () => {
    const { id, token } = await server.signIn()
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const view = renderLiveHook(
        () => ({
            widgets: useNotificationType('widgets_due'),
            other: useNotificationType('widgets_other'),
            preferences: useNotificationPreferences(),
        }),
        { db }
    )
    expect(view.result.current.widgets).toEqual({ isOn: true, isReady: false })
    await view.until(({ widgets }) => expect(widgets).toEqual({ isOn: true, isReady: true }))

    act(() => view.result.current.preferences.setTypeOn('widgets_due', false))
    await view.until(({ widgets }) => expect(widgets).toEqual({ isOn: false, isReady: true }))
    expect(view.result.current.other).toEqual({ isOn: true, isReady: true })

    act(() => view.result.current.preferences.setTypeOn('widgets_due', true))
    await view.until(({ widgets }) => expect(widgets.isOn).toBe(true))
})
