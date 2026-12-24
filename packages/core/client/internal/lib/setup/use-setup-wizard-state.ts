import { FerrobaseError, MAX_WRITE_WAIT_MS, newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { and, createLiveQueryCollection, eq, type InitialQueryBuilder } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { hasCode } from '@tinycld/core/client/internal/lib/refusals'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { newWizardState } from '@tinycld/core/client/internal/lib/setup/wizard-logic'
import { withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { UserError } from '@tinycld/core/client/lib/user-error'
import schema from '@tinycld/core/schema'
import {
    parseWizardState,
    SETUP_WIZARD,
    type WizardState,
} from '@tinycld/core/shared/internal/lib/setup-wizard'

type Change = (state: WizardState) => WizardState

/** Another tab, or another manager, made the row first. */
const isTaken = hasCode('conflict')

const NOT_LOADED = 'The setup is not loaded yet. Try again.'

const startedNow = () => newWizardState(new Date().toISOString())

/**
 * How far the setup is, live. There is no row until the first action. `state` is null with no row, and also with a row
 * whose value cannot be read: `hasRow` tells which.
 */
export function useSetupWizardState() {
    const settings = usePackage('core').collection(schema.settings)
    const wizardRow = (q: InitialQueryBuilder) =>
        q
            .from({ row: settings })
            .where(({ row }) => and(eq(row.app, SETUP_WIZARD.app), eq(row.name, SETUP_WIZARD.name)))
    const {
        data,
        isReady: isSettled,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useLiveQuery({ queryKey: ['setup-wizard'], query: wizardRow })
    const row = data?.[0]
    const isError = isLoadingError || isCrashed
    const isReady = isSettled && !isError

    // From the store and not from the render: an action can wait for the one before it, and another tab can write
    const storedRow = () =>
        settings.toArray.find(
            ({ app, name }) => app === SETUP_WIZARD.app && name === SETUP_WIZARD.name
        )

    /** False when there is no row to change. */
    const changeRow = async (change: Change): Promise<boolean> => {
        const stored = storedRow()
        if (stored === undefined) return false
        const value = change(parseWizardState(stored.value) ?? startedNow())
        await performMutations(function* () {
            yield settings.update(stored.id, draft => {
                draft.value = value
            })
        })
        return true
    }

    /** Gets the row of the other tab, which did not arrive. The store asks for nothing that it has, so it starts again. */
    const loadRow = async (): Promise<void> => {
        await settings.reload()
        // `reload` ends before the answer, and this query waits for it
        const found = createLiveQueryCollection({ query: wizardRow })
        const limit = {
            ms: MAX_WRITE_WAIT_MS,
            signal: new AbortController().signal,
            errorAtLimit: () => new FerrobaseError('offline', 'The row did not come in time'),
        }
        try {
            await withTimeLimit(limit, () => found.toArrayWhenReady())
        } finally {
            await found.cleanup()
        }
    }

    const insertRow = (value: WizardState): Promise<void> =>
        performMutations(function* () {
            yield settings.insert({ id: newId(), ...SETUP_WIZARD, value })
        })

    const save = async (change: Change): Promise<void> => {
        // Before that, no row in the store does not mean that there is none
        if (!isReady) throw new UserError(NOT_LOADED)
        if (await changeRow(change)) return
        try {
            await insertRow(change(startedNow()))
        } catch (error) {
            if (!isTaken(error)) throw error
            if (storedRow() === undefined) await loadRow()
            if (!(await changeRow(change))) throw error
        }
    }

    const { mutateAsync } = useMutation({
        mutationKey: ['core', 'setup'],
        // One at a time: the second of two first actions must find the row of the first one
        scope: { id: 'core.setup' },
        mutationFn: save,
    })

    /**
     * Saves the state that `change` gives. It rejects when the save failed, and the user then has a message already.
     * `change` can run two times.
     */
    const update = (change: Change): Promise<void> => mutateAsync(change)

    /**
     * Makes the row if there is none, for a save that must come after it. Use it inside the function of a mutation, which
     * tells the user about a failure.
     */
    const start = async (): Promise<void> => {
        if (!isReady) throw new UserError(NOT_LOADED)
        if (storedRow() !== undefined) return
        try {
            await insertRow(startedNow())
        } catch (error) {
            if (!isTaken(error)) throw error
        }
    }

    /** Reads again after a failure. */
    const retry = async (): Promise<void> => {
        try {
            await reloadQuery(settings, query)
        } catch (error) {
            logFailure('core.setup', error)
        }
    }

    return {
        state: parseWizardState(row?.value),
        hasRow: row !== undefined,
        isReady,
        isError,
        retry,
        start,
        update,
    }
}
