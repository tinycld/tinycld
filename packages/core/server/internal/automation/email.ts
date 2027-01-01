// The action `core:send-email`.

import { mail, publicUrl } from 'ferrobase:server'
import {
    AnswerToValue,
    hasValue,
    refusedParam,
    SkippedAction,
} from '@tinycld/core/server/internal/automation/action-params'
import { RateLimited, sendOnce } from '@tinycld/core/server/internal/automation/budget'
import { ownValue } from '@tinycld/core/server/internal/automation/checks'
import { cutText } from '@tinycld/core/server/internal/automation/cut-text'
import { skipForDemoUser } from '@tinycld/core/server/internal/automation/demo-owner'
import { allEntries, COLLECTION_OF_SIGN_IN } from '@tinycld/core/server/internal/automation/entries'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { EMAILS } from '@tinycld/core/server/internal/automation/limits'
import { loopHeader } from '@tinycld/core/server/internal/automation/loop-header'
import {
    type CoreSend,
    currentRecord,
    type PlannedStep,
} from '@tinycld/core/server/internal/automation/run-action'
import { emailAddress } from '@tinycld/core/shared/internal/lib/automation/outgoing'

// The limits of `mail.send`
const MAX_SUBJECT_BYTES = 512
const MAX_BODY_BYTES = 1024 * 1024
// A line end would start a new header, and the others change how a text looks. `mail.send` refuses all of them.
const NOT_IN_A_SUBJECT = /[\p{Cc}\u2028\u2029\u200b-\u200d\ufeff\u202a-\u202e\u2066-\u2069]+/gu

const CUT = '…'
const bytesOf = (text: string) => new TextEncoder().encode(text).length

const NO_ADDRESS = 'The recipient is not one email address.'

function recipientOf(to: string, isOfValue: boolean) {
    const address = emailAddress.safeParse(to)
    if (address.success) return address.data
    throw refusedParam(isOfValue, NO_ADDRESS)
}

function subjectOf(subject: string) {
    // The start is enough. In a long text with many line ends, the `replace` fills the memory
    const start = cutText(subject.toWellFormed(), 8 * MAX_SUBJECT_BYTES)
    const line = start.replace(NOT_IN_A_SUBJECT, ' ').trim()
    return cutText(line, MAX_SUBJECT_BYTES).trimEnd() || '(no subject)'
}

/** No error for a long text: another person can choose its size, and an error counts as a failure of the rule. */
function textOf(body: string) {
    const text = body.toWellFormed()
    if (bytesOf(text) <= MAX_BODY_BYTES) return text
    return `${cutText(text, MAX_BODY_BYTES - bytesOf(CUT))}${CUT}`
}

/** Asks the packages that know the record. No answer means that the email is not sent. */
async function checkGuards(step: PlannedStep) {
    const { collection } = step.trigger
    if (collection === null || step.record === null) return
    for (const entry of allEntries()) {
        const guard = ownValue(entry.parts.sendGuards, collection)
        if (guard === undefined) continue
        const record = await currentRecord(step, entry)
        if (record === null) {
            throw new SkippedAction('The record of this email is not there now.')
        }
        let reason: string | null
        try {
            reason = await guard(record, { db: entry.parts.server.db })
        } catch (error) {
            // Its text can have a value that the author of the rule may not see
            step.server.log.error('automation.send_guard', 'the check of an email failed', {
                ruleId: step.rule.id,
                pkg: entry.pkg,
                ...kindOfError(error),
            })
            throw new Error('The check of this email failed, so it was not sent.')
        }
        if (reason !== null) throw new SkippedAction(reason)
    }
}

/**
 * The job of a rule about a new user can wait, and an admin can remove that person before the send. Their address is a
 * value of the plan, so the send would still find it. A mail to another address, such as to an admin, still goes.
 */
async function checkRecipient({ trigger, record, db }: PlannedStep, isOfValue: boolean) {
    if (!isOfValue || trigger.collection !== COLLECTION_OF_SIGN_IN || record === null) return
    const [found] = await db.aggregate('users', {
        where: { id: { _eq: record.id }, deleted: { _eq: false } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    if (Number(found?.values.count ?? 0) === 0) {
        throw new SkippedAction('The person of this email was removed.')
    }
}

/**
 * A failed send with a filled param does not count as a failure of the rule. The mail server can refuse an address or a
 * content for good or for a time, and a mail server that is down is no fault of the rule.
 */
const failedSend = (text: string, { action, fields }: PlannedStep) =>
    Object.values(action.params).some(param => hasValue(param, fields))
        ? new AnswerToValue(text)
        : new Error(text)

async function send(
    message: { to: string; subject: string; text: string },
    step: PlannedStep,
    isOfValue: boolean
) {
    try {
        await mail.send({ ...message, header: loopHeader(publicUrl()) })
    } catch (error) {
        const kind = kindOfError(error)
        if (kind.code === 'rate_limited') {
            throw new RateLimited('The server sends too many emails now, so this one was not sent.')
        }
        if (kind.code === 'mail_refused') {
            throw failedSend('The mail server refused this email.', step)
        }
        // `mail.send` can refuse an address that our check takes
        const isRefusedAddress = kind.code === 'invalid_email' || kind.code === 'invalid_request'
        if (isRefusedAddress && isOfValue) throw new SkippedAction(NO_ADDRESS)
        step.server.log.error('automation.email', 'an email of a rule was not sent', {
            ruleId: step.rule.id,
            ...kind,
        })
        const failed = 'The email could not be sent.'
        // The mail server can have the mail, so the text must not say that it was not sent
        if (kind.code === 'mail_failed') {
            const unknown =
                'The mail server did not confirm this email, so it is not known if it was sent.'
            throw failedSend(unknown, step)
        }
        // A send leaves one time at most (`sendOnce`), so nothing sends a deferred mail again
        if (kind.code === 'mail_deferred') {
            throw failedSend('The email was not sent, and it is not tried again.', step)
        }
        throw new Error(failed)
    }
}

export const sendEmail: CoreSend = {
    // The server continues the send, because `mail.send` takes no signal
    tooLate: 'The mail server did not answer in time. The email can still arrive.',
    async run(step, { params, signal }) {
        await skipForDemoUser(step)
        const isOfValue = hasValue(step.action.params.to, step.fields)
        const message = {
            to: recipientOf(params.to ?? '', isOfValue),
            subject: subjectOf(params.subject ?? ''),
            text: textOf(params.body ?? ''),
        }
        await checkGuards(step)
        await checkRecipient(step, isOfValue)
        await sendOnce(step, EMAILS, signal, () => send(message, step, isOfValue))
    },
}
