import type { EditorMount } from '@tinycld/core/client/lib/editor/editor-mount'
import type { LucideIcon } from 'lucide-react-native'
import type { ComponentType, ReactNode } from 'react'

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
    /**
     * Gives a new address when `url` failed, or null. For a `url` that ends after some time. With it, `fileId` is any text
     * that names the file, and another `url` with the same `fileId` is the same file.
     */
    renewUrl?: () => Promise<string | null>
    /** The record that holds the file, for an action such as "Open". */
    record?: { collection: string; id: string }
}

export interface PreviewProps {
    source: FilePreviewSource
    onClose: () => void
    onNext?: () => void
    onPrevious?: () => void
    /** In the place of `downloadFile`, for a viewer that has a download button of its own. */
    onDownload?: () => void | Promise<void>
}

export interface ThumbnailProps {
    source: FilePreviewSource
    size?: number
}

export interface PreviewRegistryEntry {
    preview: ComponentType<PreviewProps>
    /** The CSS for the HTML that the server makes of this type, for a place that shows it with no `preview`. */
    htmlCss?: string
}

/** The editor of a package for a shared document. The page of the share gives the mount. */
export interface ShareEditorEntry {
    component: ComponentType<{ mount: EditorMount }>
}

/**
 * The path of the route of a package that makes HTML of a file, with its query, such as `/api/widgets/render/7`. The
 * options are those of the caller of `useRenderedHtml`. Never put a token in it.
 */
export type RenderedHtmlAddress = (
    source: FilePreviewSource,
    options: Record<string, string>
) => string

/** The viewers and the editors of core and of all packages, as `usePreviews` gives them. */
export interface Previews {
    /**
     * The viewer of a type. The full type wins over the group, and the group over `*`. Each viewer of a package wins over
     * the ones of core. A place that shows a file keeps the viewer until the file changes: an entry that loads late gives
     * another one.
     */
    previewFor: (mimeType: string) => PreviewRegistryEntry
    /**
     * The editor of a type, or undefined. A place keeps it until the file changes, as with `previewFor`: another editor
     * would throw away what the user types.
     */
    shareEditorFor: (mimeType: string) => ShareEditorEntry | undefined
}

export interface PreviewActionContext {
    /** Closes the preview. An action that goes to another page calls it, because the preview is above that page. */
    close: () => void
}

export interface PreviewActionDialogProps {
    /** The file of the preview, with its type in lower case and with no parameters. */
    file: FilePreviewSource
    /** Closes the dialog. The preview stays. */
    onClose: () => void
}

/** A press does something at once, or opens a dialog. Never both. */
type PreviewActionPress =
    | {
          onPress: (source: FilePreviewSource, context: PreviewActionContext) => void
          dialog?: never
      }
    | {
          /**
           * A component, which draws a `Dialog` of core with `isOpen`. The preview mounts it at a press and removes it on
           * `onClose`, on another file, and when the action or the preview goes away. It stays the one of the press, so it
           * gets its data with hooks and not from the function around it.
           */
          dialog: (props: PreviewActionDialogProps) => ReactNode
          onPress?: never
      }

/** A button that a package adds to the toolbar of the preview. */
export type PreviewAction = PreviewActionPress & {
    /** The React key. */
    id: string
    icon: LucideIcon
    /** The tooltip, and the name for a screen reader. */
    label: string
    /** True while the action runs: the button is then disabled. */
    isPending?: boolean
    /** The files that have the button. With none, each file has it. The type is in lower case, with no parameters. */
    isApplicable?: (source: FilePreviewSource) => boolean
}

/** A module that loads when a file needs it, with a component as its default export: `() => import('./CsvPreview')`. */
export type LoadPart<Props extends object> = () => Promise<{ default: ComponentType<Props> }>

/**
 * The default export of an entry of the slot `core.previews`: what a package shows of its files. The module of the entry
 * loads before the first preview of any file, so it is small and has the parts only as `load`.
 */
export interface PreviewContribution {
    /** By the type (`text/csv`), the group (`image/*`), or `*` for all. */
    previews?: Record<string, { load: LoadPart<PreviewProps>; htmlCss?: string }>
    /** By the full type. */
    shareEditors?: Record<string, { load: LoadPart<{ mount: EditorMount }> }>
    /** By the full type. `useRenderedHtml` and `fetchRenderedHtml` ask this address. */
    renderedHtml?: Record<string, RenderedHtmlAddress>
    /** By an id with the name of the package, such as `widgets.open`. Each function is a hook, as `registerPreviewAction` says. */
    actions?: Record<string, () => PreviewAction>
}
