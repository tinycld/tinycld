import type { FormHostUi } from '@tinycld/core/client/lib/forms/host-ui'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'

/** A form host as the screens use it: with the package that provides it, and the loader of its UI module. */
export interface FormHost extends FormHostDef {
    package: string
    packageName: string
    ui: () => Promise<FormHostUi>
}
