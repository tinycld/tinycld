import type { TextLimits } from '@tinycld/core/server/internal/notify/fit-text'

// Written as code points: an editor can change the bytes of an emoji
const ASTRONAUT = '\u{1f469}\u200d\u{1f680}'
const FAMILY = '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}'
const NORWAY = '\u{1f1f3}\u{1f1f4}'
const JAPAN = '\u{1f1ef}\u{1f1f5}'
const SCOTLAND = '\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}'
const KEYCAP = '1\ufe0f\u20e3'
const HEART = '\u2764\ufe0f'
const TONED = '\u{1f44b}\u{1f3fe}'
const ACCENTED = 'e\u0301'
const HANGUL = '\u1112\u1161\u11ab'

const wide = 200
const characters = (count: number): TextLimits => ({ characters: count, bytes: 2048 })
const bytes = (count: number): TextLimits => ({ characters: wide, bytes: count })

/** The name, the text, the limits and the result. The unit test and the test in the engine of the server share them. */
export const FIT_TEXT_CASES: readonly (readonly [string, string, TextLimits, string])[] = [
    ['a short text', 'abc', characters(10), 'abc'],
    ['an empty text', '', characters(0), ''],
    ['a text that fits exactly in characters', 'abcd', characters(4), 'abcd'],
    ['one character too many', 'abcde', characters(4), 'abc…'],
    ['a text that fits exactly in bytes', 'abcd', bytes(4), 'abcd'],
    ['one byte too many', 'abcde', bytes(4), 'a…'],
    ['bytes of 1 to 4', 'a\u00e9\u20ac\u{1f600}', bytes(10), 'a\u00e9\u20ac\u{1f600}'],
    ['bytes of 1 to 4, one less', 'a\u00e9\u20ac\u{1f600}', bytes(9), 'a\u00e9\u20ac…'],
    ['only the ellipsis fits', 'abcd', bytes(3), '…'],
    ['a limit below the bytes of the ellipsis', 'abcd', bytes(2), ''],
    ['a limit of no characters', 'abcd', characters(0), ''],
    ['a short text below the bytes of the ellipsis', 'ab', bytes(2), 'ab'],
    ['three astronauts', ASTRONAUT.repeat(3), bytes(25), `${ASTRONAUT.repeat(2)}…`],
    ['a family that fits exactly', FAMILY, characters(5), FAMILY],
    ['a family', `a${FAMILY}`, characters(5), 'a…'],
    ['a flag', `${NORWAY}${JAPAN}`, characters(3), `${NORWAY}…`],
    ['a flag after two flags', `${NORWAY}${JAPAN}${NORWAY}`, characters(5), `${NORWAY}${JAPAN}…`],
    ['half a flag of room', `${NORWAY}${JAPAN}`, characters(2), '…'],
    ['a flag after a letter', `a${NORWAY}${JAPAN}`, characters(4), `a${NORWAY}…`],
    ['a flag of a region', `a${SCOTLAND}`, characters(7), 'a…'],
    ['a keycap', `a${KEYCAP}`, characters(3), 'a…'],
    ['a variation selector', `a${HEART}b`, characters(3), 'a…'],
    ['a skin tone', `a${TONED}b`, characters(3), 'a…'],
    ['a combining mark', `a${ACCENTED}b`, characters(3), 'a…'],
    ['a Korean syllable in parts', `a${HANGUL}b`, characters(4), 'a…'],
    ['control characters', 'a\u0000b\u202ec\u001b\u007f\u0085d', characters(wide), 'abcd'],
    [
        'marks of the direction',
        '\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069x',
        bytes(9),
        'x',
    ],
    ['line breaks and tabs', 'a\tb\nc\r\nd\re', characters(wide), 'a\tb\nc\nd\ne'],
    ['line and paragraph separators', 'a\u2028b\u2029c', characters(wide), 'a\nb\nc'],
    // The engine of the server ends a call that works on each character of such a text
    ['a long text of lines', '\r\n'.repeat(60_000), characters(4), '\n\n\n…'],
    ['a long text of lone surrogates', '\ud83d'.repeat(60_000), bytes(9), '\ufffd\ufffd…'],
    ['a long text of removed characters', `${'\u0000'.repeat(60_000)}a`, characters(4), 'a'],
    ['a Thai vowel', 'a\u0e19\u0e33b', characters(3), 'a…'],
    ['a Lao vowel', 'a\u0e99\u0eb3b', characters(3), 'a…'],
    ['a voiced mark of half width', 'a\uff76\uff9eb', characters(3), 'a…'],
    ['a second mark of half width', 'a\uff8a\uff9fb', characters(3), 'a…'],
    ['removed characters do not count', '\u0000\u0000abcd', characters(4), 'abcd'],
    ['a lone high surrogate', 'a\ud83d', bytes(4), 'a\ufffd'],
    ['a lone low surrogate', '\ude00a', bytes(4), '\ufffda'],
    ['a lone surrogate counts as 3 bytes', 'a\ud83d', bytes(3), '…'],
    ['a removed character makes no pair', '\ud83d\u0000\ude00', characters(wide), '\ufffd\ufffd'],
]
