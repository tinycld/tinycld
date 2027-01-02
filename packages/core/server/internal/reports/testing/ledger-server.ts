// A server as in an installation, with the ledger of the speed tests and a read rule that finds the companies of the reader.
// The whole call is measured: the session, the check of the definition, the statements with the rules, and the JSON.
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import { unzip } from '@tinycld/core/server/internal/reports/export/testing/unzip'
import { SHEET_FILE } from '@tinycld/core/server/internal/reports/export/xlsx'
import { type BulkRows, writeBulk } from '@tinycld/core/server/internal/reports/testing/bulk'
import { addPage, makeScratchApp } from '@tinycld/core/server/internal/scratch-app'

const PUBLIC_URL = 'http://127.0.0.1'

const MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'zoo', version: '1.0.0', description: 'Zoo',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2' },
})
`

// The indexes are those of the ledger of the first speed gate (`docs/v1/reports-baseline.md`)
const SCHEMA = `
import { and, bool, collection, defineSchema, eq, exists, int, relation, text, user } from '@ferrobase/client/schema'

const grants = collection({
    fields: { user: relation('users', { required: true, onDelete: 'cascade' }), company: text({ required: true }) },
    indexes: [{ fields: ['user', 'company'] }],
})
const read = row => exists(grants, grant => and(eq(grant.user, user.id), eq(grant.company, row.company)))
const ofCompany = (fields, indexes = []) =>
    collection({ fields: { ...fields, company: text() }, indexes, rules: { read } })

export default defineSchema({
    grants,
    ledger_accounts: ofCompany({
        number: text(), full_name: text(), type: text(), detail_type: text(), inactive: bool(),
    }),
    ledger_entries: ofCompany({ number: text(), memo: text() }),
    ledger_lines: ofCompany(
        {
            entry: relation('ledger_entries', { onDelete: 'cascade' }),
            account: relation('ledger_accounts', { onDelete: 'restrict' }),
            date: text(), debit: int(), credit: int(), currency: text(), position: int(), posted: bool(),
        },
        [
            { fields: ['account', 'date'] },
            { fields: ['entry', 'position'] },
            { fields: ['company', 'account', 'date', 'currency', 'posted', 'debit', 'credit'] },
        ]
    ),
})
`

const serverOf = (sources: readonly object[]) => `
import { routes } from 'ferrobase:server'
import { provideReportSource } from '@tinycld/core/server/reports/registry'

for (const source of ${JSON.stringify(sources)}) provideReportSource({ routes }, source)
`

/** The build of the app. Each ledger has a data directory of its own. */
export function buildLedgerApp(sources: readonly object[]) {
    const app = makeScratchApp({
        'manifest.ts': MANIFEST,
        'schema.ts': SCHEMA,
        'server/index.ts': serverOf(sources),
    })
    renameSync(join(app.dir, 'packages/widgets'), join(app.dir, 'packages/zoo'))
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'zoo', '--name', 'init'])
    // Beside the copy of the app, which a test has for itself
    const build = join(dirname(app.dir), 'build')
    app.run(['build', '--out', build])
    return { ...app, build }
}

export type LedgerApp = ReturnType<typeof buildLedgerApp>

async function serve({ dir, binary, build }: LedgerApp, data: string) {
    const at = ['--data', data, '--port', '0', '--public-url', PUBLIC_URL]
    const child = spawn(binary, ['serve', '--app', dir, '--prebuilt', build, ...at])
    const closed = once(child, 'close')
    const lines: string[] = []
    createInterface({ input: child.stderr }).on('line', line => lines.push(line))
    const logEnd = () => lines.slice(-50).join('\n')
    const url = await new Promise<string>((resolve, reject) => {
        child.once('close', code => {
            reject(new Error(`serve ended with ${code}\n${logEnd()}`))
        })
        createInterface({ input: child.stdout }).on('line', line => {
            const event = JSON.parse(line)
            if (event.event === 'ready') resolve(event.url)
        })
    })
    const stop = async () => {
        child.kill('SIGTERM')
        await closed
    }
    return { url, pid: child.pid, logEnd, stop }
}

interface SavedReport {
    readonly id: string
    readonly spec: object
}

/** Starts a server on a new ledger. `run` gives the time of a whole call at the client. The reader owns the `reports`. */
export async function startLedger(
    app: LedgerApp,
    rows: BulkRows,
    reports: readonly SavedReport[] = []
) {
    const data = mkdtempSync(join(tmpdir(), 'tinycld-ledger-'))
    const auth = (command: string[]) => {
        const { status, stdout, stderr } = spawnSync(
            app.binary,
            ['auth', ...command, '--data', data],
            {
                encoding: 'utf8',
                input: 'correct horse battery staple',
                // With no server, the command needs the address that `serve` gets
                env: { ...process.env, FERROBASE_HTTP_PUBLIC_URL: PUBLIC_URL },
            }
        )
        if (status !== 0) throw new Error(`${command.join(' ')}\n${stdout}\n${stderr}`)
        return stdout.trim()
    }
    // The first start makes the tables. The rows go straight into them, so no server may have them open
    await (await serve(app, data)).stop()
    const reader = newId()
    const person = ['--id', reader, '--email', 'reader@example.test', '--role', 'member']
    auth(['create-user', ...person, '--password-stdin'])
    const database = new DatabaseSync(join(data, 'db/data.sqlite'))
    try {
        writeBulk(database, rows)
        database.exec(`BEGIN;
            UPDATE zoo_ledger_accounts SET company = 'own';
            UPDATE zoo_ledger_entries SET company = 'own';
            UPDATE zoo_ledger_lines SET company = 'own';
            COMMIT`)
        database
            .prepare("INSERT INTO zoo_grants (id, user, company) VALUES (?, ?, 'own')")
            .run(newId(), reader)
        const report = database.prepare(
            "INSERT INTO core_reports (id, owner, title, spec) VALUES (?, ?, 'Lines', ?)"
        )
        for (const { id, spec } of reports) report.run(id, reader, JSON.stringify(spec))
    } finally {
        database.close()
    }
    const server = await serve(app, data)
    const headers = {
        authorization: `Bearer ${auth(['token', '--user', reader])}`,
        'content-type': 'application/json',
    }
    const call = async (route: 'run' | 'export', body: object) => {
        const start = performance.now()
        const answer = await fetch(`${server.url}/api/zoo/reports/${route}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
        })
        const bytes = new Uint8Array(await answer.arrayBuffer())
        const ms = performance.now() - start
        return { status: answer.status, bytes, text: new TextDecoder().decode(bytes), ms }
    }
    return {
        pid: server.pid,
        /** The export with its body unread, for a file that is too long to hold and for a client that goes away. */
        download: (body: object, signal?: AbortSignal) =>
            fetch(`${server.url}/api/zoo/reports/export`, {
                method: 'POST',
                headers,
                body: JSON.stringify(body),
                signal,
            }),
        run: (body: object) => call('run', body),
        /** The `text` of an Excel file is the XML of its sheet. */
        exported: async (body: { readonly format: string; readonly [name: string]: unknown }) => {
            const answer = await call('export', body)
            if (body.format !== 'xlsx' || answer.status !== 200) return answer
            return { ...answer, text: unzip(answer.bytes).get(SHEET_FILE) ?? '' }
        },
        /** Only the log says why a call ended with 500 or with a broken answer. */
        logEnd: server.logEnd,
        async stop() {
            await server.stop()
            rmSync(data, { recursive: true, force: true })
        },
    }
}

export type Ledger = Awaited<ReturnType<typeof startLedger>>
