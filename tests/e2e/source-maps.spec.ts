import { existsSync, readFileSync } from 'node:fs'
import { SourceMap } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { outDirsOf } from '../../scripts/out-dirs.mjs'
import { expect, test } from './harness/test'

const APP_DIR = resolve(import.meta.dirname, '../..')
const MAPS_DIR = resolve(APP_DIR, outDirsOf(APP_DIR).maps)

declare global {
    interface Window {
        __stack?: string
    }
}

const SOURCE = 'packages/core/client/internal/lib/server-handoff.ts'
const CALL = 'history.replaceState('

// A web report has the names of the build, and the error-report service needs the maps to show our files. The maps are
// good only when they are of the files that the server serves, so this uses a real error of the real build.
test('the source maps lead from a frame of an error to the file and the line', async ({ page }) => {
    // The app calls this function of the browser when it loads, from one line of one file
    await page.addInitScript(() => {
        history.replaceState = () => {
            const error = new Error('thrown by the test')
            window.__stack ??= error.stack
            throw error
        }
    })
    // full load: the first load, with the query that makes the app call `history.replaceState`
    await page.goto('/?from-server=https://cloud.example.com')
    await expect.poll(() => page.evaluate(() => window.__stack)).toBeDefined()
    const stack = await page.evaluate(() => window.__stack ?? '')

    // The first frame of a file of the app. The one before is the function above.
    const frame = /(\/assets\/[^:?)]+\.js):(\d+):(\d+)/.exec(stack)
    if (frame === null) throw new Error(`no frame of the app in: ${stack}`)
    const [, script = '', line, column] = frame
    const map = join(MAPS_DIR, 'assets', `${basename(script)}.map`)
    if (!existsSync(map)) throw new Error(`${map} is not there: build with \`pnpm run e2e\``)
    const origin = new SourceMap(JSON.parse(readFileSync(map, 'utf8'))).findOrigin(
        Number(line),
        Number(column)
    )
    if (!('fileName' in origin)) throw new Error(`the map has no place for ${frame[0]}`)

    expect(origin.fileName).toMatch(new RegExp(`(^|/)${RegExp.escape(SOURCE)}$`))
    const lines = readFileSync(SOURCE, 'utf8').split('\n')
    expect(lines[origin.lineNumber - 1]).toContain(CALL)
})
