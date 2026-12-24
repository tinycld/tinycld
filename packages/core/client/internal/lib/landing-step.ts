// The moves that the app itself makes from a landing page. `useLandingRedirect` notes them, and an open overlay reads
// them: such a move is not the user who leaves.

interface Step {
    to: string
    /** The router had another path than the one of the landing page after the move. */
    hasLeft: boolean
}

/** The step that each landing page sent the user on, on its last visit. */
const steps = new Map<string, Step>()

/** The path of the move that is not at its end yet. */
let moving: string | null = null

export function noteLandingStep(from: string, to: string): void {
    steps.set(from, { to, hasLeft: false })
    moving = to
}

export function noteLandingLeft(from: string): void {
    const step = steps.get(from)
    if (step) step.hasLeft = true
}

/** At the end of the move to `to`, or when the user went to another page. */
export function endLandingMove(to: string): void {
    if (moving === to) moving = null
}

/** True while `path` is a part of the way to `to`: the outer layouts of a page come before the page. */
export const isOnTheWay = (path: string, to: string): boolean => to.startsWith(`${path}/`)

/** The end of the move that is on its way through `path`. With no such move, it is `path`. */
export const landingPathOf = (path: string): string =>
    moving !== null && isOnTheWay(path, moving) ? moving : path

/** At the start of a visit of the landing page: a move that the user makes from it is not the one of the last visit. */
export function forgetLandingStep(from: string): void {
    steps.delete(from)
}

/** True when the app already sent the user on in this visit of the landing page. */
export const hasLandingStep = (from: string): boolean => steps.has(from)

/** True when the move of this visit took the router away from the landing page. */
export const hasLeftLanding = (from: string): boolean => steps.get(from)?.hasLeft === true

/** True when the app, and not the user, went from `from` to `to`. */
export const isLandingStep = (from: string, to: string): boolean => steps.get(from)?.to === to
