import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog, withLog } from '@tinycld/core/server/internal/server-log'
import { vi } from 'vitest'

/** The memory of a call, in MiB. It is the default of the server, and here a fixed value: the environment can change it. */
export const CALL_MEMORY = 16
export const KIB = 1024

/**
 * The least memory in KiB that the server code of core leaves for the data of a call: 8,500 by the owner's decision of
 * 2026-12-25, interim until the pin has Ferrobase gap G125. The largest need of a real call that the floor was made for is
 * the list of persons with 4,300 users: 7,805 KiB, measured on a Mac, and about 8,641 expected on Linux. So between 8,500
 * and that need, the check no longer proves that this call fits: it only bounds the growth of the code. A submit of a form
 * with a very large definition needs more still: see `docs/v1/call-memory.md`. A server on Linux leaves about 660 KiB less
 * than one on macOS, so a change can pass on a Mac and fail in CI.
 *
 * Remove or raise when the pin has G125.
 */
export const FLOOR = 8500

/**
 * Server code that leaves a call only the memory of the floor. With it, a test of large data has the same memory on each
 * system, and stays the same while the code of core grows. The server needs `CALL_MEMORY`, and no runtime that stays.
 */
export async function codeToFloor(): Promise<string> {
    const above = Math.max(0, (await freeCallMemory()) - FLOOR)
    return `\nglobalThis.memoryAboveTheFloor = new Uint8Array(${above * KIB})\n`
}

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
        // The log says that a call had no memory, and the environment can turn it off
        vi.stubEnv('RUST_LOG', 'error')
        const server = await startWithLog(directory, binary =>
            startServer({ app: app.dir, binary, env: 'test' })
        )
        try {
            return await largestBuffer(server)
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
    const imports = importsOf(readFileSync(join(import.meta.dirname, '../index.ts'), 'utf8'))
    const parts: { part: string; kib: number }[] = []
    let free = CALL_MEMORY * KIB
    const add = async (part: string, change: (app: ScratchApp) => void) => {
        const next = await freeCallMemory(change)
        parts.push({ part, kib: free - next })
        free = next
    }
    await add('the engine', removeCore)
    await add('core with no import in server/index.ts', app => setIndex(app, 'export {}'))
    for (const [last, line] of imports.entries())
        await add(line, app => setIndex(app, imports.slice(0, last + 1).join('\n')))
    return parts
}

/** The imports of `server/index.ts`. Each one must be `import '<module>'`, or the table would miss a part. */
export function importsOf(index: string): string[] {
    const imports = index.match(/^import '.*'$/gm) ?? []
    // An `export` with no `from` imports nothing. The braces of one with a `from` can be on more than one line
    const entries = /^\s*(import\b|export(\s+type)?\s*(\{[^}]*\}|\*(\s+as\s+\w+)?)\s*from\b)/gm
    const count = index.match(entries)?.length ?? 0
    if (imports.length === 0 || imports.length !== count)
        throw new Error(`server/index.ts has ${count} imports, and ${imports.length} can be read`)
    return imports
}

// The export is for the build: it refuses lazy code that shares a part with an entry with no export
const setIndex = (app: ScratchApp, text: string) =>
    writeFileSync(
        join(app.dir, 'packages/core/server/index.ts'),
        `${text}\nexport const hasLazyFiles = true\n`
    )

function removeCore(app: ScratchApp) {
    for (const path of ['packages/core', 'migrations', 'users.ts'])
        rmSync(join(app.dir, path), { recursive: true })
    const manifest = join(app.dir, 'packages/widgets/manifest.ts')
    writeFileSync(manifest, readFileSync(manifest, 'utf8').replace(/, core: '[^']*'/, ''))
}

async function largestBuffer(server: TestServer): Promise<number> {
    if (!(await canHold(server, 0))) throw new Error('A call that does nothing has no memory')
    let fits = 0
    let tooLarge = CALL_MEMORY * KIB
    if (await canHold(server, tooLarge))
        throw new Error(`A call can hold ${CALL_MEMORY} MiB: the limit is not used`)
    while (tooLarge - fits > 1) {
        const middle = Math.floor((fits + tooLarge) / 2)
        if (await canHold(server, middle)) fits = middle
        else tooLarge = middle
    }
    return fits
}

async function canHold(server: TestServer, kib: number): Promise<boolean> {
    const size = String(kib * KIB)
    try {
        await withLog(server, async () => {
            const response = await server.fetch('/api/widgets/hold', { method: 'POST', body: size })
            const answer = await response.text()
            if (!response.ok || answer !== size)
                throw new Error(`A call with ${size} bytes: ${response.status} ${answer}`)
        })
        return true
    } catch (error) {
        // `withLog` puts the log of the call into the message. A call that fails for another reason is an error of the test
        if (error instanceof Error && error.message.includes('out of memory')) return false
        throw error
    }
}
