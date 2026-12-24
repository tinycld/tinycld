import { storageText } from '@tinycld/core/shared/internal/lib/quota/storage-use'

export function limitExceeded(
    scope: 'Organization' | 'User',
    { used, limit, requested }: { used: number; limit: number; requested: number }
): string {
    const available = Math.max(0, limit - used)
    const text = `${scope} storage limit exceeded: ${storageText(used)} used of ${storageText(limit)} limit, ${storageText(available)} available`
    // 0 is a write to a full counter: the counter does not change, so there is no size to tell
    return requested === 0 ? text : `${text} but ${storageText(requested)} requested`
}
