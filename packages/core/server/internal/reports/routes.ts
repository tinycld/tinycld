// What the addresses `/api/<package>/reports/…` do. The engine is large, so only a call loads it.
import { log, type RouteContext } from 'ferrobase:server'
import { provideReportHandler, type ReportRoute } from '@tinycld/core/server/internal/reports/bind'
import { startReportsCurrent } from '@tinycld/core/server/internal/reports/current'

type Run = (request: Request, ctx: RouteContext) => Promise<Response>

async function answered(name: ReportRoute, load: () => Promise<Run>, ...call: Parameters<Run>) {
    try {
        const run = await load()
        return await run(...call)
    } catch (error) {
        const { answerOf, refusalOf } = await import(
            '@tinycld/core/server/internal/reports/answers'
        )
        const [{ signal }] = call
        const { refusal, isFault } = refusalOf(error, signal.aborted)
        if (isFault) {
            const { cause } = error instanceof Error ? error : {}
            log.error(`reports.${name}`, String(error), { cause: cause && String(cause) })
        }
        return answerOf(refusal)
    }
}

provideReportHandler('run', async (request, ctx) => {
    const load = async () =>
        (await import('@tinycld/core/server/internal/reports/run-route')).runRoute
    // At the same time, so the report does not wait for it
    const [answer] = await Promise.all([answered('run', load, request, ctx), startReportsCurrent()])
    return answer
})

provideReportHandler('param-options', (request, ctx) => {
    const load = async () =>
        (await import('@tinycld/core/server/internal/reports/options-route')).optionsRoute
    return answered('param-options', load, request, ctx)
})

provideReportHandler('email', (request, ctx) => {
    const load = async () =>
        (await import('@tinycld/core/server/internal/reports/email-route')).emailRoute
    return answered('email', load, request, ctx)
})

provideReportHandler('export', (request, ctx) => {
    const load = async () =>
        (await import('@tinycld/core/server/internal/reports/export-route')).exportRoute
    return answered('export', load, request, ctx)
})
