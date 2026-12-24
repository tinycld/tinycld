import { QueryRefusal } from '@tinycld/core/client/lib/query-errors'
import { z } from 'zod'

/**
 * The answer of the route of a package that describes a shared file, for `fetchMetadata` of `PublicShareLayout`. The
 * recipe "Share links" of CONVERSION.md has such a route. The times are in milliseconds.
 */
export const publicShareMetadataSchema = z.object({
    name: z.string(),
    mimeType: z.string(),
    size: z.number(),
    /** The path or the full address of the file, with a ticket: a new one in each answer. */
    fileUrl: z.string(),
    /** The end of the ticket. The page asks for a new answer before it. */
    fileUrlEndsAt: z.number().optional(),
    /** The time of the last change of the file. A new one makes the page load the file again. */
    updated: z.number().optional(),
    /** For "Shared from …". The package decides if a visitor can know it. */
    orgName: z.string().optional(),
    /** The end of the link. */
    expiresAt: z.number().nullish(),
})

export type PublicShareMetadata = z.infer<typeof publicShareMetadataSchema>

/**
 * The server refused the link: 410 for one that ended or was revoked, 404 for one that is not there. It is the state of
 * the link and no bug, so the log has it as information. Throw another error for each other failure: the page then says
 * that the server failed, and keeps what it shows.
 */
export class PublicShareError extends QueryRefusal {
    override name = 'PublicShareError'
    readonly status: number

    constructor(status: number, message: string) {
        super(message)
        this.status = status
    }
}
