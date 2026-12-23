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
import { useCallback } from 'react'
import { Image } from 'react-native'

const NO_IMAGES: HelpModule['images'] = {}

/** The query that loads the module of a topic: its body and its images. The reader and the search share the answer. */
export const topicModuleQuery = (topic: HelpTopic) =>
    queryOptions({
        queryKey: ['core.help.topic', topic.id],
        queryFn: () => topic.load(),
        staleTime: Number.POSITIVE_INFINITY,
        // The native bundle and the cache of a browser have it with no network
        networkMode: 'always',
    })

function uriOf(images: HelpModule['images'], ref: string, theme: ResolvedTheme): string {
    const image = resolveHelpImage(images, ref, theme)
    if (typeof image === 'string') return image
    // Only a native build gives the id of an asset, and React Native Web does not have this function
    return Image.resolveAssetSource(image)?.uri ?? EMPTY_IMAGE_URI
}

/**
 * The body of a topic, with the values of this server in its tokens. It is null while it loads and when it does not load:
 * `isError` tells the second, and `retry` loads it again. `imageUri` gives the address of an image of the body, on web and
 * on native, for the theme of the app. It stays the same function until the topic or the theme changes.
 */
export function useHelpBody(topic: HelpTopic) {
    const { data, isError, refetch } = useQuery(topicModuleQuery(topic))
    const { tokens } = useHelpValues()
    // Not the preference of the user: the drawer is also above the pages that can read it
    const theme = useResolvedTheme(useThemeStore(state => state.preference))
    const images = data?.images ?? NO_IMAGES
    const imageUri = useCallback((ref: string) => uriOf(images, ref, theme), [images, theme])
    const serverHost = serverHostname()
    return {
        body: data ? substituteHelpTokens(data.default, { serverHost, tokens }) : null,
        imageUri,
        isError,
        retry: () => void refetch(),
    }
}
