#!/usr/bin/env tsx
/**
 * scaffold-reports-stub.ts — provisions the @tinycld/salesstub package into the
 * workspace that contains the app shell.
 *
 * Why a stub: the reports hub, view and builder read report sources, which only
 * packages register, and core must not name a package. App-shell CI installs no
 * feature package, so without a stub the reports e2e (tests/e2e/reports-*.spec.ts)
 * has nothing to report on. The stub registers four sources from Go (a to-one and
 * a to-many link, money with a currency field, a number, a date, a day kept as
 * text, selects and a heading; one a union of sales and returns; one a one-row
 * source that a document header line reads by a lookup) over its own
 * collections and shipped reports, published and unpublished, over the spec parts
 * they exercise (the drill reports open another shipped report). Its landing
 * screen adds rows through the UI, as the specs must. Its sale screen is the
 * record a report's detail row opens (`detail.open`). Its record panel
 * (`reportPanels`, path `panel`) is the record a "Stub sales by time" row opens
 * beside the report, and its panel screen the same record pushed on a narrow window.
 *
 * Writes every file itself, as scaffold-forms-host-stub.ts does: no bootstrap
 * preset ships a migration, a Go module and collections together. The screen,
 * the migration and the Go source are kept as .txt templates in
 * tests/scripts/reports-stub/ and copied as they are. The Go module pins the Go and
 * PocketBase versions core's go.mod uses, as scaffold-search-stubs.ts explains.
 *
 * Invocation mirrors the other scaffolders:
 *   - CI: `pnpm exec tsx tinycld/tests/scripts/scaffold-reports-stub.ts` from the
 *     workspace root, after `pnpm install` and before the bundle build.
 *   - Local: run once before `tinycld-pkg test:e2e`. After that, each e2e run
 *     re-writes the stub's files from the templates before it builds the server
 *     (scripts/e2e-serve.ts → refreshReportsStub), so a changed template reaches
 *     the next local run.
 *   - Remove: `pnpm exec tsx tinycld/tests/scripts/scaffold-reports-stub.ts --remove`
 *     from the workspace root deletes salesstub/ and its
 *     node_modules/@tinycld/salesstub link, takes it out of the root
 *     package.json `workspaces` and the pnpm-workspace.yaml `packages:` block,
 *     then runs `pnpm install` and `packages:generate` (removeReportsStub). With
 *     no stub installed it says so, installs nothing and runs only
 *     `packages:generate`, which clears output a stopped remove left behind.
 *
 * Idempotent: re-running re-emits the sources and installs only when the stub is
 * not yet a workspace member.
 *
 * Fixture names the specs assert on are listed in tests/e2e/reports-helpers.ts.
 */

