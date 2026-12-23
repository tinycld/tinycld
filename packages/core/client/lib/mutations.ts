import { createTransaction, type Transaction } from '@tanstack/db'
import {
    type UseMutationOptions,
    type UseMutationResult,
    useMutation as useTanStackMutation,
} from '@tanstack/react-query'
import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { noteHandled } from '@tinycld/core/client/internal/lib/handled-errors'
import { type Db, writeBatch } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import {
    errorToString,
    isCancelled,
    isSessionEnd,
    isUnreached,
    logFailure,
    logSessionEnd,
    SERVER_UNREACHED_MESSAGE,
    sessionEnded,
} from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { useConnectivityStore } from '@tinycld/core/client/lib/stores/connectivity-store'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { writesAvailability } from '@tinycld/core/client/lib/writes-available'

type TransactionYield = Transaction | Transaction[]

type MutationGenerator<TData> = Generator<TransactionYield, TData, void>

/** Waits until the server took the write. */
async function settled(transaction: Transaction): Promise<void> {
    try {
        await transaction.when('settled')
    } catch (error) {
        // TanStack DB gives no error when an earlier write to the same row failed and took this one with it
        throw error ?? new UserError('An earlier change to the same record was not saved.')
    }
}

async function drain<TData>(steps: MutationGenerator<TData>): Promise<TData> {
    let step = steps.next()
    while (!step.done) {
        await Promise.all([step.value].flat().map(settled))
        step = steps.next()
    }
    return step.value
}

/**
 * Waits for each transaction that `fn` yields before it goes on, and for all transactions of a yielded array. The first
 * failure ends it, so no later step runs.
 *
 *     await performMutations(function* () {
 *         yield addresses.insert({ id: newId(), ...address })
 *         yield customers.insert({ id: newId(), ...customer })
 *     })
 */
export async function performMutations<TData = void>(
    fn: () => MutationGenerator<TData>
): Promise<TData> {
    return drain(fn())
}

/**
 * Sends the writes of `fn` as one request: the server saves all of them, or none. Use it when a part of the result is a
 * defect (a document and its lines). `fn` must not wait for anything: the request goes out when it returns.
 *
 *     const save = useMutation({
 *         mutationFn: (values: FormValues) =>
 *             atomic(() => {
 *                 orders.update(id, draft => { draft.note = values.note })
 *                 for (const line of values.lines) lines.insert(line)
 *             }),
 *         onError: handleMutationErrorsWithForm({ setError, getValues, collection: 'shop/orders' }),
 *     })
 */
export function atomic(fn: () => void): Transaction {
    return createTransaction({ mutationFn: writeBatch }).mutate(fn)
}

// The checks look at the value and not at the function: a wrapper of a generator function is a plain function, and its
// writes would then count as saved with no wait for them.
const isGenerator = (value: unknown): value is MutationGenerator<unknown> =>
    typeof (value as Partial<MutationGenerator<unknown>> | null)?.next === 'function' &&
    typeof (value as Partial<MutationGenerator<unknown>>)[Symbol.iterator] === 'function'

const isTransaction = (value: unknown): value is Transaction =>
    typeof (value as Partial<Transaction> | null)?.when === 'function'

type MutationFn<TData, TVariables> = (
    variables: TVariables
) => MutationGenerator<TData> | Promise<TData> | TData

async function run<TData, TVariables>(
    mutationFn: MutationFn<TData, TVariables>,
    variables: TVariables
): Promise<TData> {
    const result = mutationFn(variables)
    if (isGenerator(result)) return drain(result as MutationGenerator<TData>)
    const data = await result
    if (isTransaction(data)) await settled(data)
    return data
}

/**
 * After a change of the user, the end of a save of the old user is nothing for the new one: each result becomes the
 * error `other_user`. The code of an error does not tell that by itself (`unknown_outcome` for a write on the wire,
 * `offline` for one that had not left), and an answer that still comes in must not run `onSuccess` of the old screen.
 *
 * Work that waited for its turn or for its next try does not start at all: it could go out as the next user.
 */
async function ofUser<TData>(db: Db | null, work: () => Promise<TData>): Promise<TData> {
    if (db?.isClosed) throw sessionEnded()
    try {
        const data = await work()
        if (!db?.isClosed) return data
    } catch (error) {
        if (!db?.isClosed) throw error
        throw sessionEnded(error)
    }
    throw sessionEnded()
}

/** The work of a hook. Its `onError` tells the user, so a caller of `mutateAsync` in core must not do it again. */
async function told<TData>(db: Db | null, work: () => Promise<TData>): Promise<TData> {
    try {
        return await ofUser(db, work)
    } catch (error) {
        noteHandled(error)
        throw error
    }
}

/** Makes an async function of a generator function that yields transactions. */
export function mutation<TData = void, TVariables = void>(
    genFn: (variables: TVariables) => MutationGenerator<TData>
): (variables: TVariables) => Promise<TData> {
    return variables => drain(genFn(variables))
}

