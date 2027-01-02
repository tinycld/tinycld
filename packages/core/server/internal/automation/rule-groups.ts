// The order in which one event takes its rules, and where a next job goes on.

import type { AggregateDb } from 'ferrobase:server'
import {
    isYounger,
    type RuleCounts,
    type RuleHead,
    rulesOfOrg,
    rulesOfPeople,
} from '@tinycld/core/server/internal/automation/rule-reads'

/** The place of a group in the order. The JSON of a job has it. */
export type Place =
    | { scope: 'org'; position: number; id: string }
    | {
          scope: 'personal'
          owner: string
          /** Only when the rules of the person are in two jobs: the last one of the first job. */
          rule?: RulePlace
      }

interface RulePlace {
    position: number
    id: string
}

/** One rule of the organization, or all the rules of one person. */
export interface RuleGroup {
    place: Place
    rules: RuleHead[]
}

/** The place after this rule, inside its group. */
export const placeInGroup = (place: Place, { id, position }: RuleHead): Place =>
    place.scope === 'org' ? place : { ...place, rule: { position: position ?? 0, id } }

const placeOf = ({ id, scope, owner, position }: RuleHead): Place =>
    scope === 'org' ? { scope, position: position ?? 0, id } : { scope, owner }

function compareTexts(a: string, b: string) {
    if (a === b) return 0
    return a < b ? -1 : 1
}

const compareRules = (a: RulePlace, b: RulePlace) =>
    a.position - b.position || compareTexts(a.id, b.id)

/** The rules of the organization come first, so that their stop can hold back those of the users. */
function comparePlaces(a: Place, b: Place): number {
    if (a.scope === 'org') return b.scope === 'org' ? compareRules(a, b) : -1
    return b.scope === 'org' ? 1 : compareTexts(a.owner, b.owner)
}

function groupsOf(rules: readonly RuleHead[]): RuleGroup[] {
    const groups: RuleGroup[] = []
    const inOrder = rules.toSorted(
        (a, b) =>
            comparePlaces(placeOf(a), placeOf(b)) ||
            (a.position ?? 0) - (b.position ?? 0) ||
            compareTexts(a.id, b.id)
    )
    for (const rule of inOrder) {
        const place = placeOf(rule)
        const last = groups.at(-1)
        if (last !== undefined && comparePlaces(last.place, place) === 0) last.rules.push(rule)
        else groups.push({ place, rules: [rule] })
    }
    return groups
}

/**
 * The groups that come after a place, all of them without one. It compares with the order and does not search for the
 * group of the place, whose rules can be gone now. A rule of the organization that gets another position between the two
 * jobs can move over the place. It then does not run for this event, or it runs two times. The same is true for a
 * personal rule when the place is inside the rules of its owner, or when it gets another owner, which only server code
 * can do. No other change moves a rule: the owner has no part in the place of a rule of the organization, and a save
 * refuses another scope.
 */
function groupsAfter(groups: readonly RuleGroup[], after: Place | undefined): readonly RuleGroup[] {
    if (after === undefined) return groups
    const next = groups.filter(({ place }) => comparePlaces(place, after) > 0)
    if (after.scope === 'org' || after.rule === undefined) return next
    const last = after.rule
    const isLater = ({ id, position }: RuleHead) =>
        compareRules({ id, position: position ?? 0 }, last) > 0
    const rest = groups
        .filter(({ place }) => comparePlaces(place, after) === 0)
        .map(({ place, rules }) => ({ place, rules: rules.filter(isLater) }))
        .filter(({ rules }) => rules.length > 0)
    return [...rest, ...next]
}

/** The groups that remain for an event of these owners after a place, in their order. */
export type GroupsReader = (
    event: { after?: Place },
    owners: ReadonlySet<string>
) => Promise<readonly RuleGroup[]>

/**
 * Gives the reader for one job. It reads each rule of the organization and of a person one time, because the events of
 * one job often have the same owners.
 */
export function groupsReader(
    db: AggregateDb,
    { triggerRef, sourceRule, at }: { triggerRef: string; sourceRule: string | null; at?: number },
    counts: RuleCounts
): GroupsReader {
    // A rule does not start itself, and one that started to work after the event is not for it. It is left out here, so
    // that no end of the tries gives it the error of the event
    const isForEvent = (rule: RuleHead) => rule.id !== sourceRule && !isYounger(rule, at)
    const ofPerson = new Map<string, RuleHead[]>()
    let ofOrg: RuleHead[] | undefined
    async function readOrg(after: Place | undefined) {
        // All of them come before the rules of a person
        if (counts.org === 0 || after?.scope === 'personal') return []
        ofOrg ??= (await rulesOfOrg(db, triggerRef)).filter(isForEvent)
        return ofOrg
    }
    async function readPeople(owners: ReadonlySet<string>) {
        const unknown = new Set([...owners].filter(owner => !ofPerson.has(owner)))
        if (counts.personal === 0 || unknown.size === 0) return
        const found = await rulesOfPeople(db, triggerRef, unknown, counts.personal)
        for (const owner of unknown) ofPerson.set(owner, [])
        for (const head of found.filter(isForEvent)) ofPerson.get(head.owner)?.push(head)
    }
    return async ({ after }, owners) => {
        const org = await readOrg(after)
        await readPeople(owners)
        const personal = [...owners].flatMap(owner => ofPerson.get(owner) ?? [])
        return groupsAfter(groupsOf([...org, ...personal]), after)
    }
}
