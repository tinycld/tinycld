import type { ReadDb } from 'ferrobase:server'
import { formHost } from '@tinycld/core/server/internal/forms/hosts'
import { storedDefinition } from '@tinycld/core/server/internal/forms/stored-definition'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'

export interface PublicForm {
    id: string
    host: string
    name: string
    definition: FormDefinition
}

/**
 * The form of a record, for a visitor of a share link. A package calls it in its public route with `ctx.admin.db`, after
 * its own check of the link: the route gives no other form than the one of the shared record. Null for no such form, a
 * form of a host that is not installed, and one that cannot be read.
 */
export async function publicFormDefinition(db: ReadDb, formId: string): Promise<PublicForm | null> {
    const form = await db.get('core/forms', formId)
    if (form === null) return null
    const { id, name } = form
    const host = formHost(form.host)
    if (host === undefined) return null
    const definition = storedDefinition(form.definition, host)
    return definition === null ? null : { id, host: host.key, name, definition }
}
