import { safePath } from '@tinycld/core/shared/internal/lib/notify/safe-path'

/**
 * The page that a notification opens, or null when it opens none. The path can come from a push or from a row that a
 * package wrote itself, so the check of the server is not enough.
 */
export function hrefOfNotification(path: unknown): string | null {
    return typeof path === 'string' ? safePath(path) : null
}
