import { isDemoUser } from '@tinycld/core/server/demo'
import { SkippedAction } from '@tinycld/core/server/internal/automation/action-params'
import type { PlannedStep } from '@tinycld/core/server/internal/automation/run-action'

/**
 * Visitors with no account share a demo user, so a rule of one sends nothing to another server. Call it before the claim
 * of a place in the hour.
 */
export async function skipForDemoUser({ db, owner }: Pick<PlannedStep, 'db' | 'owner'>) {
    if (await isDemoUser(db, owner.id)) {
        throw new SkippedAction('This is a demo, so nothing was sent.')
    }
}
