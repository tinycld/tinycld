// The pages of all packages: `buildEditorPages` and the watch of `pnpm run dev`. `build-editor-page.test.mjs` has the
// text of one page.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    statSync,
    utimesSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { buildEditorPages, watchEditorPages } from './build-editor-page.mjs'
import { childrenOf, until, untilGone } from './test-processes.mjs'

const HTML =
    '<!DOCTYPE html><html><head></head><body><div id="root"></div><script src="entry.ts"></script></body></html>'

function writeFiles(app, files) {
    for (const [name, text] of Object.entries(files)) {
        const file = join(app, name)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, text)
    }
}

/** An app with only these files. The real path, because the errors of the build name it. */
function scratchApp(t, files) {
    const app = realpathSync(mkdtempSync(join(tmpdir(), 'editor-pages-')))
    t.after(() => rmSync(app, { recursive: true, force: true }))
    writeFiles(app, { 'tsconfig.json': '{}', ...files })
    return app
}

const WIDGETS = 'packages/widgets/client/editor-page'
const OUTPUT = `${WIDGETS}/page.generated.ts`
const widgetsPage = script => ({
    [`${WIDGETS}/index.html`]: HTML,
    [`${WIDGETS}/entry.ts`]: script,
})

test('each package with the two files gets its page, and no other one', async t => {
    const app = scratchApp(t, {
        ...widgetsPage('console.log("widgets")'),
        'packages/core/client/internal/editor-page/index.html': HTML,
        'packages/core/client/internal/editor-page/entry.ts': 'console.log("core")',
        'packages/gadgets/manifest.ts': '',
        // A branch with no page leaves the file that git ignores
        'packages/gizmos/client/editor-page/page.generated.ts': 'old',
        'packages/.DS_Store': '',
    })
    const outputs = (await buildEditorPages(app)).map(({ outFile }) => outFile)
    assert.deepEqual(outputs, [
        join(app, 'packages/core/client/internal/editor-page/page.generated.ts'),
        join(app, OUTPUT),
    ])
    assert.match(readFileSync(outputs[0], 'utf8'), /core/)
    assert.match(readFileSync(outputs[1], 'utf8'), /widgets/)
    assert.equal(
        readFileSync(join(app, 'packages/gizmos/client/editor-page/page.generated.ts'), 'utf8'),
        'old'
    )
})

test('a directory with one of the two files is an error that names the other one', async t => {
    const app = scratchApp(t, {
        ...widgetsPage(''),
        'packages/gadgets/client/editor-page/index.html': HTML,
        'packages/gizmos/client/editor-page/entry.ts': '',
    })
    await assert.rejects(buildEditorPages(app), error => {
        assert.match(error.message, /packages\/gadgets\/client\/editor-page has no entry\.ts/)
        assert.match(error.message, /packages\/gizmos\/client\/editor-page has no index\.html/)
        return true
    })
    // One wrong page does not stop the others
    assert.ok(existsSync(join(app, OUTPUT)))
})

// In a new clone, `pnpm install` builds the page before `ferrobase types` writes the file that the project extends
test('a page imports core and its own package by name, with no generated type file', async t => {
    const app = scratchApp(t, {
        ...widgetsPage(`
            import { red } from '@tinycld/core/client/lib/colors'
            import { label } from '@tinycld/widgets/lib/label'
            console.log(red, label)
        `),
        'packages/core/package.json': '{ "name": "@tinycld/core" }',
        'packages/core/client/lib/colors.ts': 'export const red: string = "from core"',
        'packages/widgets/package.json': '{ "name": "@tinycld/widgets" }',
        'packages/widgets/lib/label.ts': 'export const label: string = "from widgets"',
        'packages/widgets/tsconfig.json':
            '{ "extends": ["../../tsconfig.json", "./tsconfig.ferrobase.json"] }',
    })
    await buildEditorPages(app)
    const page = readFileSync(join(app, OUTPUT), 'utf8')
    assert.match(page, /from core/)
    assert.match(page, /from widgets/)
})

test('a package that is a repo must ignore the page, and the error has the line to add', async t => {
    const app = scratchApp(t, widgetsPage(''))
    execFileSync('git', ['init', '--quiet', join(app, 'packages/widgets')])
    const line = '/client/editor-page/page.generated.ts*'
    await assert.rejects(buildEditorPages(app), error => {
        assert.ok(error.message.includes('packages/widgets/.gitignore'), error.message)
        assert.ok(error.message.includes(line), error.message)
        return true
    })
    writeFileSync(join(app, 'packages/widgets/.gitignore'), `${line}\n`)
    await buildEditorPages(app)
    // The line is there, so an error that asks for it would be wrong
    execFileSync('git', ['-C', join(app, WIDGETS), 'add', '--force', 'page.generated.ts'])
    await buildEditorPages(app)
})

