import { ChoiceGroup } from '@tinycld/core/client/ui/choice'
import { Text } from 'react-native'

interface FormChoiceProps {
    forms: { id: string; name: string }[]
    chosen: string
    onChoose: (id: string) => void
}

/** Which form of the host the new record gets. */
export function FormChoice({ forms, chosen, onChoose }: FormChoiceProps) {
    const options = forms.map(form => ({
        value: form.id,
        label: form.name,
        testID: `formsstub-form-${form.id}`,
        className:
            form.id === chosen
                ? 'border border-primary rounded-md px-3 py-2'
                : 'border border-border rounded-md px-3 py-2',
        content: <Text className="text-foreground text-sm">{form.name}</Text>,
    }))
    return (
        <ChoiceGroup
            label="Form"
            options={options}
            value={chosen}
            onChoose={onChoose}
            arrowKeys="choose"
            className="flex-row flex-wrap gap-1"
        />
    )
}
