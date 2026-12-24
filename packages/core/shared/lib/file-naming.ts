import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'
import { namesOneFile, safeFileName } from '@tinycld/core/shared/internal/lib/safe-file-name'

// The first extension of a type is the one that `nameWithExtension` gives
const TYPES: [extension: string, type: string][] = [
    ['jpg', 'image/jpeg'],
    ['jpeg', 'image/jpeg'],
    ['png', 'image/png'],
    ['gif', 'image/gif'],
    ['webp', 'image/webp'],
    ['svg', 'image/svg+xml'],
    ['bmp', 'image/bmp'],
    ['heic', 'image/heic'],
    ['pdf', 'application/pdf'],
    ['txt', 'text/plain'],
    ['md', 'text/plain'],
    ['csv', 'text/csv'],
    ['json', 'application/json'],
    ['html', 'text/html'],
    ['htm', 'text/html'],
    ['css', 'text/css'],
    ['js', 'text/javascript'],
    ['xml', 'application/xml'],
    ['doc', 'application/msword'],
    ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['xls', 'application/vnd.ms-excel'],
    ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['ppt', 'application/vnd.ms-powerpoint'],
    ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    ['zip', 'application/zip'],
    ['gz', 'application/gzip'],
    ['tar', 'application/x-tar'],
    ['mp3', 'audio/mpeg'],
    ['wav', 'audio/wav'],
    ['mp4', 'video/mp4'],
    ['mov', 'video/quicktime'],
    ['webm', 'video/webm'],
]

/**
 * The type that the extension says, for a name with no other information. The server gives the type of a stored file with
 * its upload: use that one when you have it.
 */
export function mimeFromFilename(filename: string): string {
    return typeByExtension(filename) ?? 'application/octet-stream'
}

function typeByExtension(filename: string): string | undefined {
    const found = /\.([^.]+)$/.exec(filename)?.[1].toLowerCase()
    return TYPES.find(([extension]) => extension === found)?.[1]
}

/**
 * `name`, with the extension of `mimeType` when it has no known one. A phone finds the app for a file only by its
 * extension. The name of a record is often a title, and the `.Jones` of `Smith.Jones` is no extension.
 */
export function nameWithExtension(name: string, mimeType: string): string {
    if (typeByExtension(name) !== undefined) return name
    const wanted = plainMimeType(mimeType)
    const extension = TYPES.find(([, type]) => type === wanted)?.[0]
    return extension === undefined ? name : `${name}.${extension}`
}

/**
 * The file name in a `Content-Disposition` header (RFC 6266): `filename*` when it can be decoded, else `filename`. It
 * is a safe name: a long one is cut, and a control character goes away. Null when the header has no name, or only a path,
 * `.` or `..`.
 */
export function fileNameFromDisposition(header: string | null): string | null {
    if (!header) return null
    const extended = /(?:^|;)\s*filename\*\s*=\s*([^;]+)/i.exec(header)?.[1].trim()
    const encoded = extended ? /^UTF-8'[^']*'(.+)$/i.exec(extended)?.[1] : undefined
    const plain = /(?:^|;)\s*filename\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;\s]+))/i.exec(header)
    const names = [
        encoded === undefined ? '' : decodePercent(encoded),
        plain?.[1]?.replace(/\\(.)/g, '$1') ?? plain?.[2] ?? '',
    ]
    const name = names.find(namesOneFile)
    return name === undefined ? null : safeFileName(name)
}

function decodePercent(text: string): string {
    try {
        return decodeURIComponent(text)
    } catch {
        return ''
    }
}
