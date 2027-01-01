import type { Operator } from '@ferrobase/client/operator'
import type { SettingState } from '@tinycld/core/client/internal/lib/operator/setting-state'
import { isRecord } from '@tinycld/core/client/lib/errors'

export interface RequireMfaState {
    requireMfa: boolean
    state: Extract<SettingState, 'writable' | 'fixed'>
}

/**
 * The read of `requireMfa` does not say if the value can be changed. A dry run of a write of the present value says it,
 * and it needs no proof of the user.
 */
export async function readRequireMfa(
    operator: Pick<Operator, 'mfa' | 'setRequireMfa'>
): Promise<RequireMfaState> {
    const { requireMfa } = await operator.mfa()
    try {
        await operator.setRequireMfa(requireMfa, { dryRun: true })
    } catch (error) {
        if (!isRecord(error) || error.code !== 'shard_level_key') throw error
        return { requireMfa, state: 'fixed' }
    }
    return { requireMfa, state: 'writable' }
}
