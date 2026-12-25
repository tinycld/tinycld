/**
 * For `refine` of a form whose server compares `String.length`. `max` of zod counts an emoji as one, and `length` as two,
 * so the form would take a text that the server refuses.
 */
export const isAtMost = (max: number) => (text: string) => text.length <= max
