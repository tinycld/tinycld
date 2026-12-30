// The schema reads this file, so it imports nothing.

/**
 * The most bytes of the answers of a submission of a web form. A visitor with no account writes them. The route takes
 * less of what the visitor sends (`MAX_ANSWERS_BYTES`). The server adds the computed cells of a table, so the route
 * checks what it stores against this number too, and refuses with a message for the page.
 */
export const ANSWERS_BYTES = 1024 * 1024
