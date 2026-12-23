import { useFileUrl } from '@tinycld/core/client/lib/use-file-url'
import { avatarThumbOf, type CropRect, parseCrop } from '@tinycld/core/shared/lib/avatar'
import { thumbnailAddress } from '@tinycld/core/shared/lib/thumbnail-address'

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
    /** The whole picture. A dialog that sets the crop needs it: `url` is small, and can be cut to a square. */
    sourceUrl: string
}

/** The picture of a user, or undefined when there is none, or none yet. It works only below `DataProvider`. */
export function useAvatarUrl(user: AvatarFile | null | undefined): ResolvedAvatar | undefined {
    const file = user?.avatar
    const { url, renew } = useFileUrl(file)
    if (!file || url === null) return undefined
    const crop = parseCrop(user.avatar_crop)
    return {
        url: thumbOf(url, crop),
        cacheKey: `${file} ${avatarThumbOf(crop)}`,
        sourceUrl: url,
        crop,
        onError: renew,
    }
}

/** The address of the small picture of an avatar or of the logo, from the address of the file and its crop. */
export const thumbOf = (url: string, crop: CropRect): string =>
    thumbnailAddress(url, avatarThumbOf(crop))
