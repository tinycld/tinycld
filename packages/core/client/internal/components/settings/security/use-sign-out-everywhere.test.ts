// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
// No screen of the app starts the work as another user, so no spec can reach this
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import { cleanup } from '@testing-library/react'
import { useSignOutEverywhere } from '@tinycld/core/client/internal/components/settings/security/sign-out-everywhere'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { openDb } from '@tinycld/core/client/lib/data'
import { startCoreServer } from '@tinycld/core/server/internal/test-server'
import { expect, onTestFinished, test } from 'vitest'

const PASSWORD = 'AdminPass1234!'

test('the button is not there while an administrator works as the user', async () => {
    const server = await startCoreServer()
    onTestFinished(() => server.stop())
    const { id } = await server.signIn({ role: 'member' })
    const auth = createAuth({
        url: server.url,
        storage: memoryStorage(),
        plainStorage: memoryStorage(),
    })
    await auth.signIn('admin@tinycld.org', PASSWORD)
    await auth.reauth({ password: PASSWORD })
    const db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const hasButton = () => {
        const { result } = renderLiveHook(useSignOutEverywhere, { db })
        const has = result.current !== null
        cleanup()
        return has
    }

    expect(hasButton()).toBe(true)
    await auth.impersonate(id)
    expect(hasButton()).toBe(false)
})
