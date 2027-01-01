/**
 * The mark of each email of a rule. A package of this app that receives mail knows by it that a rule of this server sent
 * the mail, so that the rule does not start again on its own mail. `url` is `publicUrl()`.
 */
export function loopHeader(url: string | null) {
    // A server that takes requests has a public URL. Only a check of the code and a command with no server have none
    const host = url === null ? null : new URL(url).host
    // `mail.send` refuses a longer value, and with it the mail. A host is ASCII here, so each character is one byte
    const isSendable = host !== null && host.length <= MAX_VALUE_BYTES
    return { name: 'X-TinyCld-Loop', value: isSendable ? host : 'unknown' }
}

// The limit of `mail.send`
const MAX_VALUE_BYTES = 256
