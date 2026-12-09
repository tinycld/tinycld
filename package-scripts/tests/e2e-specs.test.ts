import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildSpecFilesCommand, groupSpecFiles } from '../src/e2e-specs'
import { combineMemberConfigs, type LoadedMember, SPECS_ENV } from '../src/multi-member'

// <ws>/{app,doodads,gizmos}: app and doodads have e2e, gizmos has none.
function makeWs(): string {
    const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcld-specs-')))
    fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ workspaces: ['app'] }))
    for (const [dir, name, manifest, e2e] of [
        ['app', 'app', false, true],
        ['doodads', '@tinycld/doodads', true, true],
        ['gizmos', '@tinycld/gizmos', true, false],
    ] as const) {
        fs.mkdirSync(path.join(ws, dir, 'tests', 'e2e'), { recursive: true })
        fs.writeFileSync(path.join(ws, dir, 'package.json'), JSON.stringify({ name }))
        if (manifest) fs.writeFileSync(path.join(ws, dir, 'manifest.ts'), 'export default {}')
        if (e2e) fs.writeFileSync(path.join(ws, dir, 'playwright.config.ts'), '')
        for (const spec of ['a.spec.ts', 'b.spec.ts']) {
            fs.writeFileSync(path.join(ws, dir, 'tests', 'e2e', spec), '')
        }
    }
    return ws
}

describe('groupSpecFiles', () => {
    let ws: string
    let opts: { cwd: string; workspaceRoot: string; appDir: string }
    beforeEach(() => {
        ws = makeWs()
        opts = { cwd: ws, workspaceRoot: ws, appDir: path.join(ws, 'app') }
    })
    afterEach(() => fs.rmSync(ws, { recursive: true, force: true }))

    it('groups files by member, each as its absolute path', () => {
        const groups = groupSpecFiles(
            ['app/tests/e2e/a.spec.ts', 'doodads/tests/e2e/a.spec.ts', 'app/tests/e2e/b.spec.ts'],
            opts
        )
        expect(groups).toEqual([
            {
                dir: path.join(ws, 'app'),
                name: 'app',
                files: [
                    path.join(ws, 'app', 'tests', 'e2e', 'a.spec.ts'),
                    path.join(ws, 'app', 'tests', 'e2e', 'b.spec.ts'),
                ],
            },
            {
                dir: path.join(ws, 'doodads'),
                name: '@tinycld/doodads',
                files: [path.join(ws, 'doodads', 'tests', 'e2e', 'a.spec.ts')],
            },
        ])
    })
    it('resolves a file from the current directory before the workspace root', () => {
        const groups = groupSpecFiles(['tests/e2e/b.spec.ts'], {
            ...opts,
            cwd: path.join(ws, 'doodads'),
        })
        expect(groups.map(g => g.name)).toEqual(['@tinycld/doodads'])
    })
    it('rejects a file that does not exist', () => {
        expect(() => groupSpecFiles(['app/tests/e2e/none.spec.ts'], opts)).toThrow(/not found/)
    })
    it('rejects a member without a Playwright config', () => {
        expect(() => groupSpecFiles(['gizmos/tests/e2e/a.spec.ts'], opts)).toThrow(
            /no playwright.config.ts/
        )
    })
})

describe('buildSpecFilesCommand', () => {
    it('is one Playwright run with the combined config and the members in the env', () => {
        const members = [{ dir: '/ws/doodads', name: '@tinycld/doodads', files: ['/ws/x.spec.ts'] }]
        const cmd = buildSpecFilesCommand(members, '/ws/app', ['--reporter=list'])
        expect(cmd.bin).toBe('playwright')
        expect(cmd.args[0]).toBe('test')
        expect(cmd.args[2]).toMatch(/multi-member\.config\.ts$/)
        expect(cmd.args.slice(3)).toEqual(['--reporter=list'])
        expect(cmd.cwd).toBe('/ws/app')
        expect(JSON.parse(cmd.env?.[SPECS_ENV] ?? '')).toEqual(members)
    })
    it('requires the test stubs, so a named spec file never skips silently', () => {
        const cmd = buildSpecFilesCommand([], '/ws/app')
        expect(cmd.env?.TINYCLD_E2E_REQUIRE_STUBS).toBe('1')
    })
})

