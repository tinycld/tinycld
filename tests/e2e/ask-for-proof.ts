import type { Page } from '@playwright/test'
import { isDryRun } from './operator-writes'

/**
 * Answers the first request to `path` (a glob of the end of the address) with the refusal that the server gives for an old
 * proof. A sign-in is a proof for 1 minute or more, and a test server has no way to make it older. Each later request goes
 * to the real server, and also each proof. "with a second factor" of `profile.spec.ts` has the refusal of the server itself.
 * With `ofWrite`, a dry run of a setting goes through too: the refusal is for the first write.
 */
export async function askForProof(
    page: Page,
    path: string,
    { ofWrite = false }: { ofWrite?: boolean } = {}
): Promise<void> {
    let isFirst = true
    await page.route(`**${path}`, route => {
        if (!isFirst || (ofWrite && isDryRun(route.request()))) return route.continue()
        isFirst = false
        const error = { code: 'reauth_required', message: 'text of the server' }
        return route.fulfill({ status: 403, json: { error } })
    })
}
