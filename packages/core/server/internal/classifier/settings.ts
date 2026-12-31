import type { ReadDb } from 'ferrobase:server'
import {
    CLASSIFIER_SETTINGS,
    type NumberSetting,
} from '@tinycld/core/shared/internal/lib/classifier-settings'

export type ClassifierSettings = Record<keyof typeof CLASSIFIER_SETTINGS, number>

/** `db` needs full authority, or that of a user who is no guest: a guest reads no settings and gets the defaults. */
export async function readClassifierSettings(db: ReadDb): Promise<ClassifierSettings> {
    const names = Object.values(CLASSIFIER_SETTINGS).map(({ name }) => name)
    const rows = await db.find('core/settings', {
        where: { app: { _eq: 'core' }, name: { _in: names } },
        fields: ['name', 'value'],
        limit: names.length,
    })
    // A wrong value gives the default, and not the nearest limit: it must not make an automatic action easier
    const numberOf = ({ name, fallback, min, max }: NumberSetting) => {
        const value = rows.find(row => row.name === name)?.value
        return typeof value === 'number' && value >= min && value <= max ? value : fallback
    }
    return {
        budgetUsd: numberOf(CLASSIFIER_SETTINGS.budgetUsd),
        fullThreshold: numberOf(CLASSIFIER_SETTINGS.fullThreshold),
        autoActionThreshold: numberOf(CLASSIFIER_SETTINGS.autoActionThreshold),
    }
}
