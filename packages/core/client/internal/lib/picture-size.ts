// What the two files of `reencode-picture` have in common.
import type { UploadFile } from '@tinycld/core/client/lib/upload-file-types'

/** In pixels, after the turn that the EXIF data asks for. */
export interface PictureSize {
    width: number
    height: number
}

/** A picture that the app wrote itself, upright and with its longest edge at `MAX_EDGE` at most. */
export interface ReencodedPicture {
    uri: string
    type: ReencodedType
    /** The picture as an upload with this name. */
    asFile: (name: string) => UploadFile
    /** Frees the memory, or the file on a device. After it, `uri` and `asFile` do not work on a device. */
    release: () => void
}

/** The longest edge of a stored picture. The app stores the whole picture and not the part in the frame. */
export const MAX_EDGE = 1024
export const JPEG_QUALITY = 0.85

export function fitWithinMaxEdge(width: number, height: number): PictureSize {
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height))
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
    }
}

export type ReencodedType = 'image/png' | 'image/jpeg'

/**
 * The server makes a thumbnail of these two on each platform, and not of a HEIC or SVG file. A PNG stays one, so that a
 * logo keeps its transparent parts.
 */
export const reencodedType = (type: string): ReencodedType =>
    type === 'image/png' ? 'image/png' : 'image/jpeg'
