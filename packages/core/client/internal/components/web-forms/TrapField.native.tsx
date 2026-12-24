/**
 * No field: no program fills the forms of the native app. And when a focused field goes away, Android can give the focus
 * to the first input of the window, so a person could type here.
 */
export function TrapField(_props: { onChangeText: (text: string) => void }) {
    return null
}
