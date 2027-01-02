// How a job reads the rules of many people: first the ids with the small fields, then ONE full rule at a time.
//
// A person writes the texts and the actions of a rule, so its size is the choice of this person. A read that fills the
// memory ends the full job, and then the rules of all other people do not run. No `catch` sees the end of the memory. So
// no job may use `db.find('core/rules', ...)` with no `fields`, which gives full rows.

import type { AggregateDb, Where } from 'ferrobase:server'
import type { Rule } from '@tinycld/core/server/internal/automation/runs'
import { idPartsOf } from '@tinycld/core/server/internal/ids'

/** The part of a rule that no person can make large. `size` says how large the rest is: see `mayRead`. */
export type RuleHead = Pick<Rule, 'id' | 'scope' | 'owner' | 'position' | 'size' | 'enabled_at'>

/**
 * Whether the rule started to work after the event, which is then not for it. `at` is not there in a job from before it
 * was, and a rule with no time works for all events.
 */
export const isYounger = ({ enabled_at }: Pick<Rule, 'enabled_at'>, at: number | undefined) =>
    at !== undefined && (enabled_at ?? 0) > at

/** `RULES_OF_PERSON` for each of them is 1,000 rules, which fit in one part. */
const OWNERS_AT_ONCE = 10
const IDS_AT_ONCE = 1_000

const isOnFor = (triggerRef: string) =>
    ({ trigger_ref: { _eq: triggerRef }, enabled: { _eq: true } }) as const

const scopeOf = (value: unknown): Rule['scope'] => (value === 'org' ? 'org' : 'personal')
/** Null stays null: a rule whose size is not known is not a small one. */
const numberOrNull = (value: unknown) => (typeof value === 'number' ? value : null)

/** `where` finds at most 1,000 rules. */
async function headsOf(db: AggregateDb, where: Where<'core/rules'>): Promise<RuleHead[]> {
    const groups = await db.aggregate('core/rules', {
        where,
        groupBy: ['id'],
        measures: [
            { fn: 'min', field: 'scope', as: 'scope' },
            { fn: 'min', field: 'owner', as: 'owner' },
            { fn: 'min', field: 'position', as: 'position' },
            { fn: 'min', field: 'size', as: 'size' },
            { fn: 'min', field: 'enabled_at', as: 'enabled_at' },
        ],
    })
    return groups.map(({ group: [id], values }) => ({
        id: String(id),
        scope: scopeOf(values.scope),
        owner: String(values.owner),
        position: Number(values.position ?? 0),
        size: numberOrNull(values.size),
        enabled_at: numberOrNull(values.enabled_at),
    }))
}

export const headOf = async (db: AggregateDb, id: string): Promise<RuleHead | null> =>
    (await headsOf(db, { id: { _eq: id } }))[0] ?? null

/** As `headOf`, and null when the rule is off. */
export const headOfRuleOn = async (db: AggregateDb, id: string): Promise<RuleHead | null> =>
    (await headsOf(db, { id: { _eq: id }, enabled: { _eq: true } }))[0] ?? null

/** The full name, which can be long: so not for many rules in one job. */
export async function nameOfRule(db: AggregateDb, id: string): Promise<string> {
    const [rule] = await db.aggregate('core/rules', {
        where: { id: { _eq: id } },
        measures: [{ fn: 'min', field: 'name', as: 'name' }],
    })
    return String(rule?.values.name ?? '')
}

export type RuleCounts = Readonly<Record<Rule['scope'], number>>

/** How many rules are on for the trigger, without the rule `except`. The index has all the fields that it needs. */
export async function countRules(
    db: AggregateDb,
    triggerRef: string,
    except: string | null = null
): Promise<RuleCounts> {
    const groups = await db.aggregate('core/rules', {
        where: { ...isOnFor(triggerRef), ...(except !== null && { id: { _neq: except } }) },
        groupBy: ['scope'],
        measures: [{ fn: 'count', as: 'count' }],
    })
    const countOf = (scope: string) =>
        Number(groups.find(({ group }) => group[0] === scope)?.values.count ?? 0)
    return { org: countOf('org'), personal: countOf('personal') }
}

