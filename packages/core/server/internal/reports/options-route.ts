import type { RouteContext } from 'ferrobase:server'
import { wrongPart } from '@tinycld/core/server/internal/reports/answers'
import {
    type ReadDefinition,
    readDefinition,
} from '@tinycld/core/server/internal/reports/definition'
import { NotBuilt } from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { Read } from '@tinycld/core/server/internal/reports/engine/read'
import { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import { BLANK } from '@tinycld/core/server/internal/reports/engine/run/labels'
import { serverRead } from '@tinycld/core/server/internal/reports/engine/server-read'
import { optionsBodySchema, readBody } from '@tinycld/core/server/internal/reports/request'
import { RUN_MS, withSignal } from '@tinycld/core/server/internal/reports/run-time'
import { resolveParams } from '@tinycld/core/shared/internal/reports/definition/params'
import { shownType } from '@tinycld/core/shared/internal/reports/definition/paths'
import type { OptionsPlan } from '@tinycld/core/shared/internal/reports/definition/plan'
import type {
    FieldType,
    ParamOption,
    ParamOptionsPage,
} from '@tinycld/core/shared/internal/reports/types'

/** The types whose label the client writes with the formats of the reader. */
const TYPED: ReadonlySet<string> = new Set<FieldType>([
    'number',
    'money',
    'percent',
    'date',
    'datetime',
])

interface OptionRow {
    readonly value: string
    readonly label: string
    readonly code: string | null
}

function optionOf({ value, label, code }: OptionRow, { label: path }: OptionsPlan): ParamOption {
    const type = path ? shownType(path) : ''
    if (label === '') return { value, label: BLANK }
    if (type === '' || !TYPED.has(type)) return { value, label }
    return { value, label, type, ...(code && { currency: code }) }
}

function planOf({ spec }: ReadDefinition, param: string, group: string | undefined): OptionsPlan {
    const plan = spec.plan.options.get(param)
    if (!plan) {
        const message = `the report has no choice param "${param}" whose options come from a source`
        throw wrongPart('param', message)
    }
    if (group !== undefined && !plan.group) {
        throw wrongPart('group', `the options of "${param}" have no groups`)
    }
    return plan
}

async function factsOf(
    { spec: { plan }, sources, reader }: ReadDefinition,
    body: ReturnType<typeof optionsBodySchema.parse>,
    reading: Read,
    signal: AbortSignal
) {
    const { tables } = sources
    for (const { key } of plan.usedSources) await tables.get(key)?.entry.admit?.(reader)
    const month = (await tables.get(plan.base.key)?.entry.fiscalStartMonth?.(reader)) ?? 1
    const fiscalStart = Number.isInteger(month) && month >= 1 && month <= 12 ? month : 1
    const period = { today: body.today, fiscalStart }
    return new RunFacts({
        plan,
        params: resolveParams(plan.spec.params ?? [], body.params ?? {}, period),
        fiscalStart,
        zone: body.zone ?? { name: 'UTC', changes: [] },
        tables,
        reader,
        reading,
        limits: { timeoutMs: RUN_MS, signal },
    })
}

/** `POST /api/<package>/reports/param-options`: the options of a choice param that the person who asks can see. */
export async function optionsRoute(request: Request, ctx: RouteContext): Promise<Response> {
    const body = await readBody(request, optionsBodySchema)
    const { param, group, values } = body
    const page = await withSignal(request, RUN_MS, async (signal): Promise<ParamOptionsPage> => {
        const definition = await readDefinition(request, ctx, body)
        const plan = planOf(definition, param, group)
        // The engine has no statement for a page, a search or the list of the groups yet
        if (!values) throw new NotBuilt('page of the options of a param')
        const rows = await ctx.db.read(async read => {
            const facts = await factsOf(definition, body, serverRead(read), signal)
            return facts.options<OptionRow>(plan, options => options.options(values))
        })
        return { options: rows.map(row => optionOf(row, plan)), groups: [] }
    })
    return Response.json(page)
}
