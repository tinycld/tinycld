import { useFileUrl } from '@tinycld/core/client/lib/use-file-url'
import { type CropRect, parseCrop } from '@tinycld/core/shared/lib/avatar'

/** The one size that `users.avatar` and the logo of the organization have. It is enough for each circle, on a dense screen too. */
const THUMB = '256x256'

export interface AvatarFile {
    /** The id of the stored picture. */
    avatar?: string | null
    avatar_crop?: string | null
}

export interface AvatarPicture {
    url: string
    /** The name of the picture in the cache of a device, for `Image`. */
    cacheKey?: string
    crop?: CropRect
    /** Runs when `url` does not load. */
    onError?: () => void
}

export interface ResolvedAvatar extends AvatarPicture {
    /** The whole picture. A dialog that sets the crop needs it: the server cuts `url` to a square. */
    sourceUrl: string
}

/** The picture of a user, or undefined when there is none, or none yet. It works only below `DataProvider`. */
export function useAvatarUrl(user: AvatarFile | null | undefined): ResolvedAvatar | undefined {
    const file = user?.avatar
    const { url, renew } = useFileUrl(file)
    if (!file || url === null) return undefined
    return {
        url: thumbOf(url),
        cacheKey: `${file} ${THUMB}`,
        sourceUrl: url,
        crop: parseCrop(user.avatar_crop),
        onError: renew,
    }
}

/**
 * The address of the small picture of a stored file, from the address of the file. The signature of a file is also good
 * for its thumbnails. A public file has none.
 */
export function thumbOf(url: string): string {
    // Not `URL`: the one of React Native cannot change a path
    return url.replace(/(?=\?|$)/, `/thumb/${THUMB}`)
}
