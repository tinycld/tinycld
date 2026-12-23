import { TokenRenderer } from '@tinycld/core/client/internal/lib/markdown/renderer'
import {
    type MarkdownColors,
    markdownStyles,
} from '@tinycld/core/client/internal/lib/markdown/styles'
import { isApplePlatform } from '@tinycld/core/client/lib/shortcuts/keys'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { type MarkdownPurpose, markdownScale } from '@tinycld/core/shared/lib/markdown-scale'
import { useMemo } from 'react'
import Markdown from 'react-native-marked'

/** A handler of a link press. True means that it did the work, and that nothing else opens the link. */
export type LinkPressHandler = (href: string) => boolean | undefined

/** Gives the address that loads, for the address of an image in the text. */
export type ImageUriTransform = (uri: string) => string

/**
 * The space below the last block. A screen that puts an editor in the place of the text must keep the same space, or all
 * that is below it moves.
 */
export const MARKDOWN_TRAILING_SPACE = 8

interface MarkdownRendererProps {
    body: string
    /**
     * Gets each link first. Without it, or when it does not return true, a `help://` link opens its topic, an address of
     * this server opens in the app, and `https:`, `http:` and `mailto:` open outside. Each other link does nothing.
     */
    onLinkPress?: LinkPressHandler
    /**
     * Writes `Ctrl`, `Shift` and `Alt` for `⌘`, `⇧` and `⌥` on a computer that is not from Apple, and not in code. It is
     * for the help. Turn it off for a text of a user, whose `⌘` must stay.
     */
    translateModifierKeys?: boolean
    /** Gives the first column of a table with keyboard shortcuts a fifth of the width. It is for the help. */
    shortcutTableHeuristic?: boolean
    /** For a stored file, which needs a signed address. Give the same function in each render: a new one draws all again. */
    transformImageUri?: ImageUriTransform
    /** The largest height of an image, for a small place such as a comment. Without it, an image is as wide as the text. */
    imageMaxHeight?: number
    /**
     * The place of the text. `description` has the sizes of the editor, so a press that opens the editor moves nothing.
     * `compact` is for a comment.
     */
    purpose?: MarkdownPurpose
}

function useMarkdownColors(): MarkdownColors {
    const text = useThemeColor('foreground')
    const muted = useThemeColor('muted-foreground')
    // Not `accent`, which is a background: in the light theme it is nearly white
    const codeText = useThemeColor('primary')
    const link = useThemeColor('link')
    const codeBackground = useThemeColor('surface-secondary')
    const border = useThemeColor('border')
    return useMemo(
        () => ({ text, muted, codeText, link, codeBackground, border }),
        [text, muted, codeText, link, codeBackground, border]
    )
}

// The library gives the list a background from the theme of the device, which is not the theme of the app. It would also
// cover what is behind it.
const LIST_PROPS = {
    initialNumToRender: 8,
    scrollEnabled: false,
    contentContainerStyle: { paddingBottom: MARKDOWN_TRAILING_SPACE },
    style: { backgroundColor: 'transparent' },
}

/**
 * Shows a Markdown text. It does not scroll: put it in a scroll view.
 *
 * For native only until G79 of `FERROBASE-GAPS.md` closes: on web `react-native-marked` throws when it shows.
 */
export function MarkdownRenderer({
    body,
    onLinkPress,
    translateModifierKeys = true,
    shortcutTableHeuristic = true,
    transformImageUri,
    imageMaxHeight,
    purpose = 'documentation',
}: MarkdownRendererProps) {
    const colors = useMarkdownColors()
    const scale = markdownScale(purpose)
    const styles = useMemo(() => markdownStyles(colors, scale, purpose), [colors, scale, purpose])
    const renderer = useMemo(
        () =>
            new TokenRenderer({
                translatesKeys: translateModifierKeys && !isApplePlatform,
                findsShortcutTables: shortcutTableHeuristic,
                onLinkPress,
                transformImageUri,
                imageMaxHeight,
                listIndent: scale.listIndent,
                bodySize: scale.bodySize,
            }),
        [
            translateModifierKeys,
            shortcutTableHeuristic,
            onLinkPress,
            transformImageUri,
            imageMaxHeight,
            scale,
        ]
    )
    return <Markdown value={body} styles={styles} renderer={renderer} flatListProps={LIST_PROPS} />
}
