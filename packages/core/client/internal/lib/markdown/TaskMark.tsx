import { DONE } from '@tinycld/core/client/internal/lib/markdown/task-list'
import { Text, type TextStyle } from 'react-native'

/** The box of a task in a list. Nobody can press it: it shows what the text says. */
export function TaskMark({ mark, style }: { mark: string; style?: TextStyle }) {
    const label = mark === DONE ? 'Done' : 'Not done'
    return (
        <Text accessible accessibilityRole="image" accessibilityLabel={label} style={style}>
            {mark}
        </Text>
    )
}
