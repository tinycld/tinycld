import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import computed from '@tinycld/core/shared/internal/lib/forms/fixtures/computed-fixture.json'
import formulas from '@tinycld/core/shared/internal/lib/forms/fixtures/formula-cases.json'
import rules from '@tinycld/core/shared/internal/lib/forms/fixtures/rules-fixture.json'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The forms engine in the engine of the server, with the cases that its unit tests run in Node. Core has no server code
// that runs the engine yet, so the seed of core in the copy of the app is this probe.
const sharedFormulas = formulas.cases.filter(c => 'forms' in c)

// The log puts a message in quotes and cuts a long one, so each result goes as words in parts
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
        const start = Date.now()
        const result = run()
        const ms = Date.now() - start
        const word = encodeURIComponent(JSON.stringify({ ms, result }))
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
    const log = app.seed('forms')
    const words = new Map<string, string>()
    for (const [, name = '', part = ''] of log.matchAll(/message="(\w+)=([^"\s]+)"/g))
        words.set(name, (words.get(name) ?? '') + part)
    for (const [name, word] of words) {
        const { ms, result } = JSON.parse(decodeURIComponent(word))
        results.set(name, result)
        process.stdout.write(`forms engine in the server: ${name} took ${ms} ms\n`)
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

test('checks and reconciles a definition of the web form', () => {
    expect(resultOf('host')).toEqual({
        isSame: true,
        problems: {},
        refused: ['definition.pages', 'definition.fields'],
    })
})
