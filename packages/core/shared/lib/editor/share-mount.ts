// The mount of a document that a share link opens. The package that owns the share gives the session and the role.

import type {
    EditorCapabilities,
    EditorMount,
    EditorRole,
} from '@tinycld/core/shared/lib/editor/editor-mount-types'
import { colorForUser } from '@tinycld/core/shared/lib/util/color'

export interface ShareMountSession {
    sessionToken: string
    visitorId: string
    displayName: string
    role: EditorRole
    target: string
    name: string
    mimeType: string
}

// A guest never mentions and never uses the file actions, at each role: a mention list shows the persons of the org, and a
// file action writes outside the document
const GUEST_CAPABILITIES: Record<EditorRole, EditorCapabilities> = {
    viewer: { canEdit: false, canComment: false, canUseFileActions: false, canMention: false },
    commentor: { canEdit: false, canComment: true, canUseFileActions: false, canMention: false },
    editor: { canEdit: true, canComment: true, canUseFileActions: false, canMention: false },
}

function documentOf(session: ShareMountSession) {
    return {
        itemId: session.target,
        itemName: session.name,
        // A visitor of a share link gets no file: the live room sends the content
        itemFile: '',
        mimeType: session.mimeType,
    }
}

/** The mount of a visitor with no account. It only reads, also when the link permits more. */
export function anonMount(session: ShareMountSession): EditorMount {
    return {
        ...documentOf(session),
        identity: {
            kind: 'anon',
            displayName: session.displayName,
            color: colorForUser(session.visitorId),
        },
        role: session.role,
        capabilities: GUEST_CAPABILITIES.viewer,
        realtimeCredential: { kind: 'shareSession', token: session.sessionToken },
    }
}

/** The mount of a signed-in guest of the link. `role` is what the share of this guest permits. */
export function guestMount(
    session: ShareMountSession,
    guest: { id: string; name: string; role: EditorRole }
): EditorMount {
    return {
        ...documentOf(session),
        identity: {
            kind: 'guest',
            userId: guest.id,
            displayName: guest.name,
            // By the user, so the color stays for each visit
            color: colorForUser(guest.id),
        },
        role: guest.role,
        capabilities: GUEST_CAPABILITIES[guest.role],
        // The room admits a guest by the share of their account
        realtimeCredential: { kind: 'auth' },
    }
}
