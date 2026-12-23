import type { ReadDb } from 'ferrobase:server'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'

export interface PublicForm {
    id: string
    host: string
    name: string
    definition: FormDefinition
}

/**
 * The form of a record, for a visitor of a share link. A package calls it in its public route with `ctx.admin.db`, after
 * its own check of the link: the route gives no other form than the one of the shared record.
 */
export async function publicFormDefinition(db: ReadDb, formId: string): Promise<PublicForm | null> {
    const form = await db.get('core/forms', formId)
    if (form === null) return null
    const { id, host, name, definition } = form
    return { id, host, name, definition }
}
