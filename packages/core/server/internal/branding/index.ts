import { hooks, reject } from 'ferrobase:server'
import { BrandingError, normalizeBranding } from '@tinycld/core/shared/internal/lib/branding'

type Row = Parameters<typeof normalizeBranding>[0]

function normalize(record: Row): void {
    try {
        Object.assign(record, normalizeBranding(record))
    } catch (error) {
        if (!(error instanceof BrandingError)) throw error
        throw reject(error.code, error.message, { field: error.field })
    }
}

hooks.before('core/org_branding', 'create', ({ record }) => normalize(record))
hooks.before('core/org_branding', 'update', ({ record }) => normalize(record))
