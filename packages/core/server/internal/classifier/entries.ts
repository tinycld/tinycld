// What a package gives core for the classifier, and what core gives its own public module.

import type { Actor } from '@tinycld/core/server/internal/automation/owner'
import type { Stage } from '@tinycld/core/server/internal/classifier/payload'
import type { ClassifyResult } from '@tinycld/core/server/internal/classifier/steps'

export interface ClassifiedRecord {
    /** The address of the collection, such as `widgets/orders`. */
    collection: string
    recordId: string
}

export interface ClassificationOptions {
    /**
     * Which rows of `core/classifier_labels` the model chooses from: those of the user (`personal`), or those of the
     * organization (`org`). Default: the rows of the user, else those of the organization when the user has none.
     */
    labels?: 'personal' | 'org'
    /**
     * True when the package acts by itself for this user on an option with `autoAction`. The second request, with the
     * `body`, then also comes when the first answer is such an option with a confidence below `autoActionThreshold`.
     * Default: false. The second request then comes only when the first answer is not sure.
     */
    needsFull?: boolean
}

/** The same texts for some users. */
export interface ClassificationEvidence {
    /** The ids of the users who may read all of these texts now. A user is in one group at most. */
    users: readonly string[]
    /**
     * What each request sends, such as `subject` and `from`. A text has at most 512 bytes, and `snippet` 1,200. A longer
     * one loses its end. An empty one is not sent. `null` is an error: give an empty text for a field with no value.
     */
    metadata: Readonly<Record<string, string>>
    /** The text of the record, at most 5,000 bytes of it. Core sends it only in the stage `full`. */
    body?: string | null
}

/**
 * What a package gives for its classifications. The functions run in a job of core, with the `ferrobase:server` of the
 * package: `db` has the rights of the package. Each user is active and no guest. `options` has 2 s, `options` and
 * `evidence` have 5 s together, and `onResult` has 5 s. When one throws, the log gets the name and the code of the error,
 * never its text, and core calls it again: five times at most.
 *
 * A `fetch` in them uses the grant of core, which is each public host. A job of the package uses the grant of the package.
 */
export interface ClassificationSource {
    /**
     * The choices of one user. Core calls it for each user at each step, for all users of a step at one time. An error
     * for one user does not stop the others.
     *
     * It must not open a `db.transaction`: until its end, the `db` of the calls for the other users throws.
     */
    options?(
        user: Actor
    ): ClassificationOptions | undefined | Promise<ClassificationOptions | undefined>
    /**
     * The texts for the model. Core calls it before each request, so read the record and the access of now each time,
     * such as with `db.as(user)`. A user in no group gets no request and no result.
     *
     * Read the record one time, and put the users with the same texts in one group. Users with the same labels and the
     * same texts share one request. A text that only one user has, such as a name, makes a request for each user.
     *
     * It must not write. In the stage `metadata`, core does not send the `body`, so you can leave it out.
     */
    evidence(
        record: ClassifiedRecord & { users: readonly Actor[] },
        context: { stage: Stage }
    ): readonly ClassificationEvidence[] | Promise<readonly ClassificationEvidence[]>
    /**
     * Does the work of the package with the result of one user, such as the label of a record. Core saved the result
     * before. It can give the name of what it did by itself, for `applied_action` of the row: at most 64 characters of
     * `A-Z a-z 0-9 _ . : -`. When a later run gives none, the name stays.
     *
     * It runs at least one time: after an error or a stop of the server it runs again with the same result, five times
     * at most. So it must be safe to repeat. The access of the user can have changed, so write with `db.as(user)`.
     *
     * Do nothing by yourself when `preview` or `argmaxMismatch` is true, or when `error` is not null.
     */
    onResult(
        given: ClassifiedRecord & { user: Actor; result: ClassifyResult; preview: boolean }
    ): string | undefined | Promise<string | undefined> | Promise<void>
}

/** As the server wants it for the name of a package. */
const PACKAGE_NAME = /^[a-z][a-z0-9]{0,31}$/

// Each start of the server code makes the same list, so it is no state that one call leaves for the next
const sources = new Map<string, ClassificationSource>()
let isLoaded = false

export function addSource(app: string, source: ClassificationSource): void {
    if (isLoaded) {
        throw new Error(`classifier: give the source of ${app} while the server code loads`)
    }
    if (!PACKAGE_NAME.test(app)) throw new Error(`classifier: '${app}' is no name of a package`)
    if (sources.has(app)) throw new Error(`classifier: ${app} gave its source`)
    // The build of a package does not check its types
    const { evidence, onResult, options = () => undefined } = source
    for (const [name, part] of Object.entries({ evidence, onResult, options })) {
        if (typeof part !== 'function') {
            throw new Error(`classifier: the ${name} of ${app} is no function`)
        }
    }
    sources.set(app, source)
}

/**
 * Call it only in a job or in a call of a package. It ends the registration, so a call at the top of a file makes the
 * `provideClassification` of the next package fail.
 */
export function findSource(app: string): ClassificationSource | undefined {
    isLoaded = true
    return sources.get(app)
}

/** What the public module needs of core. It cannot import it: these functions need `ferrobase:server`. */
export interface CoreFunctions {
    isAvailable(): Promise<boolean>
    newId(): string
    /**
     * Starts the job of core for rows of `core/classifier_requests`. The job is a part of the open transaction, also when
     * this is one of another package. No `beforeCommit` hook of core on the collection may do it: such a hook has its turn
     * before those of the packages, and the server then refuses the row that a hook of a package writes.
     */
    start(record: ClassifiedRecord & { app: string }, requests: string[]): Promise<void>
}
let core: CoreFunctions | undefined

/** Core calls it one time, while it loads. */
export function provideCore(given: CoreFunctions): void {
    if (core !== undefined) throw new Error('classifier: core gave its functions')
    core = given
}

export function fromCore(): CoreFunctions {
    if (core === undefined) throw new Error('classifier: core gave no functions')
    return core
}
