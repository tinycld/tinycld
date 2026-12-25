// Makes corpus/refusals.json from the file that the Go recorder writes: each definition that the Go checks refused, with
// the paths and the codes. usage: node refusals.mjs <recorded file> <refusals.json>
import { readFileSync, writeFileSync } from 'node:fs'

const [recorded, target] = process.argv.slice(2)
const { sources, cases } = JSON.parse(readFileSync(recorded, 'utf8'))
// Six definitions are longer. `worst.test.ts` makes the same faults: a long name of a part, the size of a rollup and of an
// opening cell, and layouts that are too large through their sections, their earlier rows and their columns.
const MOST_CHARACTERS = 8000

const texts = []
const indexOf = source => {
    const text = JSON.stringify(source)
    if (!texts.includes(text)) texts.push(text)
    return texts.indexOf(text)
}

/** The sources that the definition can reach: the others say nothing about it. */
function reached(ids, text) {
    const all = new Map(ids.map(id => [sources[id].key, sources[id]]))
    const found = new Set([...all.keys()].filter(key => text.includes(`"${key}"`)))
    for (const key of found) {
        for (const { target } of all.get(key).links) if (all.has(target)) found.add(target)
    }
    return [...found].sort().map(key => indexOf(all.get(key)))
}

// The input of the TypeScript checks is a value, so a text that is not JSON has no counterpart
function isJson(text) {
    try {
        JSON.parse(text)
        return true
    } catch {
        return false
    }
}

/** The app of the run has no collection for a source that the package registered. Only the registration can see it. */
const isOfTheApp = ({ sources: ids = [], refusal, spec }) =>
    refusal.problems.source !== undefined &&
    ids.some(id => sources[id].key === JSON.parse(spec).source)

// The tests run in parallel, so the order of the record is not the same each time
const order = ({ tests, spec, shipped = '' }) => [...tests].sort().join() + spec + shipped
const kept = cases
    .filter(({ refusal, spec }) => refusal?.status && spec.length <= MOST_CHARACTERS && isJson(spec))
    .filter(one => !isOfTheApp(one))
    .sort((a, b) => (order(a) < order(b) ? -1 : 1))
const lines = kept.map(({ tests, spec, sources: ids = [], shipped, refusal }) => {
    const problems = Object.entries(refusal.problems).map(([path, { code }]) => [path, code])
    return JSON.stringify({
        tests: tests.sort(),
        sources: reached(ids, `${spec}${shipped ?? ''}`),
        shipped: shipped && JSON.parse(shipped),
        status: refusal.status,
        problems: Object.fromEntries(problems),
        spec: JSON.parse(spec),
    })
})
const list = rows => `[\n${rows.map(row => `        ${row}`).join(',\n')}\n    ]`
writeFileSync(target, `{\n    "sources": ${list(texts)},\n    "cases": ${list(lines)}\n}\n`)