type RulesOn = ReturnType<typeof isOnFor> & {
    scope: { _eq: Rule['scope'] }
    owner?: { _in: string[] }
}

/** The rules that match, in parts of at most 1,000. */
async function* headPartsOf(db: AggregateDb, where: RulesOn) {
    for await (const ids of idPartsOf(db, 'core/rules', where)) {
        const [first = '', last = ''] = [ids[0], ids.at(-1)]
        yield await headsOf(db, { ...where, id: { _gte: first, _lte: last } })
    }
}

/**
 * The rules of the organization that are on for the trigger. The job has all of them in memory at one time, because they
 * run in the order of their positions. Measured at `6fcd7676`: 10,000 fit in a job, and 20,000 do not. Of the personal
 * rules of the people of one event, 20,000 fit and 50,000 do not. Above that, the event starts no rule: see "Open items" in `CONVERSION.md`.
 */
export async function rulesOfOrg(db: AggregateDb, triggerRef: string): Promise<RuleHead[]> {
    const heads: RuleHead[] = []
    const where = { ...isOnFor(triggerRef), scope: { _eq: 'org' } } as const
    for await (const part of headPartsOf(db, where)) heads.push(...part)
    return heads
}

/**
 * The personal rules of these people that are on for the trigger. `count` is about how many such rules all people have.
 * An event can be for each person of a large organization where few have a rule, so it takes the way with fewer reads.
 */
export async function rulesOfPeople(
    db: AggregateDb,
    triggerRef: string,
    people: ReadonlySet<string>,
    count: number
): Promise<RuleHead[]> {
    const heads: RuleHead[] = []
    const ofAll = { ...isOnFor(triggerRef), scope: { _eq: 'personal' } } as const
    if (people.size / OWNERS_AT_ONCE > 1 + count / IDS_AT_ONCE) {
        for await (const part of headPartsOf(db, ofAll)) {
            heads.push(...part.filter(({ owner }) => people.has(owner)))
        }
        return heads
    }
    const owners = [...people]
    for (let start = 0; start < owners.length; start += OWNERS_AT_ONCE) {
        const some = owners.slice(start, start + OWNERS_AT_ONCE)
        const where = { ...ofAll, owner: { _in: some } }
        if (count <= IDS_AT_ONCE) heads.push(...(await headsOf(db, where)))
        // A save keeps `RULES_OF_PERSON`, but a write past the server does not, and must not stop the event for the others
        else for await (const part of headPartsOf(db, where)) heads.push(...part)
    }
    return heads
}

export interface DueRule extends Pick<Rule, 'id' | 'scope' | 'owner' | 'size'> {
    at: number
}

/**
 * The rules that are due and have an id after `after`, in the order of their ids, in parts of at most 1,000. The order is
 * not that of their times: the first ones of a time are known only after a read of all of them.
 *
 * A client chooses the ids, so a person can put rules first. `RULES_OF_PERSON` is for the trigger of the schedules too:
 * so these are at most 100 personal rules of each person. An admin can put more rules of the organization first.
 */
export async function* dueRules(
    db: AggregateDb,
    after: string | undefined
): AsyncGenerator<DueRule[], void, void> {
    const where: Where<'core/rules'> = {
        enabled: { _eq: true },
        next_run_at: { _lte: Date.now() },
        ...(after !== undefined && { id: { _gt: after } }),
    }
    for await (const ids of idPartsOf(db, 'core/rules', where)) {
        const [from = '', to = ''] = [ids[0], ids.at(-1)]
        const groups = await db.aggregate('core/rules', {
            where: { _and: [where, { id: { _gte: from, _lte: to } }] },
            groupBy: ['id'],
            measures: [
                { fn: 'min', field: 'scope', as: 'scope' },
                { fn: 'min', field: 'owner', as: 'owner' },
                { fn: 'min', field: 'next_run_at', as: 'at' },
                { fn: 'min', field: 'size', as: 'size' },
            ],
        })
        yield groups.map(({ group: [id], values }) => ({
            id: String(id),
            scope: scopeOf(values.scope),
            owner: String(values.owner),
            at: Number(values.at),
            size: numberOrNull(values.size),
        }))
    }
}
