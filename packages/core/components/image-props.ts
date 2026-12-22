import type { ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'

export interface ImageProps {
    /** The address of the picture: `https:`, and also `file:` on native and `blob:` or `data:` on the web. */
    url: string | null | undefined
    /**
     * The name of the picture in the memory and disk cache of a device, such as the id of the file. Give it when the
     * address changes and the picture does not. One name is one content: a new picture needs a new name. The name is
     * only for this server and this user. Without it, the address with no query is the name, so a new signature of the
     * same file loads nothing again. The web caches by address.
     */
    cacheKey?: string
    /** Takes the place of the picture when there is no `url`, or when the picture does not load. */
    fallback?: ReactNode
    /** `cover` fills the box and cuts the rest off. `contain` shows the whole picture. */
    fit?: 'cover' | 'contain'
    /** The box of the picture. It must have a size. */
    className?: string
    style?: StyleProp<ViewStyle>
    /** What a screen reader says. Without it, the reader skips the picture. */
    accessibilityLabel?: string
    testID?: string
}

interface CacheOwner {
    server: string | null
    userId: string | undefined
}

/** The key of a picture in the cache of a device, which all servers and users of the app share. */
export function cacheKeyOf({ server, userId }: CacheOwner, url: string, cacheKey?: string): string {
    // The query of a file address is its signature
    const name = cacheKey ?? url.split('?')[0]
    return [server ?? '', userId ?? '', name].join(' ')
}
