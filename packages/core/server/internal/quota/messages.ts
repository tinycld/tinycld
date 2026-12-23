import { formatBytes } from '@tinycld/core/shared/lib/format-utils'

// `formatBytes` is for a list and shows 0 as a dash. A sentence needs the number.
const sizeText = (bytes: number) => (bytes === 0 ? '0 B' : formatBytes(bytes))

export function limitExceeded(
    scope: 'Organization' | 'User',
    { used, limit, requested }: { used: number; limit: number; requested: number }
): string {
    const available = Math.max(0, limit - used)
    const text = `${scope} storage limit exceeded: ${sizeText(used)} used of ${sizeText(limit)} limit, ${sizeText(available)} available`
    // 0 is a write to a full counter: the counter does not change, so there is no size to tell
    return requested === 0 ? text : `${text} but ${sizeText(requested)} requested`
}
