// What a client calls. The errors are codes, and the screens have the texts.

import { reject, rpc } from 'ferrobase:server'
import { isManager } from '@tinycld/core/server/internal/automation/owner'
import type { PauseState } from '@tinycld/core/server/internal/classifier/answer'
import { connect, readKey, readPause } from '@tinycld/core/server/internal/classifier/connection'
import { type VerifyError, verify } from '@tinycld/core/server/internal/classifier/engine'

export interface VerifyAnswer {
    ok: boolean
    /** Empty when `ok`. */
    error: VerifyError | ''
}

export const classifierVerify = rpc.define(
    'core.classifierVerify',
    async (_args: null, { user, admin }): Promise<VerifyAnswer> => {
        if (!isManager(user)) {
            throw reject('forbidden', 'Only an owner or an admin can verify the connection.')
        }
        // Full authority: no client may write the spend. It is safe: the caller is an owner or an admin, and gives no value
        const error = await verify(admin.db)
        return { ok: error === null, error: error ?? '' }
    }
)

export interface ClassifierStatus {
    available: boolean
    /** Only for an owner or an admin. */
    state?: 'ok' | PauseState
    /** Only for an owner or an admin. */
    hasKey?: boolean
}

export const classifierStatus = rpc.define(
    'core.classifierStatus',
    async (_args: null, { user }): Promise<ClassifierStatus> => {
        if (user.role === 'guest') throw reject('forbidden', 'A guest cannot use the classifier.')
        const available = (await connect()) !== null
        if (!isManager(user)) return { available }
        return {
            available,
            state: (await readPause()) ?? 'ok',
            hasKey: (await readKey()) !== null,
        }
    },
    { scope: 'read' }
)
