import { useFileSrc } from '@tinycld/core/client/internal/lib/editor/use-file-src'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { fileIdOf } from '@tinycld/core/shared/lib/editor/rich/authed-image'
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react'

interface PictureProps {
    src: string
    alt: string
    title?: string
    onError?: () => void
}

/** An image of the text. The text has only the id of a stored file, so the picture gets its signed URL here. */
export function AuthedImageView({ node }: ReactNodeViewProps<HTMLSpanElement>) {
    const text = (name: string) => String(node.attrs[name] ?? '')
    const picture = { src: text('src'), alt: text('alt'), title: text('title') || undefined }
    return (
        <NodeViewWrapper as="span" style={{ display: 'inline-block', lineHeight: 0 }}>
            <PictureOrText {...picture} />
        </NodeViewWrapper>
    )
}

function PictureOrText(props: PictureProps) {
    const db = useDb()
    if (fileIdOf(props.src) === null) return <Picture {...props} />
    // A public page has no user, and nobody else can read a stored file
    if (db === null) return <AltText alt={props.alt} />
    return <StoredPicture {...props} />
}

function StoredPicture({ src, ...props }: PictureProps) {
    const { url, renew } = useFileSrc(src)
    if (url === null) return <AltText alt={props.alt} />
    return <Picture {...props} src={url} onError={renew} />
}

/** Also with no text of its own, so that the reader knows that a picture is there. */
const AltText = ({ alt }: { alt: string }) => (
    <span style={{ lineHeight: 'normal' }}>{alt.trim() || 'Picture'}</span>
)

function Picture({ alt, ...props }: PictureProps) {
    return (
        <img {...props} alt={alt} draggable={false} style={{ maxWidth: '100%', height: 'auto' }} />
    )
}
