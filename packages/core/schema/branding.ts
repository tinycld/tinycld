import { and, collection, eq, file, text } from '@ferrobase/client/schema'
import { AVATAR_THUMBS } from '../shared/internal/lib/avatar-thumbs'
import { LOGO_MAX_BYTES, LOGO_TYPES } from '../shared/internal/lib/logo-file'
import { ORG_ROW_ID } from '../shared/internal/lib/org-row'
import { isOwnerOrAdmin } from './roles'

export const branding = {
    org_branding: collection({
        fields: {
            // Empty means that nobody chose a name
            name: text(),
            // Public: the sign-in page and a share page show the logo with no session
            logo: file({
                public: true,
                types: [...LOGO_TYPES],
                maxBytes: LOGO_MAX_BYTES,
                thumbs: AVATAR_THUMBS,
            }),
            // The form of `avatar_crop` of `users`
            logo_crop: text(),
            brand_color: text(),
        },
        // No client deletes the row. A client with no session gets the values from `/api/core/public-config`.
        rules: {
            read: () => and(),
            create: row => and(isOwnerOrAdmin(), eq(row.id, ORG_ROW_ID)),
            update: isOwnerOrAdmin,
        },
    }),
}
