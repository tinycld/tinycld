import { reconcileDefinition } from '@tinycld/core/shared/internal/lib/forms/reconcile'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * A stored definition as the host of the form declares its built-ins now, or null when the checks cannot read it. The
 * server has no start step that could change the stored forms after an update of a package, so each read does this.
 *
 * The hook of `core/forms` checked the definition at the save, and a second parse takes most of the time that a hook has,
 * so this looks only at the lists that the checks walk.
 */
export function storedDefinition(value: unknown, host: FormHostDef): FormDefinition | null {
    if (!isObject(value)) return null
    const { pages, fields, rules, submit, defaults } = value
    const isReadable =
        [pages, fields, rules].every(Array.isArray) &&
        isObject(defaults) &&
        isObject(submit) &&
        Array.isArray(submit.required)
    return isReadable ? reconcileDefinition(value as unknown as FormDefinition, host) : null
}
