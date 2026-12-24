import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import type { PreviewProps, Previews } from '@tinycld/core/client/file-viewer/types'
import { usePreviews } from '@tinycld/core/client/file-viewer/use-previews'
import { fileKeyOf } from '@tinycld/core/client/internal/file-viewer/file-key'
import { PartBoundary } from '@tinycld/core/client/internal/file-viewer/PartBoundary'
import { PreviewFailure } from '@tinycld/core/client/internal/file-viewer/PreviewFailure'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'
import { useState } from 'react'

/** The viewer of a file, with no toolbar: for the preview above a page, and for the page of a share link. */
export function PreviewBody(preview: PreviewProps) {
    const previews = usePreviews()
    // Another file mounts it again. With the type: the viewer is for it, and a file can get another type under the same id
    const file = `${plainMimeType(preview.source.mimeType)} ${fileKeyOf(preview.source)}`
    return <OneFile key={file} previews={previews} {...preview} />
}

function OneFile({ previews, ...preview }: PreviewProps & { previews: Previews | null }) {
    const [attempt, setAttempt] = useState(0)
    if (previews === null) return <LoadingState />
    const failure = <PreviewFailure {...preview} onRetry={() => setAttempt(attempt + 1)} />
    return (
        <PartBoundary key={attempt} part={preview.source.mimeType} fallback={failure}>
            <Viewer previews={previews} {...preview} />
        </PartBoundary>
    )
}

function Viewer({ previews, ...preview }: PreviewProps & { previews: Previews }) {
    // Kept for this mount: an entry of a package that loads late must not take the place of an open viewer
    const [{ preview: Preview }] = useState(() => previews.previewFor(preview.source.mimeType))
    return <Preview {...preview} />
}
