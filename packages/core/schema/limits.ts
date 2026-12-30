/** The most bytes of a name that code chooses, such as the name of a package or of a setting. No person types one. */
export const NAME_BYTES = 400

/**
 * The most bytes of the answers of a submission of a web form. A visitor with no account writes them. The route takes
 * less (`MAX_ANSWERS_BYTES`), with a message for the page.
 */
export const ANSWERS_BYTES = 1024 * 1024
