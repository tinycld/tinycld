// Keys whose *value* is private or a credential. Errors of queries and
// breadcrumbs of requests carry secrets, such as a `['share-session', token]`
// query key. `key` is anchored (word-boundary-ish) so it scrubs
// `apiKey`/`api_key`/`s3_key` without swallowing benign identifiers like
// `orgId` or `monkey`, and `sig` so that `design` and `signal` stay.
export const PII_KEY_PATTERN =
    /email|body|subject|name|phone|address|content|filename|title|token|password|passwd|secret|authorization|auth|cookie|session|signature|apikey|api_key|(?:^|[_-])(?:key|sig)(?:$|[_-])/i

// An array can put the secret in the place after a text that names it, as in
// `['share-session', '<token>']` or a header `['Authorization', 'Bearer …']`.
const CREDENTIAL_MARKER_PATTERN =
    /(?:^|[_-])(?:session|token|secret|password|auth|authorization|cookie|apikey|api_key)(?:$|[_-])/i

const FILTERED = '[Filtered]'
const CIRCULAR = '[Circular]'
const TOO_DEEP = '[Too deep]'

// The stack of an event is at 6. The caller can give any object, and the library cuts it only after this.
const MAX_DEPTH = 10

const PRIVATE_IN_TEXT: [RegExp, string][] = [
    // The token of a link (`#token=…`, lib/link-token), as it is or escaped inside another address. The whole fragment
    // goes: what stays is the plain address of the page.
    [/#(?:[^\s"'<>#]*&)?token=[^\s"'<>,)]*/gi, ''],
    [/%23(?:[^\s"'<>#&]*%26)?token%3D[^\s"'<>,)&]*/gi, ''],
    // `sig` is of the address of a file on the server, and `X-Amz-…` of one in a bucket
    [
        /([?&#](?:token|access_token|refresh_token|password|passwd|secret|authorization|auth|api[_-]?key|key|sig|signature|code|session|email|x-amz-(?:signature|credential|security-token))=)[^&#\s"'<>]+/gi,
        `$1${FILTERED}`,
    ],
    // The same in an address that is a param of another one. `%25` is there when it was escaped two times.
    [
        /(%(?:25)*(?:3F|26|23)(?:token|access_token|refresh_token|password|secret|sig|signature|exp|code|session|email)%(?:25)*3D)(?:(?!%(?:25)*(?:26|23))[^&#\s"'<>,)])+/gi,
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
    // The access token, a JWT
    [/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, FILTERED],
    // JSON in a text, and JSON in a string of other JSON
    [
        /("[\w-]*(?:token|password|passwd|secret|api_?key|signature|cookie|session)"\s*:\s*")(?:[^"\\]|\\.)*/gi,
        `$1${FILTERED}`,
    ],
    [
        /(\\"[\w-]*(?:token|password|passwd|secret|api_?key|signature|cookie|session)\\"\s*:\s*\\")(?:\\\\\\"|[^"\\]|\\[^"])*/gi,
        `$1${FILTERED}`,
    ],
    // An email address. The lengths keep the search fast in a long text. The end is of letters, so that the version of
    // a library in a path (`react@19.0.0`) stays.
    [/[\w.+-]{1,64}(?:@|%40)(?:[\w-]{1,63}\.){1,8}[a-z]{2,}/gi, FILTERED],
]

const scrubText = (text: string): string =>
    PRIVATE_IN_TEXT.reduce((rest, [pattern, by]) => rest.replace(pattern, by), text)

type IsPrivate = (key: string) => boolean

const isPrivateKey: IsPrivate = key => PII_KEY_PATTERN.test(key)

interface Walk {
    isPrivate: IsPrivate
    seen: WeakSet<object>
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

function scrubValue(value: unknown, walk: Walk, depth = 0): unknown {
    if (typeof value === 'string') return scrubText(value)
    if (typeof value !== 'object' || value === null) return value
    if (walk.seen.has(value)) return CIRCULAR
    if (depth === MAX_DEPTH) return TOO_DEEP
    walk.seen.add(value)
    if (Array.isArray(value)) return scrubArray(value, walk, depth + 1)
    return Object.fromEntries(
        Object.entries(value).map(([key, inner]) => [
            key,
            walk.isPrivate(key) ? FILTERED : scrubValue(inner, walk, depth + 1),
        ])
    )
}

/** A copy of `value` with no private value and no credential. */
export const scrub = <T>(value: T): T =>
    scrubValue(value, { isPrivate: isPrivateKey, seen: new WeakSet() }) as T

/** For a part that the library writes: it has keys such as `filename` and `name`, and only its texts can hold a secret. */
const scrubTexts = (value: unknown): unknown =>
    scrubValue(value, { isPrivate: () => false, seen: new WeakSet() })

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
