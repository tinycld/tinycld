import { log } from 'ferrobase:server'
import {
    type BuiltSources,
    buildSources,
} from '@tinycld/core/server/internal/reports/engine/sources/build'
import { providedReports } from '@tinycld/core/server/internal/reports/entries'

let built: BuiltSources | undefined

/** The sources of all packages. The packages gave them at the load, so they are the same for each call of a runtime. */
export function reportSources(): BuiltSources {
    if (built) return built
    built = buildSources(providedReports().sources, null)
    for (const [source, problems] of Object.entries(built.problems)) {
        log.warn('reports.sources', 'a source of reports is left out', { source, problems })
    }
    return built
}
