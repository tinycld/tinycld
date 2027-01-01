// The rules of TinyCld in `biome-plugins/` for the UI and for mocks
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { refusedLines } from './lint-rules.mjs'

const APP_DIR = fileURLToPath(new URL('..', import.meta.url))

const COLOR = /^No color value/
const SCROLL = /^A table never scrolls sideways/
const MAP = /^No \.map\(\)/
const CONDITION = /^Do not show a part with a condition/
const MOCK = /^Do not mock a module of TinyCld/

/** The lines of `file` that the rule with the message `rule` refuses must be `wrong`, and no line of `right`. */
function check(rule, file, wrong, right) {
    const all = [...wrong, ...right]
    const found = refusedLines({ [file]: all })[file]
    const lines = new Set(found.filter(({ message }) => rule.test(message)).map(({ line }) => line))
    // Biome gives the refusals of a file in no fixed order
    assert.deepEqual(
        all.filter(line => lines.has(line)),
        wrong
    )
}

test('a color value and a palette class are refused', () => {
    check(
        COLOR,
        'packages/widgets/client/a.tsx',
        [
            "const a = '#fff'",
            "const b = <View style={{ backgroundColor: '#0d9488' }} />",
            "const c = <View style={{ boxShadow: '0 1px rgba(0, 0, 0, 0.1)' }} />",
            "const d = 'hsl(10, 20%, 30%)'",
            'const e = <View className="rounded bg-white p-1" />',
            "const f = 'text-gray-500'",
            "const g = 'border-t-red-200/50'",
            // A template of the tested file, not of this one
            ['const h = `flex $', '{x} dark:bg-black`'].join(''),
            'const i = <View className="bg-[#123456]" />',
            'const j = <Path fill="black" />',
            "const k = <Icon color={on ? 'white' : muted} />",
            "const l = <Text style={{ color: 'red' }} />",
        ],
        [
            'const m = <View className="bg-background text-white-space text-foreground" />',
            "const n = 'Order #12345, row#1 and #section'",
            'const o = <a href="#anchor" />',
            "const p = { color: 'red' }",
            ['const q = `rgba($', '{r}, 0, 0, 1)`'].join(''),
            'const s = <View className="bg-danger-soft/50 border-transparent" />',
        ]
    )
    check(COLOR, 'packages/widgets/server/a.ts', [], ["const a = '#fff'"])
    check(COLOR, 'packages/widgets/shared/a.ts', [], ["const a = '#fff'"])
})

test('a sideways scroll is refused', () => {
    check(
        SCROLL,
        'packages/widgets/client/a.tsx',
        [
            'const a = <ScrollView horizontal />',
            'const b = <FlatList horizontal={true} data={rows} />',
            'const c = <Animated.ScrollView horizontal={isWide}>{x}</Animated.ScrollView>',
            'const d = <View className="overflow-x-auto" />',
            "const e = 'w-full web:overflow-x-scroll'",
            'const f = <View className="overflow-auto" />',
        ],
        [
            'const g = <ScrollView horizontal={false} />',
            'const h = <ButtonGroup horizontal />',
            'const i = <View className="overflow-hidden overflow-x-hidden overflow-y-auto" />',
        ]
    )
})

test('the returned JSX has no .map()', () => {
    check(
        MAP,
        'packages/widgets/client/a.tsx',
        [
            'const a = <View>{items.map(item => <Row key={item} />)}</View>',
            'const b = <Select options={items.map(toOption)} />',
            'const c = <View>{open ? items.map(toRow) : null}</View>',
            "const d = <Text>{items.map(toName).join(', ')}</Text>",
            'const e = <View>{items.flatMap(toRows)}</View>',
            'const o = <View>{Array.from(rows, row => <Row key={row} />)}</View>',
            'const p = <View>{Array.from(names, toRow)}</View>',
            'const q = <View>{Array.from(rows, function (row) { return row })}</View>',
            'const r = <View>{Array.from(rows, toRow, self)}</View>',
            'const s = <View>{Array.from<Item, Row>(rows, toRow)}</View>',
        ],
        [
            'const rows = items.map(item => <Row key={item} />)',
            'const f = <Button onPress={() => items.map(save)} />',
            'const g = <List renderItem={function (row) { return row.items.map(toRow) }} />',
            "const h = <Text>{Array.from<Item>(names).join(', ')}</Text>",
        ]
    )
})

