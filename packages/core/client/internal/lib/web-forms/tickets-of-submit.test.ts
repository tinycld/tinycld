// @vitest-environment happy-dom
import { isStale, TICKET_MAX_AGE_MS } from '@tinycld/core/shared/internal/lib/web-forms/freshness'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ticketsOfSubmit } from './tickets-of-submit'

const MINUTE = 60_000
const uploads = [
    { field: 'docs', id: 'a' },
    { field: 'docs', id: 'b' },
]

beforeEach(() => {
    vi.useFakeTimers({ now: 0 })
})
afterEach(() => {
    vi.useRealTimers()
})

/** The tickets of one page. `held` are the files that the page still has, and each upload takes `takes`. */
function page(held: string[], takes: number) {
    const tickets = new Map<string, number>()
    const sent: string[] = []
    const ticketOf = (id: string) => {
        const at = tickets.get(id)
        if (at === undefined || isStale(at, Date.now(), TICKET_MAX_AGE_MS)) return null
        return `ticket-${id}-${at}`
    }
    const send = async () => {
        for (const id of held.filter(id => ticketOf(id) === null)) {
            await vi.advanceTimersByTimeAsync(takes)
            tickets.set(id, Date.now())
            sent.push(id)
        }
    }
    return { tickets, sent, ticketOf, send }
}

describe('the tickets of a submit', () => {
    it('sends again a file whose ticket grew old while another file went up', async () => {
        const { tickets, sent, ticketOf, send } = page(['a', 'b'], 2 * MINUTE)
        // `a` arrived at the first Send, and `b` did not
        tickets.set('a', 0)
        await vi.advanceTimersByTimeAsync(109 * MINUTE)
        const files = await ticketsOfSubmit(uploads, ticketOf, send)
        expect(sent).toEqual(['b', 'a'])
        expect(files.docs).toHaveLength(2)
    })

    it('says so at the field for a file that the page cannot send', async () => {
        const { ticketOf, send } = page(['a'], MINUTE)
        await expect(ticketsOfSubmit(uploads, ticketOf, send)).rejects.toMatchObject({
            errors: { docs: 'A file did not arrive. Choose it again, then send.' },
        })
    })
})
