import type { Refusal } from '@tinycld/core/shared/internal/reports/definition/problems'

/** The run was refused: the definition, a param or an option is wrong, or an amount is too large. */
export class RunRefused extends Error {
    constructor(readonly refusal: Refusal) {
        super('the run was refused')
        this.name = 'RunRefused'
    }
}
