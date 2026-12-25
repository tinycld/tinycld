import type { PackageGate } from '@tinycld/core/client/internal/lib/closed-packages'
import { isHostedSource } from '@tinycld/core/client/reports/lib/report-hosts'
import { packageOfSource } from '@tinycld/core/shared/internal/reports/source-key'

// What the Reports hub shows of the rows that its queries read, and in which order.

/** The most characters of a title: the server refuses more. */
export const MAX_TITLE = 200

/** The server counts characters, and `slice` could cut an emoji in two. */
export function copyTitle(title: string): string {
    return Array.from(`Copy of ${title}`).slice(0, MAX_TITLE).join('')
}

/** The package of a catalog source. */
export const slugOfSource = (source: { key: string }) => packageOfSource(source.key)

/**
 * Whether a saved report may open, by the gate of the package that owns its source: a report of a package that is hidden
 * or waits for its terms reads its data, so it does not open.
 */
export function reportTermsGate(gate: PackageGate): 'open' | 'wait' | 'closed' {
    if (gate === 'loading') return 'wait'
    return gate === 'open' ? 'open' : 'closed'
}

/**
 * What `/reports/new?source=<key>` shows. A source of a closed package reads
 * as unknown, as the hub leaves it out of New report.
 */
export function newReportStep(input: {
    isCatalogReady: boolean
    hasSource: boolean
    terms: 'open' | 'wait' | 'closed'
}): 'catalog' | 'wait' | 'unknown-source' | 'build' {
    if (!input.isCatalogReady) return 'catalog'
    if (input.terms === 'wait') return 'wait'
    if (!input.hasSource || input.terms === 'closed') return 'unknown-source'
    return 'build'
}

interface HubRecord {
    id: string
    title: string
    source: string
    updated: number
}

export type HubOrder = 'updated' | 'title'

const ORDERS: Record<HubOrder, (a: HubRecord, b: HubRecord) => number> = {
    updated: (a, b) => b.updated - a.updated || a.id.localeCompare(b.id),
    title: (a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
}

/**
 * The reports that the hub lists, in its order. Not those of a package that does not show, and not those of a hosted
 * source: they open in their package, inside what its route scopes.
 */
export function hubRows<R extends HubRecord>(
    reports: readonly R[],
    order: HubOrder,
    closed: ReadonlySet<string>
): R[] {
    return reports
        .filter(({ source }) => !closed.has(packageOfSource(source)) && !isHostedSource(source))
        .sort(ORDERS[order])
}
