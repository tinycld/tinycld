/** The part of `read` (of `ctx.db.read`) that the check uses. */
export interface PlanReader<Fragment> {
    sql(text: TemplateStringsArray, ...values: Fragment[]): Fragment
    explain(statement: Fragment): Promise<readonly { readonly detail: string }[]>
}

/**
 * For a test of a package: the line of the query plan that shows that the read rule of `table` stops the indexes, or
 * null. An `exists` with two fields of the row stays a subquery for each row, and no filter of a report then gets to an
 * index. Call it as a user for whom the rule reads the grants: for a role that always passes, the rule has no `exists`.
 */
export async function slowRuleOf<Fragment>(read: PlanReader<Fragment>, table: Fragment) {
    const plan = await read.explain(read.sql`SELECT count(*) FROM ${table}`)
    return plan.find(step => step.detail.includes('CORRELATED'))?.detail ?? null
}
