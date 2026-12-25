import type { Problems } from './problems'
import { type ReportSpec, type SpecNode, specNodeSchema } from './schema'
import { formulasOf, walk } from './walk'

/**
 * The `value` of a lookup is a formula, but `value` holds anything on another node, so the schema cannot read it. The
 * decoded formula takes its place, and `lookups` gives it with its type.
 */
export function readLookups(spec: ReportSpec, problems: Problems): Map<SpecNode, SpecNode> {
    const lookups = new Map<SpecNode, SpecNode>()
    const read = (node: SpecNode, at: string) => {
        if (node.op !== 'lookup') return
        if (node.value === undefined || node.value === null) {
            problems.bad(`${at}.value`, 'a lookup names the value it reads')
            return
        }
        const parsed = specNodeSchema.safeParse(node.value)
        if (!parsed.success) {
            problems.bad(`${at}.value`, "a lookup's value is a formula")
            return
        }
        node.value = parsed.data
        lookups.set(node, parsed.data)
    }
    // `walk` visits a node before it looks for its decoded value, so it goes on into the value that `read` adds
    for (const { node, at } of formulasOf(spec)) walk(node, at, lookups, read)
    return lookups
}
