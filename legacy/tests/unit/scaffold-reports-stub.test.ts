import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    isPnpmMember,
    refreshReportsStub,
    removeReportsStub,
    STUB_DIR,
    withoutPnpmMember,
    withoutWorkspaceMember,
} from '../scripts/scaffold-reports-stub'

vi.mock('node:child_process', async importOriginal => ({
    ...(await importOriginal<typeof import('node:child_process')>()),
    spawnSync: vi.fn(),
}))

const TEMPLATES = path.resolve(import.meta.dirname, '..', 'scripts', 'reports-stub')
const MEMBER_YAML = 'packages:\n  - tinycld\n  - salesstub\n\nonlyBuiltDependencies:\n  - esbuild\n'
const NON_MEMBER_YAML = 'packages:\n  - tinycld\n\nonlyBuiltDependencies:\n  - salesstub\n'

let wsRoot = ''

function writeFile(rel: string, contents: string) {
    const target = path.join(wsRoot, rel)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, contents)
}

function readStub(rel: string) {
    return fs.readFileSync(path.join(wsRoot, STUB_DIR, rel), 'utf8')
}

beforeEach(() => {
    wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'reports-stub-'))
    writeFile(
        'tinycld/core/server/go.mod',
        'module tinycld.org/core\n\ngo 1.27.3\n\nrequire ganigeorgiev.com/pocketbase/pocketbase v0.40.4\n'
    )
    vi.mocked(spawnSync).mockClear()
})

afterEach(() => {
    fs.rmSync(wsRoot, { recursive: true, force: true })
})

describe('isPnpmMember', () => {
    it('finds the stub in the packages block', () => {
        expect(isPnpmMember(MEMBER_YAML)).toBe(true)
    })

    it('ignores the stub name outside the packages block', () => {
        expect(isPnpmMember(NON_MEMBER_YAML)).toBe(false)
    })

    it('is false for a file with no packages block', () => {
        expect(isPnpmMember('onlyBuiltDependencies:\n  - salesstub\n')).toBe(false)
    })
})

function rootPackageJson(workspaces: string[]) {
    const pkg = {
        name: 'tinycld-workspace',
        private: true,
        workspaces,
        scripts: { postinstall: 'tsx tinycld/scripts/generate.ts' },
    }
    return `${JSON.stringify(pkg, null, 4)}\n`
}

describe('withoutWorkspaceMember', () => {
    it('removes only the stub and keeps the order and format of the file', () => {
        const before = rootPackageJson(['tinycld', 'contacts', 'salesstub', 'mail', 'salesstubs'])

        const after = withoutWorkspaceMember(before)

        expect(after).toBe(rootPackageJson(['tinycld', 'contacts', 'mail', 'salesstubs']))
        expect(after.endsWith('}\n')).toBe(true)
        expect(after).toContain('\n    "workspaces": [\n        "tinycld",\n')
    })

    it('returns the text unchanged when the stub is not listed', () => {
        const before = '{\n  "name": "ws",\n  "workspaces": ["tinycld", "mail"]\n}'

        expect(withoutWorkspaceMember(before)).toBe(before)
    })

    it('returns the text unchanged when the file has no workspaces', () => {
        const before = '{\n  "name": "ws",\n  "dependencies": { "salesstub": "1.0.0" }\n}\n'

        expect(withoutWorkspaceMember(before)).toBe(before)
    })
})

describe('withoutPnpmMember', () => {
    it('removes the stub line of the packages block and nothing else', () => {
        expect(withoutPnpmMember(MEMBER_YAML)).toBe(
            'packages:\n  - tinycld\n\nonlyBuiltDependencies:\n  - esbuild\n'
        )
    })

    it('keeps the other members in their order around the stub', () => {
        const before = 'packages:\n  - tinycld\n  - salesstub\n  - mail\n  - salesstubs\n'

        expect(withoutPnpmMember(before)).toBe('packages:\n  - tinycld\n  - mail\n  - salesstubs\n')
    })

    it('leaves the stub name alone outside the packages block', () => {
        const before =
            'packages:\n  - tinycld\n  - salesstub\n\nonlyBuiltDependencies:\n  - salesstub\n'

        const after = withoutPnpmMember(before)

        expect(after).toBe('packages:\n  - tinycld\n\nonlyBuiltDependencies:\n  - salesstub\n')
        expect(isPnpmMember(after)).toBe(false)
    })

    it('returns the text unchanged when the stub is not a member', () => {
        expect(withoutPnpmMember(NON_MEMBER_YAML)).toBe(NON_MEMBER_YAML)
    })

    it('returns the text unchanged when the file has no packages block', () => {
        const before = 'onlyBuiltDependencies:\n  - salesstub\n'

        expect(withoutPnpmMember(before)).toBe(before)
    })
})

