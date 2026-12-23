/** What a package gives core to receive the webhooks of an outside server. */
export interface WebhookSource {
    /**
     * The secret that signs the deliveries. Read it from the `secrets` of the package at each call: core does not keep
     * it. With null, an empty text or an error, core refuses the delivery.
     */
    secret(): Promise<string | null>
    /** The header with `sha256=<hex>`, the HMAC-SHA-256 of the body. Default: `X-TinyCld-Signature-256`. */
    signatureHeader?: string
    /** The header with the name of the event. Without it, `event` is an empty text. */
    eventHeader?: string
    /** The id that the sender gives a delivery, and gives again when it repeats it. Core refuses a delivery with none. */
    deliveryId(headers: Headers): string | null
    /**
     * Does the work of a delivery, in a job of core, with the `ferrobase:server` of the package. It has 8 s. After an
     * error or a stop of the server it runs again with the same `id`, also when the first run did all its work. So it
     * must be safe to repeat, with `id` as the key. `body` is the text that the signature is of.
     */
    handle(delivery: { event: string; body: string; id: string }): Promise<void>
}

const SOURCE_NAME = /^[A-Za-z0-9-]+$/
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
const HIDDEN_HEADERS = ['authorization', 'cookie']

// Each start of the server code makes the same list, so it is no state that one call leaves for the next
const sources = new Map<string, WebhookSource>()
let isLoaded = false

function checkHeader(name: string, field: 'signatureHeader' | 'eventHeader', header?: string) {
    if (header === undefined) return
    if (!HEADER_NAME.test(header)) {
        throw new Error(`webhooks: the ${field} of ${name} is no name of a header`)
    }
    if (HIDDEN_HEADERS.includes(header.toLowerCase())) {
        throw new Error(`webhooks: the ${field} of ${name}: no route sees the header ${header}`)
    }
}

export function addSource(name: string, source: WebhookSource): void {
    if (isLoaded) throw new Error(`webhooks: give the source ${name} while the server code loads`)
    if (!SOURCE_NAME.test(name)) {
        throw new Error(`webhooks: the source '${name}' can have only letters, digits and "-"`)
    }
    if (sources.has(name)) throw new Error(`webhooks: the source ${name} is registered`)
    checkHeader(name, 'signatureHeader', source.signatureHeader)
    checkHeader(name, 'eventHeader', source.eventHeader)
    sources.set(name, source)
}

/**
 * Call it only in a route or a job. It ends the registration, so a call at the top of a file makes the
 * `provideWebhookSource` of the next package fail.
 */
export function findSource(name: string): WebhookSource | undefined {
    isLoaded = true
    return sources.get(name)
}
