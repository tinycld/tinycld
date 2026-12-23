export type EditorRole = 'viewer' | 'commentor' | 'editor'

export interface EditorIdentity {
    // `member` has an account of the org, `guest` has the account of a guest of a share link, and `anon` has only the
    // session of a share link
    kind: 'member' | 'guest' | 'anon'
    userId?: string
    displayName: string
    color: string
}

export interface EditorCapabilities {
    canEdit: boolean
    canComment: boolean
    canUseFileActions: boolean
    canMention: boolean
}

// What the live room of the document gets: the sign-in of the user, or the session of a share link
export type RealtimeCredential = { kind: 'auth' } | { kind: 'shareSession'; token: string }

/** What an editor knows of the document that it shows, and of the person who uses it. */
export interface EditorMount {
    itemId: string
    itemName: string
    itemFile: string
    mimeType: string
    identity: EditorIdentity
    role: EditorRole
    capabilities: EditorCapabilities
    realtimeCredential: RealtimeCredential
}
