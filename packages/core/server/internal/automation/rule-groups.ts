// The order in which one event takes its rules, and where a next job goes on.

import type { Rule } from '@tinycld/core/server/internal/automation/runs'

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
    rules: Rule[]
}

/** The place after this rule, inside its group. */
export const placeInGroup = (place: Place, { id, position }: Rule): Place =>
    place.scope === 'org' ? place : { ...place, rule: { position: position ?? 0, id } }

const placeOf = ({ id, scope, owner, position }: Rule): Place =>
    scope === 'org' ? { scope, position: position ?? 0, id } : { scope, owner }

const compareTexts = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1)

const compareRules = (a: RulePlace, b: RulePlace) =>
    a.position - b.position || compareTexts(a.id, b.id)

/** The rules of the organization come first, so that their stop can hold back those of the users. */
function comparePlaces(a: Place, b: Place): number {
    if (a.scope === 'org') return b.scope === 'org' ? compareRules(a, b) : -1
    return b.scope === 'org' ? 1 : compareTexts(a.owner, b.owner)
}

export function groupsOf(rules: readonly Rule[]): RuleGroup[] {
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
export function groupsAfter(
    groups: readonly RuleGroup[],
    after: Place | undefined
): readonly RuleGroup[] {
    if (after === undefined) return groups
    const next = groups.filter(({ place }) => comparePlaces(place, after) > 0)
    if (after.scope === 'org' || after.rule === undefined) return next
    const last = after.rule
    const isLater = ({ id, position }: Rule) =>
        compareRules({ id, position: position ?? 0 }, last) > 0
    const rest = groups
        .filter(({ place }) => comparePlaces(place, after) === 0)
        .map(({ place, rules }) => ({ place, rules: rules.filter(isLater) }))
        .filter(({ rules }) => rules.length > 0)
    return [...rest, ...next]
}
