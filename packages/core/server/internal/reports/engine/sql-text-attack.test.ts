// A text of a person never becomes a part of a statement, on a real server. A table name that the scan of the server does not
// see gives its rows with no read rule, so the server is no second guard here.
import { settleJobs } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { post, type RouteWorld, run, startRouteWorld } from '../testing/route-world'
import { type Ask, ATTACKS, isRefusedIn, PLACES } from '../testing/text-attack'

const HARMLESS = 'harmless'
/** What the member cannot see, and the text of a schema. */
const HIDDEN = /Secret|4000000000|Epsilon|Gamma|Zeta|CREATE (TABLE|INDEX)/
const REFUSED = [400, 422]

let world: RouteWorld
let page: { k: string; v: unknown[] }

beforeAll(async () => {
    world = await startRouteWorld()
    const cursorPlace = PLACES.find(({ name }) => name === 'a cursor')
    const { spec } = cursorPlace?.ask('', String).body ?? {}
    const first = await run(world.member, { spec, options: { limit: 1 } })
    const next = first.body.page?.next ?? ''
    page = JSON.parse(Buffer.from(next, 'base64url').toString())
    // The run started the one-time check of the saved reports. `validate` leaves out a report that it has at that moment
    await settleJobs(world.server)
})

afterAll(async () => {
    await world?.stop()
})

const cursor = (text: string) => {
    const v = page.v.map(value => (typeof value === 'string' ? text : value))
    return Buffer.from(JSON.stringify({ ...page, v })).toString('base64url')
}

const ask = ({ route, body }: Ask) => post(world.member, `widgets/reports/${route}`, body)

/** The text of an answer with the harmless text in the place of the attack. An id of a row has a JSON text in a JSON text. */
function withHarmless(answer: string, attack: string) {
    const once = JSON.stringify(attack).slice(1, -1)
    const twice = JSON.stringify(once).slice(1, -1)
    return answer.replaceAll(twice, HARMLESS).replaceAll(once, HARMLESS)
}

describe('a text that would read a hidden row', () => {
    test.each(PLACES)('as $name', async place => {
        const harmless = place.isRefused ? undefined : await ask(place.ask(HARMLESS, cursor))
        if (harmless) expect(harmless.status, harmless.text).toBe(200)
        const answers = await Promise.all(
            ATTACKS.map(async ([name, text]) => ({
                name,
                text,
                answer: await ask(place.ask(text, cursor)),
            }))
        )
        for (const { name, text, answer } of answers) {
            expect(answer.text, name).not.toMatch(HIDDEN)
            if (!harmless || isRefusedIn(place, text))
                expect(REFUSED, `${name}: ${answer.text}`).toContain(answer.status)
            else expect(withHarmless(answer.text, text), name).toBe(harmless.text)
        }
    })
})

test('the check of the saved reports refuses the same definitions, and tells no hidden row', async () => {
    const { owner, addReport } = world
    const texts = ATTACKS.filter(([name]) => name.endsWith('SELECT')).map(([, text]) => text)
    // Each place has one of the white spaces in turn: a report for each of them takes 6 s to write
    const saved = await Promise.all(
        PLACES.filter(({ isInSpec }) => isInSpec).map(async (place, i) => {
            const text = texts[i % texts.length] ?? ''
            const id = await addReport(owner, place.ask(text, cursor).body.spec)
            return { id, isRefused: isRefusedIn(place, text) }
        })
    )
    const wanted = saved.filter(({ isRefused }) => isRefused).map(({ id }) => id)
    const broken: string[] = []
    let after: string | undefined
    do {
        const answer = await post(owner, 'core/reports/validate', { after })
        expect(answer.status, answer.text).toBe(200)
        expect(answer.text).not.toMatch(HIDDEN)
        const { broken: found, next } = answer.body as { broken: { id: string }[]; next?: string }
        broken.push(...found.map(({ id }) => id))
        after = next
    } while (after)
    expect(broken.sort()).toEqual(wanted.sort())
    for (const [name, text] of ATTACKS) {
        const answer = await post(owner, 'core/reports/validate', { after: text })
        expect(answer.status, name).toBe(200)
        expect(answer.text, name).not.toMatch(HIDDEN)
    }
})