describe('refreshReportsStub', () => {
    it('re-writes a member stub from the templates', () => {
        writeFile('pnpm-workspace.yaml', MEMBER_YAML)
        writeFile(`${STUB_DIR}/manifest.ts`, 'stale manifest')
        writeFile(`${STUB_DIR}/server/register.go`, 'package server // stale')

        expect(refreshReportsStub(wsRoot)).toBe(true)

        const template = fs.readFileSync(path.join(TEMPLATES, 'server', 'register.go.txt'), 'utf8')
        expect(readStub('server/register.go')).toBe(template)
        const saleScreen = fs.readFileSync(
            path.join(TEMPLATES, 'screens', 'sale', '[id].tsx.txt'),
            'utf8'
        )
        expect(readStub('tinycld/salesstub/screens/sale/[id].tsx')).toBe(saleScreen)
        const recordPanel = fs.readFileSync(
            path.join(TEMPLATES, 'components', 'record-panel.tsx.txt'),
            'utf8'
        )
        expect(readStub('tinycld/salesstub/components/record-panel.tsx')).toBe(recordPanel)
        const panelScreen = fs.readFileSync(
            path.join(TEMPLATES, 'screens', 'panel', '[id].tsx.txt'),
            'utf8'
        )
        expect(readStub('tinycld/salesstub/screens/panel/[id].tsx')).toBe(panelScreen)
        expect(readStub('manifest.ts')).toContain(
            "reportPanels: [{ path: 'panel', component: 'components/record-panel' }]"
        )
        const pkg = JSON.parse(readStub('package.json'))
        expect(pkg.exports['./components/*']).toBe('./tinycld/salesstub/components/*.tsx')
        expect(template).toContain('Key: "salesstub.by_time"')
        expect(template).toContain(
            '{Key: "created", Label: "Created", Type: reports.DateTime, Aggregates: reports.MinMax}'
        )
        expect(readStub('manifest.ts')).toContain("slug: 'salesstub'")
        expect(readStub('server/go.mod')).toContain(
            'ganigeorgiev.com/pocketbase/pocketbase v0.40.4'
        )
        expect(spawnSync).not.toHaveBeenCalled()
        expect(fs.readFileSync(path.join(wsRoot, 'pnpm-workspace.yaml'), 'utf8')).toBe(MEMBER_YAML)
    })

    it('writes nothing and installs nothing when the stub is not a member', () => {
        writeFile('pnpm-workspace.yaml', NON_MEMBER_YAML)

        expect(refreshReportsStub(wsRoot)).toBe(false)

        expect(fs.existsSync(path.join(wsRoot, STUB_DIR))).toBe(false)
        expect(spawnSync).not.toHaveBeenCalled()
        expect(fs.readFileSync(path.join(wsRoot, 'pnpm-workspace.yaml'), 'utf8')).toBe(
            NON_MEMBER_YAML
        )
    })

    it('writes nothing when the stub is listed but its directory is gone', () => {
        writeFile('pnpm-workspace.yaml', MEMBER_YAML)

        expect(refreshReportsStub(wsRoot)).toBe(false)

        expect(fs.existsSync(path.join(wsRoot, STUB_DIR))).toBe(false)
    })
})