// Without it, a failed write of a mutation with no `onError` is a row that jumps back, with no word to the user
function reportMutationError(mutationKey: readonly unknown[] | undefined) {
    const operation = mutationKey ? mutationKey.join('.') : 'unhandled'
    return (error: unknown): void => {
        if (isCancelled(error)) return
        if (isSessionEnd(error)) {
            logSessionEnd(operation, error)
            return
        }
        const writes = writesAvailability(useConnectivityStore.getState())
        if (!writes.available || isUnreached(error)) {
            log.info('mutation.offline', 'a change did not reach the server', { operation })
            const body = writes.available ? SERVER_UNREACHED_MESSAGE : writes.reason
            showErrorNotice({ title: "Your change wasn't saved", body, operation })
            return
        }
        logFailure('mutation.error', error, { operation })
        const body = errorToString(error)
        showErrorNotice({ title: 'Something went wrong', body, operation })
    }
}

type MutationOptions<TData, TError, TVariables> = Omit<
    UseMutationOptions<TData, TError, TVariables>,
    'mutationFn'
> & { mutationFn: MutationFn<TData, TVariables> }

/**
 * `useMutation` of TanStack Query, whose `mutationFn` can also be a generator function that yields transactions (see
 * `performMutations`), or give the transaction of `atomic`. It succeeds when the server took the writes.
 *
 * With no `onError`, a failure is a message for the user and an error in the log. Your own `onError` replaces both. A
 * request that the user cancelled (`AbortError`) gives neither.
 *
 * After a sign-out or a change of the user, `onSuccess` does not run, also when the save succeeded. Your own `onError`
 * and `onSettled` still run, with the error `other_user`. When they do more than `handleMutationErrorsWithForm`, they
 * must return first when `isSessionEnd(error)` is true: another user can be on the screen. A `mutationFn` that has not
 * started by then never runs.
 *
 *     const create = useMutation({
 *         mutationFn: function* (values: FormValues) {
 *             yield contacts.insert({ id: newId(), ...values })
 *         },
 *         onSuccess: navigateBack,
 *         onError: handleMutationErrorsWithForm({ setError, getValues }),
 *     })
 */
export function useMutation<TData = unknown, TError = Error, TVariables = void>({
    mutationFn,
    ...options
}: MutationOptions<TData, TError, TVariables>): UseMutationResult<TData, TError, TVariables> {
    const db = useDb()
    return useTanStackMutation<TData, TError, TVariables>({
        ...options,
        onError: options.onError ?? reportMutationError(options.mutationKey),
        mutationFn: variables => told(db, () => run(mutationFn, variables)),
    })
}

type StagedMutationOptions<TData, TError, TVariables> = Omit<
    UseMutationOptions<TData, TError, TVariables>,
    'mutationFn' | 'onMutate' | 'scope'
> & {
    /**
     * The writes of one call, with the rules of the callback of `atomic`. It runs in the call of `mutate`, so the rows
     * show at once. Its result is the data of the mutation.
     */
    stage: (variables: TVariables) => TData
    /** The requests of calls with the same id go out one at a time, in the order of the calls. */
    scope: { id: string }
    /**
     * True for a refusal that says that the server has the result already, such as `conflict` for a row that another
     * page made. The call is then a success.
     */
    isDoneBy?: (error: unknown) => boolean
}

/**
 * A mutation that shows its rows at once and sends its request in turn. Use it when the server must get the calls in the
 * order of the user (it gives each one a number), and the user must not wait for the call before. A plain `useMutation`
 * with a `scope` shows its rows only after the request before it.
 *
 * Each call is one `atomic` request. A request that fails takes back its own rows, and the calls after it go on.
 *
 *     const create = useStagedMutation({
 *         scope: { id: `cards.create.${boardId}` },
 *         stage: (title: string) => {
 *             const id = newId()
 *             cards.insert({ id, board: boardId, title })
 *             return id
 *         },
 *     })
 */
export function useStagedMutation<TData = unknown, TError = Error, TVariables = void>({
    stage,
    isDoneBy = () => false,
    ...options
}: StagedMutationOptions<TData, TError, TVariables>): UseMutationResult<TData, TError, TVariables> {
    const db = useDb()
    return useTanStackMutation<TData, TError, TVariables>({
        ...options,
        onError: options.onError ?? reportMutationError(options.mutationKey),
        // `scope` holds back only `mutationFn`
        onMutate: (variables, context) => {
            stagedCalls.set(context, stageCall(stage, variables))
        },
        mutationFn: async (variables, context) => {
            const { transaction, data } =
                stagedCalls.get(context) ?? stageCall<TData, TVariables>(stage, variables)
            stagedCalls.delete(context)
            // It is not pending when a failed write to one of its rows took it back. `settled` gives the errors.
            if (transaction.state === 'pending') transaction.commit().catch(() => {})
            await told(db, () =>
                settled(transaction).catch(error => {
                    if (!isDoneBy(error)) throw error
                })
            )
            return data as TData
        },
    })
}

interface StagedCall {
    transaction: Transaction
    data: unknown
}

// TanStack Query gives the same context object to `onMutate` and `mutationFn` of one call, and nothing else links them
const stagedCalls = new WeakMap<object, StagedCall>()

function stageCall<TData, TVariables>(
    stage: (variables: TVariables) => TData,
    variables: TVariables
): StagedCall {
    let data: unknown
    const transaction = createTransaction({ autoCommit: false, mutationFn: writeBatch })
    transaction.mutate(() => {
        data = stage(variables)
    })
    return { transaction, data }
}
