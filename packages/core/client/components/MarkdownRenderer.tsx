import { blockTopSpace } from '@tinycld/core/client/internal/lib/markdown/marker-box'
import { costsTooMuch } from '@tinycld/core/client/internal/lib/markdown/parse-cost'
import { TokenRenderer } from '@tinycld/core/client/internal/lib/markdown/renderer'
import {
    headingRuleStyle,
    type MarkdownColors,
    markdownStyles,
} from '@tinycld/core/client/internal/lib/markdown/styles'
import { TaskTokenizer } from '@tinycld/core/client/internal/lib/markdown/task-list'
import { log } from '@tinycld/core/client/lib/logger'
import { isApplePlatform } from '@tinycld/core/client/lib/shortcuts/keys'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { type MarkdownPurpose, markdownScale } from '@tinycld/core/shared/lib/markdown-scale'
import {
    type ComponentProps,
    type ReactNode,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
} from 'react'
import { type FlatListProps, Text, View } from 'react-native'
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
     * this server opens in the app, and `https:`, `http:` and `mailto:` open outside. A file of this server and a link with
     * a token open outside too. Each other link does nothing. It can be a new function in each render.
     */
    onLinkPress?: LinkPressHandler
    /**
     * False for a link that a press must not follow, for a place with no app around the text: its words then show as
     * text, and no link. Give the same function in each render: a new one draws all again.
     */
    followsLink?: (href: string) => boolean
    /**
     * Writes `Ctrl`, `Shift` and `Alt` for `⌘`, `⇧` and `⌥` on a computer that is not from Apple, and not in code. It is
     * for the help. Turn it off for a text of a user, whose `⌘` must stay.
     */
    translateModifierKeys?: boolean
    /** Gives the first column of a table with keyboard shortcuts a fifth of the width. It is for the help. */
    shortcutTableHeuristic?: boolean
    /**
     * For a stored file, which needs a signed address. Give the same function in each render: a new one draws all again.
     * It does not get the address of another server: such a picture does not load, and its text shows in its place.
     */
    transformImageUri?: ImageUriTransform
    /** The largest height of an image, for a small place such as a comment. Without it, an image is as wide as the text. */
    imageMaxHeight?: number
    /**
     * The place of the text. `description` has the sizes of the editor, so a press that opens the editor moves nothing.
     * `compact` is for a comment.
     */
    purpose?: MarkdownPurpose
    /**
     * The level of the highest heading that a screen reader learns: give that of the heading above the text, so that no
     * heading of a user is above it. The sizes stay.
     */
    highestHeadingLevel?: number
}

function useMarkdownColors(): MarkdownColors {
    const text = useThemeColor('foreground')
    const muted = useThemeColor('muted-foreground')
    const link = useThemeColor('link')
    const codeBackground = useThemeColor('surface-secondary')
    const border = useThemeColor('border')
    return useMemo(
        () => ({ text, muted, link, codeBackground, border }),
        [text, muted, link, codeBackground, border]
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

type CellProps = ComponentProps<NonNullable<FlatListProps<ReactNode>['CellRendererComponent']>>

/**
 * The first block has nothing above it to be spaced from, as `.ProseMirror > :first-child` in the editor. The library
 * draws each block without its place in the text, so the cell of the first one takes its top margin away. The box of
 * each kind then starts where the editor starts it. In a code block and in a table, the letters stay some px lower, by
 * the space inside the box, and below a line the next text does.
 */
function BlockCell({ index, item, children, style, onLayout, onFocusCapture }: CellProps) {
    const atTop = index === 0 ? { marginTop: -blockTopSpace(item) } : null
    return (
        <View style={[style, atTop]} onLayout={onLayout} onFocusCapture={onFocusCapture}>
            {children}
        </View>
    )
}

// For the places of an editor. A help topic has no editor, and its first heading keeps its space.
const EDITED_LIST_PROPS = { ...LIST_PROPS, CellRendererComponent: BlockCell }

const PLAIN_TEXT = { paddingBottom: MARKDOWN_TRAILING_SPACE }

/**
 * Shows a Markdown text. It does not scroll: put it in a scroll view. A text that costs too much to parse shows as it is,
 * with its marks.
 */
export function MarkdownRenderer({
    body,
    onLinkPress,
    followsLink,
    translateModifierKeys = true,
    shortcutTableHeuristic = true,
    transformImageUri,
    imageMaxHeight,
    purpose = 'documentation',
    highestHeadingLevel = 1,
}: MarkdownRendererProps) {
    const colors = useMarkdownColors()
    const scale = markdownScale(purpose)
    const styles = useMemo(() => markdownStyles(colors, scale, purpose), [colors, scale, purpose])
    // The last handler, so that a new function in each render does not draw the text again
    const linkPress = useRef(onLinkPress)
    useLayoutEffect(() => {
        linkPress.current = onLinkPress
    }, [onLinkPress])
    // Null for a body that would stop the app. One renderer for each body: see `TokenRenderer`.
    const drawing = useMemo(
        () =>
            costsTooMuch(body)
                ? null
                : {
                      tokenizer: new TaskTokenizer(),
                      renderer: new TokenRenderer({
                          translatesKeys: translateModifierKeys && !isApplePlatform,
                          findsShortcutTables: shortcutTableHeuristic,
                          onLinkPress: href => linkPress.current?.(href),
                          followsLink,
                          transformImageUri,
                          imageMaxHeight,
                          textStyle: styles.text,
                          linkStyle: styles.link,
                          headingRuleStyle: headingRuleStyle(colors, scale),
                          listIndent: scale.listIndent,
                          bodySize: scale.bodySize,
                          highestHeadingLevel,
                          isEdited: purpose !== 'documentation',
                      }),
                  },
        [
            purpose,
            body,
            colors,
            styles,
            translateModifierKeys,
            shortcutTableHeuristic,
            followsLink,
            transformImageUri,
            imageMaxHeight,
            scale,
            highestHeadingLevel,
        ]
    )
    const isPlain = drawing === null
    useEffect(() => {
        if (isPlain) log.info('core.markdown', 'showed a text as plain text: it costs too much')
    }, [isPlain])

    if (drawing === null) {
        return (
            <Text selectable style={[styles.text, PLAIN_TEXT]}>
                {body}
            </Text>
        )
    }
    const listProps = purpose === 'documentation' ? LIST_PROPS : EDITED_LIST_PROPS
    return <Markdown value={body} styles={styles} flatListProps={listProps} {...drawing} />
}
