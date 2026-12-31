// How long the audit log keeps its entries. An owner sets it, and a job of the server deletes older entries.

import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** The row of `core/settings`. With no row, the time is `DEFAULT_AUDIT_TIME`. */
export const AUDIT_TIME = { app: 'core', name: 'audit_log_days' } as const

/** Days, the shortest first. */
export const AUDIT_TIMES = [90, 365, 1095, 'never'] as const

export type AuditTime = (typeof AUDIT_TIMES)[number]

export const DEFAULT_AUDIT_TIME: AuditTime = 90

export const AUDIT_TIME_LABELS: Readonly<Record<AuditTime, string>> = {
    90: '90 days',
    365: '1 year',
    1095: '3 years',
    // Not "Never" alone: below "Change" it can be read as "keep never"
    never: 'Never delete',
}

const auditTimeSchema = z.literal(AUDIT_TIMES)

export const isAuditTime = (value: unknown): value is AuditTime =>
    auditTimeSchema.safeParse(value).success

/**
 * The time that the row gives. Null for a row with another value: a delete is final, so the default does not take the
 * place of a value that nobody can read.
 */
export function storedAuditTime(row: { value?: unknown } | undefined): AuditTime | null {
    if (row === undefined) return DEFAULT_AUDIT_TIME
    return isAuditTime(row.value) ? row.value : null
}

const daysOf = (time: AuditTime | null) =>
    time === null || time === 'never' ? Number.POSITIVE_INFINITY : time

/** Whether `next` deletes entries that `current` keeps. */
export const isShorterAuditTime = (next: AuditTime, current: AuditTime | null) =>
    daysOf(next) < daysOf(current)
