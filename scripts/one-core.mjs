// The web app must hold one copy of each module of core. With two, each copy has its own state: a user who signs in
// through one copy stays signed out in the other. It happens when an import reaches core through the link in
// node_modules and the bundler does not follow it to packages/core.
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const HOME = 'packages/core/'
const LINKED = 'node_modules/@tinycld/core/'

/** The source files of each output file, from the maps that `ferrobase build --source-maps <dir>` writes. */
export function sourcesOf(mapsDir) {
    return globSync('**/*.js.map', { cwd: mapsDir }).map(file => {
        const { sources } = JSON.parse(readFileSync(join(mapsDir, file), 'utf8'))
        return { file: file.replace(/\.map$/, ''), sources }
    })
}

export function coreOutcome(outputs) {
    const homes = new Map()
    const problems = []
    for (const { file, sources } of outputs) {
        for (const source of sources) {
            if (source.includes(LINKED)) problems.push(`${source} is in ${file}: not from ${HOME}`)
            // The query of a source tells two copies of one file apart, and they are still two copies
            const path = source.split('?', 1)[0]
            const at = path.search(new RegExp(`(^|/)${HOME}`))
            if (at === -1) continue
            const module = path.slice(path.indexOf(HOME, at))
            homes.set(module, [...(homes.get(module) ?? []), file])
        }
    }
    // Also the sign of a check that reads the wrong files
    if (homes.size === 0) problems.push(`no module of ${HOME} is in the source maps`)
    for (const [module, files] of homes) {
        if (files.length === 1) continue
        problems.push(`${module} is ${files.length} times in: ${files.join(', ')}`)
    }
    if (problems.length === 0) return { status: 'ok' }
    return { status: 'failed', output: problems.sort().join('\n') }
}
