import type { StyleProp, ViewStyle } from 'react-native'

export interface ImageProps {
    /** The address of the picture: `https:`, and also `file:` on native and `blob:` or `data:` on the web. */
    url: string
    /**
     * The name of the picture in the memory and disk cache of a device, such as the id of the file. Give it when the
     * address changes and the picture does not, as with an address that expires. The web caches by address.
     */
    cacheKey?: string
    /** `cover` fills the box and cuts the rest off. `contain` shows the whole picture. */
    fit?: 'cover' | 'contain'
    /** The box of the picture. It must have a size. */
    className?: string
    style?: StyleProp<ViewStyle>
    /** What a screen reader says. Without it, the reader skips the picture. */
    accessibilityLabel?: string
    testID?: string
}
