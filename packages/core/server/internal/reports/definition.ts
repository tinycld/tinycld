// What each route that runs a report does first: it reads the definition with the rights of the reader, and checks it. After
// this, nothing knows the owner of the report.
import type { RouteContext } from 'ferrobase:server'
import {
    noAccess,
    ofRefusal,
    RouteRefused,
    wrongPart,
} from '@tinycld/core/server/internal/reports/answers'
import { reportSources } from '@tinycld/core/server/internal/reports/engine/sources'
import type { BuiltSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { providedReports } from '@tinycld/core/server/internal/reports/entries'
import { liveOfShipped } from '@tinycld/core/server/internal/reports/live'
import type { DefinitionBody } from '@tinycld/core/server/internal/reports/request'
import { shippedParams } from '@tinycld/core/server/internal/reports/shipped-check'
import type { ReportReader } from '@tinycld/core/server/internal/reports/source-types'
import { specOf } from '@tinycld/core/server/internal/reports/stored'
import type { ShippedReports } from '@tinycld/core/shared/internal/reports/definition/binding'
import { type LoadedSpec, loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import {
    hasTooManyParts,
    MOST_DEFINITION_BYTES,
    MOST_DEFINITION_PARTS,
} from '@tinycld/core/shared/internal/reports/limits'
import { packageOfSource } from '@tinycld/core/shared/internal/reports/source-key'

export interface ReadDefinition {
    readonly spec: LoadedSpec
    readonly sources: BuiltSources
    readonly reader: ReportReader
    /** The report runs again at each change, also when its source does not. */
    readonly isLive: boolean
    /** Empty for a draft. */
    readonly title: string
    /** The title in the audit log. Only of a published report: each manager reads the log, and no draft of another person. */
    readonly logLabel: string | null
}

// The packages gave them at the load, so they are the same for each call of a runtime
let shipped: ShippedReports | undefined
function shippedReports() {
    shipped ??= shippedParams(providedReports().shipped)
    return shipped
}

async function storedOf({ spec, reportId }: DefinitionBody, { db }: RouteContext) {
    const isDraft = spec !== undefined
    const request = (message: string) => new RouteRefused(400, 'invalid_request', message)
    if (reportId === undefined) {
        if (isDraft) return { spec, isLive: false, title: '', logLabel: null }
        throw request('The request has no spec and no reportId.')
    }
    if (isDraft) throw request('The request has a spec or a reportId, not both.')
    const row = await db.get('core/reports', reportId, {
        fields: ['title', 'spec', 'shipped_key', 'published'],
    })
    if (row === null) throw noAccess()
    const logLabel = row.published ? row.title : null
    return { spec: specOf(row), isLive: liveOfShipped(row), title: row.title, logLabel }
}

function checkSize(spec: unknown) {
    const tooLarge = (message: string) => wrongPart('spec', message, 'spec_too_large')
    if (hasTooManyParts(spec)) {
        throw tooLarge(`a definition has at most ${MOST_DEFINITION_PARTS} parts`)
    }
    const { length } = new TextEncoder().encode(JSON.stringify(spec))
    if (length > MOST_DEFINITION_BYTES) {
        throw tooLarge(`a definition has at most ${MOST_DEFINITION_BYTES / 1024} KiB`)
    }
}

/** The package of the address `/api/<package>/reports/…`. */
const packageOf = ({ url }: Request) => new URL(url).pathname.split('/')[2]

export async function readDefinition(
    request: Request,
    ctx: RouteContext,
    body: DefinitionBody
): Promise<ReadDefinition> {
    const stored = await storedOf(body, ctx)
    checkSize(stored.spec)
    const sources = reportSources()
    const loaded = loadSpec(stored.spec, sources.sources, shippedReports())
    if ('refusal' in loaded) throw ofRefusal(loaded.refusal)
    const { spec } = loaded
    const { source } = spec.definition
    // Only a route of the package of the source can read its collections
    if (packageOfSource(source) !== packageOf(request)) {
        const message = `the source "${source}" runs at the address of its package`
        throw wrongPart('source', message, 'wrong_package')
    }
    const reader: ReportReader = { user: ctx.user, db: ctx.db, query: body.query ?? {} }
    const { isLive, title, logLabel } = stored
    return { spec, sources, reader, isLive, title, logLabel }
}
