import { packages } from 'ferrobase:packages'
import { APP_PREFIX } from '@tinycld/core/client/lib/org-routes'
import { safePath } from '@tinycld/core/shared/internal/lib/notify/safe-path'

/**
 * The address of now of a page of a package. The server has no list of the mounts, so a package writes `/a/<package>`
 * there, and the row keeps it. The build can have the package at another address: today at `/<package>`. The pin can
 * set the mount (G33), and the app does not do it yet.
 */
function atMount(path: string): string {
    for (const { name, mount } of packages) {
        const written = `${APP_PREFIX}/${name}`
        const rest = path.slice(written.length)
        if (mount !== null && path.startsWith(written) && /^([/?#]|$)/.test(rest)) {
            return `${mount}${rest}`
        }
    }
    return path
}

/**
 * The page that a notification opens, or null when it opens none. The path can come from a push or from a row that a
 * package wrote itself, so the check of the server is not enough.
 */
export function hrefOfNotification(path: unknown): string | null {
    const safe = typeof path === 'string' ? safePath(path) : null
    return safe === null ? null : atMount(safe)
}
