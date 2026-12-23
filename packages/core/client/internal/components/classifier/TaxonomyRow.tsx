import type { TaxonomyForm } from '@tinycld/core/client/internal/components/classifier/use-taxonomy-form'
import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import type { Direction } from '@tinycld/core/client/internal/lib/row-order'
import { type RowControls, useRowFocus } from '@tinycld/core/client/internal/lib/use-row-focus'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { TextAreaInput, TextInput, Toggle } from '@tinycld/core/client/ui/form'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react-native'
import { type RefObject, useLayoutEffect, useRef } from 'react'
import { View, type ViewInstance } from 'react-native'

interface TaxonomyRowProps {
    form: TaxonomyForm
    row: TaxonomyForm['rows'][number]
    index: number
    autoActionLabel: string
    onRemove: () => void
    /** The id of the row that gets the focus: the button of a removed row goes away with it. */
    focusAfterRemoval: RefObject<string | null>
    testID: string
}

/** One label of the editor, with its buttons to move and to remove it. */
export function TaxonomyRow(props: TaxonomyRowProps) {
    const { form, row, index, autoActionLabel, onRemove, focusAfterRemoval, testID } = props
    const moveButton = useMoveButtons(form.moves, row)
    const removeButton = useRef<ViewInstance>(null)
    useLayoutEffect(() => {
        if (focusAfterRemoval.current !== row.id) return
        focusAfterRemoval.current = null
        if (removeButton.current) moveFocus(removeButton.current)
    })
    const rowID = `${testID}-row-${index}`
    return (
        <View
            role="group"
            accessibilityLabel={row.name}
            className="rounded-xl border border-border bg-surface px-4 pt-1.5 pb-1"
        >
            <View className="flex-row justify-end">
                <RowAction {...moveButton('up')} icon={ArrowUp} testID={`${rowID}-up`} />
                <RowAction {...moveButton('down')} icon={ArrowDown} testID={`${rowID}-down`} />
                <RowAction
                    ref={removeButton}
                    label={`Remove ${row.name}`}
                    icon={Trash2}
                    onPress={onRemove}
                    testID={`${rowID}-remove`}
                />
            </View>
            <TextInput
                control={form.control}
                name={`rows.${index}.name`}
                label="Label"
                hint={row.isRenamed ? 'Only this list gets the new name, not the label.' : ''}
                autoFocus={row.isAdded}
                onValueChange={form.clearRefusal}
                onSubmitEditing={form.submit}
                testID={`${rowID}-name`}
            />
            <TextAreaInput
                control={form.control}
                name={`rows.${index}.assignWhen`}
                label="Use this label when"
                placeholder="Describe the items that belong here"
                numberOfLines={3}
                onValueChange={form.clearRefusal}
                testID={`${rowID}-rule`}
            />
            <Toggle
                control={form.control}
                name={`rows.${index}.autoAction`}
                label={autoActionLabel}
                onValueChange={form.clearRefusal}
                testID={`${rowID}-auto`}
            />
        </View>
    )
}

/** The props of the two buttons that move a row. They keep the focus when the row moves. */
function useMoveButtons(moves: TaxonomyForm['moves'], { id, name }: TaxonomyForm['rows'][number]) {
    const controls: RowControls = {
        // This row has no handle
        handle: useRef<ViewInstance>(null),
        up: useRef<ViewInstance>(null),
        down: useRef<ViewInstance>(null),
    }
    const canMove = { up: moves.canStep(id, 'up'), down: moves.canStep(id, 'down') }
    const focus = useRowFocus({ place: moves.placeOf(id), canMove, controls })
    return (direction: Direction) => ({
        ref: controls[direction],
        label: `Move ${name} ${direction}`,
        isDisabled: !canMove[direction],
        onPress: () => {
            if (moves.step(id, direction, focus.dropStep)) focus.noteStep(direction)
        },
        onFocus: () => focus.noteFocus(direction),
        onBlur: () => focus.noteBlur(direction),
    })
}
