export interface Problem {
    code: string
    message: string
}

/** Why a report cannot load or run. `problems` has one problem for each path of the definition (`columns.0.id`). */
export interface Refusal {
    /** 422: the definition names something that does not exist. 400: it is not valid. 500: a fault of the server. */
    status: 400 | 422 | 500
    problems: Record<string, Problem>
    /** How many problems the list leaves out. */
    more?: number
}

export type UnknownCode =
    | 'unknown_source'
    | 'unknown_link'
    | 'unknown_field'
    | 'unknown_column'
    | 'unknown_param'
    | 'unknown_group'
    | 'unknown_section'
    | 'unknown_subtotal'

/** The first problem of a formula: the checks of a formula stop at it. */
export class Refused extends Error {
    readonly status: 400 | 422

    constructor(
        readonly path: string,
        message: string,
        readonly code: 'invalid' | UnknownCode = 'invalid'
    ) {
        super(message)
        this.name = 'Refused'
        this.status = code === 'invalid' ? 400 : 422
    }
}

/** A client shows each problem at its field, so a definition with thousands of faults needs no longer list than this. */
const MOST_PROBLEMS = 50

/**
 * The problems of a definition, the first one for each path. A name that does not exist hides the other problems: most of
 * them come from the missing part.
 */
export class Problems {
    readonly #invalid = new Map<string, Problem>()
    readonly #unknown = new Map<string, Problem>()

    bad(path: string, message: string) {
        if (!this.#invalid.has(path)) this.#invalid.set(path, { code: 'invalid', message })
    }

    missing(path: string, code: UnknownCode, message: string) {
        if (!this.#unknown.has(path)) this.#unknown.set(path, { code, message })
    }

    add(refused: Refused) {
        if (refused.code === 'invalid') this.bad(refused.path, refused.message)
        else this.missing(refused.path, refused.code, refused.message)
    }

    /** Runs a check that throws at its first problem, and keeps that problem. */
    keep<T>(check: () => T): T | undefined {
        try {
            return check()
        } catch (error) {
            if (!(error instanceof Refused)) throw error
            this.add(error)
        }
    }

    refusal(): Refusal | null {
        const status = this.#unknown.size > 0 ? 422 : 400
        const found = [...(status === 422 ? this.#unknown : this.#invalid)]
        if (found.length === 0) return null
        const more = found.length - MOST_PROBLEMS
        return {
            status,
            problems: Object.fromEntries(found.slice(0, MOST_PROBLEMS)),
            ...(more > 0 && { more }),
        }
    }
}
