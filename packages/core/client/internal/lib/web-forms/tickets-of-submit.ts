import { FormRefusal } from '@tinycld/core/client/internal/lib/web-forms/form-fetch'

/** A file that the visitor picked: its field, and its id in the page. */
export interface Upload {
    field: string
    id: string
}

/**
 * The tickets of a submit, by field. `send` uploads each file that has no ticket, and `ticketOf` gives null for a file
 * that has none or one that is too old.
 */
export async function ticketsOfSubmit(
    uploads: readonly Upload[],
    ticketOf: (id: string) => string | null,
    send: () => Promise<void>
): Promise<Record<string, string[]>> {
    await send()
    // A ticket can grow old while the other files go up, and the server stores what the submit names
    if (uploads.some(({ id }) => ticketOf(id) === null)) await send()
    const out: Record<string, string[]> = {}
    for (const { field, id } of uploads) {
        const ticket = ticketOf(id)
        if (ticket === null) {
            const text = 'A file did not arrive. Choose it again, then send.'
            throw new FormRefusal('file_not_sent', text, { [field]: text })
        }
        out[field] = [...(out[field] ?? []), ticket]
    }
    return out
}
