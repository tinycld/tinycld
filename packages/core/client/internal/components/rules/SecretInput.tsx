import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { invalidA11y } from '@tinycld/core/client/lib/a11y-state'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { SAVED_SECRET } from '@tinycld/core/shared/internal/lib/automation/api'
import { Pressable, Text, View } from 'react-native'

interface SecretInputProps {
    label: string
    /** `SAVED_SECRET` keeps the secret of the server, and an empty text removes it. */
    value: string
    /** The server has a secret. It never comes to the client. */
    isStored: boolean
    isInvalid: boolean
    /** The id of the element with the error text. */
    errorId: string
    onChange: (value: string) => void
}

export function SecretInput(props: SecretInputProps) {
    const { label, value, isStored, isInvalid, errorId, onChange } = props
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    const isKept = value === SAVED_SECRET
    const border = isInvalid ? 'border-danger' : 'border-border'
    return (
        <View className="min-w-0 flex-1 gap-1">
            <PlainInput
                value={isKept ? '' : value}
                // A field that is empty again keeps the secret: only the button removes it
                onChangeText={text => onChange(text === '' && isStored ? SAVED_SECRET : text)}
                accessibilityLabel={label}
                {...invalidA11y(isInvalid, errorId)}
                placeholder={isKept ? 'Saved. Enter a new one to replace it.' : undefined}
                placeholderTextColor={placeholderColor}
                secureTextEntry
                // Not the password of the user, which a browser would offer
                autoComplete="new-password"
                // Else iOS offers a strong password of its own and takes the typed letters
                textContentType="none"
                autoCapitalize="none"
                autoCorrect={false}
                className={`rounded-lg border bg-background px-2.5 py-1.5 text-sm text-foreground ${border} ${touchTarget}`}
            />
            <RemoveSecret
                isVisible={isStored}
                isRemoved={value === ''}
                onToggle={() => onChange(value === '' ? SAVED_SECRET : '')}
            />
        </View>
    )
}

interface RemoveSecretProps {
    isVisible: boolean
    isRemoved: boolean
    onToggle: () => void
}

function RemoveSecret({ isVisible, isRemoved, onToggle }: RemoveSecretProps) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <View className="flex-row flex-wrap items-center gap-x-2">
            <RemovalNote isVisible={isRemoved} />
            <Pressable
                accessibilityRole="button"
                onPress={onToggle}
                className={`justify-center rounded-md py-1 ${touchTarget} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
            >
                <Text className="text-xs text-link">
                    {isRemoved ? 'Keep the saved one' : 'Remove the saved one'}
                </Text>
            </Pressable>
        </View>
    )
}

function RemovalNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-xs text-muted-foreground">It goes away when you save.</Text>
}
