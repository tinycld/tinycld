// The anchor: the day that each date of the seed data is an offset from (lib/seed-dates). A database has one, in the row
// `seed.anchor` of `core/settings`. The seeds of all packages and the specs read that row, so they agree on the day also
// when a seed runs again later. A new anchor on a database with rows would put its rows on two anchors.
import type { SeedContext } from '@ferrobase/client/seed'
import { isSeedAnchor } from '@tinycld/core/lib/seed-dates'

const APP = 'core'
export const SEED_ANCHOR = 'seed.anchor'

interface AnchorInput {
    /** The value of the row; `undefined` when there is no row. */
    stored: unknown
    requested: string | null
    today: string
}

export function chooseSeedAnchor({ stored, requested, today }: AnchorInput) {
    if (stored === undefined) return { anchor: requested ?? today, isRequestIgnored: false }
    if (!isSeedAnchor(stored)) {
        throw new Error(`the setting ${SEED_ANCHOR} is not a YYYY-MM-DD day`)
    }
    return { anchor: stored, isRequestIgnored: requested !== null && requested !== stored }
}

/** The day that the value of a setting asks for; `null` when it is empty or not set. */
export function requestedSeedAnchor(value: unknown): string | null {
    if (value === undefined || value === '') return null
    if (isSeedAnchor(value)) return value
    throw new Error(`the seed anchor must be a real YYYY-MM-DD day, not "${value}"`)
}

interface AnchorReader {
    db: Pick<SeedContext['db'], 'find'>
}

async function anchorRow(ctx: AnchorReader) {
    const rows = await ctx.db.find('core/settings', {
        where: { app: { _eq: APP }, name: { _eq: SEED_ANCHOR } },
        limit: 1,
    })
    return rows.at(0)
}

/** Gives the anchor of this database, and stores it when there is none. Only the seed of core calls it. */
export async function storeSeedAnchor(
    ctx: Pick<SeedContext, 'db' | 'id' | 'put' | 'log'>,
    { requested, today }: Omit<AnchorInput, 'stored'>
): Promise<string> {
    const row = await anchorRow(ctx)
    const { anchor, isRequestIgnored } = chooseSeedAnchor({ stored: row?.value, requested, today })
    if (isRequestIgnored) {
        ctx.log.warn('core.seed.anchor', 'the database keeps its anchor, not the requested one', {
            anchor,
            requested,
        })
    }
    // Also when the row is there: a run deletes a row that it put before and does not put again. A row of a person or
    // of another environment is not of this seed, and a put of it is an error.
    const id = ctx.id(SEED_ANCHOR)
    if (row === undefined || row.id === id) {
        await ctx.put('core/settings', { id, app: APP, name: SEED_ANCHOR, value: anchor })
    }
    return anchor
}

/** The anchor of this database, for the seed of a package that has `core` in `peerVersions`. */
export async function seedAnchorOf(ctx: AnchorReader): Promise<string> {
    const row = await anchorRow(ctx)
    if (row === undefined) {
        throw new Error(
            `the database has no ${SEED_ANCHOR}: a package with a seed needs core in peerVersions, and firstrun has no anchor`
        )
    }
    // With no request and with a row, `today` has no effect
    return chooseSeedAnchor({ stored: row.value, requested: null, today: '' }).anchor
}
