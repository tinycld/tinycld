// The action `core:post-webhook`.

import { type Budget, sendOnce } from '@tinycld/core/server/internal/automation/budget'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { CoreSend, PlannedStep } from '@tinycld/core/server/internal/automation/run-action'
import {
    OWN_HEADERS,
    signatureOf,
    signedBytes,
} from '@tinycld/core/server/internal/webhooks/signature'
import { webhookAddress } from '@tinycld/core/shared/internal/lib/automation/outgoing'

const BUDGET: Budget = {
    name: 'webhook',
    ofRule: { count: 60, reached: 'This rule reached its limit of 60 webhook posts an hour.' },
    ofPerson: {
        count: 300,
        reached: 'Your rules reached their limit of 300 webhook posts an hour.',
    },
}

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

/** `filled` has the values of the record. The check is on the text of the rule, where the host must be fixed. */
function addressOf(ofRule: unknown, filled: string) {
    const address = filled.trim()
    if (!webhookAddress.safeParse(ofRule).success || !URL.canParse(address)) {
        throw new Error('The web address of this action is not correct.')
    }
    if (!keepsPath(address)) {
        throw new Error('A value of the record changes the path of the web address.')
    }
    return address.replaceAll(VALUE_DOT, '.')
}

/** What the rule may see of the event, and no more. */
function bodyOf({ rule: { id, name }, trigger, fields }: PlannedStep) {
    const rule = { id, name }
    if (trigger.collection === null || fields === null) return { rule }
    const record = Object.fromEntries(fields.map(({ key, value }) => [key, value]))
    return { collection: trigger.collection, record, rule }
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

async function post(url: string, init: RequestInit, { rule, server }: PlannedStep) {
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
    if (!response.ok) throw new Error(`The address answered with status ${response.status}.`)
}

export const postWebhook: CoreSend = {
    tooLate: NO_ANSWER,
    checks: { url: webhookAddress },
    // A value is data of another person. It stays one part of the path, the query or the fragment
    escapes: {
        url: value => encodeURIComponent(value.toWellFormed()).replaceAll('.', VALUE_DOT),
    },
    async run(step, { params, signal }) {
        const url = addressOf(step.action.params.url, params.url ?? '')
        // Owed: here a webhook of a rule of the demo user is skipped, with `isDemoUser` of `server/demo` (G10). Before
        // the claim, so that it takes no place in the hour.
        const body = new TextEncoder().encode(JSON.stringify(bodyOf(step)))
        const headers = {
            'Content-Type': 'application/json',
            'User-Agent': 'TinyCld/1.0',
            ...(await signedHeaders(step, body, params.secret)),
        }
        const init = { method: 'POST', headers, body, redirect: 'manual', signal } as const
        await sendOnce(step, BUDGET, signal, () => post(url, init, step))
    },
}
