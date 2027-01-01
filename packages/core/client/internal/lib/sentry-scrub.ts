import { textOfDetail } from '@tinycld/core/client/internal/lib/failure-text'

// Keys whose *value* is private or a credential. Errors of queries and
// breadcrumbs of requests carry secrets, such as a `['share-session', token]`
// query key. `key` is anchored (word-boundary-ish) so it scrubs
// `apiKey`/`api_key`/`s3_key` without swallowing benign identifiers like
// `orgId` or `monkey`, and `sig` so that `design` and `signal` stay. `code`
// alone is not here: it is the code of an error.
export const PII_KEY_PATTERN =
    /email|body|subject|name|phone|address|content|filename|title|token|password|passwd|secret|authorization|auth|cookie|session|signature|apikey|api_key|recovery_?codes?|mfa_?code|(?:^|[_-])t?otp|(?:^|[_-])(?:key|sig)(?:$|[_-])/i

// An array can put the secret in the place after a text that names it, as in
// `['share-session', '<token>']` or a header `['Authorization', 'Bearer …']`.
const CREDENTIAL_MARKER_PATTERN =
    /(?:^|[_-])(?:session|token|secret|password|auth|authorization|cookie|apikey|api_key)(?:$|[_-])/i

const FILTERED = '[Filtered]'
const CIRCULAR = '[Circular]'
const TOO_DEEP = '[Too deep]'

// The stack of an event is at 6. The caller can give any object, and the library cuts it only after this.
const MAX_DEPTH = 10

// A person who makes a link chooses the text of an address, so the time of the patterns must have a limit
const MAX_TEXT = 10_000
const CUT = '[Cut]'

// Also `refreshToken`, `client_secret` and the `X-Amz-…` of the address of a file in a bucket
const NAMED_SECRET = String.raw`[\w-]*(?:token|password|passwd|secret|signature|api_?key|cookie|session|recovery_?codes?|mfa_?code|otp)`
// `sig` is of the address of a file on the server
const SECRET_PARAM = `${NAMED_SECRET}|x-amz-credential|authorization|auth|api-key|key|sig|email`

