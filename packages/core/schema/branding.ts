import { and, collection, eq, file, text } from '@ferrobase/client/schema'
import { AVATAR_THUMBS } from '../shared/internal/lib/avatar-thumbs'
import { LOGO_MAX_BYTES, LOGO_TYPES } from '../shared/internal/lib/logo-file'
import { ORG_ROW_ID } from '../shared/internal/lib/org-row'
import { isOwnerOrAdmin } from './roles'

export const branding = {
    org_branding: collection({
        fields: {
            // `normalizeBranding` has the limits for a person, with their messages. These bytes hold each text that it
            // takes: a name of 255 characters has at most 1,020.
            // Empty means that nobody chose a name
            name: text({ maxBytes: 1024 }),
            // Public: the sign-in page and a share page show the logo with no session
            logo: file({
                public: true,
                types: [...LOGO_TYPES],
                maxBytes: LOGO_MAX_BYTES,
                thumbs: AVATAR_THUMBS,
            }),
            // The form of `avatar_crop` of `users`
            logo_crop: text({ maxBytes: 1024 }),
            brand_color: text({ maxBytes: 64 }),
        },
        // No client deletes the row. A client with no session gets the values from `/api/core/public-config`.
        rules: {
            read: () => and(),
            create: row => and(isOwnerOrAdmin(), eq(row.id, ORG_ROW_ID)),
            update: isOwnerOrAdmin,
        },
    }),
}
