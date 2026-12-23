import { hooks, reject } from 'ferrobase:server'
import {
    BrandingError,
    type BrandingRow,
    normalizeBranding,
} from '@tinycld/core/shared/internal/lib/branding'

function normalize(record: BrandingRow, old?: BrandingRow): void {
    try {
        Object.assign(record, normalizeBranding(record, old))
    } catch (error) {
        if (!(error instanceof BrandingError)) throw error
        throw reject(error.code, error.message, { field: error.field })
    }
}

hooks.before('core/org_branding', 'create', ({ record }) => normalize(record))
hooks.before('core/org_branding', 'update', ({ record, old }) => normalize(record, old))