const PRIVATE_IN_TEXT: [RegExp, string][] = [
    // The token of a link (`#token=…`, lib/link-token), as it is or escaped inside another address. The whole fragment
    // goes: what stays is the plain address of the page.
    [/#(?:[^\s"'<>#]*&)?token=[^\s"'<>,)]*/gi, ''],
    [/%23(?:(?:(?!%23)[^\s"'<>#&])*%26)?token%3D[^\s"'<>,)&]*/gi, ''],
    // After a space `code=` is the code of an error, and in an address it can be the one of a sign-in
    [
        new RegExp(
            String.raw`((?:[?&#](?:code|${SECRET_PARAM})|(?:^|\s)(?:${SECRET_PARAM}))=)[^&#\s"'<>]+`,
            'gi'
        ),
        `$1${FILTERED}`,
    ],
    // The same in an address that is a param of another one. `%25` is there when it was escaped two times.
    [
        new RegExp(
            String.raw`(%(?:25)*(?:3F|26|23)(?:code|exp|${SECRET_PARAM})%(?:25)*3D)(?:(?!%(?:25)*(?:26|23))[^&#\s"'<>,)])+`,
            'gi'
        ),
        `$1${FILTERED}`,
    ],
    // The cookies of the sign-in
    [/(__Host-fb_\w+=)[^;,\s"']+/gi, `$1${FILTERED}`],
    [/(\bBearer\s+)[\w.~+/-]+=*/gi, `$1${FILTERED}`],
    // Each other scheme: one value, or a list such as `username="…", response="…"`
    [
        /(\bauthorization\\?["']?\s*:\s*\\?["']?)(?!Bearer\s)[^\s,;"'\\]+(?:[ \t]+\w+=(?:"[^"]*"|[^\s,"]+)(?:,\s*\w+=(?:"[^"]*"|[^\s,"]+))*|[ \t]+[^\s,;"'\\]+)?/gi,
        `$1${FILTERED}`,
    ],
    // The tokens of Ferrobase, by their prefix. `tc_pat` is `apiTokenPrefix` in package.json.
    [
        /((?:fb_(?:rt|setup|reset|verify|email|invite|mfa|code|pat)|tc_pat)_)[\w-]+(?:\.[\w-]+)*/g,
        `$1${FILTERED}`,
    ],
    // The access token, a JWT. `cut` can take its last part away.
    [/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/g, FILTERED],
    // The token of a share link, in the path of its page: 64 letters and digits (`newShareToken`). A slash before it can be
    // escaped, and its `2F` looks like a part of the word. A SHA-256 in hex goes too: no report needs one.
    [/(^|[^a-z0-9]|%(?:25)*2F)[a-z0-9]{64}(?![a-z0-9])/gi, `$1${FILTERED}`],
    // A recovery code: its number and ten characters of Crockford base 32
    [/\b\d-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}\b/gi, FILTERED],
    // JSON in a text, and JSON in a string of other JSON
    [new RegExp(String.raw`("(?:${NAMED_SECRET})"\s*:\s*")(?:[^"\\]|\\.)*`, 'gi'), `$1${FILTERED}`],
    [
        new RegExp(
            String.raw`(\\"(?:${NAMED_SECRET})\\"\s*:\s*\\")(?:\\\\\\"|[^"\\]|\\[^"])*`,
            'gi'
        ),
        `$1${FILTERED}`,
    ],
    // A number in each of the two, such as a one-time code
    [new RegExp(String.raw`("(?:${NAMED_SECRET})\\*"\s*:\s*)-?\d[\d.]*`, 'gi'), `$1${FILTERED}`],
    // An email address, also escaped. The lengths keep the search fast. The end is of letters, so that the version of a
    // library in a path (`react@19.0.0`) stays.
    [/(?:[\w.+-]|%(?:25)*2B){1,64}(?:@|%(?:25)*40)(?:[\w-]{1,63}\.){1,8}[a-z]{2,}/gi, FILTERED],
]

function cut(text: string): string {
    if (text.length <= MAX_TEXT) return text
    // Not a part of a word: no pattern knows the first half of a secret
    return text.slice(0, MAX_TEXT - CUT.length).replace(/\S{0,256}$/, '') + CUT
}

// A screen keeps what a person typed in the query of its address (`?q=`), and no list can name each such param. So in
// an address each value goes and each name stays. The same for a `#` part with `name=`: a screen of any package, or a
// link from outside, can put a text there. `#section-token` has no `=` and stays.

const EQUALS = /=|%(?:25)*3D/i
// The start of a query or of a `#` part that is escaped inside another address
const ESCAPED_MARK = /%(?:25)*(?:3F|23)/i
// Between params. A `;` is also a part of a value, so it counts only before `name=`.
const SEPARATOR = /(&amp;|&|;(?=[^=&;]{1,100}=))/
// Between the params of an address that is escaped inside another one
const ESCAPED_SEPARATOR = /(&|%(?:25)*(?:26|3F|23))/i
// Text that comes after an address in a sentence. A `]` is the end of `[Filtered]`.
const AFTER_ADDRESS = new Set([')', '}', "'", '\\', '.', ',', ';', ':'])
// A param with no `=` can be the text that a person typed, unless it looks like a name
const PLAIN_NAME = /^[\w.-]{1,32}$/

/** The place where the punctuation at the end of `text` starts. A pattern with `$` is slow for a long run of it. */
function endOfValue(text: string): number {
    let end = text.length
    while (end > 0 && AFTER_ADDRESS.has(text[end - 1])) end -= 1
    return end
}

function hideParam(param: string): string {
    const equals = EQUALS.exec(param)
    const name = equals ? param.slice(0, equals.index + equals[0].length) : ''
    const rest = param.slice(name.length)
    let end = endOfValue(rest)
    const isCut = rest.slice(0, end).endsWith(CUT)
    if (isCut) end -= CUT.length
    const value = rest.slice(0, end)
    if (value === '' || (!equals && PLAIN_NAME.test(value))) return param
    return `${name}${FILTERED}${rest.slice(end)}`
}

const hideParams = (query: string, separator: RegExp): string =>
    query
        .split(separator)
        // The split keeps each separator, at the odd places
        .map((part, place) => (place % 2 === 0 ? hideParam(part) : part))
        .join('')

const hasName = (params: string): boolean => (EQUALS.exec(params)?.index ?? 0) > 0

/** `?` makes an address after a path, or before `name=`. Else it is the mark of a question, as in "why?". */
function isQuery(before: string, query: string): boolean {
    return before.includes('/') || /%(?:25)*2F/i.test(before) || hasName(query)
}

function hideEscapedQuery(part: string): string {
    const mark = ESCAPED_MARK.exec(part)
    if (mark === null) return part
    const before = part.slice(0, mark.index)
    const query = part.slice(mark.index + mark[0].length)
    const isFragment = mark[0].endsWith('23')
    if (isFragment ? !hasName(query) : !isQuery(before, query)) return part
    return `${before}${mark[0]}${hideParams(query, ESCAPED_SEPARATOR)}`
}

/** `part` is one address with no `#`, or a word of a text. */
function hideQuery(part: string): string {
    const mark = part.indexOf('?')
    if (mark === -1) return hideEscapedQuery(part)
    const before = part.slice(0, mark)
    const query = part.slice(mark + 1)
    if (!isQuery(before, query)) return hideEscapedQuery(part)
    return `${hideEscapedQuery(before)}?${hideParams(query, SEPARATOR)}`
}

/** What comes after a `#`. */
function hideFragment(part: string): string {
    const mark = part.indexOf('?')
    const head = mark === -1 ? part : part.slice(0, mark)
    const hidden = hasName(head) ? hideParams(head, SEPARATOR) : hideEscapedQuery(head)
    return mark === -1 ? hidden : `${hidden}?${hideParams(part.slice(mark + 1), SEPARATOR)}`
}

const hideInAddress = (address: string): string =>
    address
        .split('#')
        .map((part, place) => (place === 0 ? hideQuery(part) : hideFragment(part)))
        .join('#')

// `:line:column` of a place in a script. Only a stack keeps it: elsewhere the digits can be what a person typed.
const PLACE = /:\d{1,9}:\d{1,9}\)?$/
const STACK_LINE = /^\s*at /

/** `hide` for a script address with its line and column, which stay. */
function keepPlace(address: string, hide: (rest: string) => string): string {
    const place = PLACE.exec(address)
    const rest = place === null ? address : address.slice(0, place.index)
    // With no value before it, the digits are the value
    if (place === null || /(?:=|%(?:25)*3D)$/i.test(rest)) return hide(address)
    return `${hide(rest)}${place[0]}`
}

// In a text, an address ends at a space, a quote or an angle bracket
const hideInWords = (text: string): string => text.replace(/[^\s"<>`]+/g, hideInAddress)

const hideInText = (text: string): string =>
    text
        .split('\n')
        .map(line => (STACK_LINE.test(line) ? keepPlace(line, hideInWords) : hideInWords(line)))
        .join('\n')

/** `text` with no secret, at any length. A test checks its time with it: `cut` would hide a slow pattern. */
export const removeSecrets = (text: string): string =>
    hideInText(PRIVATE_IN_TEXT.reduce((rest, [pattern, by]) => rest.replace(pattern, by), text))

const scrubText = (text: string): string => removeSecrets(cut(text))

// The keys under which a report carries one whole address. In such a value a space is a part of the address.
const ADDRESS_KEY = /^(?:url|href|from|to|referr?er|location|url\.full|http\.url)$/i
const QUERY_KEY = /^(?:query_string|http\.query|url\.query)$/i
// A scheme, a path, or a first word that has a `?` or a `#` with more after it. A sentence has a space there.
const ADDRESS_START = /^(?:[a-z][a-z0-9+.-]{0,30}:(?=\S)|\/|\.{1,2}\/|[^\s?#]*[?#](?=\S))/i
// The keys of a stack frame that name its script
const FRAME_KEY = /^(?:filename|abs_path)$/

const scrubAddress = (address: string): string =>
    ADDRESS_START.test(address) ? removeSecrets(hideInAddress(cut(address))) : scrubText(address)

/** A query string with no address before it: a text, an object, or pairs. */
function scrubQuery(query: unknown): unknown {
    if (typeof query === 'string') {
        const mark = query.startsWith('?') ? '?' : ''
        return `${mark}${removeSecrets(hideParams(cut(query.slice(mark.length)), SEPARATOR))}`
    }
    if (Array.isArray(query)) {
        return query.map(pair =>
            Array.isArray(pair) ? [scrubText(String(pair[0])), FILTERED] : FILTERED
        )
    }
    if (typeof query !== 'object' || query === null) return query
    return Object.fromEntries(Object.keys(query).map(name => [name, FILTERED]))
}

type IsPrivate = (key: string) => boolean

// `userOtp`. Not in `PII_KEY_PATTERN`, which ignores the case and would then take `hotpink`.
const INNER_OTP = /[a-z](?:T?OTP|Otp|Totp)/

const isPrivateKey: IsPrivate = key => PII_KEY_PATTERN.test(key) || INNER_OTP.test(key)

interface Walk {
    isPrivate: IsPrivate
    /** The copy of each object. While the walk is inside an object it is `CIRCULAR`. */
    copies: WeakMap<object, unknown>
}

function scrubArray(value: unknown[], walk: Walk, depth: number): unknown[] {
    let redactNext = false
    return value.map(item => {
        if (redactNext && typeof item === 'string') {
            redactNext = false
            return FILTERED
        }
        redactNext = typeof item === 'string' && CREDENTIAL_MARKER_PATTERN.test(item)
        return scrubValue(item, walk, depth)
    })
}

function scrubObject(value: object, walk: Walk, depth: number): object {
    if (Array.isArray(value)) return scrubArray(value, walk, depth)
    return Object.fromEntries(
        Object.entries(value).map(([key, inner]) => [key, scrubEntry(key, inner, walk, depth)])
    )
}

function scrubEntry(key: string, value: unknown, walk: Walk, depth: number): unknown {
    if (walk.isPrivate(key)) return FILTERED
    if (QUERY_KEY.test(key)) return scrubQuery(value)
    if (typeof value === 'string' && ADDRESS_KEY.test(key)) return scrubAddress(value)
    if (typeof value === 'string' && FRAME_KEY.test(key)) return keepPlace(value, scrubText)
    return scrubValue(value, walk, depth)
}

const textOfDate = (date: Date) =>
    Number.isNaN(date.getTime()) ? 'Invalid Date' : date.toISOString()

function scrubValue(value: unknown, walk: Walk, depth = 0): unknown {
    if (typeof value === 'string') return scrubText(value)
    if (typeof value !== 'object' || value === null) return value
    if (value instanceof Error) return scrubText(textOfDetail(value))
    if (value instanceof Date) return textOfDate(value)
    if (walk.copies.has(value)) return walk.copies.get(value)
    if (depth === MAX_DEPTH) return TOO_DEEP
    walk.copies.set(value, CIRCULAR)
    const copy = scrubObject(value, walk, depth + 1)
    walk.copies.set(value, copy)
    return copy
}

/** A copy of `value` with no private value and no credential. */
export const scrub = <T>(value: T): T =>
    scrubValue(value, { isPrivate: isPrivateKey, copies: new WeakMap() }) as T

/** For a part that the library writes: it has keys such as `filename` and `name`, and only its texts can hold a secret. */
const scrubTexts = (value: unknown): unknown =>
    scrubValue(value, { isPrivate: () => false, copies: new WeakMap() })

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

/** The browser and the system. The name of a device is often the name of its owner. */
function scrubContexts(contexts: unknown): unknown {
    if (!isObject(contexts)) return contexts
    return Object.fromEntries(
        Object.entries(contexts).map(([key, context]) => [
            key,
            key === 'device' ? scrub(context) : scrubTexts(context),
        ])
    )
}

const PARTS_OF_LIBRARY = new Set(['exception', 'threads', 'debug_meta', 'sdk', 'tags'])

function scrubPart(key: string, part: unknown): unknown {
    // Live objects of the library, which it takes out before it sends the event
    if (key === 'sdkProcessingMetadata') return part
    if (key === 'contexts') return scrubContexts(part)
    return PARTS_OF_LIBRARY.has(key) ? scrubTexts(part) : scrub(part)
}

/** `scrub` for an event of the error reports. It keeps the stack, which `scrub` would empty. */
export const scrubEvent = <T extends object>(event: T): T =>
    Object.fromEntries(Object.entries(event).map(([key, part]) => [key, scrubPart(key, part)])) as T