describe('removeReportsStub', () => {
    const OTHER_YAML =
        'packages:\n  - tinycld\n  - otherpkg\n\nonlyBuiltDependencies:\n  - esbuild\n'
    const STUB_LINK = 'node_modules/@tinycld/salesstub'
    const OTHER_LINK = 'node_modules/@tinycld/otherpkg'

    function link(rel: string, target: string) {
        const at = path.join(wsRoot, rel)
        fs.mkdirSync(path.dirname(at), { recursive: true })
        fs.symlinkSync(target, at)
    }

    function hasEntry(rel: string) {
        try {
            fs.lstatSync(path.join(wsRoot, rel))
            return true
        } catch {
            return false
        }
    }

    function spawnedCommands() {
        return vi
            .mocked(spawnSync)
            .mock.calls.map(([cmd, args]) => [cmd, ...(args ?? [])].join(' '))
    }

    function otherWorkspace() {
        writeFile('otherpkg/manifest.ts', 'other manifest')
        link(OTHER_LINK, '../../otherpkg')
    }

    let logged: string[] = []
    let logSpy: ReturnType<typeof vi.spyOn> | undefined

    beforeEach(() => {
        logged = []
        logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
            logged.push(args.join(' '))
        })
        vi.mocked(spawnSync).mockReturnValue({
            status: 0,
        } as unknown as ReturnType<typeof spawnSync>)
    })

    afterEach(() => {
        logSpy?.mockRestore()
        vi.mocked(spawnSync).mockReset()
    })

    it('deletes the stub, its entries and its link, then installs and generates', () => {
        const pkgBefore = rootPackageJson(['tinycld', 'otherpkg', 'salesstub'])
        writeFile('package.json', pkgBefore)
        writeFile(
            'pnpm-workspace.yaml',
            'packages:\n  - tinycld\n  - otherpkg\n  - salesstub\n\nonlyBuiltDependencies:\n  - esbuild\n'
        )
        writeFile(`${STUB_DIR}/manifest.ts`, 'stub manifest')
        link(STUB_LINK, '../../salesstub')
        otherWorkspace()

        removeReportsStub(wsRoot)

        expect(fs.existsSync(path.join(wsRoot, STUB_DIR))).toBe(false)
        expect(hasEntry(STUB_LINK)).toBe(false)
        expect(fs.lstatSync(path.join(wsRoot, OTHER_LINK)).isSymbolicLink()).toBe(true)
        expect(fs.readlinkSync(path.join(wsRoot, OTHER_LINK))).toBe('../../otherpkg')
        expect(fs.readFileSync(path.join(wsRoot, 'otherpkg/manifest.ts'), 'utf8')).toBe(
            'other manifest'
        )
        expect(fs.readFileSync(path.join(wsRoot, 'package.json'), 'utf8')).toBe(
            rootPackageJson(['tinycld', 'otherpkg'])
        )
        expect(fs.readFileSync(path.join(wsRoot, 'pnpm-workspace.yaml'), 'utf8')).toBe(OTHER_YAML)
        const commands = spawnedCommands()
        expect(commands).toContain('pnpm install --no-frozen-lockfile')
        expect(commands).toContain('pnpm run packages:generate')
    })

    it('still generates, but installs nothing, when the stub is not installed', () => {
        const pkgBefore = rootPackageJson(['tinycld', 'otherpkg'])
        writeFile('package.json', pkgBefore)
        writeFile('pnpm-workspace.yaml', OTHER_YAML)
        otherWorkspace()

        removeReportsStub(wsRoot)

        const commands = spawnedCommands()
        expect(commands).toContain('pnpm run packages:generate')
        expect(commands).not.toContain('pnpm install --no-frozen-lockfile')
        expect(logged.some(line => line.includes(`${STUB_DIR} is not installed`))).toBe(true)
        expect(fs.readFileSync(path.join(wsRoot, 'package.json'), 'utf8')).toBe(pkgBefore)
        expect(fs.readFileSync(path.join(wsRoot, 'pnpm-workspace.yaml'), 'utf8')).toBe(OTHER_YAML)
        expect(fs.readlinkSync(path.join(wsRoot, OTHER_LINK))).toBe('../../otherpkg')
    })

    it('removes a link left behind when the stub is otherwise gone', () => {
        writeFile('package.json', rootPackageJson(['tinycld', 'otherpkg']))
        writeFile('pnpm-workspace.yaml', OTHER_YAML)
        link(STUB_LINK, '../../salesstub')
        otherWorkspace()

        removeReportsStub(wsRoot)

        expect(hasEntry(STUB_LINK)).toBe(false)
        expect(fs.readlinkSync(path.join(wsRoot, OTHER_LINK))).toBe('../../otherpkg')
        expect(logged.some(line => line.includes(`${STUB_DIR} is not installed`))).toBe(false)
        expect(spawnedCommands()).toContain('pnpm run packages:generate')
    })
})
