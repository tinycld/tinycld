import {
    type Facts,
    Needed,
    withFacts,
} from '@tinycld/core/server/internal/reports/engine/compile/facts'
import { OptionRows } from '@tinycld/core/server/internal/reports/engine/compile/options'
import type { Read, ReadOptions } from '@tinycld/core/server/internal/reports/engine/read'
import type { SourceTable } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { scopedTables } from '@tinycld/core/server/internal/reports/engine/sources/scope'
import type { Statement } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import type { ReportReader } from '@tinycld/core/server/internal/reports/source-types'
import { Checker } from '@tinycld/core/shared/internal/reports/definition/checker'
import type { RunParam } from '@tinycld/core/shared/internal/reports/definition/params'
import type { OptionsPlan, Plan } from '@tinycld/core/shared/internal/reports/definition/plan'
import { Refused } from '@tinycld/core/shared/internal/reports/definition/problems'
import type { SourceDefinition } from '@tinycld/core/shared/internal/reports/definition/sources'
import type { Zone } from '@tinycld/core/shared/internal/reports/zone'

export interface FactsInput {
    readonly plan: Plan
    readonly params: ReadonlyMap<string, RunParam>
    readonly zone: Zone
    readonly fiscalStart: number
    readonly tables: ReadonlyMap<string, SourceTable>
    readonly reader: ReportReader
    readonly reading: Read
    readonly limits: ReadOptions
}

/** The facts of one run. Each is read at most one time, so all parts of the answer agree. */
export class RunFacts implements Facts {
    readonly params: ReadonlyMap<string, RunParam>
    readonly zone: Zone
    readonly fiscalStart: number
    readonly plan: Plan
    readonly tables: ReadonlyMap<string, SourceTable>
    readonly #input: FactsInput
    readonly #currencies = new Map<string, string>()
    readonly #picked = new Map<string, readonly string[]>()
    /** The params whose groups are read now. */
    readonly #open = new Set<string>()

    constructor(input: FactsInput) {
        this.#input = input
        this.params = input.params
        this.zone = input.zone
        this.fiscalStart = input.fiscalStart
        this.plan = input.plan
        // Each statement gets its tables here, so none can read a source without the conditions of its `scope`
        this.tables = scopedTables(input.tables, input.plan.usedSources, input.reader.query)
    }

    all<R>(statement: Statement): Promise<R[]> {
        const { reading, limits } = this.#input
        return reading.all<R>(statement, limits)
    }

    stream<R>(statement: Statement, batch: number): AsyncIterable<R[]> {
        const { reading, limits } = this.#input
        return reading.stream<R>(statement, { ...limits, batch })
    }

    currencyOf({ key }: SourceDefinition): string {
        const known = this.#currencies.get(key)
        if (known !== undefined) return known
        const entry = this.tables.get(key)?.entry
        if (!entry?.currency) return ''
        throw new Needed(async () => {
            this.#currencies.set(key, (await entry.currency?.(this.#input.reader)) ?? '')
        })
    }

    /** The run can show the currency of a source also when it reads no record of it. */
    hasCurrencyOf({ key }: SourceDefinition): boolean {
        return this.#currencies.has(key)
    }

    pickedValues(id: string): readonly string[] {
        const known = this.#picked.get(id)
        if (known) return known
        const plan = this.plan.options.get(id)
        const param = this.params.get(id)
        if (!plan || !param || !('list' in param)) throw new Error(`${id} has no picked groups`)
        if (this.#open.has(id)) {
            throw new Refused(
                `${plan.at}.where`,
                `the options of "${id}" read a group picked from them`
            )
        }
        throw new Needed(async () => {
            this.#open.add(id)
            const rows = await this.options<{ value: string }>(plan, one =>
                one.valuesOf(param.groups)
            )
            this.#open.delete(id)
            this.#picked.set(id, [...new Set([...param.list, ...rows.map(row => row.value)])])
        })
    }

    /** Runs a statement over the options of a param. */
    async options<R>(plan: OptionsPlan, compile: (rows: OptionRows) => Statement): Promise<R[]> {
        const statement = await withFacts(() =>
            compile(new OptionRows(plan, new Checker(this.plan), this.tables, this))
        )
        return this.all<R>(statement)
    }
}
