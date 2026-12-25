// In characters, so an emoji of one code point counts as one: `max` of zod counts the same way. For the server and for
// the form.

/** Ferrobase itself refuses a longer name: the form only says it before the save. */
export const GROUP_NAME_MAX = 100
export const GROUP_DESCRIPTION_MAX = 500
