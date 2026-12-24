import { hooks, reject } from 'ferrobase:server'
import { checkDecision, TermsError } from '@tinycld/core/server/internal/terms/check'
import { serverTerms } from '@tinycld/core/server/internal/terms/entries'
import { newestDecision, timeAfter } from '@tinycld/core/shared/internal/lib/terms'

// The rules give a decision to the owner only. This also holds for a seed and for other server code, which have no user.
hooks.before('core/terms_decisions', 'create', async ({ record, db }) => {
    const ofPackage = { package: { _eq: record.package } } as const
    const accepted = newestDecision(
        await db.find('core/terms_decisions', {
            where: { ...ofPackage, decision: { _eq: 'accepted' } },
        })
    )
    try {
        checkDecision(record, serverTerms(), accepted?.terms_version ?? null)
    } catch (error) {
        if (!(error instanceof TermsError)) throw error
        throw reject(error.code, error.message)
    }
    const [newest = null] = await db.find('core/terms_decisions', {
        where: ofPackage,
        orderBy: [{ field: 'decided_at', direction: 'desc', nulls: 'last' }],
        limit: 1,
    })
    // Each client finds the newest decision by this time, so it is the one of the server and never the one of a client
    record.decided_at = timeAfter(newest, Date.now())
})
