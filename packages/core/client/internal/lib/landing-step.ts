// The moves that the app itself makes from a landing page. `useLandingRedirect` notes them, and an open overlay reads
// them: such a move is not the user who leaves.

/** The path that each landing page sent the user to, on its last visit. */
const steps = new Map<string, string>()

export function noteLandingStep(from: string, to: string): void {
    steps.set(from, to)
}

/** At the start of a visit of the landing page: a move that the user makes from it is not the one of the last visit. */
export function forgetLandingStep(from: string): void {
    steps.delete(from)
}

/** True when the app already sent the user on in this visit of the landing page. */
export const hasLandingStep = (from: string): boolean => steps.has(from)

/** True when the app, and not the user, went from `from` to `to`. */
export const isLandingStep = (from: string, to: string): boolean => steps.get(from) === to
