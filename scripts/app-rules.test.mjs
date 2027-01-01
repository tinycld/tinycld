// The rules of TinyCld in `biome-plugins/` for imports and for the users of core
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { refusedLines, refusedNames } from './lint-rules.mjs'

function check(file, wrong, right) {
    const all = [...wrong, ...right]
    // A line with two names of the list has two refusals
    const lines = new Set(refusedLines({ [file]: all })[file].map(({ line }) => line))
    // Biome gives the refusals of a file in no fixed order
    assert.deepEqual(
        all.filter(line => lines.has(line)),
        wrong
    )
}

test('a file name is in kebab-case, or in PascalCase for a component', () => {
    const wrong = ['useThing.ts', 'useIOSThing.ts', 'useThing.test.ts', 'thingList.ts'].map(
        name => `packages/widgets/client/${name}`
    )
    const right = ['use-thing.ts', 'use-thing.test.ts', 'CustomerList.tsx'].map(
        name => `packages/widgets/client/${name}`
    )
    assert.deepEqual(refusedNames([...wrong, ...right]).sort(), wrong.sort())
})

test('an import that core replaces is refused', () => {
    check(
        'packages/widgets/client/a.tsx',
        [
            "import { Modal, View } from 'react-native'",
            "import { Image as Picture } from 'react-native'",
            "import type { ImageProps, Image } from 'react-native'",
            "import { KeyboardAvoidingView } from 'react-native'",
            "export { Modal as Other } from 'react-native'",
            "import { useMutation } from '@tanstack/react-query'",
            "import { create } from 'zustand'",
            "import { persist } from 'zustand/middleware'",
            "import { useYjsDocument } from '@ferrobase/client/yjs'",
            "import { File } from 'expo-file-system'",
            "const later = await import('expo-image')",
        ],
        [
            "import { ImageBackground, ModalProps, View } from 'react-native'",
            "import { useQuery } from '@tanstack/react-query'",
            "import { useMutation as save } from '@tinycld/core/client/lib/mutations'",
            "import { create } from '@tinycld/core/client/lib/store'",
            "import { Image } from '@tinycld/core/client/components/Image'",
            "import { exposed } from 'exporter'",
        ]
    )
})

test('a spec takes test and expect from the fixtures', () => {
    const wrong = [
        "import { expect, test } from '@playwright/test'",
        "import { test as base } from '@playwright/test'",
    ]
    const right = ["import type { Page } from '@playwright/test'"]
    check('packages/widgets/tests/a.spec.ts', wrong, right)
    check('tests/e2e/fixtures.ts', [], wrong)
})

test('a file that must use the library may', () => {
    const files = {
        'packages/core/client/lib/store.ts': ["import { create } from 'zustand'"],
        'packages/core/client/ui/popover/index.tsx': ["import { Modal } from 'react-native'"],
        'packages/core/client/lib/mutations.ts': [
            "import { useMutation } from '@tanstack/react-query'",
        ],
    }
    for (const found of Object.values(refusedLines(files))) assert.deepEqual(found, [])
})

// A file is in an exempt list only while it needs it, so a list can only get shorter
test('each file of an exempt list still has what its rule refuses', () => {
    const core = 'packages/core'
    const exempt = {
        [`${core}/client/lib/store.ts`]: `${core}/client/a.ts`,
        [`${core}/client/ui/popover/index.tsx`]: `${core}/client/a.tsx`,
        [`${core}/client/internal/lib/markdown/MarkdownImage.tsx`]: `${core}/client/b.tsx`,
        [`${core}/client/internal/lib/help/use-help-body.ts`]: `${core}/client/c.ts`,
        [`${core}/client/internal/lib/help/help-hooks.test.ts`]: `${core}/client/d.ts`,
        [`${core}/client/internal/lib/reencode-picture.native.ts`]: `${core}/client/e.ts`,
        [`${core}/client/lib/mutations.ts`]: `${core}/client/f.ts`,
        [`${core}/server/internal/reports/engine/server-read.ts`]: `${core}/server/a.ts`,
    }
    const files = Object.fromEntries(
        Object.entries(exempt).map(([from, to]) => [
            to,
            readFileSync(new URL(`../${from}`, import.meta.url), 'utf8').split('\n'),
        ])
    )
    const found = refusedLines(files)
    for (const [from, to] of Object.entries(exempt)) assert.ok(found[to].length > 0, from)
})

test('the users are read with the hook of core', () => {
    check(
        'packages/widgets/client/a.ts',
        [
            'const users = ferrobaseSchema.users',
            'const a = ferrobaseSchema?.users',
            "const b = ferrobaseSchema['users']",
            'const { users: c, orders } = ferrobaseSchema',
        ],
        ['const all = ferrobaseSchema.usersOfWidgets', 'const users = useUsers()']
    )
    check('packages/widgets/client/lib/use-users.ts', ['const users = ferrobaseSchema.users'], [])
})

test('a skip is only for an optional peer that is not there', () => {
    check(
        'packages/widgets/tests/a.spec.ts',
        [
            "test.skip(browserName !== 'chromium', 'why')",
            "test.skip('a test', async () => {})",
            'test.describe.skip(name, run)',
            'test.fixme()',
            'base.skip(isSlow)',
            'testInfo.skip()',
            'it.skipIf(isSlow)(name, run)',
            'test.describe.serial.fixme(name, run)',
            'it.skip.each([1])(name, run)',
            'test.concurrent.skip(name, run)',
            'it.todo(name)',
            'test(name, { skip: true }, run)',
            "test.skip(!isPackageLinked('a') || isSlow, 'why')",
            'test(name, { skip: true, timeout: 1 }, run)',
            'test(name, { timeout: 1, skip: true }, run)',
            'test(name, { skip }, run)',
            "describe(name, { 'skip': true }, run)",
            'it.skip.for([1])(name, run)',
            "t.test(name, { skip: 'why' }, run)",
            't.skip()',
            "context.skip('why')",
            't.todo()',
            'suite.skip(name, run)',
            'test(name, { todo: true }, run)',
            'it(name, { todo }, run)',
        ],
        [
            "test.skip(!isPackageLinked('drive'), 'needs drive')",
            "test.skip(!isPackageLinked('drive'))",
            "await member.skip('core:apps')",
            'await read(client, { skip: 10 }, deps)',
            'await list.todo()',
            'await read(client, { todo: 10 }, deps)',
            'const first = cut.skip(2)',
            'it(name, { skipCache }, run)',
            'it(name, { retodo }, run)',
            'test.use({ todo })',
            'base.extend({ todo: makeTodo })',
        ]
    )
})

test('an import of a store at run time is refused too', () => {
    check(
        'packages/widgets/client/a.ts',
        ["const a = await import('zustand')", "const b = require('zustand/middleware')"],
        ["const c = await import('./zustand')"]
    )
})
