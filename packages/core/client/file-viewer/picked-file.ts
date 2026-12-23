import type { UploadFile } from '@tinycld/core/client/lib/upload-file-types'

/**
 * Pure helpers that make an upload file from the result of a file picker.
 *
 * `use-pick-files.ts` gives the native `uploadFileFromUri` as `toFile`. It is an argument because a unit test of the
 * web loads the web file, which refuses a URI.
 */

/** Makes an upload file from a picked file on the disk. */
export type ToUploadFile = (uri: string, name: string, type: string) => UploadFile

export interface PickedFile {
    name: string
    type: string
    size: number
    /** What `uploadFile` takes: the `File` of the browser on web, a file on the disk on native. */
    file: UploadFile
}

export interface DocumentAssetLike {
    uri: string
    name?: string | null
    mimeType?: string | null
    size?: number | null
}

export interface ImageAssetLike {
    uri: string
    fileName?: string | null
    mimeType?: string | null
    fileSize?: number | null
    type?: 'image' | 'video' | 'livePhoto' | 'pairedVideo' | string | null
}

export function documentAssetToPickedFile(
    asset: DocumentAssetLike,
    toFile: ToUploadFile
): PickedFile {
    const name = asset.name ?? deriveNameFromUri(asset.uri) ?? 'document'
    const type = asset.mimeType ?? 'application/octet-stream'
    const file = toFile(asset.uri, name, type)
    return { name, type, size: asset.size ?? file.size, file }
}

export function imageAssetToPickedFile(asset: ImageAssetLike, toFile: ToUploadFile): PickedFile {
    const fallbackExt = asset.mimeType?.split('/')[1] ?? (asset.type === 'video' ? 'mp4' : 'jpg')
    const name =
        asset.fileName ?? deriveNameFromUri(asset.uri) ?? `IMG_${Date.now()}.${fallbackExt}`
    const type = asset.mimeType ?? (asset.type === 'video' ? 'video/mp4' : 'image/jpeg')
    const file = toFile(asset.uri, name, type)
    return { name, type, size: asset.fileSize ?? file.size, file }
}

/** A browser File from an input or a drop, or any other UploadFile, as a PickedFile. */
export function uploadFileToPickedFile(file: UploadFile): PickedFile {
    return { name: file.name, type: file.type, size: file.size, file }
}

function deriveNameFromUri(uri: string): string | undefined {
    const trailing = uri.split('/').pop()
    if (!trailing) return undefined
    // Strip query string if present (e.g. content URIs sometimes include one).
    const clean = trailing.split('?')[0]
    return clean || undefined
}
