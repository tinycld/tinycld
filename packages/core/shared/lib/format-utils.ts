import { addDays, isSameDay, isToday } from '@tinycld/core/shared/lib/dates'

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const

export function formatBytes(bytes: number): string {
    if (bytes === 0) return '—'
    // A non-finite (NaN/Infinity) or negative size is never a real file size;
    // treat it as nothing rather than emitting "NaN undefined".
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
    // Bytes below 1 KiB (incl. fractional counts < 1) belong in the 'B' unit;
    // log-based index math would otherwise produce a negative exponent.
    if (bytes < 1024) return `${Math.round(bytes)} B`
    // Clamp the exponent to the last available unit so a petabyte-plus value
    // still renders in 'PB' instead of indexing past the array into undefined.
    const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), BYTE_UNITS.length - 1)
    const value = bytes / 1024 ** exponent
    return `${value.toFixed(1)} ${BYTE_UNITS[exponent]}`
}

// Each function below that has `at` takes the value of a date field: milliseconds, or null when it is empty. For a day with no
// time (`YYYY-MM-DD`), use `fromDateString` of lib/dates.

/** The day in the language of the device. */
export function formatDate(at: number | null): string {
    if (at === null) return ''
    return new Date(at).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    })
}

/** A calendar day with its weekday and no short words, for a screen reader. */
export function formatFullDate(date: Date): string {
    return date.toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
    })
}

/** The time of the day with no day, for something that ends soon. */
export function formatTime(at: number | null): string {
    if (at === null) return ''
    return new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/** The day and the time of the day, in the zone of the device. */
export function formatDateTime(at: number | null): string {
    if (at === null) return ''
    return `${formatDate(at)}, ${formatTime(at)}`
}

/** The time for today, "Yesterday", and the day for the rest, with the year only when it is another one. */
export function formatRelativeDate(at: number | null): string {
    if (at === null) return ''
    const date = new Date(at)
    const now = new Date()
    if (isToday(date)) return formatTime(at)
    if (isSameDay(date, addDays(now, -1))) return 'Yesterday'
    if (date.getFullYear() !== now.getFullYear()) return formatDate(at)
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** "5m ago", and the day after a week. */
export function formatTimeAgo(at: number | null, now = Date.now()): string {
    if (at === null) return ''
    const seconds = Math.floor((now - at) / 1000)
    if (seconds < 60) return 'just now'
    const minutes = Math.floor(seconds / 60)
    if (minutes < 60) return `${minutes}m ago`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${hours}h ago`
    const days = Math.floor(hours / 24)
    if (days < 7) return `${days}d ago`
    return new Date(at).toLocaleDateString()
}
