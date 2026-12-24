import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import { vi } from 'vitest'

/** The memory of a call, in MiB. It is the default of the server, and here a fixed value: the environment can change it. */
const CALL_MEMORY = 16
const KIB = 1024

// The buffer is one allocation, and the engine counts its size. So the largest one that a call can hold is the memory that
// the engine, the server code of core and this package leave.
const SERVER = `
import { routes } from 'ferrobase:server'

routes.post(
    '/hold',
    async request => {
        const held = new Uint8Array(Number(await request.text()))
        return new Response(String(held.length))
    },
    { public: true }
)
`

/**
 * The memory in KiB that a route call has for its data, in an app with only core and a package with one small route. Each
 * new runtime loads the server code of all packages, and that code counts against the memory of the call.
 *
 * The count of the engine gives the number, not the memory or the load of the machine. It is the same in each run on one
 * system. On Linux it is less than on macOS: there the engine adds 8 bytes to each allocation (`MALLOC_OVERHEAD`).
 *
 * `change` can change the copy of the app before the server starts.
 */
export async function freeCallMemory(change?: (app: ScratchApp) => void): Promise<number> {
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-call-memory-'))
    const app = makeScratchApp({ 'server/index.ts': SERVER })
    try {
        addPage(app)
        change?.(app)
        vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_CALL_MEMORY_MB', String(CALL_MEMORY))
        // A runtime that stays has what the calls before left in it
        vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_IDLE_RUNTIMES', '0')
        const server = await startWithLog(directory, binary =>
            startServer({ app: app.dir, binary, env: 'test' })
        )
        try {
            return await largestBuffer(server, directory)
        } finally {
            await server.stop()
        }
    } finally {
        vi.unstubAllEnvs()
        app.remove()
        rmSync(directory, { recursive: true, force: true })
    }
}

/**
 * The memory in KiB that each import of `server/index.ts` takes, in the order of the file. A module that two of them use
 * counts for the first one.
 */
export async function partsOfCallMemory(): Promise<{ part: string; kib: number }[]> {
    const parts: { part: string; kib: number }[] = []
    let free = CALL_MEMORY * KIB
    const add = async (part: string, change: (app: ScratchApp) => void) => {
        const next = await freeCallMemory(change)
        parts.push({ part, kib: free - next })
        free = next
    }
    await add('the engine', removeCore)
    await add('core with no import in server/index.ts', app => setIndex(app, 'export {}'))
    const index = readFileSync(join(import.meta.dirname, '../index.ts'), 'utf8')
    const imports = index.match(/^import '.*'$/gm) ?? []
    for (const [last, line] of imports.entries())
        await add(line, app => setIndex(app, imports.slice(0, last + 1).join('\n')))
    return parts
}

const setIndex = (app: ScratchApp, text: string) =>
    writeFileSync(join(app.dir, 'packages/core/server/index.ts'), `${text}\n`)

function removeCore(app: ScratchApp) {
    for (const path of ['packages/core', 'migrations', 'users.ts'])
        rmSync(join(app.dir, path), { recursive: true })
    const manifest = join(app.dir, 'packages/widgets/manifest.ts')
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(/, core: '[^']*'/, ''))
}

async function largestBuffer(server: TestServer, directory: string): Promise<number> {
    if (!(await canHold(server, directory, 0))) throw new Error('A call that does nothing fails')
    let fits = 0
    let tooLarge = CALL_MEMORY * KIB
    while (tooLarge - fits > 1) {
        const middle = Math.floor((fits + tooLarge) / 2)
        if (await canHold(server, directory, middle)) fits = middle
        else tooLarge = middle
    }
    return fits
}

async function canHold(server: TestServer, directory: string, kib: number): Promise<boolean> {
    const before = linesOf(directory, 'out of memory').length
    const body = String(kib * KIB)
    const response = await server.fetch('/api/widgets/hold', { method: 'POST', body })
    const answer = await response.text()
    if (response.ok) return true
    // A call that fails for another reason must not look like a call with no memory
    if (linesOf(directory, 'out of memory').length > before) return false
    throw new Error(`A call with a buffer of ${kib} KiB: ${response.status} ${answer}`)
}
