import { attributeOf } from '@tinycld/core/client/internal/lib/editor/rich/dom-reads'
import {
    type MentionAttrs,
    readMentionToken,
    serializeMentionToken,
    TOKEN_PATTERN,
} from '@tinycld/core/shared/internal/lib/mention-token'
import { type JSONContent, mergeAttributes, Node, nodeInputRule } from '@tiptap/core'
import type { Mark, NodeType } from '@tiptap/pm/model'
import { type EditorState, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'

// The `[[@<userId>|<name>]]` mention token, as an editor node.
//
// The token is the WIRE format: the ID is what the server reads to know who
// the text mentions, and being id-based is what lets a mention
// survive the person renaming themselves. What it must NOT be is what someone
// reads while typing — before this node existed the picker inserted the token
// as literal text, so choosing a colleague put `[[@9rsya4ylg4y2vkp]]` in the
// middle of the sentence.
//
// So: id in the document, name on the screen. The node holds both, renders the
// label, and serializes back to the token.
//
// The NAME half is a display fallback, and it is why a mention stays readable
// when the id cannot be resolved — the person left the group of people who see
// the text, or the roster has not loaded yet. Leaving it does not un-say the
// sentence that named you. The live roster still wins when it has an answer, so
// a rename is reflected without rewriting stored documents. The name is optional
// on the wire: a token with no name is `[[@id]]`.
//
// It is an ATOM. A mention is one indivisible thing — arrow keys step over it,
// backspace removes the whole mention rather than eating the name a letter at a
// time, and no one can edit the label into disagreeing with the id it carries.
//
// Defined in the shared builder, so the schema is identical on web and inside
// the WebView bundle. A node present on one platform and missing on the other
// silently drops its attributes when a document crosses between them, which for
// a mention would mean losing the id and with it the notification.

export interface MentionNodeOptions {
    /**
     * The triggers whose rosters name these mentions. An editor has one mention
     * node for all of them: a schema has one node of a name.
     *
     * Ids rather than a resolver function, deliberately. The native editor is a
     * PREBUILT WebView bundle, so a closure cannot cross into it — the same
     * constraint that made TriggerConfig declarative. The roster is already
     * pushed into the page and kept current there, so both platforms look the
     * label up in that one store and cannot disagree about it.
     */
    triggerIds: string[]
    HTMLAttributes?: Record<string, unknown>
}

/** Shown when an id resolves to nobody. */
const UNKNOWN_LABEL = 'someone'

/**
 * The roster a mention's label comes from, registered per trigger id.
 *
 * A module-global map for the same reason the page's trigger-items store is
 * one: `renderHTML` runs inside a ProseMirror transaction rather than a React
 * render, so it needs the current roster synchronously and has no component to
 * subscribe with. Both platforms populate this from the same roster they
 * already push to the picker, so the name in the document and the name in the
 * list cannot disagree.
 */
const rosters = new Map<string, Map<string, string>>()

/**
 * Editors waiting to redraw when a roster changes.
 *
 * The roster almost always arrives AFTER the document: on native it is pushed
 * over the bridge once the page is ready, and on web it comes from a live query
 * that resolves after mount. By then every mention has already rendered — with
 * an empty roster, so all of them say "@someone" — and ProseMirror will not
 * redraw a node whose attributes have not changed. The label is derived, not
 * stored, so nothing about the node ever does change and the stale text stays
 * on screen for the life of the mount. These listeners are what close that gap.
 */
const rosterListeners = new Set<() => void>()

/** Subscribe to roster changes. Returns the unsubscribe function. */
export function onMentionLabelsChange(listener: () => void): () => void {
    rosterListeners.add(listener)
    return () => {
        rosterListeners.delete(listener)
    }
}

/** Publish the id→label map a trigger's mentions should render with. */
export function setMentionLabels(triggerId: string, items: { id: string; label: string }[]): void {
    const next = new Map(items.map(item => [item.id, item.label]))
    const prev = rosters.get(triggerId)
    // Skip the redraw when nothing a mention renders actually changed — the
    // roster re-emits on unrelated writes, and forcing a redraw per emission
    // would fight the caret.
    if (prev && prev.size === next.size && [...next].every(([k, v]) => prev.get(k) === v)) {
        return
    }
    rosters.set(triggerId, next)
    for (const listener of rosterListeners) listener()
}

/**
 * The name to show for a mention.
 *
 * The roster wins when it has the id — it is live, so a rename shows up
 * immediately. The name CARRIED BY THE TOKEN is the fallback, which is what
 * makes a mention readable when the roster cannot answer: the person left, or
 * (on native) the roster simply has not arrived yet. UNKNOWN_LABEL is the last
 * resort, for a token with no name.
 */
export function lookupLabel(triggerIds: string[], userId: string, fallbackName?: string): string {
    for (const triggerId of triggerIds) {
        const label = rosters.get(triggerId)?.get(userId)
        if (label) return label
    }
    return fallbackName || UNKNOWN_LABEL
}

/** Forgets each name: for the change of the user, and between tests. */
export function resetMentionLabels(): void {
    rosters.clear()
}

/**
 * The document with each mention as its token. The next editor can have no mention node, and it would then refuse the
 * whole document. One that has the node makes nodes of the tokens again.
 */
export function mentionsAsText({ content, ...node }: JSONContent): JSONContent {
    if (node.type === MentionNode.name) {
        const { userId, name } = node.attrs ?? {}
        const text = serializeMentionToken(String(userId ?? ''), name || undefined)
        return { type: 'text', marks: node.marks, text }
    }
    return content ? { ...node, content: content.map(mentionsAsText) } : node
}

/** The change that makes a node of each token in the text, or `null` if there is none. */
function replaceTokens(state: EditorState, type: NodeType): Transaction | null {
    const replacements: {
        from: number
        to: number
        attrs: MentionAttrs
        marks: readonly Mark[]
    }[] = []
    state.doc.descendants((node, pos, parent) => {
        if (!node.isText || !node.text) return
        // A token in code is text that someone shows. A node
        // there also cuts the code in two.
        const isInCode = parent?.type.spec.code || node.marks.some(mark => mark.type.spec.code)
        if (isInCode) return
        for (const match of node.text.matchAll(new RegExp(TOKEN_PATTERN.source, 'g'))) {
            const from = pos + match.index
            const to = from + match[0].length
            replacements.push({ from, to, attrs: readMentionToken(match), marks: node.marks })
        }
    })
    if (replacements.length === 0) return null

    const { tr } = state
    // Applied back-to-front so each replacement's positions are
    // still valid — an earlier one would shift everything after it.
    for (const { from, to, attrs, marks } of replacements.reverse()) {
        tr.replaceWith(from, to, type.create(attrs, null, marks))
    }
    // Not an edit the user made: keeping it out of the undo
    // stack stops their first undo being spent on our rewrite.
    return tr.setMeta('addToHistory', false)
}

export const MentionNode = Node.create<MentionNodeOptions>({
    name: 'tinycldMention',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,
    // Nothing inside to edit — the label is derived from the id, not stored.
    draggable: false,

    addOptions() {
        return { triggerIds: [], HTMLAttributes: {} }
    },

    addStorage() {
        return { unsubscribeRoster: undefined as (() => void) | undefined }
    },

    addAttributes() {
        return {
            userId: {
                default: null,
                parseHTML: element => attributeOf(element, 'data-mention-id'),
                renderHTML: attributes =>
                    attributes.userId ? { 'data-mention-id': attributes.userId } : {},
            },
            // The name as it stood when the mention was written. Display only —
            // the roster overrides it whenever it can, so a rename is reflected
            // without rewriting stored documents. Kept on the node so it
            // survives into the serialized token.
            name: {
                default: null,
                parseHTML: element => attributeOf(element, 'data-mention-name'),
                renderHTML: attributes =>
                    attributes.name ? { 'data-mention-name': attributes.name } : {},
            },
        }
    },

    parseHTML() {
        return [{ tag: 'span[data-mention-id]' }]
    },

    renderHTML({ node, HTMLAttributes }) {
        const userId = String(node.attrs.userId ?? '')
        const name = node.attrs.name ? String(node.attrs.name) : undefined
        const label = lookupLabel(this.options.triggerIds, userId, name)
        return [
            'span',
            mergeAttributes(
                { 'data-mention-id': userId, class: 'tinycld-mention' },
                this.options.HTMLAttributes ?? {},
                HTMLAttributes
            ),
            `@${label}`,
        ]
    },

    // What the editor shows for the node in a plain-text context (copy, the
    // character counter). The name, not the id — the id is not prose.
    renderText({ node }) {
        const name = node.attrs.name ? String(node.attrs.name) : undefined
        return `@${lookupLabel(this.options.triggerIds, String(node.attrs.userId ?? ''), name)}`
    },

    /**
     * Make nodes of the tokens in the INITIAL content. The plugin below sees
     * only changes, and the first content is no change. `mount` comes directly
     * after the view exists, before anyone can type.
     *
     * With `preventUpdate`, because nobody edited the text: an update would
     * save it.
     */
    onBeforeCreate() {
        this.editor.on('mount', ({ editor }) => {
            const transaction = replaceTokens(editor.state, this.type)
            if (transaction) editor.view.dispatch(transaction.setMeta('preventUpdate', true))
        })
    },

    /**
     * Redraw this editor's mentions when the roster changes.
     *
     * A no-op transaction is enough: ProseMirror re-renders the nodes it
     * touches, and `renderHTML` reads the label fresh from the roster. Cheap
     * because setMentionLabels only notifies on an actual change.
     *
     * `setMeta('addToHistory', false)` keeps this out of the undo stack — a
     * roster arriving is not an edit the user made, and without it their first
     * undo would be spent on our redraw.
     */
    onCreate() {
        this.storage.unsubscribeRoster = onMentionLabelsChange(() => {
            const { view } = this.editor
            if (!view || view.isDestroyed) return
            view.dispatch(view.state.tr.setMeta('addToHistory', false))
        })
    },

    onDestroy() {
        ;(this.storage.unsubscribeRoster as (() => void) | undefined)?.()
    },

    /**
     * Turn a token into a node when someone types its last character. An input
     * rule runs only on typing; the plugin below changes a token that arrives
     * in another way.
     */
    addInputRules() {
        return [
            nodeInputRule({
                find: new RegExp(`${TOKEN_PATTERN.source}$`),
                type: this.type,
                getAttributes: readMentionToken,
            }),
        ]
    },

    /**
     * Convert token TEXT that arrives in the document into mention nodes.
     *
     * The input rule above only fires while typing, so it covers a mention
     * someone writes and nothing that was LOADED — an existing comment opened
     * showing the raw `[[@id|Name]]`. This plugin closes that gap wherever the
     * text comes from: setContent on open, a Yjs update from a collaborator, a
     * paste.
     *
     * It works on the document rather than on the markdown string, which is the
     * important part. Rewriting the source into HTML before parsing seemed
     * simpler and was actively dangerous: the markdown parsers on the two
     * platforms treat an inline `<span>` differently, so on native the markup
     * survived as literal text, and the next blur SAVED it — turning a comment
     * into `Hi @admin@admin&lt;/span&gt;`. Never round-trip user content through
     * a second syntax to solve a parsing problem.
     */
    addProseMirrorPlugins() {
        const type = this.type
        return [
            new Plugin({
                key: new PluginKey(`${this.name}_textToNode`),
                appendTransaction: (_transactions, _oldState, newState) =>
                    replaceTokens(newState, type),
            }),
        ]
    },

    /**
     * Serialize back to the wire token.
     *
     * This is the half that makes a mention PERSIST. The editor stores markdown,
     * and an atom node the serializer does not recognize contributes nothing —
     * so without this the mention renders correctly, and then silently vanishes
     * the moment the description round-trips through markdown. (It has to be
     * `renderMarkdown` on the extension config: @tiptap/markdown reads
     * `markdownName` / `parseMarkdown` / `renderMarkdown` off the config, not
     * out of `addStorage`.)
     */
    renderMarkdown(node: { attrs?: Record<string, unknown> }) {
        return serializeMentionToken(
            String(node.attrs?.userId ?? ''),
            node.attrs?.name ? String(node.attrs.name) : undefined
        )
    },
})
