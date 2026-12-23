import { useFileUrl } from '@tinycld/core/client/lib/use-file-url'
import { fileIdOf } from '@tinycld/core/shared/lib/editor/rich/authed-image'

/**
 * The address that shows the source of an image. A source of a stored file has only the id of the file, and gets a
 * signed URL: null until that comes. Each other source comes back as it is. Call `renew` when the picture does not load.
 * It works only below `DataProvider`.
 */
export function useFileSrc(src: string): { url: string | null; renew: () => void } {
    const id = fileIdOf(src)
    const { url, renew } = useFileUrl(id)
    return id === null ? { url: src, renew: () => {} } : { url, renew }
}
