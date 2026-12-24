import { Problem } from '@tinycld/core/client/internal/components/rules/rule-parts'
import { useFormsOfHost } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import { PickMenu } from '@tinycld/core/client/ui/pick-menu'
import { WEB_FORM_HOST_KEY } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { Text, View } from 'react-native'

interface FormPickerRowProps {
    isVisible: boolean
    /** The id of the form. */
    value: string | undefined
    problem: string | undefined
    onChange: (id: string) => void
}

/** The web form whose answers start the rule. */
export function FormPickerRow({ isVisible, ...props }: FormPickerRowProps) {
    if (!isVisible) return null
    return <FormPicker {...props} />
}

/** A component of its own, so that only a rule for a web form asks for the forms. */
function FormPicker({ value, problem, onChange }: Omit<FormPickerRowProps, 'isVisible'>) {
    const { forms, isReady } = useFormsOfHost(WEB_FORM_HOST_KEY)
    // A form in the archive takes no more answers, but a rule can still have it
    const items = forms
        .filter(({ id, archived }) => !archived || id === value)
        .map(({ id, name }) => ({
            id,
            label: name,
            isSelected: id === value,
            onSelect: () => onChange(id),
        }))
    const chosen = items.find(({ isSelected }) => isSelected)
    const missing = value && isReady ? 'Unknown form' : 'Pick a form'
    const isEmpty = isReady && items.length === 0
    return (
        <View className="gap-1">
            <Text className="text-sm font-semibold text-foreground">Form</Text>
            <PickMenu
                purpose="Form"
                label={chosen?.label ?? missing}
                items={items}
                size="touch"
                isDisabled={isEmpty}
                testID="rule-form-picker"
            />
            <NoForms isVisible={isEmpty} />
            <Problem text={problem} />
        </View>
    )
}

function NoForms({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-xs text-muted-foreground">There is no web form yet.</Text>
}
