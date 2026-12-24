// How a job reads the rules of many people: first the ids with the small fields, then ONE full rule at a time.
//
// A person writes the texts and the actions of a rule, so its size is the choice of this person. A read that fills the
// memory ends the full job, and no `catch` sees it: then the rules of all other people do not run. So no job may use
// `db.find('core/rules', ...)`, which gives full rows.

import type { AggregateDb, Where } from 'ferrobase:server'
import type { Rule } from '@tinycld/core/server/internal/automation/runs'
import { idPartsOf } from '@tinycld/core/server/internal/offboard/ids'

/** The part of a rule that no person can make large. `size` says how large the rest is: see `mayRead`. */
export type RuleHead = Pick<Rule, 'id' | 'scope' | 'owner' | 'position' | 'size'>

/** `RULES_OF_PERSON` for each of them is 1,000 rules, which fit in one part. */
const OWNERS_AT_ONCE = 10
const IDS_AT_ONCE = 1_000

const isOnFor = (triggerRef: string) =>
    ({ trigger_ref: { _eq: triggerRef }, enabled: { _eq: true } }) as const

const scopeOf = (value: unknown): Rule['scope'] => (value === 'org' ? 'org' : 'personal')
/** Null stays null: a rule whose size is not known is not a small one. */
const sizeOf = (value: unknown) => (typeof value === 'number' ? value : null)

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
        ],
    })
    return groups.map(({ group: [id], values: { scope, owner, position, size } }) => ({
        id: String(id),
        scope: scopeOf(scope),
        owner: String(owner),
        position: Number(position ?? 0),
        size: sizeOf(size),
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

/** Not as a function, which cannot be a part of another filter. */
type Filter = Exclude<Where<'core/rules'>, (...given: never) => unknown>

/** The rules that match, in parts of at most 1,000. `where` has no `id`. */
async function* headPartsOf(db: AggregateDb, where: Filter) {
    for await (const ids of idPartsOf(db, 'core/rules', where)) {
        const [first = '', last = ''] = [ids[0], ids.at(-1)]
        yield await headsOf(db, { _and: [where, { id: { _gte: first, _lte: last } }] })
    }
}

/** The rules of the organization that are on for the trigger. */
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

const compareDue = (a: DueRule, b: DueRule) => a.at - b.at || (a.id < b.id ? -1 : 1)

/** The first `limit` rules that are due after `after`, in the order of their time and then of their id. */
export async function dueRules(
    db: AggregateDb,
    after: Pick<DueRule, 'id' | 'at'> | undefined,
    limit: number
): Promise<DueRule[]> {
    const isLater = after && {
        _or: [
            { next_run_at: { _gt: after.at } },
            { _and: [{ next_run_at: { _eq: after.at } }, { id: { _gt: after.id } }] },
        ],
    }
    const where: Where<'core/rules'> = {
        _and: [
            { enabled: { _eq: true } },
            { next_run_at: { _lte: Date.now() } },
            ...(isLater ? [isLater] : []),
        ],
    }
    let first: DueRule[] = []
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
        const found = groups.map(({ group: [id], values }) => ({
            id: String(id),
            scope: scopeOf(values.scope),
            owner: String(values.owner),
            at: Number(values.at),
            size: sizeOf(values.size),
        }))
        // Only what this job can take, so that very many rules do not fill its memory
        first = [...first, ...found].sort(compareDue).slice(0, limit)
    }
    return first
}
