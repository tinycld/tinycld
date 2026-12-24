import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { Pressable, Text, View } from 'react-native'

export interface DraftRowAction {
    label: string
    testID: string
    onPress: () => void
}

export interface DraftRowProps {
    /** What the text is, such as "Description". */
    name?: string
    state: keyof typeof TEXTS
    actions: DraftRowAction[]
}

const TEXTS = {
    unsaved: 'You have text that is not saved.',
    /** The device did not take what the user typed after it. */
    older: 'You have an older version of text that is not saved.',
    /** The saved text is another one than when the user began to write. */
    changed:
        'This text changed after you wrote yours. If you save yours, it replaces the new text.',
    /** The page stopped before the answer to a message came, so the server can have it. */
    message: 'You have a message that was perhaps not sent.',
    /** The same, while the box has a newer text. */
    hiddenMessage:
        'You have a message that was perhaps not sent. It comes back here after you send your new text.',
}

/** Tells of a text that waits on this device. It never has the text itself: the edit shows it. */
export function DraftRow({ name, state, actions }: DraftRowProps) {
    const buttons = actions.map(action => (
        <ActionButton key={action.testID} name={name} {...action} />
    ))
    return (
        <View
            testID="editor-draft"
            className="mt-2 flex-row flex-wrap items-center gap-x-4 rounded-md border border-border bg-surface-secondary px-3 py-1"
        >
            <Text role="status" className="shrink py-1 text-sm text-foreground">
                {TEXTS[state]}
            </Text>
            <View className="flex-row flex-wrap gap-x-4">{buttons}</View>
        </View>
    )
}

function ActionButton({ name, label, testID, onPress }: DraftRowAction & { name?: string }) {
    // 44 px for a finger
    const size = useCoarsePointer() ? 'min-h-11 min-w-11' : 'min-h-8'
    return (
        <Pressable
            testID={testID}
            accessibilityRole="button"
            // A page can have this row for more than one text
            accessibilityLabel={name ? `${label}: ${name}` : label}
            onPress={onPress}
            className={`${size} justify-center rounded-md web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
        >
            <Text className="text-sm font-medium text-link web:hover:underline">{label}</Text>
        </Pressable>
    )
}
