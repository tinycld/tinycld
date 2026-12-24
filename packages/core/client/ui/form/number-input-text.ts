import type { NumberSigns } from '@tinycld/core/client/ui/form/decimal-sign'
import type { KeyboardTypeOptions, PlatformOSType } from 'react-native'

export interface NumberTextRules {
    /** Accepts fractions; otherwise only an integer text. */
    allowDecimal?: boolean
    min?: number
}

/** A typed text, and its number when it is clearly one. */
export interface ParsedNumberText {
    text: string
    value: number | null
}

// A keyboard or a paste from a document can give U+2212 MINUS SIGN for a minus.
const MINUS_SIGN = /−/g

/** With more digits, a number of JavaScript can be another one than the text. */
const EXACT_DIGITS = 15

function numberOf(plain: string): number | null {
    const digits = plain.replace(/\D/g, '').replace(/^0+/, '')
    return /\d/.test(plain) && digits.length <= EXACT_DIGITS ? Number(plain) : null
}

const isPlain = (text: string, { allowDecimal = false }: NumberTextRules): boolean =>
    (allowDecimal ? /^-?\d*\.?\d*$/ : /^-?\d*$/).test(text)

/**
 * The number of a `text` that `parseNumberText` gave. It has a point in each region: with the signs of a region with a
 * decimal comma, "1.234" could be 1234.
 */
export const plainNumber = (text: string, rules: NumberTextRules): number | null =>
    isPlain(text, rules) ? numberOf(text) : null

// A region with a space can have two kinds of it, and one with an apostrophe too. A keyboard has only the first kind.
const SAME_SIGNS = [/^\s$/, /^['’]$/]

const oneGroupSign = (text: string, group: string): string => {
    const kind = SAME_SIGNS.find(signs => signs.test(group))
    return kind ? Array.from(text, sign => (kind.test(sign) ? group : sign)).join('') : text
}

/**
 * "1.234,5" of a region with a decimal comma as "1234.5". Null when nothing is clear: a group has not 3 digits, or the
 * first one starts with a zero. Nobody writes "0.123" for 123, and it is more probably a fraction.
 */
function withoutGroups(text: string, { decimal, group }: NumberSigns): string | null {
    const [whole, fraction, ...more] = oneGroupSign(text, group).split(decimal)
    const [first, ...groups] = whole.split(group)
    const isGrouped =
        /^-?[1-9]\d{0,2}$/.test(first) &&
        groups.length > 0 &&
        groups.every(part => /^\d{3}$/.test(part))
    if (!isGrouped || more.length > 0) return null
    const digits = [first, ...groups].join('')
    if (fraction === undefined) return digits
    return /^\d*$/.test(fraction) ? `${digits}.${fraction}` : null
}

/**
 * The number of a typed text, and its text in the form that `Number` reads. A text that is no clear number stays as it
 * is, with no value: the field shows it, and the schema of the form refuses it. To drop only the wrong key gave the user
 * another number: "1.234,5" became 1.2345. The schema also checks min and max.
 *
 * `signs` are those of the region of the device. A point is a decimal sign in each region, because the field shows its
 * number with a point. So "1.234" is 1.234 with a decimal comma too, but "1.234,5" has clear groups and is 1234.5.
 *
 * The input must show the raw text during the typing, and not `text`: with a decimal comma, "1,234" would show as
 * "1.234", and one more "," would make a group of it.
 */
export function parseNumberText(
    raw: string,
    { allowDecimal = false }: NumberTextRules,
    signs: NumberSigns
): ParsedNumberText {
    const noNumber = { text: raw.trim(), value: null }
    const text = noNumber.text.replace(MINUS_SIGN, '-')
    const decimalText = allowDecimal ? text.replaceAll(signs.decimal, '.') : text
    const plain = isPlain(decimalText, { allowDecimal }) ? decimalText : withoutGroups(text, signs)
    if (plain === null || (!allowDecimal && plain.includes('.'))) return noNumber
    const value = numberOf(plain)
    return value === null ? noNumber : { text: plain, value }
}

/**
 * The soft keyboard for a NumberInput, from the same rules that parse its text:
 * a negative is allowed unless min is 0 or more.
 *
 * - Android: `numeric` has a minus and a point; `decimal-pad` drops the minus.
 * - iOS: `numeric` and `decimal-pad` have no minus, so a signed field gets
 *   `numbers-and-punctuation`.
 * - Web: react-native-web gives `numeric` inputmode="numeric" and `decimal-pad`
 *   inputmode="decimal"; no inputmode shows a minus on iPhone Safari, so a
 *   signed field gets `numbers-and-punctuation`, which react-native-web renders
 *   as a text input with no inputmode (the full keyboard has "-" and ".").
 */
export function numberKeyboardType(
    rules: NumberTextRules,
    os: PlatformOSType
): KeyboardTypeOptions {
    const allowsNegative = rules.min === undefined || rules.min < 0
    if (!allowsNegative) return rules.allowDecimal ? 'decimal-pad' : 'numeric'
    return os === 'android' ? 'numeric' : 'numbers-and-punctuation'
}
