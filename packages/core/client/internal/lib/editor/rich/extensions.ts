import {
    createTriggerExtension,
    type TriggerConfig,
} from '@tinycld/core/client/lib/editor/rich/triggers'
import type { Extensions, Node, NodeViewRenderer } from '@tiptap/core'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import Placeholder from '@tiptap/extension-placeholder'
import { TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { CharacterCount } from '@tiptap/extensions'
import StarterKit from '@tiptap/starter-kit'
import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import { LinkShortcut } from './link-shortcut'
import type { ReportMarkdown } from './markdown-fallback'
import { MarkdownImage, MarkdownWithImages } from './markdown-images'
import {
    MarkdownBulletList,
    MarkdownListItem,
    MarkdownOrderedList,
    MarkdownTaskItem,
    MarkdownTaskList,
} from './markdown-lists'
import {
    CharacterReference,
    LiteralHtml,
    MarkdownCodeBlock,
    MarkdownTable,
    MarkTags,
    UnusedDefinition,
} from './markdown-readers'
import { MentionNode, setMentionLabels } from './mention-node'
import { PastedTableHeader } from './pasted-table'
import { awarenessForCarets, RoomForCaretNames } from './remote-carets'
import { SubmitShortcut } from './submit-shortcut'
import { UnreadableText } from './unreadable-text'

export interface RichEditorCollabOptions {
    /** The Y.Doc to bind to. Never construct one per editor — pass the room's. */
    document: Y.Doc
    /** Which top-level fragment of that doc this editor owns, e.g. `note:<id>`. */
    field: string
    /** Room awareness. Supplying it (with `user`) turns on collaborator carets. */
    awareness?: Awareness
    /**
     * Caret identity. Must be the same {id,name,color} shape presence publishes:
     * CollaborationCaret overwrites `awareness.user` on mount, so a different
     * shape here makes the local user vanish from every avatar row.
     */
    user?: { id: string; name: string; color: string }
}

export interface BuildRichEditorExtensionsOptions {
    placeholder?: string
    characterLimit?: number
    onSubmitShortcut?: () => void
    /** ⌘/Ctrl+K handler; returns true when it handled the key. See LinkShortcut. */
    onLinkShortcut?: () => boolean
    collab?: RichEditorCollabOptions
    /**
     * Custom renderer for image nodes. An option rather than baked in because
     * the renderer is environment-specific (React node view on web, another
     * inside the WebView page) and this builder must stay importable from both.
     */
    imageNodeView?: NodeViewRenderer
    /**
     * Takes the place of the image node of core, for a feature with an editor of its own. It extends `EditorImage` and
     * keeps its name. With `inline: true` and `group: 'inline'`, an image stays in its line.
     *
     * `useRichEditor` does not have this option: the page of the native editor is built before the app runs, so it would
     * have another schema than the web.
     */
    imageNode?: Node
    /**
     * Character-triggered autocompletes (`@` mentions, and whatever wants the
     * same shape later). Built here rather than added by the caller so BOTH
     * platforms get them from the one schema — the native editor is a prebuilt
     * WebView bundle, so a plugin a package adds at runtime would exist on web
     * and silently not on native. See triggers.ts.
     */
    triggers?: TriggerConfig[]
    /**
     * Gets the error when the editor cannot read a Markdown, or shows a part of it as plain text. Without it, the window
     * gets the error.
     */
    onMarkdownError?: ReportMarkdown
    /** A lower limit of the cost of a Markdown than that of the web. */
    maxMarkdownWork?: number
}

/**
 * The single source of the editor schema, shared by the web hook and the
 * WebView bundle.
 *
 * Sharing one builder is not tidiness: a node present on one platform and
 * absent on the other silently drops attributes when a document crosses between
 * them.
 *
 * Every node type here is load-bearing for data preservation, verified by
 * round-tripping real content: with a bare StarterKit, task lists lose their
 * checkboxes, GFM tables vanish entirely, and images degrade to their alt text.
 * Table and image editing UI is deliberately absent for now — the schema must
 * still carry them so existing descriptions survive being opened.
 */
export function buildRichEditorExtensions(
    options: BuildRichEditorExtensionsOptions = {}
): Extensions {
    const {
        placeholder,
        characterLimit,
        onSubmitShortcut,
        onLinkShortcut,
        collab,
        imageNodeView,
        imageNode = MarkdownImage,
        triggers,
        onMarkdownError,
        maxMarkdownWork,
    } = options

    const extensions: Extensions = [
        StarterKit.configure({
            link: { openOnClick: false },
            // The nodes of `markdown-lists.ts` and `markdown-readers.ts` take their place.
            codeBlock: false,
            bulletList: false,
            orderedList: false,
            listItem: false,
            // Yjs owns history under collaboration; StarterKit's would undo
            // other people's edits.
            undoRedo: collab ? false : undefined,
            // No phantom paragraph after a trailing list or table.
            //
            // TrailingNode INSERTS a real paragraph into the document whenever
            // the last node is not one — `tr.insert(endPosition, type.create())`
            // — so it is not a rendering artifact that could be styled away. It
            // cost a full line plus its gap (25px) on every surface whose body
            // ends in a list, which is height the rendered markdown does not
            // have: opening such a comment for editing pushed everything below
            // it down, and closing it pulled them back up.
            //
            // Its purpose is to leave the caret somewhere to go after a trailing
            // block. Gapcursor, also in StarterKit and left enabled, already
            // does that — it puts a real cursor position after the last node —
            // so nothing is lost by not also materialising a paragraph.
            trailingNode: false,
        }),
        MarkdownBulletList,
        MarkdownOrderedList,
        MarkdownListItem,
        MarkdownTaskList,
        MarkdownTaskItem.configure({ nested: true }),
        MarkdownCodeBlock,
        MarkdownTable,
        TableRow,
        TableHeader,
        TableCell,
        PastedTableHeader,
        MarkTags,
        CharacterReference,
        UnusedDefinition,
        LiteralHtml,
        UnreadableText,
        imageNodeView ? imageNode.extend({ addNodeView: () => imageNodeView }) : imageNode,
        Placeholder.configure({ placeholder: placeholder ?? '' }),
        MarkdownWithImages.configure({
            ...(onMarkdownError && { onError: onMarkdownError }),
            maxWork: maxMarkdownWork,
        }),
    ]

    if (typeof characterLimit === 'number') {
        extensions.push(CharacterCount.configure({ limit: characterLimit }))
    }
    if (onSubmitShortcut) {
        extensions.push(SubmitShortcut.configure({ onSubmit: onSubmitShortcut }))
    }
    if (onLinkShortcut) {
        extensions.push(LinkShortcut.configure({ onLink: onLinkShortcut }))
    }
    for (const trigger of triggers ?? []) {
        extensions.push(createTriggerExtension(trigger))
    }
    const mentions = triggers?.filter(trigger => trigger.insertsMentionNode) ?? []
    if (mentions.length > 0) {
        for (const trigger of mentions) setMentionLabels(trigger.id, trigger.allItems)
        extensions.push(MentionNode.configure({ triggerIds: mentions.map(trigger => trigger.id) }))
    }
    if (collab) {
        extensions.push(Collaboration.configure({ document: collab.document, field: collab.field }))
        if (collab.awareness && collab.user) {
            extensions.push(
                CollaborationCaret.configure({
                    // The one place for web and for the native page where the states of others come in
                    provider: {
                        awareness: awarenessForCarets(
                            collab.awareness,
                            collab.document,
                            collab.field
                        ),
                    },
                    user: collab.user,
                }),
                RoomForCaretNames
            )
        }
    }
    return extensions
}
