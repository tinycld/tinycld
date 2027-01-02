// A write of a rule action has no user, so the audit log learns from the automation engine which rule made it. The
// engine gives its function at the load of the server code, which is before each call.

/** The rule that made a write, and the user that the write acted as. */
export interface RuleWrite {
    rule: string
    owner: string
}

/** Gives the writes of rules among the changes of one collection, by the id of the record. */
type Find<C> = (
    collection: string,
    changes: readonly C[]
) => Promise<ReadonlyMap<string, RuleWrite>>

interface Change {
    readonly id: string
    readonly record: Readonly<Record<string, unknown>> | null
    readonly old: Readonly<Record<string, unknown>> | null
}

let find: Find<Change> | undefined

export function provideRuleWrites(given: Find<Change>): void {
    find = given
}

export const ruleWritesOf: Find<Change> = async (collection, changes) =>
    (await find?.(collection, changes)) ?? new Map()
