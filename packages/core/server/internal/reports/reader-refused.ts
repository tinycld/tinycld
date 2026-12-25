/**
 * What `admit` of a source throws for a reader whom the package cannot serve: `throw new ReaderRefused(403, 'Only the staff
 * can see this.')`. The reader sees the message. Each other error of a source is a fault of the server, and shows no text.
 */
export class ReaderRefused extends Error {
    /** 400 to 499 */
    readonly status: number

    // No parameter property: Node reads this file as it is, in the check of the sources
    constructor(status: number, message: string) {
        super(message)
        this.name = 'ReaderRefused'
        if (!Number.isInteger(status) || status < 400 || status > 499) {
            throw new RangeError(`the status of a refusal is 400 to 499, and not ${status}`)
        }
        this.status = status
    }
}
