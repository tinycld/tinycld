import { NumberInput, useController } from '@tinycld/core/client/ui/form'
import { useFieldFocus } from '@tinycld/core/client/ui/form/use-field-focus'
import type { FormulaOperands } from '@tinycld/core/shared/internal/lib/forms/builder'
import { View, type ViewInstance } from 'react-native'
import { FormulaEditor } from './FormulaEditor'
import { InlineError, useCheckOnReturn } from './rule-parts'
import { hasNaN, type useEditorForm } from './use-editor-form'

type Editor = ReturnType<typeof useEditorForm>

export type ExpressionPath =
    | `fields.${number}.expression`
    | `fields.${number}.columns.${number}.expression`
export type DecimalsPath =
    | `fields.${number}.decimals`
    | `fields.${number}.columns.${number}.decimals`

export interface FormulaSettingsProps {
    editor: Editor
    name: ExpressionPath
    decimalsName: DecimalsPath
    operands: FormulaOperands
    valueNoun: string
    testID: string
}

/** A calculated value's or a calculated column's formula and decimal places, in the draft. */
export function FormulaSettings({
    editor,
    name,
    decimalsName,
    operands,
    valueNoun,
    testID,
}: FormulaSettingsProps) {
    const { control } = editor.form
    // Checked as it is built, so a cycle or a missing field shows at once.
    const check = () => {
        void editor.form.trigger(name)
    }
    useCheckOnReturn(hasNaN(editor.form.getValues(name)), check)
    const { field } = useController({ control, name })
    const formulaRef = useFieldFocus<ViewInstance>(field)
    return (
        <>
            <View ref={formulaRef} collapsable={false}>
                <FormulaEditor
                    value={field.value}
                    onChange={expr => {
                        field.onChange(expr)
                        check()
                    }}
                    operands={operands}
                    valueNoun={valueNoun}
                    testID={testID}
                />
            </View>
            <InlineError control={control} name={name} testID={`${testID}-error`} />
            <NumberInput
                control={control}
                name={decimalsName}
                label="Decimal places"
                isCompact
                min={0}
                max={6}
            />
        </>
    )
}
