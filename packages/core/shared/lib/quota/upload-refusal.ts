import { formatBytes } from '@tinycld/core/shared/lib/format-utils'

/**
 * Why a file of `size` bytes cannot be uploaded, or null when it fits. Ask before the upload, so that no bytes are sent
 * for a file that the server refuses. `availableBytes` is that of `useStorageHeadroom`. `maxFileBytes` is the largest
 * file that the collection takes. Null is "no limit".
 *
 *     const refusal = uploadRefusal(file.size, { availableBytes, maxFileBytes: MAX_FILE_BYTES })
 */
export function uploadRefusal(
    size: number,
    { availableBytes, maxFileBytes }: { availableBytes: number | null; maxFileBytes: number | null }
): string | null {
    const refused = (reason: string) => `File is ${formatBytes(size)}. ${reason}`
    // No free space can make such a file pass
    if (maxFileBytes !== null && size > maxFileBytes) {
        return refused(`The largest file you can upload is ${formatBytes(maxFileBytes)}.`)
    }
    if (availableBytes === null || size <= availableBytes) return null
    if (availableBytes <= 0) return refused('You have no storage space left.')
    return refused(`You have ${formatBytes(availableBytes)} of storage space left.`)
}
