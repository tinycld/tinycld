import { showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import type { FormDefinition, FormField } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { tableColumnsOf } from '@tinycld/core/shared/lib/forms/values'

/** The tables that a save leaves out, because a rule hides them and a cell is wrong. */
export function unsavedTablesOf(
    def: FormDefinition,
    host: FormHostDef,
    values: FormValues,
    sent: FormValues
): FormField[] {
    return def.fields.filter(f => tableColumnsOf(host, f) && f.key in values && !(f.key in sent))
}

/** A table has many typed cells, and nothing on the screen shows that the save left them out. */
export function sayTablesNotSaved(tables: readonly FormField[], operation: string) {
    for (const { label } of tables)
        showErrorNotice({
            title: "Your change wasn't saved",
            body: `${label} is hidden and has a wrong value. Its changes were not saved.`,
            operation,
        })
}
