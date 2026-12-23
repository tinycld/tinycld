import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import { findBuiltin } from '@tinycld/core/shared/lib/forms/host'
import type { SplitValues } from '@tinycld/core/shared/lib/forms/values'

/**
 * `split` as a client can write it. A computed built-in column is of the server: a hook computes it, or a field write
 * rule of the host refuses each client, so a write that sends one can fail with `rule_denied`. The form still shows the
 * live value. A computed custom key stays in `fields`, because the server computes or keeps it.
 */
export function withoutComputedColumns(host: FormHostDef, split: SplitValues): SplitValues {
    const writable = Object.entries(split.columns).filter(
        ([key]) => findBuiltin(host, key)?.kind !== 'computed'
    )
    return { ...split, columns: Object.fromEntries(writable) }
}
