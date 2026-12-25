import type {
    ImageUriTransform,
    LinkPressHandler,
} from '@tinycld/core/client/components/MarkdownRenderer'
import {
    imageAddress,
    isSvgAddress,
} from '@tinycld/core/client/internal/lib/markdown/image-address'
import { openLink } from '@tinycld/core/client/internal/lib/markdown/links'
import {
    ImageLabel,
    MarkdownImage,
    PictureWords,
} from '@tinycld/core/client/internal/lib/markdown/MarkdownImage'
import { MarkdownLink, PictureLink } from '@tinycld/core/client/internal/lib/markdown/MarkdownLink'
import {
    firstTopMargin,
    markerBoxWidth,
} from '@tinycld/core/client/internal/lib/markdown/marker-box'
import { proseText } from '@tinycld/core/client/internal/lib/markdown/prose'
import { looksLikeShortcutTable } from '@tinycld/core/client/internal/lib/markdown/shortcut-table'
import { TaskMark } from '@tinycld/core/client/internal/lib/markdown/TaskMark'
import { MarkdownTable } from '@tinycld/core/client/internal/lib/markdown/table'
import { DONE, NOT_DONE } from '@tinycld/core/client/internal/lib/markdown/task-list'
import { getResolvedAddress } from '@tinycld/core/client/lib/server-address'
import { cloneElement, isValidElement, type ReactNode } from 'react'
import { type ImageStyle, Text, type TextStyle, View, type ViewStyle } from 'react-native'
import { Renderer } from 'react-native-marked'

type Content = string | ReactNode[]

interface TokenRendererOptions {
    /** True to write `Ctrl+` for `⌘`: not on an Apple computer, and not for a text of a user. */
    translatesKeys: boolean
    findsShortcutTables: boolean
    onLinkPress?: LinkPressHandler
    followsLink?: (href: string) => boolean
    transformImageUri?: ImageUriTransform
    imageMaxHeight?: number
    /** For the words in the place of a picture that does not load. The library gives no style with a picture. */
    textStyle?: TextStyle
    linkStyle?: TextStyle
    /** The line below a heading of the first two levels. */
    headingRuleStyle?: TextStyle
    /** How far the text of a list is from the margin. */
    listIndent: number
    bodySize: number
    highestHeadingLevel: number
    /** An editor takes the place of the text, so the space in it is the one of the editor. */
    isEdited: boolean
}

/** Gives the words of a picture this style. The library draws the parts of a link first, and tells them no style. */
function withWordsIn(text: Content, style?: TextStyle): Content {
    if (typeof text === 'string') return text
    return text.map(part =>
        isValidElement<{ style?: TextStyle }>(part) && part.type === PictureWords
            ? cloneElement(part, { style })
            : part
    )
}

/**
 * Draws each token of a Markdown text. It counts the keys of what it draws, so each body of each component has its own.
 * With a second body in the same one, each block would have a new key: its images load again, and a selection goes.
 */
export class TokenRenderer extends Renderer {
    constructor(private readonly options: TokenRendererOptions) {
        super()
    }

    // The parser gives text to each of these by a direct way when the token has nothing but text. So `text` alone would
    // leave the glyphs in a heading, a bold word and a link. Code has its own functions and keeps its glyphs.
    private prose(text: Content): Content {
        return proseText(text, this.options.translatesKeys)
    }

    override text(text: Content, styles?: TextStyle): ReactNode {
        return super.text(this.prose(text), styles)
    }

    // The editor writes a line break in a heading and in a cell of a table so
    override html(text: Content, styles?: TextStyle): ReactNode {
        const isBreak = typeof text === 'string' && /^<br\s*\/?>$/i.test(text.trim())
        return isBreak ? this.br() : super.html(text, styles)
    }

    override strong(text: Content, styles?: TextStyle): ReactNode {
        return super.strong(this.prose(text), styles)
    }

    override em(text: Content, styles?: TextStyle): ReactNode {
        // In a link, the style of the link comes on top, and it has no slant of its own
        return super.em(this.prose(text), { ...styles, fontStyle: 'italic' })
    }

    override del(text: Content, styles?: TextStyle): ReactNode {
        return super.del(this.prose(text), styles)
    }

    // In the editor, the first paragraph of a quote starts at the top of the quote
    override blockquote(children: ReactNode[], styles?: ViewStyle): ReactNode {
        const [first, ...rest] = children
        if (!this.options.isEdited || !isValidElement<{ style?: ViewStyle }>(first)) {
            return super.blockquote(children, styles)
        }
        const atTop = cloneElement(first, { style: { ...first.props.style, marginTop: 0 } })
        return super.blockquote([atTop, ...rest], styles)
    }

    override heading(text: Content, styles?: TextStyle, depth = 1): ReactNode {
        const rule = depth <= 2 ? this.options.headingRuleStyle : undefined
        return (
            <Text
                key={this.getKey()}
                selectable
                accessibilityRole="header"
                aria-level={Math.max(depth, this.options.highestHeadingLevel)}
                style={{ ...styles, ...rule }}
            >
                {this.prose(text)}
            </Text>
        )
    }

