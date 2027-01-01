import { isRecord } from '@tinycld/core/client/lib/errors'

/** A higher view can fail on a phone. The rest of a longer document scrolls in the frame. */
const MAX_SURFACE_HEIGHT = 100_000

/** Another scheme can start an action in an app of the device with no question to the user. */
const OPENED = /^(?:https?:\/\/[^\s/?#]|mailto:)/i

export type SurfaceMessage =
    /** With `isCut`, the document is higher than that, and the rest scrolls in the frame. */
    | { type: 'height'; height: number; isCut: boolean }
    | { type: 'link'; href: string }
    | { type: 'images-blocked' }
    /** The document is there. A second one for the same page: the frame loaded it again. */
    | { type: 'loaded' }

/**
 * A message of `public/html-surface.js`, or null for all else. The caller first checks that it comes from its own frame.
 * The shape is checked too, because the frame has the text of other users. `key` is that of `surfaceDocument`: only the
 * script of the document knows it, and not another page that a link put in the frame.
 */
export function readSurfaceMessage(data: unknown, key: string): SurfaceMessage | null {
    if (!isRecord(data) || data.source !== 'tinycld-html-surface' || data.key !== key) return null
    const { type, height, href } = data
    // Also 0: an empty document must not keep the height of the last one
    if (type === 'height' && typeof height === 'number' && Number.isFinite(height) && height >= 0) {
        const isCut = data.isCut === true || height > MAX_SURFACE_HEIGHT
        return { type, height: Math.min(height, MAX_SURFACE_HEIGHT), isCut }
    }
    if (type === 'link' && typeof href === 'string' && OPENED.test(href)) return { type, href }
    return type === 'images-blocked' || type === 'loaded' ? { type } : null
}
