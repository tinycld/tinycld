import { Text, View } from 'react-native'

const TONES = {
    // `text-danger` on its tint, and `text-info` in light mode, have less than the contrast of 4.5 that text needs
    danger: { box: 'bg-danger-soft', letters: 'text-danger-soft-foreground', role: 'alert' },
    info: { box: 'bg-surface-secondary', letters: 'text-foreground', role: 'status' },
    plain: { box: 'bg-surface-secondary', letters: 'text-foreground', role: undefined },
} as const

interface FormMessageProps {
    /** Nothing shows while it is null. */
    text: string | null
    tone?: keyof typeof TONES
    /** In place of the one of the tone. A screen reader reads an `alert` at once, and a `status` when it is free. */
    role?: 'alert' | 'status'
    testID?: string
}

/** A message above the fields of a form, which no field owns. */
export function FormMessage({ text, tone = 'danger', role, testID }: FormMessageProps) {
    if (text === null) return null
    const { box, letters, role: roleOfTone } = TONES[tone]
    return (
        <View testID={testID} role={role ?? roleOfTone} className={`mb-4 rounded-lg p-3 ${box}`}>
            <Text className={`text-sm ${letters}`}>{text}</Text>
        </View>
    )
}
