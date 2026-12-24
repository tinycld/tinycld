import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { DOCUMENT_HELD_BACK } from '@tinycld/core/client/internal/file-viewer/document-hold'
import { GenericPreview } from '@tinycld/core/client/internal/file-viewer/previews/GenericPreview'
import { TextPreview } from '@tinycld/core/client/internal/file-viewer/previews/TextPreview'
import type { ComponentType } from 'react'

type Viewer = ComponentType<PreviewProps>

const HeldBackCard = (props: PreviewProps) => (
    <GenericPreview {...props} reason={DOCUMENT_HELD_BACK} />
)

const HeldBackText = (props: PreviewProps) => <TextPreview {...props} reason={DOCUMENT_HELD_BACK} />

/** The viewers of core that can show the card. */
const WITH_REASON = new Map<Viewer, Viewer>([
    [GenericPreview, HeldBackCard],
    [TextPreview, HeldBackText],
])

/**
 * The viewer of core in the place of the one of a package that is held back: its card says why. It goes away with
 * `document-hold.ts`.
 */
export const heldBackPreview = (preview: Viewer): Viewer => WITH_REASON.get(preview) ?? preview
