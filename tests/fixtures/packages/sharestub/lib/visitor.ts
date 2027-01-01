import { currentDb } from '@tinycld/core/client/lib/data'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import type { ShareVisitorAnswer } from '@tinycld/core/client/lib/share-visitor'

/** The question of `useShareVisitor`, as the signed-in user. The public page has no `DataProvider`. */
export async function askVisitor(token: string): Promise<ShareVisitorAnswer> {
    const db = currentDb()
    if (db === null) throw new Error('nobody is signed in')
    const response = await db.fetch('/api/sharestub/share/visitor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
    })
    if (!response.ok) throw new Error(`the server answered ${response.status}`)
    const { kind, role }: Omit<ShareVisitorAnswer, 'href'> = await response.json()
    return { kind, role, href: kind === 'member' ? packageHref('sharestub') : null }
}
