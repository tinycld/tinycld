// For the tests of the lint rules: the lines that the rules of `biome-plugins/` refuse, with the configuration of the
// app. So a test proves the pattern and also the files that `biome.json` gives to the plugin.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BIOME = join(APP_DIR, 'node_modules', '.bin', 'biome')

/**
 * `files` maps a path in the app to its lines. The answer maps each path to the lines that a plugin refuses, each with
 * the message of the rule.
 */
export function refusedLines(files) {
    const output = lintOutput(files)
    return Object.fromEntries(
        Object.entries(files).map(([path, lines]) => [path, linesOf(output, path, lines)])
    )
}

/** The paths, of `paths`, whose file name the rule of Biome refuses. */
export function refusedNames(paths) {
    const output = lintOutput(Object.fromEntries(paths.map(path => [path, ['export {}']])))
    const found = output.matchAll(/title=lint\/style\/useFilenamingConvention,file=([^,]+),/g)
    return [...found].map(([, file]) => file.replace(/^\.\//, ''))
}

/** The report of Biome on a copy of the configuration with only `files`. */
function lintOutput(files) {
    const dir = mkdtempSync(join(tmpdir(), 'lint-rules-'))
    try {
        cpSync(join(APP_DIR, 'biome.json'), join(dir, 'biome.json'))
        cpSync(join(APP_DIR, 'biome-plugins'), join(dir, 'biome-plugins'), { recursive: true })
        for (const [path, lines] of Object.entries(files)) {
            mkdirSync(dirname(join(dir, path)), { recursive: true })
            writeFileSync(join(dir, path), `${lines.join('\n')}\n`)
        }
        return biomeOutput(dir)
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
}

function biomeOutput(dir) {
    const args = ['lint', '--vcs-enabled=false', '--max-diagnostics=none', '--reporter=github', '.']
    try {
        return execFileSync(BIOME, args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' })
    } catch (error) {
        return error.stdout
    }
}

function linesOf(output, path, lines) {
    const found = [...output.matchAll(/^::error title=plugin,file=([^,]+),line=(\d+),.*?::(.*)$/gm)]
    return found
        .filter(([, file]) => file.replace(/^\.\//, '') === path)
        .map(([, , line, message]) => ({ line: lines[Number(line) - 1], message }))
}
