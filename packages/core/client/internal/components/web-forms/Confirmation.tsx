import { Text } from 'react-native'

/** The text after a Send. Plain text on web: the Markdown renderer does not run in a browser yet (G79). */
export function ConfirmationText({ body }: { body: string }) {
    return <Text className="text-foreground text-base">{body}</Text>
}
