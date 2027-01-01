import { hooks, reject } from 'ferrobase:server'
import { checkDecision, TermsError } from '@tinycld/core/server/internal/terms/check'
import { serverTerms } from '@tinycld/core/server/internal/terms/entries'
import { newestDecision, timeAfter } from '@tinycld/core/shared/internal/lib/terms'

// The rules let only the owner decide. A seed and other server code have no rules, but this hook checks them too.
hooks.before('core/terms_decisions', 'create', async ({ record, db }) => {
    const ofPackage = { package: { _eq: record.package } } as const
    // The first row in this order is the one that `newestDecision` takes
    const accepted = newestDecision(
        await db.find('core/terms_decisions', {
            where: { ...ofPackage, decision: { _eq: 'accepted' } },
            orderBy: [
                { field: 'decided_at', direction: 'desc', nulls: 'last' },
                { field: 'id', direction: 'desc' },
            ],
            fields: ['terms_version', 'decided_at'],
            limit: 1,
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
        fields: ['terms_version', 'decided_at'],
        limit: 1,
    })
    // Each client finds the newest decision by this time, so it is the one of the server and never the one of a client
    record.decided_at = timeAfter(newest, Date.now())
})
