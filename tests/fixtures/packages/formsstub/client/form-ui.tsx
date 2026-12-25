import type { BuiltinFieldProps, FormHostUi } from '@tinycld/core/client/lib/forms/host-ui'
import { ChoiceGroup } from '@tinycld/core/client/ui/choice'
import { Text } from 'react-native'

const ITEMS = [
    { value: 'widget', label: 'Widget', rate: 5 },
    { value: 'gadget', label: 'Gadget', rate: 7.5 },
] as const

const optionClass = (isChosen: boolean) =>
    isChosen
        ? 'border border-primary rounded-md px-2 py-1'
        : 'border border-border rounded-md px-2 py-1'

/** The Item cell of a line. A choice sets the rate of the line too, through the table. */
function ItemPicker({ value, onChange, disabled, label, table }: BuiltinFieldProps) {
    const chosen = ITEMS.find(item => item.value === value)?.value ?? null
    const choose = (next: string) => {
        const item = ITEMS.find(found => found.value === next)
        if (table && item) table.onRowChange({ item: item.value, rate: item.rate })
        else onChange(next)
    }
    const rowId = table?.row.id ?? 'field'
    const options = ITEMS.map(item => ({
        value: item.value,
        label: item.label,
        testID: `formsstub-item-${rowId}-${item.value}`,
        className: optionClass(chosen === item.value),
        content: <Text className="text-foreground text-sm">{item.label}</Text>,
    }))
    return (
        <ChoiceGroup
            label={label}
            options={options}
            value={chosen}
            onChoose={choose}
            arrowKeys="choose"
            isDisabled={disabled}
            className="flex-row gap-1"
        />
    )
}

/** An invented rule on the cells of a row: the Order host keeps each line of a gadget. */
const canRemoveRow: FormHostUi['canRemoveRow'] = (table, row) =>
    !(table === 'lines' && row.item === 'gadget')

const ui: FormHostUi = { components: { ItemPicker }, canRemoveRow }

export default ui