    override link(text: Content, href: string, styles?: TextStyle, title?: string): ReactNode {
        // Its one part was a picture that shows nothing
        if (text.length === 0) return null
        if (!this.isLink(href)) {
            const words = withWordsIn(this.prose(text), this.options.textStyle)
            return <Text key={this.getKey()}>{words}</Text>
        }
        return (
            <MarkdownLink
                key={this.getKey()}
                hint={title || undefined}
                onPress={() => openLink(href, this.options.onLinkPress)}
                style={styles}
            >
                {withWordsIn(this.prose(text), styles)}
            </MarkdownLink>
        )
    }

    private isLink(href: string): boolean {
        return this.options.followsLink?.(href) ?? true
    }

    private addressOf(uri: string): string | null {
        return imageAddress(uri, getResolvedAddress(), this.options.transformImageUri)
    }

    // The one of the library opens each scheme
    override linkImage(
        href: string,
        uri: string,
        alt?: string,
        style?: ImageStyle,
        title?: string
    ): ReactNode {
        if (!this.isLink(href)) return this.image(uri, alt, style, title)
        if (this.addressOf(uri) === null) {
            const words = alt || title
            if (!words) return null
            const { textStyle, linkStyle } = this.options
            // In a text of its own, so that the place to press is only as wide as the words
            return this.text([this.link(words, href, linkStyle)], textStyle)
        }
        return (
            <PictureLink
                key={this.getKey()}
                label={alt || title || 'Link'}
                onPress={() => openLink(href, this.options.onLinkPress)}
            >
                {this.image(uri, alt, style, title)}
            </PictureLink>
        )
    }

    override image(uri: string, alt?: string, style?: ImageStyle, title?: string): ReactNode {
        const { imageMaxHeight, textStyle } = this.options
        const address = this.addressOf(uri)
        const words = alt || title
        if (address === null) {
            return words ? (
                <PictureWords key={this.getKey()} words={this.prose(words)} style={textStyle} />
            ) : null
        }
        const isOfLibrary = imageMaxHeight === undefined && isSvgAddress(address)
        const picture = isOfLibrary ? (
            super.image(address, alt, style, title)
        ) : (
            <MarkdownImage uri={address} maxHeight={imageMaxHeight} />
        )
        return (
            <ImageLabel key={this.getKey()} label={words}>
                {picture}
            </ImageLabel>
        )
    }

    // The box of a task comes this way: see `TaskTokenizer`
    override escape(text: string, styles?: TextStyle): ReactNode {
        if (text !== DONE && text !== NOT_DONE) return super.escape(text, styles)
        return <TaskMark key={this.getKey()} mark={text} style={{ ...styles, marginRight: 6 }} />
    }

    // The text of an item starts on the line of its marker. So a list with empty lines between its items is as tight as
    // one without. This is on purpose: the library draws the marker outside the item, where no margin of ours comes.
    override listItem(children: ReactNode[], styles?: ViewStyle): ReactNode {
        const [first, ...afterFirst] = children
        const isTask = isValidElement(first) && first.type === TaskMark
        const content = isTask ? afterFirst : children
        const itemStyle = { ...styles, marginTop: -firstTopMargin(content) }
        if (!isTask) return super.listItem(content, itemStyle)
        return (
            <View key={this.getKey()} style={{ flexDirection: 'row', flexShrink: 1 }}>
                {first}
                {super.listItem(content, itemStyle)}
            </View>
        )
    }

    // The editor draws the marker inside the indent of the list. The library puts it in a box before the text, so the box
    // is a part of the indent here. For a marker that is wider than the indent the margin is below zero, and the text is
    // still at the place that it has in the editor. The margin is on a box around the list: the styles of the library for
    // an item reach the marker too, and a margin there moves the marker away from its line.
    override list(
        ordered: boolean,
        li: ReactNode[],
        listStyle?: ViewStyle,
        textStyle?: TextStyle,
        startIndex = 1
    ): ReactNode {
        const { listIndent, bodySize } = this.options
        const marker = markerBoxWidth(ordered, bodySize, startIndex, li.length)
        return (
            <View key={this.getKey()} style={{ marginLeft: listIndent - marker }}>
                {super.list(ordered, li, listStyle, textStyle, startIndex)}
            </View>
        )
    }

    override table(
        header: ReactNode[][],
        rows: ReactNode[][][],
        tableStyle?: ViewStyle,
        rowStyle?: ViewStyle,
        cellStyle?: ViewStyle
    ): ReactNode {
        return (
            <MarkdownTable
                key={this.getKey()}
                header={header}
                rows={rows}
                tableStyle={tableStyle}
                rowStyle={rowStyle}
                cellStyle={cellStyle}
                isShortcutTable={this.options.findsShortcutTables && looksLikeShortcutTable(rows)}
            />
        )
    }
}
