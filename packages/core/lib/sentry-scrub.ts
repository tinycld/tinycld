// Keys whose *value* is private or a credential. Errors of queries and
// breadcrumbs of requests carry secrets, such as a `['share-session', token]`
// query key. `key` is anchored (word-boundary-ish) so it scrubs
// `apiKey`/`api_key`/`s3_key` without swallowing benign identifiers like
// `orgId` or `monkey`.
export const PII_KEY_PATTERN =
    /email|body|subject|name|phone|address|content|filename|title|token|password|passwd|secret|authorization|auth|cookie|apikey|api_key|(?:^|[_-])key(?:$|[_-])|^key$/i

// An array can put the secret in the place after a text that names it, as in
// `['share-session', '<token>']` or a header `['Authorization', 'Bearer …']`.
const CREDENTIAL_MARKER_PATTERN =
    /(?:^|[_-])(?:session|token|secret|password|auth|authorization|cookie|apikey|api_key)(?:$|[_-])/i

const FILTERED = '[Filtered]'
const CIRCULAR = '[Circular]'

const CREDENTIALS_IN_TEXT: [RegExp, string][] = [
    // The token of a link (`#token=…`, lib/link-token), as it is or escaped inside another address. The whole fragment
    // goes: what stays is the plain address of the page.
    [/#(?:[^\s"'<>#]*&)?token=[^\s"'<>,)]*/gi, ''],
    [/%23(?:[^\s"'<>#&]*%26)?token%3D[^\s"'<>,)&]*/gi, ''],
    // `sig` is of the address of a file on the server, and `X-Amz-…` of one in a bucket
    [
        /([?&#](?:token|access_token|refresh_token|password|passwd|secret|authorization|auth|api[_-]?key|key|sig|signature|code|session|x-amz-(?:signature|credential|security-token))=)[^&#\s"'<>]+/gi,
        `$1${FILTERED}`,
    ],
    // The cookies of the sign-in
    [/(__Host-fb_\w+=)[^;,\s"']+/gi, `$1${FILTERED}`],
    [/(\bBearer\s+)[\w.~+/-]+=*/gi, `$1${FILTERED}`],
]

const scrubText = (text: string): string =>
    CREDENTIALS_IN_TEXT.reduce((rest, [pattern, by]) => rest.replace(pattern, by), text)

type IsPrivate = (key: string) => boolean

const isPrivateKey: IsPrivate = key => PII_KEY_PATTERN.test(key)

function scrubArray(value: unknown[], isPrivate: IsPrivate, seen: WeakSet<object>): unknown[] {
    let redactNext = false
    return value.map(item => {
        if (redactNext && typeof item === 'string') {
            redactNext = false
            return FILTERED
        }
        redactNext = typeof item === 'string' && CREDENTIAL_MARKER_PATTERN.test(item)
        return scrubValue(item, isPrivate, seen)
    })
}

function scrubValue(value: unknown, isPrivate: IsPrivate, seen: WeakSet<object>): unknown {
    if (typeof value === 'string') return scrubText(value)
    if (typeof value !== 'object' || value === null) return value
    if (seen.has(value)) return CIRCULAR
    seen.add(value)
    if (Array.isArray(value)) return scrubArray(value, isPrivate, seen)
    return Object.fromEntries(
        Object.entries(value).map(([key, inner]) => [
            key,
            isPrivate(key) ? FILTERED : scrubValue(inner, isPrivate, seen),
        ])
    )
}

/** A copy of `value` with no private value and no credential. */
export const scrub = <T>(value: T): T => scrubValue(value, isPrivateKey, new WeakSet()) as T

/** For a part that the library writes: it has keys such as `filename` and `name`, and only its texts can hold a secret. */
const scrubTexts = (value: unknown): unknown => scrubValue(value, () => false, new WeakSet())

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
