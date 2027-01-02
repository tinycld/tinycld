import type { LoadedFileNames } from '@tinycld/core/client/internal/file-viewer/preview-address'
import {
    answered,
    NOT_AVAILABLE,
    textOfCode,
} from '@tinycld/core/client/internal/lib/download-answer'
import { fetchWithNoUser } from '@tinycld/core/client/internal/lib/fetch-with-no-user'
import { refusalOf } from '@tinycld/core/client/lib/server-fetch'
import type { UploadFile } from '@tinycld/core/client/lib/upload-file-types'

/** Loads a file for `use`. The browser keeps it, so there is nothing to delete. */
export async function withLoadedFile<T>(
    address: () => Promise<string>,
    { name, type }: LoadedFileNames,
    signal: AbortSignal,
    use: (file: UploadFile) => Promise<T>
): Promise<T> {
    const url = await address()
    const response = await answered(() => fetchWithNoUser(url, { signal }))
    if (!response.ok) throw await refusalOf(response, NOT_AVAILABLE, textOfCode)
    const blob = await answered(() => response.blob())
    return use(new File([blob], name, { type }))
}

/** Safari reads the bytes some time after the press, and no event tells when. */
const BLOB_LIFE_MS = 60_000

function press(href: string, name: string, target = ''): void {
    const link = document.createElement('a')
    link.href = href
    link.download = name
    link.target = target
    link.rel = 'noopener'
    link.click()
}

/** Gives the bytes to the browser as a download. `name` is a safe file name. */
export async function saveBytes(
    bytes: Uint8Array<ArrayBuffer>,
    name: string,
    mimeType: string,
    _signal: AbortSignal
): Promise<void> {
    const href = URL.createObjectURL(new Blob([bytes], { type: mimeType }))
    press(href, name)
    setTimeout(() => URL.revokeObjectURL(href), BLOB_LIFE_MS)
}

/**
 * Gives the address to the browser as a download. The browser writes the file to the disk itself, so the size does not
 * matter, and it also shows a failure.
 */
export async function saveFromAddress(
    address: () => Promise<string>,
    name: string,
    _signal: AbortSignal
): Promise<void> {
    const url = await address()
    // A server with a bucket answers with a redirect to another host. A browser then ignores `download`, and shows a PDF
    // or an image: with no target, it would do that in the place of the app.
    press(url, name, '_blank')
}

// A browser keeps no copy for a viewer. Only a device has the two of `device-file.native.ts`
export function showLoadedFile(
    _address: () => Promise<string>,
    _extension: string,
    _signal: AbortSignal,
    _show: (uri: string) => void
): Promise<void> {
    return Promise.reject(new Error('Only a device loads a file for its viewer'))
}

export function removeViewedFiles(): void {}
