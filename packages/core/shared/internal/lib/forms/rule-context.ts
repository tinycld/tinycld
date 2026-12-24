import type { EvalContext } from '@tinycld/core/shared/lib/forms/logic'

/**
 * The rule with the day and the user in the place of each `{ today: … }` and `{ me: … }`. An operation of JSON Logic gets
 * no context, and a value at module level would be there for the next user: the server keeps a runtime between calls.
 * Give it only a rule, and never the data: a value that a user typed can look like an operation.
 */
export function withContext(rule: unknown, ctx: EvalContext): unknown {
    if (Array.isArray(rule)) {
        const items = rule.map(item => withContext(item, ctx))
        return items.some((item, i) => item !== rule[i]) ? items : rule
    }
    if (typeof rule !== 'object' || rule === null) return rule
    const entries = Object.entries(rule)
    // As JSON Logic does: only an object with one key is an operation
    if (entries.length !== 1) return rule
    const [[op, args]] = entries
    if (op === 'today') return ctx.today
    if (op === 'me') return ctx.userId
    const filled = withContext(args, ctx)
    return filled === args ? rule : { [op]: filled }
}
