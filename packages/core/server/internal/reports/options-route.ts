import type { RouteContext } from 'ferrobase:server'
import { wrongPart } from '@tinycld/core/server/internal/reports/answers'
import {
    type ReadDefinition,
    readDefinition,
} from '@tinycld/core/server/internal/reports/definition'
import {
    labelledOptions,
    optionsPage,
} from '@tinycld/core/server/internal/reports/engine/run/options'
import { serverRead } from '@tinycld/core/server/internal/reports/engine/server-read'
import { optionsBodySchema, readBody } from '@tinycld/core/server/internal/reports/request'
import { factsOf } from '@tinycld/core/server/internal/reports/run-facts'
import { RUN_MS, withSignal } from '@tinycld/core/server/internal/reports/run-time'
import type { OptionsPlan } from '@tinycld/core/shared/internal/reports/definition/plan'
import type { ParamOptionsPage } from '@tinycld/core/shared/internal/reports/types'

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

/** `POST /api/<package>/reports/param-options`: the options of a choice param that the person who asks can see. */
export async function optionsRoute(request: Request, ctx: RouteContext): Promise<Response> {
    const body = await readBody(request, optionsBodySchema)
    const { param, group, values } = body
    const page = await withSignal(request, RUN_MS, async (signal): Promise<ParamOptionsPage> => {
        const definition = await readDefinition(request, ctx, body)
        const plan = planOf(definition, param, group)
        // One read, so the groups and the options are of the same rows
        return ctx.db.read(async read => {
            const limits = { timeoutMs: RUN_MS, signal }
            const facts = await factsOf(definition, body, serverRead(read), limits)
            if (!values) return optionsPage(facts, plan, body)
            return { options: await labelledOptions(facts, plan, values), groups: [] }
        })
    })
    return Response.json(page)
}
