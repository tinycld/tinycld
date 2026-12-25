// What the builder saves must load on the server: the drafts of the shipped reports of the fixture package, over the
// catalog that the server makes of its sources.
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { catalogOf as serverCatalog } from '@tinycld/core/server/internal/reports/engine/sources/catalog'
import { schemaInfoOf } from '@tinycld/core/server/internal/reports/engine/sources/schema-info'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import { describe, expect, it } from 'vitest'
import schema from '../../../../../../../tests/fixtures/packages/salesstub/schema'
import { shippedReports } from '../../../../../../../tests/fixtures/packages/salesstub/server/shipped'
import { sources } from '../../../../../../../tests/fixtures/packages/salesstub/server/sources'
import { catalogOf } from './columns'
import { builderSchema, draftFromSpec, specFromDraft } from './draft'

const built = buildSources(sources, {
    ...schemaInfoOf('salesstub', schema.compiled),
    ...schemaInfoOf(null, ferrobaseSchema.compiled),
})
const catalog = catalogOf(serverCatalog(built.sources))
const shippedParams = new Map(
    shippedReports.map(({ key, spec }) => [key, (spec as ReportSpec).params ?? []])
)

describe('each draft of the fixtures loads on the server', () => {
    it.each(shippedReports)('$key', ({ spec, title }) => {
        const draft = draftFromSpec(spec as ReportSpec, { title, description: '' }, catalog)
        const read = builderSchema(catalog).parse(draft)
        const saved = specFromDraft(read, catalog)
        expect(loadSpec(saved, built.sources, shippedParams)).toHaveProperty('spec')
    })
})
