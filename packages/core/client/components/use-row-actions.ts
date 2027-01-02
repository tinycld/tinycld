// What a screen reader of a device can do with a row of a list. The row is one element for it, so the buttons in the row
// and the buttons of its swipe are out of its reach: their work is there as actions of the row

import { Platform } from 'react-native'

export interface RowAction {
    /** Names the action for the code. Without it, the label does. Not `activate`, which is the press of the row. */
    name?: string
    /** What the screen reader says. */
    label: string
    onPress: () => void
}

/**
 * The props for the element of the row that the screen reader stands on: the one with the press of the row. An action of
 * `SwipeableRow` is a `RowAction`, so give its list here too. On the web it gives nothing: the buttons are there.
 */
export function useRowActions(actions: readonly RowAction[]) {
    if (Platform.OS === 'web') return {}
    const nameOf = ({ name, label }: RowAction) => name ?? label
    return {
        accessibilityActions: actions.map(action => ({
            name: nameOf(action),
            label: action.label,
        })),
        onAccessibilityAction: ({ nativeEvent }: { nativeEvent: { actionName: string } }) =>
            actions.find(action => nameOf(action) === nativeEvent.actionName)?.onPress(),
    }
}
