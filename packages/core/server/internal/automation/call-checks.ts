// What each function of automation that a client calls asks first.

import { reject, type User } from 'ferrobase:server'
import { isManager } from '@tinycld/core/server/internal/automation/owner'
import type { z } from '@tinycld/core/shared/internal/lib/zod-config'

export function refuseGuest({ role }: User): void {
    if (role === 'guest') throw reject('forbidden', 'A guest cannot use automation.')
}

/** Refuses a user who may not run a rule of the organization, or test one. */
export function refuseNoManager(user: User): void {
    if (isManager(user)) return
    throw reject('forbidden', 'Only an owner or an admin can run a rule of the organization.')
}

export function callArguments<T>(schema: z.ZodType<T>, args: unknown): T {
    const { success, data } = schema.safeParse(args)
    if (!success) throw reject('bad_arguments', 'This call is not correct.')
    return data
}
