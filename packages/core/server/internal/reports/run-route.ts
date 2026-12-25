import type { RouteContext } from 'ferrobase:server'
import { readDefinition } from '@tinycld/core/server/internal/reports/definition'
import { drillTargetsOf } from '@tinycld/core/server/internal/reports/drill-targets'
import { runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { serverRead } from '@tinycld/core/server/internal/reports/engine/server-read'
import { readBody, runBodySchema } from '@tinycld/core/server/internal/reports/request'
import { RUN_MS, withSignal } from '@tinycld/core/server/internal/reports/run-time'
import type { RunResult } from '@tinycld/core/shared/internal/reports/types'

// A read rule can read the role of the reader, and the server does not name `users` for it. No route can see which rule does,
// so each live report names it.
const topicsOf = ({ topics, manual }: RunResult) =>
    manual ? topics : [...new Set([...topics, 'users'])].sort()

/** `POST /api/<package>/reports/run`: a page of the report for the person who asks. */
export async function runRoute(request: Request, ctx: RouteContext): Promise<Response> {
    const body = await readBody(request, runBodySchema)
    const timeMs = RUN_MS
    const result = await withSignal(request, timeMs, async signal => {
        const { spec, sources, reader, isLive } = await readDefinition(request, ctx, body)
        return ctx.db.read(read =>
            runReport({
                spec,
                params: body.params ?? {},
                options: body.options ?? {},
                reader,
                reading: serverRead(read),
                sources,
                live: isLive,
                drillTargets: drillTargetsOf(ctx),
                limits: { timeoutMs: timeMs },
                signal,
            })
        )
    })
    return Response.json({ ...result, topics: topicsOf(result) })
}
