import { db, jobs, kv } from 'ferrobase:server'
import {
    classifierAvailable,
    provideClassification,
    requestClassification,
} from '@tinycld/core/server/classifier'

const GIZMOS = 'automationstub/gizmos'

export const CLASSIFY_JOB = 'automationstub.classify'
/** The key in `kv` that says if the last job found a classifier. */
export const AVAILABLE_KEY = 'classifier-available'

export interface ClassifyPayload {
    gizmo: string
    user: string
}

provideClassification('automationstub', {
    options: () => ({}),
    async evidence({ recordId, users }) {
        const readers: string[] = []
        for (const user of users) {
            if (await db.as(user).get(GIZMOS, recordId)) readers.push(user.id)
        }
        const gizmo = await db.get(GIZMOS, recordId)
        if (gizmo === null || readers.length === 0) return []
        return [{ users: readers, metadata: { subject: gizmo.title } }]
    },
    // It can run two times with one result. The second run writes the same label
    async onResult({ recordId, user, result, preview }) {
        if (result.error !== null || preview) return
        await db.as(user).update(GIZMOS, recordId, { label: result.option.label })
        return 'label'
    },
})

jobs.define<ClassifyPayload>(CLASSIFY_JOB, async ({ payload: { gizmo, user }, db }) => {
    const isAvailable = await classifierAvailable()
    await kv.set(AVAILABLE_KEY, isAvailable)
    if (!isAvailable) return
    const request = { app: 'automationstub', collection: GIZMOS, recordId: gizmo, users: [user] }
    await db.transaction(tx => requestClassification(tx, request), { key: `classify-${gizmo}` })
})
