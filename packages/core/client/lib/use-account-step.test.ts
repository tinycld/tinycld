import { type AccountStep, useAccountStep } from '@tinycld/core/client/lib/auth'
import { currentDb, type Db } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, type Session } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const OWNER = 'user@tinycld.org'
const MEMBER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'

let server: TestServer
let session: Session

beforeAll(async () => {
    server = await startCoreServer()
    setActiveServer(server.url)
    const opened = currentSession()
    if (opened === null) throw new Error('the app has no session')
    session = opened
})

afterAll(async () => {
    setActiveServer(null)
    await server?.stop()
})

beforeEach(async () => {
    await session.auth.signOut()
    await session.signIn(OWNER, PASSWORD)
})

/** The step of a screen of the user who is signed in now. */
function stepOfScreen(): AccountStep {
    const db = currentDb() as Db
    const steps: AccountStep[] = []
    const Screen = () => {
        steps.push(useAccountStep())
        return null
    }
    renderToString(createElement(DbProvider, { db }, createElement(Screen)))
    return steps[0]
}

test('a step changes the account of the user of the screen', async () => {
    const step = stepOfScreen()
    const { name } = await step(auth => auth.updateProfile({ name: 'First Owner' }))
    expect(name).toBe('First Owner')
})

test('a refusal has a text for the user', async () => {
    const wrong = stepOfScreen()(auth => auth.reauth({ password: 'not the password' }))
    await expect(wrong).rejects.toMatchObject({ name: 'SignInError', code: 'invalid_credentials' })
})

test('a step that starts after a change of the user sends nothing', async () => {
    const step = stepOfScreen()
    await session.auth.signOut()
    const work = vi.fn(async () => {})
    await expect(step(work)).rejects.toMatchObject({ code: 'other_user' })

    await session.signIn(MEMBER, PASSWORD)
    await expect(step(work)).rejects.toMatchObject({ code: 'other_user' })
    expect(work).not.toHaveBeenCalled()
})

test('it stays closed when the same user signs in again', async () => {
    const step = stepOfScreen()
    await session.auth.signOut()
    await session.signIn(OWNER, PASSWORD)
    const work = vi.fn(async () => {})
    await expect(step(work)).rejects.toMatchObject({ code: 'other_user' })
    expect(work).not.toHaveBeenCalled()
})
