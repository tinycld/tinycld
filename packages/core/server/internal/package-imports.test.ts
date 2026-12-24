import { spawnSync } from 'node:child_process'
import { cpSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// What `exports` in `packages/core/package.json` gives to a feature and what it refuses, in the real build and in the
// type check of the feature. Only `scripts/core-layout.mjs` refuses `import type` of an internal file.

const PAGE = 'routes/about.tsx'
const ENTRY = 'server/index.ts'
const NO_PAGE = 'export default () => null\n'
const root = join(import.meta.dirname, '../../../..')

/** The `tsconfig.json` that "Types of a feature" in CONVERSION.md gives to each feature. */
function readRecipe(): string {
    const guide = readFileSync(join(root, 'CONVERSION.md'), 'utf8')
    const recipes = [...guide.matchAll(/```json\n([\s\S]*?)```/g)]
        .map(([, code]) => code)
        .filter(code => code.includes('tsconfig.ferrobase.json'))
    expect(recipes).toHaveLength(1)
    return recipes[0]
}

const pageWith = (text: string) =>
    `import * as core from '${text}'\nexport default () => Object.keys(core).join()\n`
const entryWith = (text: string) => `import * as core from '${text}'\nglobalThis.proof = core\n`

let app: ScratchApp

function write(files: Record<string, string>) {
    for (const [path, text] of Object.entries(files)) {
        const file = join(app.dir, 'packages/widgets', path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, text)
    }
}

/** The text of the error of the build, or null. */
function buildError(files: Record<string, string>): string | null {
    write({ [PAGE]: NO_PAGE, [ENTRY]: '', ...files })
    try {
        app.run(['build', '--out', join(app.dir, '../build')])
        return null
    } catch (error) {
        return String(error)
    }
}

beforeAll(() => {
    app = makeScratchApp({
        'tsconfig.json': readRecipe(),
        // `ferrobase types` needs one to start (`startProjects` of `scripts/type-files.mjs`)
        'tsconfig.ferrobase.json': '{}',
        [PAGE]: NO_PAGE,
        [ENTRY]: '',
    })
    // The types of the app that the recipe includes
    for (const file of globSync('*.d.ts', { cwd: root })) {
        cpSync(join(root, file), join(app.dir, file))
    }
    addPage(app)
    app.run(['types'])
})

afterAll(() => app?.remove())

describe('the build of a feature', () => {
    test('takes the public modules of core', () => {
        const ofClient = [
            // An `index` file, a file with a version for the web, and shared code
            '@tinycld/core/client/lib/shortcuts',
            '@tinycld/core/client/lib/use-leave-guard',
            '@tinycld/core/shared/lib/dates',
        ]
        const names = ofClient.map((_, index) => `m${index}`)
        const page = [
            ...ofClient.map((text, index) => `import * as m${index} from '${text}'`),
            `export default () => [${names}].map(module => Object.keys(module).join()).join()`,
        ].join('\n')
        const entry = [
            "import * as audit from '@tinycld/core/server/audit'",
            "import * as dates from '@tinycld/core/shared/lib/dates'",
            'globalThis.proof = [audit, dates]',
        ].join('\n')
        expect(buildError({ [PAGE]: page, [ENTRY]: entry })).toBeNull()
    })

    test.each([
        '@tinycld/core/client/internal/lib/failure-text',
        '@tinycld/core/shared/internal/lib/zod-config',
        '@tinycld/core/client/lib/../internal/lib/failure-text',
        '@tinycld/core/client/./internal/lib/failure-text',
        '@tinycld/core/client//internal/lib/failure-text',
    ])('refuses the internal client import %s', text => {
        expect(buildError({ [PAGE]: pageWith(text) })).toContain('package_export_missing')
    })

    test.each([
        '@tinycld/core/server/internal/audit/diff',
        '@tinycld/core/shared/internal/lib/zod-config',
    ])('refuses the internal server import %s', text => {
        expect(buildError({ [ENTRY]: entryWith(text) })).toContain('package_export_missing')
    })

    test('refuses a file of core by its path', () => {
        for (const text of [
            '../../core/client/lib/shortcuts',
            '~/packages/core/client/internal/lib/failure-text',
        ]) {
            expect(buildError({ [PAGE]: pageWith(text) })).toContain('client_cross_package_import')
        }
        for (const text of ['../../core/server/audit', '~/packages/core/server/audit']) {
            expect(buildError({ [ENTRY]: entryWith(text) })).toContain(
                'server_cross_package_import'
            )
        }
    })
})

/** The place and the code of each error in the project of the feature. */
function typeErrors(files: Record<string, string>): string[] {
    write({ [PAGE]: NO_PAGE, [ENTRY]: '', ...files })
    const tsc = join(app.dir, 'node_modules/.bin/tsc')
    const args = ['--noEmit', '-p', join(app.dir, 'packages/widgets')]
    const { stdout } = spawnSync(tsc, args, { cwd: app.dir, encoding: 'utf8' })
    const errors = stdout.matchAll(/([^/\s]+\(\d+),\d+\): error (TS\d+)/g)
    return [...errors].map(([, place, code]) => `${place}) ${code}`)
}

describe('the type check of a feature', () => {
    // The whole type of `forms/definition` comes from an internal file. With the key `null` for `internal/`, that type
    // is `any` here, and a wrong value has no error.
    test('gets the types of a public module that has them from an internal one', () => {
        const width = [
            "import type { FieldWidth } from '@tinycld/core/shared/lib/forms/definition'",
            "export const right: FieldWidth = 'half'",
            "export const wrong: FieldWidth = 'no width'",
        ].join('\n')
        expect(typeErrors({ 'lib/width.ts': width })).toEqual(['width.ts(3) TS2322'])
    })

    test('knows the components of core, and their `className`', () => {
        const page = [
            "import { EmptyState } from '@tinycld/core/client/components/EmptyState'",
            "import { View } from 'react-native'",
            'export default () => (',
            '    <View className="p-2">',
            '        <EmptyState message={5} />',
            '    </View>',
            ')',
        ].join('\n')
        // Only the wrong value: `className` is a prop of `View`, and no file of core has an error
        expect(typeErrors({ 'lib/width.ts': '', [PAGE]: page })).toEqual(['about.tsx(5) TS2322'])
    })
})
