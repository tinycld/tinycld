/** Apart from the node: the app of the native editor has no editor library. */
export const UNREADABLE = 'unreadableText'

/** `isUnreadable` for a document that is written as JSON. In a text of the user, the quotation marks have a backslash. */
export const isUnreadableJson = (json: string) => json.includes(`"type":"${UNREADABLE}"`)
