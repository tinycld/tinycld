// What the server and the app both know about the stamp and the proof of work of a public form.

/** A submit that comes sooner after the read of the form is of no person. */
export const STAMP_MIN_AGE_MS = 3000
export const STAMP_LIFE_MS = 2 * 60 * 60 * 1000
export const POW_LIFE_MS = 10 * 60 * 1000
/** A submit takes the ticket of an upload for this long. */
export const TICKET_LIFE_MS = 2 * 60 * 60 * 1000
/** The largest number of a challenge, which sets how much work a proof takes. */
export const POW_MAX_NUMBER = 50_000

/** Find `number` from 0 to `maxnumber` with `sha256(salt + number) == challenge`, in hex. */
export interface PowChallenge {
    algorithm: 'SHA-256'
    challenge: string
    salt: string
    maxnumber: number
    token: string
}

export interface PowProof {
    number: number
    token: string
}
