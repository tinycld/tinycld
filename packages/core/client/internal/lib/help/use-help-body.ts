import type { HelpModule } from 'ferrobase:packages'
import { EMPTY_IMAGE_URI, resolveHelpImage, substituteHelpTokens } from '@ferrobase/client/packages'
import { queryOptions, useQuery } from '@tanstack/react-query'
import { useHelpValues } from '@tinycld/core/client/internal/lib/help/use-help-values'
import { serverHostname } from '@tinycld/core/client/internal/lib/server-host'
import { useThemeStore } from '@tinycld/core/client/internal/lib/stores/theme-store'
import {
    type ResolvedTheme,
    useResolvedTheme,
} from '@tinycld/core/client/internal/lib/use-theme-preference'
import type { HelpTopic } from '@tinycld/core/client/lib/help/types'
import { Image } from 'react-native'

const NO_IMAGES: HelpModule['images'] = {}

/** The query that loads the module of a topic: its body and its images. The reader and the search share the answer. */
export const topicModuleQuery = (topic: HelpTopic) =>
    queryOptions({
        queryKey: ['core.help.topic', topic.id],
        queryFn: () => topic.load(),
        staleTime: Number.POSITIVE_INFINITY,
        // The native bundle has each body with no network. A browser has only a body that it loaded before: the others
        // fail at once, and `networkMode` alone would turn off the new try when the network is back.
        networkMode: 'always',
        refetchOnReconnect: true,
        // With the default of three, a reader sees for 7 s nothing that tells of the failure
        retry: 1,
    })

function uriOf(images: HelpModule['images'], ref: string, theme: ResolvedTheme): string {
    const image = resolveHelpImage(images, ref, theme)
    if (typeof image === 'string') return image
    // Only a native build gives the id of an asset, and React Native Web does not have this function
    return Image.resolveAssetSource(image)?.uri ?? EMPTY_IMAGE_URI
}

type ImageUri = (ref: string) => string

// Not a hook: a reader that mounts again must get the same function, because a renderer is kept for each function
const imageUris = new WeakMap<HelpModule['images'], Partial<Record<ResolvedTheme, ImageUri>>>()

function imageUriOf(images: HelpModule['images'], theme: ResolvedTheme): ImageUri {
    const known = imageUris.get(images)
    const imageUri = known?.[theme] ?? (ref => uriOf(images, ref, theme))
    imageUris.set(images, { ...known, [theme]: imageUri })
    return imageUri
}

/**
 * The body of a topic, with the values of this server in its tokens. It is null while it loads and when it does not load:
 * `isError` tells the second, and `retry` loads it again. `imageUri` gives the address of an image of the body, on web and
 * on native, for the theme of the app. It is one function for each topic and theme, also after the reader mounts again.
 */
export function useHelpBody(topic: HelpTopic) {
    const { data, isError, refetch } = useQuery(topicModuleQuery(topic))
    const { tokens } = useHelpValues()
    // Not the preference of the user: the drawer is also above the pages that can read it
    const theme = useResolvedTheme(useThemeStore(state => state.preference))
    const serverHost = serverHostname()
    return {
        body: data ? substituteHelpTokens(data.default, { serverHost, tokens }) : null,
        imageUri: imageUriOf(data?.images ?? NO_IMAGES, theme),
        isError,
        retry: () => void refetch(),
    }
}
