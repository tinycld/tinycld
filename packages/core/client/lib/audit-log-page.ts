/**
 * The pages of a list of audit entries, for a query with `limit(auditWindowSize(page))`. The log only grows, so a query
 * with no limit would load each entry that the organization ever wrote.
 */
export const AUDIT_PAGE_SIZE = 50

export function auditWindowSize(page: number) {
    return AUDIT_PAGE_SIZE * Math.max(1, page)
}

/**
 * A page short of the window it asked for means the server has nothing more to
 * give, so "Load more" is spent. Equality is the only case that can still hide
 * rows — the window was filled exactly.
 */
export function hasMoreAuditPages(loadedCount: number, page: number) {
    return loadedCount >= auditWindowSize(page)
}
