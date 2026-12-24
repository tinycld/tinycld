import { jobs, kv, newId, reject, rpc } from 'ferrobase:server'
import { requirePackageWrite } from '@tinycld/core/server/pkgaccess'
import { z } from 'zod'
import { AVAILABLE_KEY, CLASSIFY_JOB, type ClassifyPayload } from './classify'

const GIZMOS = 'automationstub/gizmos'

const gizmoArgs = z.object({ title: z.string().min(1) })

/** Adds a gizmo of the caller. The package has no screen that does it. */
export const addGizmo = rpc.define(
    'automationstub.addGizmo',
    async (args: { title: string }, ctx) => {
        const { success, data } = gizmoArgs.safeParse(args)
        if (!success) throw reject('bad_arguments', 'A gizmo needs a title.')
        const id = newId()
        await ctx.db.create(GIZMOS, { id, title: data.title, owner: ctx.user.id })
        return { id }
    }
)

const giftArgs = z.object({ gizmo: z.string(), user: z.string(), title: z.string().min(1) })

/** Gives a gizmo of the caller to another user, with a new title. No client may write the owner of a gizmo. */
export const giveGizmo = rpc.define(
    'automationstub.giveGizmo',
    async (args: { gizmo: string; user: string; title: string }, ctx) => {
        // The write guard of the package does not see a write of `ctx.admin.db`
        await requirePackageWrite({ db: ctx.admin.db, reject }, ctx.user, 'automationstub')
        const { success, data } = giftArgs.safeParse(args)
        const gizmo = success ? await ctx.db.get(GIZMOS, data.gizmo) : null
        if (!success || gizmo?.owner !== ctx.user.id) {
            throw reject('not_found', 'You have no such gizmo.')
        }
        await ctx.admin.db.update(GIZMOS, gizmo.id, { owner: data.user, title: data.title })
        return null
    }
)

const classifyArgs = z.object({ gizmo: z.string() })

/** Starts the classification of a gizmo for the caller. */
export const classify = rpc.define(
    'automationstub.classify',
    async (args: { gizmo: string }, ctx) => {
        const { success, data } = classifyArgs.safeParse(args)
        const gizmo = success ? await ctx.db.get(GIZMOS, data.gizmo) : null
        if (gizmo === null) throw reject('not_found', 'There is no such gizmo.')
        const payload: ClassifyPayload = { gizmo: gizmo.id, user: ctx.user.id }
        await jobs.enqueue(CLASSIFY_JOB, payload)
        return null
    }
)

/** Whether the job of the last call found a classifier. Null before the first one. */
export const foundClassifier = rpc.define(
    'automationstub.foundClassifier',
    () => kv.get<boolean>(AVAILABLE_KEY),
    { scope: 'read' }
)
