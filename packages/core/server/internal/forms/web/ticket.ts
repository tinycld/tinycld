// An upload gives a ticket, and a submit takes only tickets. With the id of a file alone, a visitor could attach the file
// of another.
import { tokens } from 'ferrobase:server'
import { readToken } from '@tinycld/core/server/internal/forms/web/token'
import { TICKET_LIFE_MS } from '@tinycld/core/shared/internal/lib/web-forms/proof'

const PURPOSE = 'forms.upload'

export interface Ticket {
    file: string
    field: string
    size: number
    name: string
}

/** A ticket is of one publication and one load of the page. Neither id has a `:`. */
const subjectOf = (publication: string, client: string) => `${publication}:${client}`

export function makeTicket(publication: string, client: string, data: Ticket): Promise<string> {
    const subject = subjectOf(publication, client)
    return tokens.sign({ purpose: PURPOSE, subject, data, ttl: TICKET_LIFE_MS })
}

export function readTicket(text: string, publication: string, client: string) {
    return readToken<Ticket>(text, PURPOSE, subjectOf(publication, client))
}