import { spawnSync } from 'node:child_process'
import {
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const STUB_DIR = 'salesstub'
export const STUB_SLUG = 'salesstub'
export const STUB_PACKAGE = '@tinycld/salesstub'
const TEMPLATES_DIR = resolve(fileURLToPath(import.meta.url), '..', 'reports-stub')
const TEMPLATES: [string, string][] = [
    ['screens/_layout.tsx.txt', `tinycld/${STUB_SLUG}/screens/_layout.tsx`],
    ['screens/index.tsx.txt', `tinycld/${STUB_SLUG}/screens/index.tsx`],
    ['screens/sale/[id].tsx.txt', `tinycld/${STUB_SLUG}/screens/sale/[id].tsx`],
    ['screens/panel/[id].tsx.txt', `tinycld/${STUB_SLUG}/screens/panel/[id].tsx`],
    ['components/record-panel.tsx.txt', `tinycld/${STUB_SLUG}/components/record-panel.tsx`],
    ['pb-migrations/2090000300_salesstub.js.txt', 'pb-migrations/2090000300_salesstub.js'],
    ['server/register.go.txt', 'server/register.go'],
]
const SUBPROCESS_TIMEOUT_MS = 5 * 60_000

function workspaceRoot(): string {
    return resolve(fileURLToPath(import.meta.url), '..', '..', '..', '..')
}

// Both e2e servers refresh the stub at once (scripts/e2e-serve.ts) while the
// other may be compiling it, so a file is replaced by a rename (never seen half
// written) and left alone when it already holds these contents.
function write(path: string, contents: string): void {
    if (existsSync(path) && readFileSync(path, 'utf8') === contents) return
    mkdirSync(resolve(path, '..'), { recursive: true })
    const staged = `${path}.${process.pid}.tmp`
    writeFileSync(staged, contents)
    renameSync(staged, path)
}

function goVersions(wsRoot: string): { go: string; pocketbase: string } {
    const modPath = join(wsRoot, 'tinycld', 'core', 'server', 'go.mod')
    const mod = readFileSync(modPath, 'utf8')
    const go = mod.match(/^go\s+(\S+)/m)?.[1]
    const pocketbase = mod.match(/ganigeorgiev\.com\/pocketbase\/pocketbase\s+(v\S+)/)?.[1]
    if (!go || !pocketbase) throw new Error(`could not read go/pocketbase versions from ${modPath}`)
    return { go, pocketbase }
}

function writePackage(stubDir: string): void {
    const src = `./tinycld/${STUB_SLUG}`
    const pkg = {
        name: STUB_PACKAGE,
        version: '0.1.0',
        private: true,
        type: 'module',
        exports: {
            './package.json': './package.json',
            './manifest': './manifest.ts',
            './collections': `${src}/collections.ts`,
            './types': `${src}/types.ts`,
            './screens/*': `${src}/screens/*.tsx`,
            './components/*': `${src}/components/*.tsx`,
        },
        peerDependencies: {},
    }
    write(join(stubDir, 'package.json'), `${JSON.stringify(pkg, null, 4)}\n`)
    write(
        join(stubDir, 'tsconfig.json'),
        `{
    "extends": "@tinycld/core/tsconfig.package-base.json",
    "compilerOptions": {
        "paths": {
            "~/tinycld/${STUB_SLUG}/*": ["./tinycld/${STUB_SLUG}/*"]
        }
    },
    "include": ["tinycld/**/*.ts", "tinycld/**/*.tsx"],
    "exclude": ["node_modules", "pb-migrations", "server"]
}
`
    )
}

function writeManifest(stubDir: string): void {
    write(
        join(stubDir, 'manifest.ts'),
        `const manifest = {
    name: 'Sales Stub',
    slug: '${STUB_SLUG}',
    version: '0.1.0',
    description: 'app E2E reports stub',
    routes: { directory: 'screens' },
    nav: { label: 'Sales Stub', icon: 'flask-conical', order: 997 },
    migrations: { directory: 'pb-migrations' },
    collections: { register: 'collections', types: 'types' },
    server: { package: 'server', module: 'tinycld.org/packages/${STUB_SLUG}' },
    reportPanels: [{ path: 'panel', component: 'components/record-panel' }],
}

export default manifest
`
    )
}

function writeSources(stubDir: string): void {
    const dir = join(stubDir, 'tinycld', STUB_SLUG)
    write(
        join(dir, 'collections.ts'),
        `import type { Schema } from '@tinycld/core/types/pbSchema'
import type { createCollection } from 'pbtsdb/core'

const onDemand = { syncMode: 'on-demand', realtime: 'query' } as const

export function registerCollections(newCollection: ReturnType<typeof createCollection<Schema>>) {
    const salesstub_teams = newCollection('salesstub_teams', {
        omitOnInsert: ['created', 'updated'] as const,
        ...onDemand,
    })
    const salesstub_sales = newCollection('salesstub_sales', {
        omitOnInsert: ['created', 'updated'] as const,
        ...onDemand,
    })
    const salesstub_returns = newCollection('salesstub_returns', {
        omitOnInsert: ['created', 'updated'] as const,
        ...onDemand,
    })
    return { salesstub_teams, salesstub_sales, salesstub_returns }
}
`
    )
    write(
        join(dir, 'types.ts'),
        `import type { Schema } from '@tinycld/core/types/pbSchema'

export type SalesstubSchema = Pick<
    Schema,
    'salesstub_teams' | 'salesstub_sales' | 'salesstub_returns'
>
`
    )
}

function writeGoModule(stubDir: string, versions: { go: string; pocketbase: string }): void {
    write(
        join(stubDir, 'server', 'go.mod'),
        `module tinycld.org/packages/${STUB_SLUG}

go ${versions.go}

require (
	ganigeorgiev.com/pocketbase/pocketbase ${versions.pocketbase}
	tinycld.org/core v0.0.0
)
`
    )
}

function copyTemplates(stubDir: string): void {
    for (const [from, to] of TEMPLATES)
        write(join(stubDir, to), readFileSync(join(TEMPLATES_DIR, from), 'utf8'))
}

function ensureMember(wsRoot: string): boolean {
    const path = join(wsRoot, 'package.json')
    const pkg = JSON.parse(readFileSync(path, 'utf8'))
    const workspaces: string[] = Array.isArray(pkg.workspaces) ? pkg.workspaces : []
    const missing = !workspaces.includes(STUB_DIR)
    if (missing) {
        pkg.workspaces = [...workspaces, STUB_DIR]
        writeFileSync(path, `${JSON.stringify(pkg, null, 4)}\n`)
    }
    return ensurePnpmMember(join(wsRoot, 'pnpm-workspace.yaml')) || missing
}

// Reads the `packages:` block of pnpm-workspace.yaml: the line of the stub's
// entry (-1 when it is not listed) and the line of its last entry before the
// stub. null when the file has no such block.
function packagesBlock(lines: string[]): { stubLine: number; lastEntry: number } | null {
    const pkgIdx = lines.findIndex(l => /^packages:\s*$/.test(l))
    if (pkgIdx === -1) return null
    let lastEntry = pkgIdx
    for (let i = pkgIdx + 1; i < lines.length; i++) {
        const line = lines[i] ?? ''
        if (line.trim() === `- ${STUB_DIR}`) return { stubLine: i, lastEntry }
        if (/^\s+-\s+/.test(line)) lastEntry = i
        else if (line.trim() !== '' && !line.startsWith(' ')) break
    }
    return { stubLine: -1, lastEntry }
}

export function isPnpmMember(workspaceYaml: string): boolean {
    return (packagesBlock(workspaceYaml.split('\n'))?.stubLine ?? -1) !== -1
}

/**
 * The pnpm-workspace.yaml text without the stub's line of the `packages:` block.
 * A stub name in another block stays. Returns the text as it is when the stub
 * is not listed or the file has no `packages:` block.
 */
export function withoutPnpmMember(workspaceYaml: string): string {
    const lines = workspaceYaml.split('\n')
    const stubLine = packagesBlock(lines)?.stubLine ?? -1
    if (stubLine === -1) return workspaceYaml
    lines.splice(stubLine, 1)
    return lines.join('\n')
}

/**
 * The root package.json text without the stub in `workspaces`. The other
 * entries keep their order; the file is written as ensureMember writes it
 * (4-space indent, trailing newline). Returns the text as it is when the stub
 * is not listed or the file has no `workspaces`.
 */
export function withoutWorkspaceMember(packageJson: string): string {
    const pkg = JSON.parse(packageJson)
    if (!Array.isArray(pkg.workspaces) || !pkg.workspaces.includes(STUB_DIR)) return packageJson
    pkg.workspaces = pkg.workspaces.filter((entry: unknown) => entry !== STUB_DIR)
    return `${JSON.stringify(pkg, null, 4)}\n`
}

function ensurePnpmMember(yamlPath: string): boolean {
    const lines = readFileSync(yamlPath, 'utf8').split('\n')
    const block = packagesBlock(lines)
    if (!block) throw new Error(`no packages: block in ${yamlPath}`)
    if (block.stubLine !== -1) return false
    const indent = (lines[block.lastEntry] ?? '').match(/^\s*/)?.[0] ?? '  '
    lines.splice(block.lastEntry + 1, 0, `${indent}- ${STUB_DIR}`)
    writeFileSync(yamlPath, lines.join('\n'))
    return true
}

const SCAFFOLD_FAILED = 'the reports stub will not load'
const REMOVE_FAILED = 'the workspace is half-updated; run --remove again'

// `consequence` says what a failure leaves behind, which differs between
// scaffold() and removeReportsStub().
function run(cmd: string, args: string[], cwd: string, what: string, consequence: string): void {
    const env = { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' }
    const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', timeout: SUBPROCESS_TIMEOUT_MS, env })
    if (r.status !== 0) {
        const cause = r.error ? `: ${r.error.message}` : ''
        throw new Error(`${what} failed (status ${r.status})${cause}; ${consequence}`)
    }
}

export function writeStubFiles(wsRoot: string): string {
    const stubDir = join(wsRoot, STUB_DIR)
    writePackage(stubDir)
    writeManifest(stubDir)
    writeSources(stubDir)
    writeGoModule(stubDir, goVersions(wsRoot))
    copyTemplates(stubDir)
    return stubDir
}

/**
 * Re-writes an installed stub from the templates, so a local e2e run never
 * serves a stub older than its templates (CI scaffolds it fresh every run).
 * A workspace without the stub is left as it is: no files, no install, and the
 * reports specs skip. The stub's routes and migration are linked to its files
 * by path, so new contents need no packages:generate; a template added to
 * TEMPLATES does, and comes in with the next run of this scaffolder.
 * Returns whether it wrote the stub.
 */
export function refreshReportsStub(wsRoot: string = workspaceRoot()): boolean {
    const yamlPath = join(wsRoot, 'pnpm-workspace.yaml')
    const listed = existsSync(yamlPath) && isPnpmMember(readFileSync(yamlPath, 'utf8'))
    if (!listed || !existsSync(join(wsRoot, STUB_DIR, 'manifest.ts'))) return false
    writeStubFiles(wsRoot)
    return true
}

function install(wsRoot: string, consequence: string): void {
    spawnSync('corepack', ['enable'], {
        cwd: wsRoot,
        stdio: 'inherit',
        timeout: SUBPROCESS_TIMEOUT_MS,
    })
    run('pnpm', ['install', '--no-frozen-lockfile'], wsRoot, 'pnpm install', consequence)
}

function generate(wsRoot: string, consequence: string): void {
    run(
        'pnpm',
        ['run', 'packages:generate'],
        join(wsRoot, 'tinycld'),
        'packages:generate',
        consequence
    )
}

function scaffold(wsRoot: string): void {
    const stubDir = writeStubFiles(wsRoot)
    if (ensureMember(wsRoot)) install(wsRoot, SCAFFOLD_FAILED)
    // Links the stub's routes, migration, collections and Go module into the app.
    generate(wsRoot, SCAFFOLD_FAILED)
    console.log(`[scaffold-reports-stub] done — ${STUB_DIR}/ ready at ${stubDir}`)
}

// lstat, so a link whose target is gone still counts and is never followed.
function isSymlink(path: string): boolean {
    return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false
}

/**
 * Undoes scaffold(): deletes the stub's directory and its
 * node_modules/@tinycld/salesstub link (scripts/link-members.ts never prunes a
 * link, and a hoisted `pnpm install` leaves it dangling), takes the stub out of
 * the two workspace files, runs `pnpm install` when the directory or a file
 * changed, and always runs `packages:generate`. A remove that stopped after the
 * install still left generated output naming the stub; generate is idempotent,
 * so running it again on an absent stub clears that output.
 */
export function removeReportsStub(wsRoot: string = workspaceRoot()): void {
    const stubDir = join(wsRoot, STUB_DIR)
    const stubLink = join(wsRoot, 'node_modules', STUB_PACKAGE)
    const pkgPath = join(wsRoot, 'package.json')
    const yamlPath = join(wsRoot, 'pnpm-workspace.yaml')
    const pkgText = readFileSync(pkgPath, 'utf8')
    const yamlText = existsSync(yamlPath) ? readFileSync(yamlPath, 'utf8') : ''
    const pkgAfter = withoutWorkspaceMember(pkgText)
    const yamlAfter = withoutPnpmMember(yamlText)
    const hasDir = existsSync(stubDir)
    const hasLink = isSymlink(stubLink)
    const listed = pkgAfter !== pkgText || yamlAfter !== yamlText
    if (!hasDir && !hasLink && !listed)
        console.log(`[scaffold-reports-stub] ${STUB_DIR} is not installed; generating only`)
    if (hasDir) rmSync(stubDir, { recursive: true, force: true })
    if (hasLink) unlinkSync(stubLink)
    if (pkgAfter !== pkgText) writeFileSync(pkgPath, pkgAfter)
    if (yamlAfter !== yamlText) writeFileSync(yamlPath, yamlAfter)
    if (hasDir || listed) install(wsRoot, REMOVE_FAILED)
    // Drops the stub's routes, migration, collections and Go module from the app.
    generate(wsRoot, REMOVE_FAILED)
    console.log(`[scaffold-reports-stub] done — ${STUB_DIR}/ removed from ${wsRoot}`)
}

function main(): void {
    const wsRoot = workspaceRoot()
    console.log(`[scaffold-reports-stub] workspace root: ${wsRoot}`)
    if (process.argv.includes('--remove')) removeReportsStub(wsRoot)
    else scaffold(wsRoot)
}

// scripts/e2e-serve.ts and the unit test import this module; only a direct run scaffolds.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
