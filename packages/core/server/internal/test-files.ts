import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { vi } from 'vitest'

export interface FileServer {
    server: TestServer
    /** A directory for the files of the test itself. */
    directory: string
    /** The names of the files that the server holds for a user, from its database: no route lists them. */
    namesOwnedBy: (userId: string | undefined) => string[]
    stop: () => Promise<void>
}

/** `startCoreServer`, for a test that must know which files the server holds. */
export async function startFileServer(): Promise<FileServer> {
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-upload-'))
    // The server makes its data directory here. The next server must not: there is one database in `directory`.
    vi.stubEnv('TMPDIR', directory)
    const server = await startCoreServer()
    vi.unstubAllEnvs()

    function namesOwnedBy(userId: string | undefined): string[] {
        const [path] = globSync(join(directory, '*/db/data.sqlite'))
        const database = new DatabaseSync(path, { readOnly: true })
        try {
            const files = database.prepare('SELECT name FROM _files WHERE owner = ?')
            return files.all(userId ?? '').map(({ name }) => String(name))
        } finally {
            database.close()
        }
    }

    async function stop() {
        await server.stop()
        rmSync(directory, { recursive: true, force: true })
    }

    return { server, directory, namesOwnedBy, stop }
}
