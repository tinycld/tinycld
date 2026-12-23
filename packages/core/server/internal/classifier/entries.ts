import type { ClassifyState, ClassifyStep } from '@tinycld/core/server/internal/classifier/steps'

/** The functions that need the key, the store and the database of core. */
export interface ClassifierEngine {
    isAvailable(): Promise<boolean>
    step(state: ClassifyState): Promise<ClassifyStep>
}

// Each start of the server code gives it again, so it is no state that one call leaves for the next
let engine: ClassifierEngine | undefined

/** Core gives its engine while it loads. The public module cannot import the engine, which has `ferrobase:server`. */
export function provideClassifier(given: ClassifierEngine): void {
    if (engine !== undefined) throw new Error('classifier: core gave its engine')
    engine = given
}

export function classifierEngine(): ClassifierEngine {
    if (engine === undefined) throw new Error('classifier: core gave no engine')
    return engine
}
