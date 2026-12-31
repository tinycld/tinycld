import type { CustomKind } from '@tinycld/core/shared/lib/forms/definition'
import type { resolveKind } from '@tinycld/core/shared/lib/forms/values'
import type { ComponentType } from 'react'
import type { FieldInputProps } from './FieldInput'
import { FileKind } from './fields/FileField'
import { PersonKind } from './fields/PersonField'

/** What `FieldInput` gives to the input of a kind. */
export interface FieldKindProps extends FieldInputProps {
    resolved: ReturnType<typeof resolveKind>
    disabled: boolean
    testID: string
    /** The field's label, read by assistive technology as the input's name. */
    label: string
}

/**
 * The inputs of the kinds that are not part of the kit itself: `user`, `richtext`, `markdown` and `file`. A kind with no
 * entry shows that the field is not available, and its value stays at a save because no input touches it.
 */
export const fieldKinds: Partial<Record<CustomKind, ComponentType<FieldKindProps>>> = {
    file: FileKind,
    user: PersonKind,
}
