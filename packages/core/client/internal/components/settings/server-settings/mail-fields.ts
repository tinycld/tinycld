// The inputs of mail sending, for the screen of the settings and for the step of the setup. The rules say what the
// server takes, so that a mistake shows before the first write.
import type { FormCheck, ServerField } from '@tinycld/core/client/internal/lib/operator/server-form'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const ADDRESS = '[!-;=?A-~]+@[!-;=?A-~]+'
const ONE_ADDRESS = new RegExp(`^${ADDRESS}$`)
const NAMED = /^(.*?) <(.*)>$/s
const MAX_NAME_BYTES = 128
const MAX_USERNAME_BYTES = 255

// The characters that the server refuses in a header: they hide, reorder or fake text
const HIDDEN: readonly (readonly [number, number])[] = [
    ...([
        [0xad, 0xad],
        [0x34f, 0x34f],
        [0x600, 0x605],
        [0x61c, 0x61c],
        [0x6dd, 0x6dd],
    ] as const),
    ...([
        [0x70f, 0x70f],
        [0x890, 0x891],
        [0x8e2, 0x8e2],
        [0x115f, 0x1160],
    ] as const),
    ...([
        [0x180e, 0x180e],
        [0x200b, 0x200f],
        [0x2028, 0x202e],
        [0x2060, 0x2064],
    ] as const),
    ...([
        [0x2066, 0x206f],
        [0x2800, 0x2800],
        [0x3164, 0x3164],
        [0xfe00, 0xfe0f],
    ] as const),
    ...([
        [0xfeff, 0xfeff],
        [0xfff9, 0xfffb],
        [0x110bd, 0x110bd],
        [0x110cd, 0x110cd],
    ] as const),
    ...([
        [0x13430, 0x1343f],
        [0x1bca0, 0x1bca3],
        [0x1d173, 0x1d17a],
    ] as const),
    ...([
        [0xe0000, 0xe007f],
        [0xe0100, 0xe01ef],
    ] as const),
]

const isHidden = (char: string) => {
    const code = char.codePointAt(0) ?? 0
    return /\p{Cc}/u.test(char) || HIDDEN.some(([first, last]) => code >= first && code <= last)
}

/** The rule of the server for the name of a sender. */
const isName = (name: string) =>
    name !== '' &&
    new TextEncoder().encode(name).length <= MAX_NAME_BYTES &&
    ![...name].some(char => isHidden(char) || '"<>'.includes(char)) &&
    !/^\s|\s$|\s\s/.test(name)

function isSender(text: string) {
    const [, name, address] = NAMED.exec(text) ?? []
    if (name === undefined || address === undefined) return ONE_ADDRESS.test(text)
    return isName(name) && ONE_ADDRESS.test(address)
}

const optional = (isGood: (text: string) => boolean, message: string) =>
    z.string().refine(value => value.trim() === '' || isGood(value.trim()), message)

const isPort = (text: string) => /^\d{1,5}$/.test(text) && +text >= 1 && +text <= 65535
const isUsername = (text: string) =>
    new TextEncoder().encode(text).length <= MAX_USERNAME_BYTES && !/\p{Cc}/u.test(text)

export const MAIL_FIELDS: readonly ServerField[] = [
    {
        name: 'sending',
        key: 'mail.transport',
        label: 'Send mail',
        kind: 'switch',
        on: 'smtp',
        off: 'capture',
    },
    {
        name: 'from',
        key: 'mail.from',
        label: 'Sender',
        hint: 'An address, or a name and an address: Crew <crew@example.org>',
        kind: 'text',
        rule: optional(
            isSender,
            'Write an address, such as crew@example.org or Crew <crew@example.org>.'
        ),
    },
    {
        name: 'replyTo',
        key: 'mail.replyTo',
        label: 'Reply address',
        kind: 'text',
        rule: optional(text => ONE_ADDRESS.test(text), 'Write one address.'),
    },
    {
        name: 'host',
        key: 'mail.smtp.host',
        label: 'Mail server',
        hint: 'The SMTP server, such as smtp.example.org',
        kind: 'text',
        rule: optional(text => !/[\s/@]/.test(text), 'Write a host name or an IP address.'),
        pairedWith: ['mail.smtp.security'],
    },
    {
        name: 'port',
        key: 'mail.smtp.port',
        label: 'Port',
        hint: 'With no value: 465 for TLS, else 587',
        kind: 'number',
        rule: optional(isPort, 'Write a port from 1 to 65535.'),
    },
    {
        name: 'security',
        key: 'mail.smtp.security',
        label: 'Encryption',
        hint: '“None” is only for a server on this machine.',
        kind: 'choice',
        fallback: 'starttls',
        options: [
            { value: 'starttls', label: 'STARTTLS' },
            { value: 'tls', label: 'TLS' },
            { value: 'none', label: 'None' },
        ],
        // "None" needs the server on this machine first, and each other choice must be there before another server
        order: { starttls: -1, tls: -1, none: 1 },
        pairedWith: ['mail.smtp.host'],
    },
    {
        name: 'username',
        key: 'mail.smtp.username',
        label: 'User name',
        kind: 'text',
        rule: optional(isUsername, 'Write a user name of 255 characters or less.'),
    },
    {
        name: 'password',
        key: 'mail.smtp.password',
        label: 'Password',
        kind: 'secret',
        rule: z.string(),
    },
]

const isThisMachine = (host: string) =>
    host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host)

export const mailCheck: FormCheck = (values, refuse) => {
    const host = String(values.host ?? '').trim()
    if (values.sending === true) {
        if (String(values.from ?? '').trim() === '') refuse('from', 'Sending mail needs a sender.')
        if (host === '') refuse('host', 'Sending mail needs a mail server.')
    }
    if (values.security === 'none' && host !== '' && !isThisMachine(host)) {
        refuse('security', 'With no encryption, the mail server must be on this machine.')
    }
}
