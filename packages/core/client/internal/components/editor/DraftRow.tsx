import { copyText } from '@tinycld/core/client/internal/lib/copy-text'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { Platform, Pressable, ScrollView, Text, View } from 'react-native'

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
    /** The text itself, to copy. The row shows it only for `blocked`: in each other state the edit shows it. */
    text?: string
}

const TEXTS = {
    unsaved: 'You have text that is not saved.',
    /** The device did not take what the user typed after it. */
    older: 'You have an older version of text that is not saved.',
    /** The saved text is another one than when the user began to write. */
    changed:
        'This text changed after you wrote yours. If you save yours, it replaces the new text.',
    /** The editor cannot read the saved text, so the text of the user has no place in it. */
    blocked:
        'The saved text is too complex to edit here, so your text cannot take its place. Copy your text to use it somewhere else.',
    /** The text of the user is in the editor, which cannot read it. */
    unreadable:
        'Your text is too complex to edit here. You can send it as it is, copy it, or discard it.',
    /** The page stopped before the answer to a message came, so the server can have it. */
    message: 'You have a message that was perhaps not sent.',
    /** The same, while the box has a newer text. */
    hiddenMessage:
        'You have a message that was perhaps not sent. It comes back here after you send your new text.',
}

/** Tells of a text that waits on this device. */
export function DraftRow({ name, state, actions, text }: DraftRowProps) {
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
            <WaitingText name={name} text={state === 'blocked' ? text : undefined} />
            <View className="flex-row flex-wrap gap-x-4">
                <CopyButton name={name} text={text} />
                {buttons}
            </View>
        </View>
    )
}

function WaitingText({ name, text }: Pick<DraftRowProps, 'name' | 'text'>) {
    if (text === undefined) return null
    return (
        <ScrollView
            // Only on web: on Android the label of a container takes the place of its text for TalkBack. The keyboard can
            // scroll it.
            {...(Platform.OS === 'web' && {
                role: 'region',
                accessibilityLabel: name ? `Your text: ${name}` : 'Your text',
                tabIndex: 0,
            })}
            nestedScrollEnabled
            className="my-1 max-h-40 w-full grow-0 rounded-md border border-border bg-background web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring"
        >
            <Text
                testID="editor-draft-text"
                selectable
                className="px-3 py-2 text-sm text-foreground web:break-words"
            >
                {text}
            </Text>
        </ScrollView>
    )
}

function CopyButton({ name, text }: Pick<DraftRowProps, 'name' | 'text'>) {
    if (text === undefined) return null
    // "Copied" is only true for the text of the press
    return <CopyAction key={text} name={name} text={text} />
}

function CopyAction({ name, text }: { name?: string; text: string }) {
    // The mutation has no text in it: its data and its variables stay in a cache
    const copy = useMutation({ mutationFn: () => copyText(text) })
    return (
        <ActionButton
            name={name}
            label={copy.isSuccess ? 'Copied' : 'Copy'}
            testID="editor-draft-copy"
            onPress={() => copy.mutate()}
        />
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
