// The files that a user picked, and their uploads, must not be there for the next user of the app.
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession } from '@tinycld/core/client/lib/session'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { usePendingFiles } from '../web-forms/pending-files-store'
import { useFileUploads } from './file-uploads-store'

vi.mock('@tinycld/core/client/internal/lib/token-storage', () => {
    const tokens = new Map<string, string | null>()
    return {
        tokenStorage: {
            get: async (key: string) => tokens.get(key) ?? null,
            set: async (key: string, value: string | null) => void tokens.set(key, value),
        },
    }
})

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
    setActiveServer(server.url)
})

afterAll(async () => {
    setActiveServer(null)
    await server?.stop()
})

test('a sign-out drops the picked files and the uploads', async () => {
    await currentSession()?.signIn('user@tinycld.org', 'TestUser1234!')
    const picked = { name: 'a.txt', type: 'text/plain', size: 1, file: new File(['a'], 'a.txt') }
    usePendingFiles.getState().add([picked])
    useFileUploads.getState().start('widget/doc', {
        phase: 'failed',
        part: 0,
        cancel: () => {},
        picked: [picked],
        sent: new Map(),
    })
    await currentSession()?.auth.signOut()
    await untilPasses(() => {
        expect(usePendingFiles.getState().files).toEqual({})
        expect(useFileUploads.getState().uploads).toEqual({})
    })
})
