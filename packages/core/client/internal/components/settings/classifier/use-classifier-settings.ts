import { newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { and, eq, inArray } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import type { ClassifierValues } from '@tinycld/core/client/internal/components/settings/classifier/classifier-schema'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { atomic } from '@tinycld/core/client/lib/mutations'
import schema from '@tinycld/core/schema'
import {
    CLASSIFIER_SETTINGS,
    type NumberSetting,
} from '@tinycld/core/shared/internal/lib/classifier-settings'
import { useMemo } from 'react'

export type ClassifierSetting = keyof typeof CLASSIFIER_SETTINGS

export const SETTING_IDS = Object.keys(CLASSIFIER_SETTINGS) as ClassifierSetting[]
const NAMES = Object.values(CLASSIFIER_SETTINGS).map(({ name }) => name)

interface StoredSetting {
    name: string
    value: unknown
}

/** The number that the server uses: a wrong value gives the default there too. */
function textOf(rows: readonly StoredSetting[], { name, fallback, min, max }: NumberSetting) {
    const value = rows.find(row => row.name === name)?.value
    return String(typeof value === 'number' && value >= min && value <= max ? value : fallback)
}

/** The numbers of the classifier, live, as the texts of the form. */
export function useClassifierSettings() {
    const settings = usePackage('core').collection(schema.settings)
    const {
        data,
        isReady: isSettled,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useLiveQuery({
        queryKey: ['classifier-settings'],
        query: q =>
            q
                .from({ row: settings })
                .where(({ row }) => and(eq(row.app, 'core'), inArray(row.name, NAMES))),
    })
    const isError = isLoadingError || isCrashed

    const stored = useMemo((): ClassifierValues => {
        const rows = data ?? []
        return {
            budgetUsd: textOf(rows, CLASSIFIER_SETTINGS.budgetUsd),
            fullThreshold: textOf(rows, CLASSIFIER_SETTINGS.fullThreshold),
            autoActionThreshold: textOf(rows, CLASSIFIER_SETTINGS.autoActionThreshold),
        }
    }, [data])

    /** Saves only the values of `patch`, so a change of another manager stays. Use it as the function of a mutation. */
    const save = (patch: Partial<ClassifierValues>) =>
        atomic(() => {
            for (const id of SETTING_IDS) {
                const text = patch[id]
                if (text === undefined) continue
                const { name } = CLASSIFIER_SETTINGS[id]
                const value = Number(text)
                const row = settings.toArray.find(row => row.app === 'core' && row.name === name)
                if (row === undefined) settings.insert({ id: newId(), app: 'core', name, value })
                else {
                    settings.update(row.id, draft => {
                        draft.value = value
                    })
                }
            }
        })

    /** Reads again after a failure. */
    const retry = async (): Promise<void> => {
        try {
            await reloadQuery(settings, query)
        } catch (error) {
            logFailure('core.classifier-settings', error)
        }
    }

    return { stored, isReady: isSettled && !isError, isError, retry, save }
}
