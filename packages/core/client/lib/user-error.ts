/**
 * An error whose message is a text for the user. The message of any other error of our own code is for the log only, and
 * the user gets a general text.
 */
export class UserError extends Error {
    override name = 'UserError'
}
