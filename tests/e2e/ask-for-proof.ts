import type { Page, Request } from '@playwright/test'
import { isDryRun } from './operator-writes'

const isWrite = (request: Request): boolean => request.method() !== 'GET' && !isDryRun(request)

/**
 * Answers the first write to `path` (a glob of the end of the address) with the refusal that the server gives for an old
 * proof. A sign-in is a proof for 1 minute or more, and a test server has no way to make it older. Each later request goes
 * to the real server, and also each proof. "with a second factor" of `profile.spec.ts` has the refusal of the server itself.
 * A read and a dry run go through: a page that loads can still send one, and it would take the refusal of the write.
 */
export async function askForProof(page: Page, path: string): Promise<void> {
    let isFirst = true
    await page.route(`**${path}`, route => {
        if (!isFirst || !isWrite(route.request())) return route.continue()
        isFirst = false
        const error = { code: 'reauth_required', message: 'text of the server' }
        return route.fulfill({ status: 403, json: { error } })
    })
}
