/**
 * True for the address that a web view gives with a message of a page that is a text of the app. Such a page has no
 * address of its own: iOS gives `about:blank`, and Android gives the origin, which is `null`. Another page with no origin
 * has `null` too, so this alone does not prove who sent the message.
 */
export const isPageAddress = (url: string) => url === '' || url === 'null' || url === 'about:blank'
