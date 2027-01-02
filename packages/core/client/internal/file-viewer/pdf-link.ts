export interface PdfLink {
    /** As the PDF has it. The device opens this text. */
    url: string
    kind: 'web' | 'mail'
    /** The host of a web address, or the address of a mail. */
    to: string
}

// Not `URL`: that of React Native takes the host from a text with a regular expression, and a part before "@" or a "\"
// gives it another host than the one that the device opens. So only the plain form of an address opens.
const PLAIN = /^[!-~]+$/
const WEB = /^https?:\/\/(\[[0-9a-f:.]+\](?::\d{1,5})?|[a-z0-9._-]+(?::\d{1,5})?)(?:[/?#][^\\]*)?$/i
const MAIL = /^mailto:([^@?#%,/\\]+@[a-z0-9.-]+)(?:\?.*)?$/i

/** Null for an address that must not open: another scheme, or a form that can hide where it goes. */
export function pdfLinkOf(url: string): PdfLink | null {
    if (!PLAIN.test(url)) return null
    const host = WEB.exec(url)?.[1]
    if (host !== undefined) return { url, kind: 'web', to: host.toLowerCase() }
    const address = MAIL.exec(url)?.[1]
    return address === undefined ? null : { url, kind: 'mail', to: address }
}
