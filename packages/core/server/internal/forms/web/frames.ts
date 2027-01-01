// Which sites may show the public page of a form in a frame (docs/v1/briefs/g11.md). The path of this pattern shows only
// the form, with no link into the app and no use of a session, so that a frame gives a site nothing but the form.
import { isAllowedFrameOrigin, pages, type ReadDb } from 'ferrobase:server'
import { TOKEN_SHAPE } from '@tinycld/core/server/internal/forms/web/publications'

/**
 * The answer for the frame rule of the link `token`. A form that is off keeps its sites, so that each one still shows
 * "This form is not available". A token of no link gives the same page, so each site can show it, but not a token with a
 * character that no token has: the page decodes its address one more time than the server does, so `%2541` is no token
 * here and can be the token of a form there.
 */
export async function frameSitesOf(db: ReadDb, token: string): Promise<string[] | 'any' | 'none'> {
    if (!TOKEN_SHAPE.test(token)) return 'none'
    const [publication] = await db.find('core/form_publications', {
        where: { token: { _eq: token } },
        fields: ['allowed_domains'],
        limit: 1,
    })
    // The save of a publication stores the list in the form that the server takes
    const sites = publication?.allowed_domains.split(' ').filter(Boolean) ?? []
    if (sites.length === 0) return 'any'
    // The public URL can change after the save, and one site that is not accepted closes the page for each site
    const accepted = sites.filter(isAllowedFrameOrigin)
    return accepted.length > 0 ? accepted : 'none'
}

// A page load has no user, so no rule can give the row. The token names one publication, and the answer is only its list
// of sites, which the header of the page shows to each visitor anyway. A throw gives 'none'
pages.frameAncestors('/p/forms/:token', ({ params }, { admin }) =>
    frameSitesOf(admin.db, params.token)
)
