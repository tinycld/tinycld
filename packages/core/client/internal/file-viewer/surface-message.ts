import { isRecord } from '@tinycld/core/client/lib/errors'

/** A higher view can fail on a phone. The rest of a longer document scrolls in the frame. */
export const MAX_SURFACE_HEIGHT = 100_000

/** Another scheme can start an action in an app of the device with no question to the user. */
const OPENED = /^(?:https?:\/\/[^\s/?#]|mailto:)/i

export type SurfaceMessage =
    | { type: 'height'; height: number }
    | { type: 'link'; href: string }
    | { type: 'images-blocked' }

/**
 * A message of `public/html-surface.js`, or null for all else. The caller first checks that it comes from its own frame.
 * The shape is checked too, because the frame has the text of other users.
 */
export function readSurfaceMessage(data: unknown): SurfaceMessage | null {
    if (!isRecord(data) || data.source !== 'tinycld-html-surface') return null
    const { type, height, href } = data
    if (type === 'height' && typeof height === 'number' && Number.isFinite(height) && height > 0) {
        return { type, height: Math.min(height, MAX_SURFACE_HEIGHT) }
    }
    if (type === 'link' && typeof href === 'string' && OPENED.test(href)) return { type, href }
    return type === 'images-blocked' ? { type } : null
}
