// The one place where the e2e tests read the anchor of the seed. When the Playwright fixture of Ferrobase starts the
// servers, only the call of `readSeedAnchor` in `test.ts` moves: to where that fixture has a server with its seed.
import type { TestServer } from '@ferrobase/client/testing'
import { SEED_ANCHOR } from '../../../lib/seed/seed-anchor'
import { isSeedAnchor } from '../../../lib/seed/seed-dates'
// Interim: a private file of the client. `/testing` and the test server have no way to read a row, and the main module
// imports `@tanstack/db`, which Node does not find from the linked client. docs/v1/workspace.md ("The version pin")
// says when to look at this again.
import { connect } from '../../../node_modules/@ferrobase/client/src/connection'
import { TEST_COLLABORATOR_EMAIL } from '../helpers'

/** The anchor that the database of `server` holds, in the row that the seed of core stored. */
export async function readSeedAnchor(server: TestServer): Promise<string> {
    const { token } = await server.signInAs(TEST_COLLABORATOR_EMAIL)
    const connection = connect({
        url: `${server.url.replace(/^http/, 'ws')}/ws`,
        auth: () => token,
    })
    const ignore = () => {}
    try {
        const rows = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
            connection.subscribe(
                'core/settings',
                { where: { eq: [{ field: 'name' }, { value: SEED_ANCHOR }] } },
                {
                    onSnapshot: resolve,
                    onDelta: ignore,
                    onInsert: ignore,
                    onUpdate: ignore,
                    onDelete: ignore,
                    onError: reject,
                }
            )
        })
        const anchor = rows.find(row => row.app === 'core')?.value
        if (!isSeedAnchor(anchor)) throw new Error(`the database has no ${SEED_ANCHOR}`)
        return anchor
    } finally {
        connection.close()
    }
}
