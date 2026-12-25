import Decimal from '@jsamr/counter-style/presets/decimal'
import Disc from '@jsamr/counter-style/presets/disc'
import { isValidElement, type ReactNode } from 'react'

// `defaultComputeMarkerBoxWidth` of `useMarkedList` in @jsamr/react-native-li
const MARKER_BOX_EM_PER_CODEPOINT = 0.6

/**
 * The width of the box that @jsamr/react-native-li draws for the marker of a list. The longest marker of the list sets it,
 * so this asks the counters that react-native-marked uses, for the same items: a bullet has two letters, `1. ` has three
 * and `10. ` has four.
 */
export function markerBoxWidth(
    ordered: boolean,
    fontSize: number,
    startIndex: number,
    length: number
): number {
    const counterRenderer = ordered ? Decimal : Disc
    // A list that a user still types can have no item, and the counter takes no empty range
    const codepoints = counterRenderer.maxMarkerLenInRange(
        startIndex,
        startIndex + Math.max(length, 1) - 1
    )
    return codepoints * fontSize * MARKER_BOX_EM_PER_CODEPOINT
}

/**
 * The top margin of the first child that shows in an item of a list, or zero. An item of a list with empty lines starts
 * with a paragraph, whose margin would put the text below its marker.
 */
export function firstTopMargin(children: ReactNode[]): number {
    const first = children.find(child => child !== null)
    if (!isValidElement<{ style?: { marginTop?: unknown } }>(first)) return 0
    const margin = first.props.style?.marginTop
    return typeof margin === 'number' ? margin : 0
}

interface Margins {
    marginTop?: unknown
    marginVertical?: unknown
}

/**
 * The space above a block of a text. Each kind has it in another place: a paragraph and a heading in `style`, a quote and
 * a line there as `marginVertical`, a code block in the box of its `ScrollView`, and a table in its own prop.
 */
export function blockTopSpace(block: ReactNode): number {
    type Props = { style?: Margins; contentContainerStyle?: Margins; tableStyle?: Margins }
    if (!isValidElement<Props>(block)) return 0
    const { style, contentContainerStyle, tableStyle } = block.props
    const box = tableStyle ?? contentContainerStyle ?? style
    const margin = box?.marginTop ?? box?.marginVertical
    return typeof margin === 'number' ? margin : 0
}
