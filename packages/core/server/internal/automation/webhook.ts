// The action `core:post-webhook`.

import {
    AnswerToValue,
    escapedForUrl,
    hasValue,
    refusedParam,
} from '@tinycld/core/server/internal/automation/action-params'
import { sendOnce } from '@tinycld/core/server/internal/automation/budget'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { POSTS } from '@tinycld/core/server/internal/automation/limits'
import type {
    CoreSend,
    PlannedStep,
    SendGiven,
} from '@tinycld/core/server/internal/automation/run-action'
import {
    OWN_HEADERS,
    signatureOf,
    signedBytes,
} from '@tinycld/core/server/internal/webhooks/signature'
import { webhookAddress } from '@tinycld/core/shared/internal/lib/automation/outgoing'

// One text for each failure of the network. Another one for a refused private address would show a person which addresses
// the network of the server has.
const NO_ANSWER = 'The address did not answer.'

/** The dot of a value. `webhookAddress` refuses this text in a rule, and no escaped value has it. */
const VALUE_DOT = '%.'
const ESCAPED_DOT = '%2E'

/**
 * Whether the path has the same parts as with a letter in place of each dot of a value. A URL drops a part that is `.` or `..`,
 * also when its dots are encoded, and `..` drops the part before it too. So no escape keeps such a value in the path.
 */
function keepsPath(address: string) {
    // The rule can have escaped dots of its own. After this, each escaped dot is one of a value
    const marked = address.replaceAll(/%2e/gi, '.').replaceAll(VALUE_DOT, ESCAPED_DOT)
    const withLetters = (text: string) => text.replaceAll(ESCAPED_DOT, 'x')
    return withLetters(new URL(marked).pathname) === new URL(withLetters(marked)).pathname
}

const BAD_ADDRESS = 'The web address of this action is not correct.'

/** `filled` has the values of the record. The check is on the text of the rule, where the host must be fixed. */
function addressOf(ofRule: unknown, filled: string, isOfValue: boolean) {
    const address = filled.trim()
    if (!webhookAddress.safeParse(ofRule).success) throw new Error(BAD_ADDRESS)
    if (!URL.canParse(address)) throw refusedParam(isOfValue, BAD_ADDRESS)
    if (!keepsPath(address)) {
        throw refusedParam(isOfValue, 'A value of the record changes the path of the web address.')
    }
    return address.replaceAll(VALUE_DOT, '.')
}

// The statuses with which a receiver refuses the content of a request. A receiver that has an error for one value answers
// with 500 too. With 502, 503 and 504, no receiver is there
const OF_CONTENT = new Set([400, 413, 422, 500])
// Too long an address, or too long headers, which the address is part of
const OF_LENGTH = new Set([414, 431])
// The answers about the thing at a path. A 3xx is one too
const OF_PATH = new Set([404, 409, 410])

/** Whether a value of the record can be why the address answered with this status. */
function isAnswerToValue(status: number, { action, fields }: PlannedStep) {
    // With no record, the post has no value
    if (fields === null) return false
    if (OF_CONTENT.has(status)) return true
    const address = String(action.params.url)
    if (OF_LENGTH.has(status)) return hasValue(address, fields)
    if (!OF_PATH.has(status) && (status < 300 || status >= 400)) return false
    // Not the query or the fragment: a value there does not choose what the receiver looks for
    const [path] = address.split(/[?#]/)
    return hasValue(path, fields)
}

/** What the rule may see of the event, and no more. */
async function bodyOf(
    { rule: { id, name }, trigger, fields }: PlannedStep,
    values: SendGiven['values']
) {
    const rule = { id, name }
    if (trigger.collection === null || fields === null) return { rule }
    return { collection: trigger.collection, record: await values.all(), rule }
}

/** The headers of our own format, which `provideWebhookSource` takes. Without a secret there is no signature. */
async function signedHeaders(
    { runId, index }: PlannedStep,
    body: Uint8Array<ArrayBuffer>,
    secret: string | undefined
) {
    // The id is the same when the step runs again, so the receiver knows a repeat
    const id = `${runId}-${index}`
    const time = String(Math.floor(Date.now() / 1000))
    const headers = { [OWN_HEADERS.id]: id, [OWN_HEADERS.time]: time }
    // A mark with no stored secret stopped the action before this, so an empty one is an action with no secret
    if (!secret) return headers
    const bytes = signedBytes({ id, time, event: '' }, body)
    return { ...headers, [OWN_HEADERS.signature]: await signatureOf(secret, bytes) }
}

async function post(url: string, init: RequestInit, step: PlannedStep) {
    const { rule, server } = step
    let response: Response
    try {
        response = await fetch(url, init)
    } catch (error) {
        // The operator can need the cause, such as `egress_refused`. Not the text, which has the address
        const cause = error instanceof Error ? (error.cause ?? error) : error
        server.log.warn('automation.webhook', 'a webhook of a rule got no answer', {
            ruleId: rule.id,
            ...kindOfError(cause),
        })
        throw new Error(NO_ANSWER)
    }
    if (response.ok) return
    const answered = `The address answered with status ${response.status}.`
    const isOfValue = isAnswerToValue(response.status, step)
    throw isOfValue ? new AnswerToValue(answered) : new Error(answered)
}

export const postWebhook: CoreSend = {
    tooLate: NO_ANSWER,
    checks: { url: webhookAddress },
    // A value is data of another person. It stays one part of the path, the query or the fragment
    escapes: { url: value => escapedForUrl(value).replaceAll('.', VALUE_DOT) },
    async run(step, { params, values, signal }) {
        const ofRule = step.action.params.url
        const url = addressOf(ofRule, params.url ?? '', hasValue(ofRule, step.fields))
        // Owed: here a webhook of a rule of the demo user is skipped, with `isDemoUser` of `server/demo` (G10). Before
        // the claim, so that it takes no place in the hour.
        const body = new TextEncoder().encode(JSON.stringify(await bodyOf(step, values)))
        const headers = {
            'Content-Type': 'application/json',
            'User-Agent': 'TinyCld/1.0',
            ...(await signedHeaders(step, body, params.secret)),
        }
        const init = { method: 'POST', headers, body, redirect: 'manual', signal } as const
        await sendOnce(step, POSTS, signal, () => post(url, init, step))
    },
}
