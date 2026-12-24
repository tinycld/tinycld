// The address of a file of a share link. An element such as `<img>` or `<video>` sends no header, so the address itself
// must open the file. It has a ticket, which opens one file of one link for 10 minutes. Nothing stores a ticket: each
// request reads the link and the record again.

import {
    digestOf,
    digestSchema,
    resolveNamedLink,
} from '@tinycld/core/server/internal/sharing/open-link'
import { ShareLinkError } from '@tinycld/core/server/internal/sharing/share-link-error'
import { readSigned, type TokenServer } from '@tinycld/core/server/internal/sharing/signed-text'
import type { CheckedShareLink, FindShareLink } from '@tinycld/core/server/sharing/link'
import { z } from 'zod'

export const SHARE_FILE_MS = 10 * 60 * 1000

/** The most files of one call of `signShareFiles`. */
export const MOST_SHARE_FILES = 100

/** `download` gives the file as a download. Its count is made when it is signed, and `view` never counts. */
export type ShareFileUse = 'view' | 'download'

export interface SharedFile {
    /** The id of the stored file. */
    id: string
    /** The name of the record, for the download. */
    name?: string
}

/**
 * The present file of a record. The package proves here that the record is the target of the link or below it, is not in
 * a trash and was not moved out. Null when one of these is not so. Core cannot see that this proof is absent, so run
 * `proveShareContract` in a test of the package.
 */
export type FindSharedFile = (link: CheckedShareLink, record: string) => Promise<SharedFile | null>

export interface SignedShareFile {
    record: string
    /** For the parameter `fileToken` of the URL, a name that the scrubber of the error reports removes. */
    fileToken: string
    endsAt: number
}

export interface CheckedShareFile {
    link: CheckedShareLink
    record: string
    file: SharedFile
    use: ShareFileUse
}

const ticketSchema = z.object({
    target: z.string().min(1),
    record: z.string().min(1),
    file: z.string().min(1),
    use: z.enum(['view', 'download']),
    digest: digestSchema,
})

const purposeOf = (scope: string) => `share-file:${scope}`

/**
 * One ticket for each record, in the same order, and null for a record that the link does not open. Call it only for a
 * link that this request checked, and count a `download` before you send its ticket. The holder can read a ticket: it has the ids of the
 * link, the record and the file, and a digest of the token of the link, which opens nothing.
 */
export async function signShareFiles(
    { tokens }: TokenServer,
    scope: string,
    link: CheckedShareLink,
    { records, use }: { records: string[]; use: ShareFileUse },
    findFile: FindSharedFile
): Promise<(SignedShareFile | null)[]> {
    if (records.length > MOST_SHARE_FILES) {
        throw new Error(`share files: at most ${MOST_SHARE_FILES} records in one call`)
    }
    const digest = await digestOf(link.token)
    const sign = async (record: string) => {
        const file = await findFile(link, record)
        if (file === null) return null
        const endsAt = Date.now() + SHARE_FILE_MS
        const fileToken = await tokens.sign({
            purpose: purposeOf(scope),
            subject: link.id,
            data: { target: link.target, record, file: file.id, use, digest },
            ttl: SHARE_FILE_MS,
        })
        return { record, fileToken, endsAt }
    }
    return Promise.all(records.map(sign))
}

/**
 * The file that the address of `request` opens now. It throws an error for `shareRefusal`. A ticket works only for GET
 * and HEAD, and only as `fileToken` in the URL: it is no session.
 */
export async function checkShareFile(
    server: TokenServer,
    scope: string,
    request: Request,
    findLink: FindShareLink,
    findFile: FindSharedFile,
    now?: number
): Promise<CheckedShareFile> {
    const ticket = await readSigned(server, purposeOf(scope), fileTokenOf(request), ticketSchema)
    const { target, record, file: signedFile, use, digest } = ticket.data
    const link = await resolveNamedLink({ id: ticket.subject, digest }, findLink, now)
    if (link.target !== target) throw new ShareLinkError('invalid_token', { isAuthentic: true })
    const file = await findFile(link, record)
    // A record that got another file since then: the ticket was for the old one
    if (file?.id !== signedFile) throw new ShareLinkError('link_not_found')
    return { link, record, file, use }
}

/** The empty text, which is never a ticket, when the request can have none. */
function fileTokenOf({ method, url }: Request): string {
    if (method !== 'GET' && method !== 'HEAD') return ''
    return new URL(url).searchParams.get('fileToken') ?? ''
}
