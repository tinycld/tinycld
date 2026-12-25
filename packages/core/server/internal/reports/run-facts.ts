import type { ReadDefinition } from '@tinycld/core/server/internal/reports/definition'
import type { Read, ReadOptions } from '@tinycld/core/server/internal/reports/engine/read'
import { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import { resolveParams } from '@tinycld/core/shared/internal/reports/definition/params'
import type { Zone } from '@tinycld/core/shared/internal/reports/zone'

interface FactsAsk {
    readonly today: string
    readonly params?: Readonly<Record<string, unknown>>
    readonly zone?: Zone
}

/** What a read of the options of a param needs, for a reader whom each source of the report admits. */
export async function factsOf(
    { spec: { plan }, sources, reader }: ReadDefinition,
    { today, params = {}, zone = { name: 'UTC', changes: [] } }: FactsAsk,
    reading: Read,
    limits: ReadOptions
): Promise<RunFacts> {
    const { tables } = sources
    for (const { key } of plan.usedSources) await tables.get(key)?.entry.admit?.(reader)
    const month = (await tables.get(plan.base.key)?.entry.fiscalStartMonth?.(reader)) ?? 1
    const fiscalStart = Number.isInteger(month) && month >= 1 && month <= 12 ? month : 1
    return new RunFacts({
        plan,
        params: resolveParams(plan.spec.params ?? [], params, { today, fiscalStart }),
        fiscalStart,
        zone,
        tables,
        reader,
        reading,
        limits,
    })
}
