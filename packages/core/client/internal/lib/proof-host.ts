import { FerrobaseError } from '@ferrobase/client'
import type { Db } from '@tinycld/core/client/lib/data'
import { isRecord, sessionEnded } from '@tinycld/core/client/lib/errors'
import { refusalCodeOf } from '@tinycld/core/client/lib/server-fetch'

export interface ProofDialogState {
    /** Another one for each open, for the `key` of the dialog. */
    readonly id: number
    readonly isOpen: boolean
}

/** What `useReauth` keeps for one screen: the requests that wait for a proof, and the state of their one dialog. */
export interface ProofHost {
    /** See `useReauth`. */
    withProof<T>(run: () => Promise<T>): Promise<T>
    /** The server took the proof. */
    confirm(): void
    /** The user closed the dialog. */
    cancel(): void
    /** Gives the function for the end of the screen. */
    mount(): () => void
    subscribe(listener: () => void): () => void
    read(): ProofDialogState
}

const needsProof = (error: unknown) => isRecord(error) && error.code === 'reauth_required'

/** `fetch` does not reject for a refusal, so the answer itself tells it. */
const isProofRefusal = async (result: unknown) =>
    result instanceof Response &&
    result.status === 403 &&
    (await refusalCodeOf(result)) === 'reauth_required'

const cancelled = () => new FerrobaseError('reauth_cancelled', 'The user gave no proof')

interface Asked {
    promise: Promise<void>
    resolve: () => void
    reject: (error: unknown) => void
}

// Not `Promise.withResolvers`: no run on a device has shown yet that React Native has it
function newAsked(): Asked {
    let resolve = () => {}
    let reject = (_error: unknown) => {}
    const promise = new Promise<void>((onProof, onCancel) => {
        resolve = onProof
        reject = onCancel
    })
    return { promise, resolve, reject }
}

/** `user` is the `Db` of the screen. After a change of the user, nothing goes out and nobody is asked. */
export function createProofHost(user: Pick<Db, 'isClosed'>): ProofHost {
    let state: ProofDialogState = { id: 0, isOpen: false }
    let waiting: Asked | null = null
    let isMounted = false
    /** The number of proofs that the server took. */
    let proofs = 0
    const listeners = new Set<() => void>()

    function show(next: ProofDialogState): void {
        state = next
        for (const listener of [...listeners]) listener()
    }

    function ask(): Promise<void> {
        // Nobody could answer the dialog
        if (!isMounted) return Promise.reject(cancelled())
        if (waiting === null) {
            waiting = newAsked()
            show({ id: state.id + 1, isOpen: true })
        }
        return waiting.promise
    }

    function end(settle: (asked: Asked) => void): void {
        if (waiting === null) return
        const asked = waiting
        waiting = null
        settle(asked)
        show({ ...state, isOpen: false })
    }

    // A change of the user also takes the screen away
    const cancel = () => end(asked => asked.reject(user.isClosed ? sessionEnded() : cancelled()))

    function checkUser(): void {
        if (user.isClosed) throw sessionEnded()
    }

    return {
        async withProof(run) {
            checkUser()
            const proofsBefore = proofs
            try {
                const result = await run()
                if (!(await isProofRefusal(result))) return result
            } catch (error) {
                if (!needsProof(error)) throw error
            }
            checkUser()
            // The user can give a proof for another request while this one is on its way
            if (proofs === proofsBefore) await ask()
            checkUser()
            return run()
        },
        confirm: () =>
            end(asked => {
                proofs += 1
                asked.resolve()
            }),
        cancel,
        mount() {
            isMounted = true
            return () => {
                isMounted = false
                cancel()
            }
        },
        subscribe(listener) {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        read: () => state,
    }
}
