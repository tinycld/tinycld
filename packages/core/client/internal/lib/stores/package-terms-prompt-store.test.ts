import { usePackageTermsPromptStore } from '@tinycld/core/client/internal/lib/stores/package-terms-prompt-store'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const hasPrompted = () => usePackageTermsPromptStore.getState().hasPrompted
const markPrompted = () => usePackageTermsPromptStore.getState().markPrompted()

describe('usePackageTermsPromptStore', () => {
    beforeEach(() => {
        usePackageTermsPromptStore.setState({ hasPrompted: false })
    })

    it('has not asked when the app loads', () => {
        expect(usePackageTermsPromptStore.getInitialState().hasPrompted).toBe(false)
    })

    it('keeps the mark, with one change of the state only', () => {
        const states: boolean[] = []
        const stop = usePackageTermsPromptStore.subscribe(s => states.push(s.hasPrompted))
        markPrompted()
        markPrompted()
        stop()
        expect(hasPrompted()).toBe(true)
        expect(states).toEqual([true])
    })
})

describe('the next user', () => {
    let server: TestServer

    beforeAll(async () => {
        server = await startCoreServer()
        setActiveServer(server.url)
    })

    afterAll(async () => {
        setActiveServer(null)
        await server?.stop()
    })

    it('is asked again', async () => {
        await currentSession()?.signIn('user@tinycld.org', 'TestUser1234!')
        markPrompted()
        await currentSession()?.auth.signOut()
        expect(hasPrompted()).toBe(false)
    })
})
