import type { RunParam } from '@tinycld/core/shared/internal/reports/definition/params'
import type { SourceDefinition } from '@tinycld/core/shared/internal/reports/definition/sources'
import type { Zone } from '@tinycld/core/shared/internal/reports/zone'

/** What the compiler knows of one run beside the definition. */
export interface Facts {
    readonly params: ReadonlyMap<string, RunParam>
    /** The clock of the reader. */
    readonly zone: Zone
    /** The first month of a fiscal year of the reader. */
    readonly fiscalStart: number
    /** The one currency of a source, or '' when it has none. */
    currencyOf(source: SourceDefinition): string
    /** The values of a choice whose groups are picked. */
    pickedValues(param: string): readonly string[]
}

/**
 * The compiler needs a fact that takes a read. Only a compile knows which facts it needs, and a function of a package must
 * not run without need. So the compile stops, `load` reads the fact, and the compile starts again.
 */
export class Needed {
    constructor(readonly load: () => Promise<void>) {}
}

export async function withFacts<T>(compile: () => T | Promise<T>): Promise<T> {
    for (;;) {
        try {
            return await compile()
        } catch (error) {
            if (!(error instanceof Needed)) throw error
            await error.load()
        }
    }
}
