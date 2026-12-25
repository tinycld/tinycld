/** They show a text in another order than it has, so a name with them can look like the name of another person. */
const DIRECTION_MARKS = /[\u202a-\u202e\u2066-\u2069]/g

/** A name on one line. A name with a line break would look like two paragraphs. */
export const cleanName = (name: string | null | undefined) =>
    name?.replace(DIRECTION_MARKS, '').replace(/\s+/g, ' ').trim() ?? ''

/** The start of an email address, for a person with no name: a comment must not give the whole address to a visitor. */
export const nameOfPerson = ({ name, email }: { name: string; email?: string | null }) =>
    cleanName(name) || cleanName(email?.split('@')[0])
