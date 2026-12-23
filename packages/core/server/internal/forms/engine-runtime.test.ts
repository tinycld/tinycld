import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import computed from '@tinycld/core/shared/internal/lib/forms/fixtures/computed-fixture.json'
import formulas from '@tinycld/core/shared/internal/lib/forms/fixtures/formula-cases.json'
import rules from '@tinycld/core/shared/internal/lib/forms/fixtures/rules-fixture.json'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The forms engine in the engine of the server, with the cases that its unit tests run in Node. Core has no server code
// that runs the engine yet, so the seed of core in the copy of the app is this probe.
const sharedFormulas = formulas.cases.filter(c => 'forms' in c)

// The log puts a message in quotes and cuts a long one, so each result goes as words in parts. The clock of the server
// code does not move while it computes, so a time is that between the log line before a run and the one after it
const PROBE = `
import { defineSeed } from '@ferrobase/client/seed'
import { definitionProblems } from '@tinycld/core/shared/internal/lib/forms/check-definition'
import { applyComputed } from '@tinycld/core/shared/internal/lib/forms/compute'
import { CORE_FORM_HOSTS } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { computeExprSchema, evalCompute } from '@tinycld/core/shared/internal/lib/forms/expression'
import { reconcileDefinition } from '@tinycld/core/shared/internal/lib/forms/reconcile'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { defaultDefinitionFor, hostDefSchema } from '@tinycld/core/shared/lib/forms/host'
import { applyDefaults, evaluate } from '@tinycld/core/shared/lib/forms/logic'

const rules = ${JSON.stringify(rules)}
const computed = ${JSON.stringify(computed)}
const formulas = ${JSON.stringify(sharedFormulas)}

export default defineSeed(async ctx => {
    const report = (name, run) => {
        ctx.log.warn('forms.probe', name + '=')
        const word = encodeURIComponent(JSON.stringify(run()))
        for (let at = 0; at < word.length; at += 1000)
            ctx.log.warn('forms.probe', [name, word.slice(at, at + 1000)].join('='))
    }
    report('rules', () => {
        const definition = definitionSchema.parse(rules.definition)
        return {
            states: rules.cases.map(c => evaluate(definition, c.values, rules.context)),
            defaults: applyDefaults(definition, rules.context),
        }
    })
    report('computed', () => {
        const definition = definitionSchema.parse(computed.definition)
        return computed.cases.map(c => applyComputed(definition, undefined, c.values))
    })
    report('formulas', () =>
        formulas.map(c => {
            const scope = { ...c.values, ...(c.rows ? { rows: c.rows } : {}) }
            return evalCompute(computeExprSchema.parse(c.forms), scope)
        })
    )
    report('host', () => {
        const host = hostDefSchema.parse(CORE_FORM_HOSTS[0])
        const definition = defaultDefinitionFor(host)
        return {
            isSame: reconcileDefinition(definition, host) === definition,
            problems: definitionProblems(definition, host).problems,
            refused: Object.keys(definitionProblems({ version: 1 }, host).problems),
        }
    })
    const host = hostDefSchema.parse(CORE_FORM_HOSTS[0])
    const columns = Array.from({ length: 20 }, (_, i) => ({ key: 'c' + i, kind: 'number', label: 'C' }))
    const large = {
        version: 1,
        pages: [{ key: 'main', title: 'Main' }],
        fields: Array.from({ length: 200 }, (_, i) => ({
            key: 'f' + i,
            page: 'main',
            label: 'F',
            ...(i < 10 ? { kind: 'table', columns } : { kind: 'text' }),
        })),
    }
    report('large', () => definitionProblems(large, host).problems)
})
`

let app: ScratchApp
const results = new Map<string, unknown>()

function resultOf<Result>(name: string) {
    if (!results.has(name)) throw new Error(`the probe gave no result for ${name}`)
    return results.get(name) as Result
}

beforeAll(() => {
    app = makeScratchApp({})
    writeFileSync(join(app.dir, 'packages/core/seed.ts'), PROBE)
    const log = stripVTControlCharacters(app.seed('forms'))
    const runs = new Map<string, { times: number[]; word: string }>()
    for (const [, at = '', name = '', part = ''] of log.matchAll(
        /(\S+Z) .*message="(\w+)=([^"\s]*)"/g
    )) {
        const run = runs.get(name) ?? { times: [], word: '' }
        runs.set(name, { times: [...run.times, Date.parse(at)], word: run.word + part })
    }
    for (const [name, { times, word }] of runs) {
        const [start = 0, end = 0] = times
        results.set(name, JSON.parse(decodeURIComponent(word)))
        process.stdout.write(`forms engine in the server: ${name} took ${end - start} ms\n`)
    }
})
afterAll(() => app?.remove())

/** The parts of `state` that the case of the fixture names. */
function pick(state: Record<string, Record<string, unknown>>, expected: Record<string, unknown>) {
    return Object.fromEntries(
        Object.entries(expected).map(([part, value]) => {
            if (part !== 'fields' && part !== 'pages') return [part, state[part]]
            const keys = Object.keys(value as Record<string, unknown>)
            return [part, Object.fromEntries(keys.map(key => [key, state[part]?.[key]]))]
        })
    )
}

test('evaluates each rule case', () => {
    const { states, defaults } = resultOf<{
        states: Parameters<typeof pick>[0][]
        defaults: unknown
    }>('rules')
    expect(states).toHaveLength(rules.cases.length)
    for (const [index, c] of rules.cases.entries()) {
        expect(pick(states[index] ?? {}, c.expect), c.name).toEqual(c.expect)
    }
    expect(defaults).toEqual(rules.defaults)
})

test('computes each computed case', () => {
    const outputs = resultOf<Record<string, unknown>[]>('computed')
    expect(outputs).toHaveLength(computed.cases.length)
    for (const [index, c] of computed.cases.entries()) {
        const out = outputs[index] ?? {}
        const picked = Object.fromEntries(Object.keys(c.expect.values).map(k => [k, out[k]]))
        expect(picked, c.name).toEqual(c.expect.values)
        for (const key of c.expect.absent) expect(out, c.name).not.toHaveProperty(key)
    }
})

test('evaluates each shared formula', () => {
    expect(sharedFormulas.length).toBeGreaterThan(0)
    expect(resultOf('formulas')).toEqual(sharedFormulas.map(c => c.expect))
})

test('checks a large form', () => {
    expect(resultOf('large')).toEqual({})
})

test('checks and reconciles a definition of the web form', () => {
    expect(resultOf('host')).toEqual({
        isSame: true,
        problems: {},
        refused: ['definition.pages', 'definition.fields'],
    })
})