/** The watch of a scratch app, with what it says. It looks for new pages often. */
function watched(t, files) {
    const app = scratchApp(t, files)
    const said = []
    const watch = watchEditorPages(app, { print: text => said.push(text), lookEvery: 20 })
    t.after(() => watch.stop())
    const output = join(app, OUTPUT)
    const has = text => existsSync(output) && readFileSync(output, 'utf8').includes(text)
    return { app, said, output, has, watch }
}

const LIMIT = { timeout: 60_000 }

test('a change of a module, and one of the HTML, builds the page again', LIMIT, async t => {
    const { app, has } = watched(t, {
        ...widgetsPage(`import { text } from '../../lib/text'\nconsole.log(text)`),
        'packages/widgets/lib/text.ts': 'export const text = "first"',
    })
    await until(() => has('first'))
    writeFiles(app, { 'packages/widgets/lib/text.ts': 'export const text = "second"' })
    await until(() => has('second'))
    writeFiles(app, { [`${WIDGETS}/index.html`]: HTML.replace('id="root"', 'id="other"') })
    await until(() => has('other'))
})

test('a build error names the file, and the last good page stays', LIMIT, async t => {
    const { app, said, output, has } = watched(t, widgetsPage('console.log("good")'))
    await until(() => has('good'))
    const past = new Date(1000)
    utimesSync(output, past, past)
    said.length = 0

    writeFiles(app, { [`${WIDGETS}/entry.ts`]: 'console.log("bad"' })
    await until(() => said.length > 0)
    assert.match(said[0], /packages\/widgets\/client\/editor-page\/entry\.ts:1:\d+: /)
    assert.ok(has('good'))

    // The correction gives the same page: the user hears of it, and no reload comes
    writeFiles(app, { [`${WIDGETS}/entry.ts`]: '// better\nconsole.log("good")' })
    await until(() => said.length > 1)
    assert.match(said[1], /page\.generated\.ts: built/)
    assert.deepEqual(statSync(output).mtime, past)
})

test('a page that is made while the watch runs is built', LIMIT, async t => {
    const { app, said, has } = watched(t, { 'packages/widgets/manifest.ts': '' })
    writeFiles(app, { [`${WIDGETS}/index.html`]: HTML })
    await until(() => said.length > 0)
    assert.match(said[0], /packages\/widgets\/client\/editor-page has no entry\.ts/)
    writeFiles(app, { [`${WIDGETS}/entry.ts`]: 'console.log("late")' })
    await until(() => has('late'))
    rmSync(join(app, 'packages/widgets'), { recursive: true })
    writeFiles(app, widgetsPage('console.log("again")'))
    await until(() => has('again'))
})

test('a page that is deleted while the watch runs comes back', LIMIT, async t => {
    const { app, said, output, has } = watched(t, widgetsPage('console.log("page")'))
    await until(() => has('page'))
    rmSync(output)
    await until(() => has('page'))

    // Also while the source has an error: the last good page is the one that comes
    said.length = 0
    writeFiles(app, { [`${WIDGETS}/entry.ts`]: 'console.log("bad"' })
    await until(() => said.length > 0)
    rmSync(output)
    await until(() => has('page'))
})

/** The watch in a process of its own, with the ids of its children and the lines that it says. */
async function watchProcess(t) {
    const app = scratchApp(t, widgetsPage('console.log("page")'))
    const source = `import { watchEditorPages } from ${JSON.stringify(import.meta.resolve('./build-editor-page.mjs'))}
watchEditorPages(${JSON.stringify(app)}, { lookEvery: 20 })
setInterval(() => {}, 1000)`
    const child = spawn(process.execPath, ['--input-type=module', '--eval', source], {
        stdio: ['ignore', 'ignore', 'pipe'],
    })
    t.after(() => child.kill('SIGKILL'))
    let said = ''
    child.stderr.on('data', data => {
        said += data
    })
    await until(() => existsSync(join(app, OUTPUT)))
    const helpers = childrenOf(child.pid)
    assert.ok(helpers.length > 0)
    return { child, helpers, said: () => said }
}

test('the end of esbuild is said one time, and it ends only the watch', LIMIT, async t => {
    const { child, helpers, said } = await watchProcess(t)
    for (const pid of helpers) process.kill(pid, 'SIGKILL')
    await until(() => said().includes('esbuild stopped'))
    // Time for some more looks
    await delay(500)
    assert.equal(said().split('esbuild stopped').length, 2, said())
    assert.match(said(), /start `pnpm run dev` again/)
    assert.equal(child.exitCode, null)
})

test('no process stays when the one that watches is killed', LIMIT, async t => {
    const { child, helpers } = await watchProcess(t)
    child.kill('SIGKILL')
    await untilGone([child.pid, ...helpers])
})
