import type { MarkdownPurpose, MarkdownScale } from '@tinycld/core/shared/lib/markdown-scale'
import { Platform, type TextStyle } from 'react-native'
import type { MarkedStyles } from 'react-native-marked'

export interface MarkdownColors {
    text: string
    muted: string
    link: string
    codeBackground: string
    border: string
}

const MONOSPACE = Platform.select({ ios: 'Menlo', default: 'monospace' })

/** The line below a heading of the first two levels, for a text with such lines. */
export const headingRuleStyle = (
    colors: MarkdownColors,
    scale: MarkdownScale
): TextStyle | undefined =>
    scale.headingRule
        ? { borderBottomColor: colors.border, borderBottomWidth: 1, paddingBottom: 4 }
        : undefined

// The styles go on top of the ones of the library, so each value of the library that is wrong here has its own line.
export function markdownStyles(
    colors: MarkdownColors,
    scale: MarkdownScale,
    purpose: MarkdownPurpose
): MarkedStyles {
    const body: TextStyle = {
        color: colors.text,
        fontSize: scale.bodySize,
        lineHeight: scale.bodyLineHeight,
    }
    // The ratio of the body, as in the editor, which has no line height of its own for a heading
    const lineRatio = scale.bodyLineHeight / scale.bodySize
    const heading = (level: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'): TextStyle => {
        const { size, weight, marginTop, marginBottom } = scale[level]
        return {
            color: colors.text,
            fontSize: size,
            lineHeight: Math.round(size * lineRatio),
            fontWeight: weight,
            marginTop,
            marginBottom,
        }
    }
    // The library gives the style of a heading to each word in it too, and on web each one would draw a line of its own. So
    // the renderer draws the line: see `headingRuleStyle`.
    const noRule: TextStyle = { borderBottomWidth: 0, paddingBottom: 0 }
    // In a comment, a small heading is only a word with weight, and gray would make it less than the text around it
    const small: TextStyle = purpose === 'documentation' ? { color: colors.muted } : {}
    // The user edits such a text in its place, and a quote and a line must not move it then. The values of the editor:
    // `EDITOR_CONTENT_STYLES`
    const isEdited = purpose !== 'documentation'
    const editorSpace = { marginTop: scale.paragraphSpacing, marginBottom: 0 }

    return {
        text: body,
        // A top margin only: React Native adds the margins of two blocks, and CSS does not
        paragraph: { marginTop: scale.paragraphSpacing, paddingVertical: 0 },
        em: { ...body, fontStyle: 'italic' },
        strong: { ...body, fontWeight: '600' },
        strikethrough: body,
        link: {
            ...body,
            color: colors.link,
            // Without a value, and not `normal`: a link in italic text is italic. The key takes away the one of the library.
            fontStyle: undefined,
            textDecorationLine: 'underline',
        },
        h1: { ...heading('h1'), ...noRule },
        h2: { ...heading('h2'), ...noRule },
        h3: heading('h3'),
        h4: heading('h4'),
        h5: { ...heading('h5'), ...small },
        h6: { ...heading('h6'), ...small },
        codespan: {
            color: colors.text,
            backgroundColor: colors.codeBackground,
            fontFamily: MONOSPACE,
            fontSize: 13,
            fontStyle: 'normal',
            fontWeight: '400',
            lineHeight: scale.bodyLineHeight,
            paddingHorizontal: 4,
            borderRadius: 4,
        },
        code: {
            backgroundColor: colors.codeBackground,
            borderRadius: 6,
            padding: 12,
            borderWidth: 1,
            borderColor: colors.border,
            marginTop: scale.paragraphSpacing,
        },
        codeText: { color: colors.text, fontFamily: MONOSPACE, fontSize: 13, lineHeight: 20 },
        blockquote: {
            borderLeftWidth: 3,
            borderLeftColor: colors.border,
            paddingLeft: isEdited ? 16 : 12,
            ...(isEdited ? editorSpace : { marginVertical: 8 }),
            // The library makes a quote paler, and a link in it is then hard to read
            opacity: 1,
        },
        hr: {
            borderBottomColor: colors.border,
            borderBottomWidth: 1,
            ...(isEdited ? editorSpace : { marginVertical: 12 }),
        },
        // Only the text of an item, and no margin: the library also gives this to the marker
        li: body,
        // `MarkdownTable` draws the lines itself
        table: { borderColor: colors.border, borderWidth: 0, marginTop: scale.paragraphSpacing },
        tableCell: { padding: 8 },
    }
}
