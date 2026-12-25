/** Apart from the node: the app of the native editor has no editor library. */
export const UNREADABLE = 'unreadableText'
export const UNREADABLE_CLASS = 'unreadable-text'

/** `isUnreadable` for a document that is written as JSON. In a text of the user, the quotation marks have a backslash. */
export const isUnreadableJson = (json: string) => json.includes(`"type":"${UNREADABLE}"`)

/** The same for the HTML that the editor wrote. No other block has this class. */
export const isUnreadableHtml = (html: string) =>
    html.startsWith(`<div class="${UNREADABLE_CLASS}">`)
