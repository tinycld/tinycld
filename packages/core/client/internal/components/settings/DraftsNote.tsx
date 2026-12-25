import { draftsNote, type RemovalAnswer } from '@tinycld/core/client/internal/lib/members/handover'
import { Text } from 'react-native'

interface DraftsNoteProps {
    isVisible: boolean
    /** The answer of the dry run, when it is there. */
    answer: RemovalAnswer | undefined
    testID: string
}

/** How many report drafts a delete removes. Only information: with none, and with no count, it shows nothing. */
export function DraftsNote({ isVisible, answer, testID }: DraftsNoteProps) {
    const text = answer === undefined ? null : draftsNote(answer)
    if (!isVisible || text === null) return null
    return (
        <Text
            testID={testID}
            accessibilityLiveRegion="polite"
            className="mb-3 text-sm font-semibold text-foreground"
        >
            {text}
        </Text>
    )
}
