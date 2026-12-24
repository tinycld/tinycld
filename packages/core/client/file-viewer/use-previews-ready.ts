import {
    loadGivenPreviews,
    useGivenPreviewsStore,
} from '@tinycld/core/client/internal/file-viewer/given-previews'
import { useEffect } from 'react'

/**
 * Loads what the packages give in the slot `core.previews`, and is true when it is in the registries. Read the registries
 * (`getPreviewEntry`, `getShareEditor`, `getPreviewActionFactories`) only then: before, a file of a package has the viewer
 * of core.
 */
export function usePreviewsReady(): boolean {
    const isReady = useGivenPreviewsStore(state => state.isReady)
    useEffect(() => {
        void loadGivenPreviews()
    }, [])
    return isReady
}