test('a part that a condition shows gets isVisible', () => {
    check(
        CONDITION,
        'packages/widgets/client/a.tsx',
        [
            'const a = <View>{open && <Text>a</Text>}</View>',
            'const b = <View>{open && (<View />)}</View>',
            'const c = <View>{open ? <Panel /> : null}</View>',
            'const d = <View>{open ? <Menu.Separator /> : null}</View>',
            'const e = <View>{open ? <View><Text>a</Text></View> : null}</View>',
            'const f = <View>{open ? <><Text /></> : null}</View>',
            'const g = <View>{open ? name : <SetupPages />}</View>',
            'const m = <Panel footer={open ? <Footer /> : null} />',
            'const q = <Panel footer={open ? <Footer /> : false} />',
            'const s = <Panel footer={open ? (null) : <Footer />} />',
            'const t = <Panel footer={open ? <Footer /> : (undefined)} />',
            'const w = <Panel footer={open ? <Footer /> : null as never} />',
            'const x = <Panel footer={open ? <Footer /> : null!} />',
            'const y = <Panel footer={open ? <Footer /> : null satisfies ReactNode} />',
            'const z = <Panel footer={open ? <Footer /> : null as React.ReactNode} />',
            'const za = <Panel footer={open ? <Footer /> : null as ReactElement<P> | undefined} />',
            'const zb = <Panel footer={open ? <Footer /> : null as unknown as ReactNode} />',
            'const zc = <Panel footer={open ? <Footer /> : (null)!} />',
            'const zd = <Panel footer={open ? (null) as never : <Footer />} />',
        ],
        [
            'const n = <View>{custom ?? <Fallback />}</View>',
            "const p = <Text>{Array.from(names).join(', ')}</Text>",
            'const r = <Text>{Array.from(new Set(names.map(n => n))).length}</Text>',
            'const h =<View>{open ? <Text>{label}</Text> : null}</View>',
            'const i = <View>{dot ? <View style={style} /> : icon}</View>',
            'const j = <Panel icon={open && <Dot />} />',
            'const k = <View>{open && name}</View>',
            'const l = <Panel isVisible={open} />',
            'const u = <Panel footer={open ? <Footer /> : <Other />} />',
            'const v = <Panel footer={open ? <Footer /> : falseFooter} />',
        ]
    )
})

test('a module of TinyCld is not mocked', () => {
    check(
        MOCK,
        'packages/widgets/shared/a.test.ts',
        [
            "vi.mock('./store', () => ({}))",
            "vi.mock('../lib/a')",
            "vi.mock('@tinycld/core/client/lib/auth', () => ({}))",
            "vi.doMock('~/packages/widgets/client/a', () => ({}))",
            "vi.mock(import('./store'), () => ({}))",
        ],
        [
            "vi.mock('react-native', () => ({}))",
            "vi.mock('@tanstack/react-db')",
            "vi.mock('one', () => ({}))",
        ]
    )
})

const PLUGINS = {
    'raw-colors': COLOR,
    'sideways-scroll': SCROLL,
    'own-mocks': MOCK,
}

/** The files that a plugin names as exempt. */
function exemptFiles(plugin) {
    const text = readFileSync(`${APP_DIR}biome-plugins/${plugin}.grit`, 'utf8')
    const patterns = [...text.matchAll(/^\s*r"\.\*\/(.+\\\.tsx?)",?$/gm)].map(match => match[1])
    const tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
        cwd: APP_DIR,
        encoding: 'utf8',
    }).split('\n')
    return patterns.map(pattern => {
        const matches = tracked.filter(path => new RegExp(`(^|/)${pattern}$`).test(path))
        assert.equal(matches.length, 1, `${plugin}: ${pattern} names one file`)
        return matches[0]
    })
}

// A file is in an exempt list only while it needs it, so a list can only get shorter
test('each file of an exempt list still has what its rule refuses', () => {
    for (const [plugin, rule] of Object.entries(PLUGINS)) {
        const copies = Object.fromEntries(
            exemptFiles(plugin).map((path, index) => [
                `packages/widgets/client/listed-${index}${extname(path)}`,
                path,
            ])
        )
        const found = refusedLines(
            Object.fromEntries(
                Object.entries(copies).map(([copy, path]) => [
                    copy,
                    readFileSync(`${APP_DIR}${path}`, 'utf8').split('\n'),
                ])
            )
        )
        for (const [copy, path] of Object.entries(copies))
            assert.ok(
                found[copy].some(({ message }) => rule.test(message)),
                `${path} needs no place in ${plugin}: take it out`
            )
    }
})
