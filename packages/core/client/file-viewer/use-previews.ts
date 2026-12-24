import type { Previews } from '@tinycld/core/client/file-viewer/types'
import {
    loadGivenPreviews,
    usePreviewsStore,
} from '@tinycld/core/client/internal/file-viewer/previews-store'
import { useEffect } from 'react'

/**
 * The viewers and the editors for a share of all packages, or null until they are there. The first use loads what the
 * packages give in the slot `core.previews`: before, a file of a package would have the viewer of core.
 *
 *     const previews = usePreviews()
 *     if (previews === null) return <LoadingState />
 *     return <SharedFile key={fileId} previews={previews} mimeType={mimeType} />
 *
 * `SharedFile` keeps the result until the file changes, because an entry that loads late gives another one:
 *
 *     const [editor] = useState(() => previews.shareEditorFor(mimeType))
 */
export function usePreviews(): Previews | null {
    const { isReady, previews } = usePreviewsStore()
    useEffect(() => {
        void loadGivenPreviews()
    }, [])
    return isReady ? previews : null
}
