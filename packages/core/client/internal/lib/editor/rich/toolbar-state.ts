import type { EditorToolbarState } from '@tinycld/core/client/lib/editor/types'
import type { Editor } from '@tiptap/core'

/** From the outside to the inside: the first level that is active is the one at the caret. */
const HEADING_LEVELS = [1, 2, 3, 4, 5, 6]

/** What the toolbar of a rich text editor shows as active. Without an editor nothing is. */
export function richToolbarStateOf(editor: Editor | null): EditorToolbarState {
    const isActive = (name: string, attributes?: Record<string, unknown>) =>
        editor?.isActive(name, attributes) ?? false
    const href: unknown = editor?.getAttributes('link').href
    return {
        isBoldActive: isActive('bold'),
        isItalicActive: isActive('italic'),
        isUnderlineActive: isActive('underline'),
        isBulletListActive: isActive('bulletList'),
        isOrderedListActive: isActive('orderedList'),
        isBlockquoteActive: isActive('blockquote'),
        isLinkActive: isActive('link'),
        isCodeActive: isActive('code'),
        isCodeBlockActive: isActive('codeBlock'),
        currentLink: typeof href === 'string' ? href : null,
        activeHeadingLevel: HEADING_LEVELS.find(level => isActive('heading', { level })) ?? null,
        isEmpty: editor?.isEmpty ?? true,
    }
}
