import { Text, View } from 'react-native'

const BOXES = {
    danger: ['bg-danger-soft', 'text-danger'],
    info: ['bg-surface-secondary', 'text-info'],
    plain: ['bg-surface-secondary', 'text-foreground'],
} as const

interface FormMessageProps {
    /** Nothing shows while it is null. */
    text: string | null
    tone?: keyof typeof BOXES
    testID?: string
}

/** A message above the fields of a form, which no field owns. */
export function FormMessage({ text, tone = 'danger', testID }: FormMessageProps) {
    if (text === null) return null
    const [box, letters] = BOXES[tone]
    return (
        <View
            testID={testID}
            accessibilityRole={tone === 'danger' ? 'alert' : undefined}
            className={`mb-4 rounded-lg p-3 ${box}`}
        >
            <Text className={`text-sm ${letters}`}>{text}</Text>
        </View>
    )
}
