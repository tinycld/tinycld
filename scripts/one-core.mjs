// The web app must hold one copy of each module of core. With two, each copy has its own state: a user who signs in
// through one copy stays signed out in the other. It happens when an import reaches core through the link in
// node_modules and the bundler does not follow it to packages/core. The same holds for the packages of `STATEFUL`: with
// two copies, a hook does not find its provider, or a store has two values. Two copies of Yjs do not know the types of
// each other, and a document can then lose changes. The only sign is a line of Yjs in the console.
// This reads only the web build: `build-native` writes no maps, so nothing checks the native app.
// The page of the native editor (scripts/build-editor-page.mjs) is a program of its own with its own document, so its
// copy of Yjs is right. It is not counted: the maps have only the file that holds the page as one text.
import { globSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const HOME = 'packages/core/'
const LINKED = 'node_modules/@tinycld/core/'
const NAVIGATION = ['native', 'core', 'elements', 'native-stack', 'bottom-tabs']
const STATEFUL = [
    '@tanstack/react-query',
    'zustand',
    'yjs',
    'y-protocols',
    'lib0',
    ...NAVIGATION.map(name => `@react-navigation/${name}`),
]

/** The source files of each output file, from the maps that `ferrobase build --source-maps <dir>` writes. */
export function sourcesOf(mapsDir) {
    return globSync('**/*.js.map', { cwd: mapsDir }).map(file => {
        const { sources } = JSON.parse(readFileSync(join(mapsDir, file), 'utf8'))
        return { file: file.replace(/\.map$/, ''), sources }
    })
}

function coreModule(path) {
    const at = path.search(new RegExp(`(^|/)${HOME}`))
    return at === -1 ? null : path.slice(path.indexOf(HOME, at))
}

// The name has no directory of a build and no extension, so the ES module and the CommonJS file of one module are two
// copies of it
function packageModule(path) {
    for (const name of STATEFUL) {
        const [, ...inside] = path.split(`node_modules/${name}/`)
        if (inside.length === 0) continue
        const module = inside.at(-1).replace(/^(build\/\w+|esm|src|dist)\//, '')
        return `${name}: ${sameModule(name, module.replace(/\.\w+$/, ''))}`
    }
    return null
}

// Where a build of a package has another name or place for a module than its source
function sameModule(name, module) {
    // The builds of Yjs are one file each, and the source starts at `src/index.js`
    if (name === 'yjs' && module === 'index') return 'yjs'
    // lib0 puts all CommonJS files in one directory, and some have a hash in the name. No two modules of its source have
    // one file name.
    if (name === 'lib0') return basename(module).replace(/-[0-9a-f]{8}$/, '')
    return module
}

export function coreOutcome(outputs) {
    const homes = new Map()
    const problems = []
    let hasCore = false
    for (const { file, sources } of outputs) {
        for (const source of sources) {
            if (source.includes(LINKED)) problems.push(`${source} is in ${file}: not from ${HOME}`)
            // The query of a source tells two copies of one file apart, and they are still two copies
            const path = source.split('?', 1)[0]
            const ofCore = coreModule(path)
            if (ofCore !== null) hasCore = true
            const module = ofCore ?? packageModule(path)
            if (module !== null) homes.set(module, [...(homes.get(module) ?? []), file])
        }
    }
    // Also the sign of a check that reads the wrong files
    if (!hasCore) problems.push(`no module of ${HOME} is in the source maps`)
    for (const [module, files] of homes) {
        if (files.length === 1) continue
        problems.push(`${module} is ${files.length} times in: ${files.join(', ')}`)
    }
    if (problems.length === 0) return { status: 'ok' }
    return { status: 'failed', output: problems.sort().join('\n') }
}
