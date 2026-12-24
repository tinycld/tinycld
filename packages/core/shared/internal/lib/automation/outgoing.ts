// Where a message of a rule may go. The server and the rule builder have the same checks.

import { renderTemplate } from '@tinycld/core/shared/internal/lib/automation/template'
import { MAX_PATH, safePath } from '@tinycld/core/shared/internal/lib/notify/safe-path'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const MAX_ADDRESS = 254
// `trim` also takes away a line end, and a value with one is no address that a person typed
const LINE_END = /[\r\n\v\f\u0085\u2028\u2029]/

/** One address, with no name and no brackets. A comma or a semicolon is in no address, so a list is refused. */
export const emailAddress = z
    .string()
    .refine(value => !LINE_END.test(value))
    .trim()
    .max(MAX_ADDRESS)
    .pipe(z.email())

// The host and the port must end before the first placeholder: a value of a record is data of another person, and it
// must not choose who gets the message. No `@`, which would make a user name of the text before it.
const FIXED_HOST = /^https?:\/\/[^\s{}\\@/?#]+(?:[/?#]|$)/i

function isWebAddress(value: string) {
    if (!FIXED_HOST.test(value)) return false
    // React Native has no `URL.canParse`
    try {
        return new URL(value).host !== ''
    } catch {
        return false
    }
}

// A value after such a `%` could complete the escape, and so write a dot that no check of the value sees
const OPEN_ESCAPE = /%(?![0-9a-f]{2})/i
const hasOpenEscape = (address: string) => OPEN_ESCAPE.test(address)

/** The address of a webhook as the rule has it, with its placeholders. */
export const webhookAddress = z
    .string()
    .trim()
    .refine(isWebAddress, {
        abort: true,
        error: 'Enter a web address that starts with https:// or http://. A placeholder can only be after the host.',
    })
    .refine(value => !hasOpenEscape(value), {
        error: 'In a web address, write the sign % as %25.',
    })

/**
 * The link of a notification as the rule has it, with its placeholders. `safePath` needs `/a` with its end, or `/p/` with
 * a character, so a placeholder cannot come before the page is sure. The values of a run can still make it unsafe, so the
 * action asks again.
 */
export const pageLink = z
    .string()
    .trim()
    .refine(link => link === '' || safePath(link) !== null, {
        abort: true,
        error: 'Enter a page of this app, such as /a/settings. A placeholder can only be after /a/ or /p/.',
    })
    .refine(link => !hasOpenEscape(link), { error: 'In a link, write the sign % as %25.' })
    // Without its placeholders it has the length that no run can go below
    .refine(link => renderTemplate(link, () => '').length <= MAX_PATH, {
        error: `A link has at most ${MAX_PATH} characters.`,
    })
