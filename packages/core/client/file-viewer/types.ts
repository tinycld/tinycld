import type { EditorMount } from '@tinycld/core/client/lib/editor/editor-mount'
import type { LucideIcon } from 'lucide-react-native'
import type { ComponentType } from 'react'

/** What the viewer must know of a file. Each package makes it from its own record. */
export interface FilePreviewSource {
    fileId: string
    /** The name for the user. It can be any text: a download makes a safe file name of it. */
    displayName: string
    mimeType: string
    size: number
    /** A stored file that shows this one in a list, such as a picture of the first page of a PDF. */
    thumbnailFileId?: string
    /** A size of the `thumbs` of the field, such as `200x200`. With none, an image shows an icon in a list. */
    thumbnailSize?: string
    /** An address that needs no sign-in, for a shared file. It replaces `fileId`. On native it must be a full one. */
    url?: string
    /** The record that holds the file, for an action such as "Open". */
    record?: { collection: string; id: string }
}

export interface PreviewProps {
    source: FilePreviewSource
    onClose: () => void
    onNext?: () => void
    onPrevious?: () => void
}

export interface ThumbnailProps {
    source: FilePreviewSource
    size?: number
}

export interface PreviewRegistryEntry {
    thumbnail?: ComponentType<ThumbnailProps>
    preview: ComponentType<PreviewProps>
    /** The CSS for the HTML that the server makes of this type, for a place that shows it with no `preview`. */
    htmlCss?: string
}

/** The editor of a package for a shared document. The page of the share gives the mount. */
export interface ShareEditorEntry {
    component: ComponentType<{ mount: EditorMount }>
}

export interface PreviewActionContext {
    /** Closes the preview. An action that goes to another page calls it, because the preview is above that page. */
    close: () => void
}

/** A button that a package adds to the toolbar of the preview. */
export interface PreviewAction {
    /** The React key. */
    id: string
    icon: LucideIcon
    /** The tooltip, and the name for a screen reader. */
    label: string
    /** True while the action runs: the button is then disabled. */
    isPending?: boolean
    /** The files that have the button. With none, each file has it. */
    isApplicable?: (source: FilePreviewSource) => boolean
    onPress: (source: FilePreviewSource, context: PreviewActionContext) => void
}
