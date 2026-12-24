// What the two files of `reencode-picture` have in common.
import type { UploadFile } from '@tinycld/core/client/lib/upload-file-types'

/** In pixels, after the turn that the EXIF data asks for. */
export interface PictureSize {
    width: number
    height: number
}

/** A picture that the app wrote itself, upright and with a limit for its longest edge. */
export interface ReencodedPicture {
    uri: string
    type: ReencodedType
    /** The picture as an upload with this name. */
    asFile: (name: string) => UploadFile
    /** Frees the memory, or the file on a device. After it, `uri` and `asFile` do not work on a device. */
    release: () => void
}

/**
 * The longest edge of a stored picture, when the caller gives no other one. The app stores the whole picture and not the
 * part in the frame.
 */
export const MAX_EDGE = 1024
export const JPEG_QUALITY = 0.85

export function fitWithinMaxEdge(width: number, height: number, maxEdge = MAX_EDGE): PictureSize {
    const scale = Math.min(1, maxEdge / Math.max(width, height))
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
    }
}

/**
 * The largest photo that Android decodes for the app. The image manipulator of One decodes the whole photo with 4 bytes
 * for each pixel, and makes a second copy to turn it: 108 MB in all. The heap of an app can be only 128 MB, and a photo
 * that does not fit ends the app. The cameras of most phones give 12 or 13 megapixels, and one of 13 can give 13.25
 * million pixels. It goes away with G91 (`FERROBASE-GAPS.md`).
 */
export const MAX_ANDROID_PIXELS = 13_500_000
/** The same limit in the words of the maker of a camera, for the user. */
export const MAX_ANDROID_MEGAPIXELS = 13

export type ReencodedType = 'image/png' | 'image/jpeg'

/**
 * The server makes a thumbnail of these two on each platform, and not of a HEIC or SVG file. A PNG stays one, so that a
 * logo keeps its transparent parts.
 */
export const reencodedType = (type: string): ReencodedType =>
    type === 'image/png' ? 'image/png' : 'image/jpeg'