describe('combineMemberConfigs', () => {
    const stack = {
        webServer: [{ command: 'serve', url: 'http://localhost:1/health' }],
        globalSetup: '/ws/app/tests/setup.ts',
        reporter: 'dot' as const,
    }
    const app: LoadedMember = {
        dir: '/ws/app',
        name: 'app',
        files: ['/ws/app/tests/e2e/a.spec.ts'],
        realTestDir: '/ws/app/tests/e2e',
        config: { ...stack, testDir: '/ws/app/tests/e2e' },
    }
    const doodads: LoadedMember = {
        dir: '/ws/doodads',
        name: '@tinycld/doodads',
        files: ['/ws/doodads/tests/e2e/a.spec.ts', '/ws/doodads/tests/e2e/sub/b.spec.ts'],
        realTestDir: '/ws/doodads/tests/e2e',
        config: {
            ...stack,
            testDir: '/ws/node_modules/@tinycld/doodads/tests/e2e',
            timeout: 90_000,
            projects: [
                { name: 'first', grep: /first/, workers: 1 },
                { name: 'rest', grepInvert: /first/, dependencies: ['first'] },
            ],
        },
    }

    it('keeps one server stack and makes a project for each member', () => {
        const combined = combineMemberConfigs([app, doodads])
        expect(combined.webServer).toEqual(stack.webServer)
        expect(combined.globalSetup).toBe(stack.globalSetup)
        expect(combined.testDir).toBeUndefined()
        expect(combined.projects?.map(p => p.name)).toEqual([
            'app',
            'doodads:first',
            'doodads:rest',
        ])
    })
    it("carries a member's test dir, timeout and own projects", () => {
        const [, first, rest] = combineMemberConfigs([app, doodads]).projects ?? []
        expect(first.testDir).toBe('/ws/node_modules/@tinycld/doodads/tests/e2e')
        expect(first.timeout).toBe(90_000)
        expect(first.workers).toBe(1)
        expect(rest.dependencies).toEqual(['doodads:first'])
    })
    it('selects only the named files, on the real path and on the symlink path', () => {
        const [appProject, first] = combineMemberConfigs([app, doodads]).projects ?? []
        const matches = (project: typeof first, file: string) =>
            (project.testMatch as RegExp[]).some(pattern => pattern.test(file))
        expect(matches(first, '/ws/doodads/tests/e2e/a.spec.ts')).toBe(true)
        expect(matches(first, '/ws/node_modules/@tinycld/doodads/tests/e2e/sub/b.spec.ts')).toBe(
            true
        )
        expect(matches(first, '/ws/doodads/tests/e2e/c.spec.ts')).toBe(false)
        expect(matches(first, '/ws/doodads/tests/e2e/b.spec.ts')).toBe(false)
        expect(matches(appProject, '/ws/app/tests/e2e/sub/b.spec.ts')).toBe(false)
    })
    describe('a member whose projects split the spec files', () => {
        const zoo: LoadedMember = {
            dir: '/ws/zoo',
            name: '@tinycld/zoo',
            files: ['/ws/zoo/tests/e2e/feeding.spec.ts', '/ws/zoo/tests/e2e/closing.spec.ts'],
            realTestDir: '/ws/zoo/tests/e2e',
            config: {
                ...stack,
                testDir: '/ws/node_modules/@tinycld/zoo/tests/e2e',
                projects: [
                    { name: 'main', testIgnore: /closing\.spec\.ts$/, grepInvert: /slow/ },
                    {
                        name: 'closing',
                        testMatch: /closing\.spec\.ts$/,
                        grep: /night/,
                        workers: 1,
                        dependencies: ['main'],
                    },
                    { name: 'other', testMatch: 'reptiles.spec.ts' },
                ],
            },
        }
        const selected = (project: { testMatch?: unknown }, file: string) =>
            ((project.testMatch ?? []) as RegExp[]).some(pattern => pattern.test(file))
        const [main, closing, other] = combineMemberConfigs([zoo]).projects ?? []

        it('keeps a file out of a project that ignores it', () => {
            expect(selected(main, '/ws/zoo/tests/e2e/feeding.spec.ts')).toBe(true)
            expect(selected(main, '/ws/zoo/tests/e2e/closing.spec.ts')).toBe(false)
        })
        it('keeps a file only in the project whose testMatch selects it', () => {
            expect(selected(closing, '/ws/zoo/tests/e2e/closing.spec.ts')).toBe(true)
            expect(selected(closing, '/ws/zoo/tests/e2e/feeding.spec.ts')).toBe(false)
        })
        it('leaves a project that picks none of the named files with an empty match', () => {
            expect(other.testMatch).toEqual([])
        })
        it('keeps the grep, the workers and the dependencies of each project', () => {
            expect(main.grepInvert).toEqual(/slow/)
            expect(closing.grep).toEqual(/night/)
            expect(closing.workers).toBe(1)
            expect(closing.dependencies).toEqual(['zoo:main'])
        })
    })
    // A teardown project runs after every project that depends on its setup, and
    // Playwright resolves it by name, as a dependency: an unprefixed name does not resolve
    // in the combined config.
    it('names a teardown project by its prefixed name', () => {
        const park: LoadedMember = {
            dir: '/ws/park',
            name: '@tinycld/park',
            files: ['/ws/park/tests/e2e/rides.spec.ts'],
            realTestDir: '/ws/park/tests/e2e',
            config: {
                ...stack,
                testDir: '/ws/park/tests/e2e',
                projects: [
                    { name: 'opening', grep: /open/, teardown: 'closing' },
                    { name: 'rides', grepInvert: /open/, dependencies: ['opening'] },
                    { name: 'closing', testMatch: /closing\.spec\.ts$/ },
                ],
            },
        }
        const [opening, rides, closing] = combineMemberConfigs([park]).projects ?? []
        expect(opening.teardown).toBe('park:closing')
        expect(rides.teardown).toBeUndefined()
        expect(closing.teardown).toBeUndefined()
    })
    describe('string, list and inherited matchers, as Playwright reads them', () => {
        const files = [
            '/ws/zoo/tests/e2e/feeding.spec.ts',
            '/ws/zoo/tests/e2e/night/closing.spec.ts',
            '/ws/zoo/tests/e2e/Reptiles.test.ts',
        ]
        const member = (config: LoadedMember['config']): LoadedMember => ({
            dir: '/ws/zoo',
            name: '@tinycld/zoo',
            files,
            realTestDir: '/ws/zoo/tests/e2e',
            config: { ...stack, testDir: '/ws/zoo/tests/e2e', ...config },
        })
        const kept = (config: LoadedMember['config']) =>
            (combineMemberConfigs([member(config)]).projects ?? []).map(project =>
                files.filter(file =>
                    ((project.testMatch ?? []) as RegExp[]).some(pattern => pattern.test(file))
                )
            )

        it('reads a `**` glob', () => {
            expect(kept({ projects: [{ testMatch: '**/night/*.spec.ts' }] })).toEqual([[files[1]]])
        })
        it('reads a `{a,b}` glob, ignoring case', () => {
            expect(kept({ projects: [{ testMatch: '{feeding,reptiles}.*.ts' }] })).toEqual([
                [files[0], files[2]],
            ])
        })
        it('reads a list of a glob and a RegExp', () => {
            expect(kept({ projects: [{ testMatch: ['feeding.spec.ts', /closing/] }] })).toEqual([
                [files[0], files[1]],
            ])
        })
        it('reads the Playwright default for both .spec and .test files', () => {
            expect(kept({ projects: [{ testIgnore: 'night/**' }] })).toEqual([[files[0], files[2]]])
        })
        it('reads a testMatch inherited from the config, and a project that overrides it', () => {
            expect(
                kept({
                    testMatch: '**/*.spec.ts',
                    projects: [{ name: 'a' }, { name: 'b', testMatch: '**/*.test.ts' }],
                })
            ).toEqual([[files[0], files[1]], [files[2]]])
        })
    })
    it('rejects a file outside the test dir of its member', () => {
        const stray = { ...app, files: ['/ws/app/other/a.spec.ts'] }
        expect(() => combineMemberConfigs([stray])).toThrow(/not under the test dir/)
    })
    it('rejects a member that starts its own servers', () => {
        const own = { ...doodads, config: { ...doodads.config, webServer: [] } }
        expect(() => combineMemberConfigs([app, own])).toThrow(/its own servers/)
    })
})
