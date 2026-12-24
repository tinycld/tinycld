import type { SeedContext } from '@ferrobase/client/seed'

/**
 * Puts a rule of the seed. An admin who changes a rule of the organization becomes its owner, and no write of a seed
 * gives a rule another owner. So a rule that another person owns now goes away first, with its runs and secrets. The
 * seed puts its own ones again after the rule.
 *
 * Only for an id of `ctx.id`, or for a fixed id in an environment that has only test data: the delete comes before
 * `ctx.put` can refuse the row of a person. The two are not one transaction. When the put fails, the next run of the
 * seed makes the rule again.
 */
export async function putRule(
    ctx: SeedContext,
    rule: { id: string; owner: string } & Record<string, unknown>
): Promise<void> {
    const old = await ctx.db.get('core/rules', rule.id)
    if (old !== null && old.owner !== rule.owner) await ctx.db.delete('core/rules', rule.id)
    await ctx.put('core/rules', rule)
}
