export interface PdfLink {
    /** What the device opens: the address of the PDF, made safe. */
    url: string
    kind: 'web' | 'mail'
    /** The host of a web address, or the address of a mail. */
    to: string
}

// Not `URL`: that of React Native takes the host from a text with a regular expression, and a part before "@" or a "\"
// gives it another host than the one that the device opens. So the host has only the plain form.
const CONTROL = /\p{Cc}/u
const WEB = /^https?:\/\/(\[[0-9a-f:.]+\](?::\d{1,5})?|[a-z0-9._-]+(?::\d{1,5})?)(?:[/?#][^\\]*)?$/i
const MAIL = /^mailto:([a-z0-9._+'-]+@[a-z0-9.-]+)(?:\?([^#]*))?(?:#.*)?$/i
const SUBJECT = /^subject=/i
// A new line can start another header, and a mail app that decodes "&" before it splits reads one more field
const NOT_IN_A_SUBJECT = /%(?:0[ad]|26)/i
const ONLY_DOTS = /^\.+(?::\d+)?$/

/** Null for an address that must not open: another scheme, or a form that can hide where it goes. */
export function pdfLinkOf(url: string): PdfLink | null {
    if (CONTROL.test(url)) return null
    const web = WEB.exec(url)
    if (web) return ONLY_DOTS.test(web[1]) ? null : linkOf(url, 'web', web[1].toLowerCase())
    const mail = MAIL.exec(url)
    if (!mail) return null
    const [, address, query = ''] = mail
    if (ONLY_DOTS.test(address.slice(address.indexOf('@') + 1))) return null
    // No other field: it can name more who get the mail, or give it a text
    const subject = query.split('&').find(field => SUBJECT.test(field))
    const kept =
        subject === undefined || NOT_IN_A_SUBJECT.test(subject)
            ? ''
            : `?subject=${subject.replace(SUBJECT, '')}`
    return linkOf(`mailto:${address}${kept}`, 'mail', address)
}

function linkOf(url: string, kind: PdfLink['kind'], to: string): PdfLink | null {
    try {
        // A space, and each character that is not of ASCII. The host has none: its form has only ASCII
        const safe = url.replace(/[ \u{80}-\u{10FFFF}]/gu, encodeURIComponent)
        // The sentence of the question ends with a dot of its own
        return { url: safe, kind, to: to.replace(/\.(?=:\d+$|$)/, '') }
    } catch {
        // Half of a character has no escape
        return null
    }
}
