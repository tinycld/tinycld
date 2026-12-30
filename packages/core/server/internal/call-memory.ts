import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '@ferrobase/client/testing'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { startWithLog } from '@tinycld/core/server/internal/server-log'
import { vi } from 'vitest'

/** The memory of a call, in MiB. It is the default of the server, and here a fixed value: the environment can change it. */
export const CALL_MEMORY = 16
export const KIB = 1024

/**
 * The most that the load of core's server code can take, in KiB, the engine included. The load takes no memory from a
 * call, and the server starts with a load of up to 64 MiB: this check only bounds the growth of the load. The number is
 * the owner's decision of 2026-12-30. When the check is red, make the load of core smaller, for example with a chunk
 * that a call loads with `import()`. Never raise the number.
 *
 * Measured at the pin `661dfb358`: 8,000 KiB on a Mac.
 */
export const CEILING = 10_000

/** The step of the measurement. A smaller one costs more starts of a server. */
const STEP = 16

const SERVER = `
import { routes } from 'ferrobase:server'

routes.get('/ready', async () => new Response('ok'), { public: true })
`

/**
 * The room in KiB that the load leaves, in an app with only core and a package with one small route: the largest buffer
 * that a module can also make when it loads, with a server that still starts.
 *
 * The count of the engine gives the number, not the memory or the load of the machine. It is the same in each run on one
 * system, and differs a little between systems.
 *
 * `change` can change the copy of the app before the server starts.
 */
export async function roomAtLoad(change?: (app: ScratchApp) => void): Promise<number> {
    const app = makeScratchApp({ 'server/index.ts': SERVER })
    try {
        addPage(app)
        change?.(app)
        const entry = join(app.dir, 'packages/widgets/server/index.ts')
        const code = readFileSync(entry, 'utf8')
        const starts = (kib: number) => {
            writeFileSync(entry, `${code}\nglobalThis.heldAtLoad = new Uint8Array(${kib * KIB})\n`)
            return startsInItsMemory(app)
        }
        vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_CALL_MEMORY_MB', String(CALL_MEMORY))
        // The load has a limit of its own, 64 MiB by default. The probe needs a small one, to see where the load ends
        vi.stubEnv('FERROBASE_SERVER_CODE_LOADED_MEMORY_MAX_MB', String(CALL_MEMORY))
        // A runtime that stays has what the calls before left in it
        vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_IDLE_RUNTIMES', '0')
        // The log says that the load had no memory, and the environment can turn it off
        vi.stubEnv('RUST_LOG', 'error')
        if (!(await starts(0))) throw new Error(`The load is over ${CALL_MEMORY} MiB`)
        let fits = 0
        let tooLarge = CALL_MEMORY * KIB
        if (await starts(tooLarge))
            throw new Error(`A load can hold ${CALL_MEMORY} MiB: the limit is not used`)
        while (tooLarge - fits > STEP) {
            const middle = Math.floor((fits + tooLarge) / 2)
            if (await starts(middle)) fits = middle
            else tooLarge = middle
        }
        return fits
    } finally {
        vi.unstubAllEnvs()
        app.remove()
    }
}

/**
 * The memory in KiB that the load of each import of `server/index.ts` takes, in the order of the file. A module that two
 * of them use counts for the first one.
 */
export async function partsOfCallMemory(): Promise<{ part: string; kib: number }[]> {
    const imports = importsOf(readFileSync(join(import.meta.dirname, '../index.ts'), 'utf8'))
    const parts: { part: string; kib: number }[] = []
    let room = CALL_MEMORY * KIB
    const add = async (part: string, change: (app: ScratchApp) => void) => {
        const next = await roomAtLoad(change)
        parts.push({ part, kib: room - next })
        room = next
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

/** False only when the load passed its limit. Another failure of the start is an error of the test. */
async function startsInItsMemory(app: ScratchApp): Promise<boolean> {
    // A log of its own: the text of an earlier start must not explain this one
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-call-memory-'))
    try {
        const server = await startWithLog(directory, binary =>
            startServer({ app: app.dir, binary, env: 'test' })
        )
        await server.stop()
        return true
    } catch (error) {
        if (error instanceof Error && error.message.includes('past the most loaded size'))
            return false
        throw error
    } finally {
        rmSync(directory, { recursive: true, force: true })
    }
}
