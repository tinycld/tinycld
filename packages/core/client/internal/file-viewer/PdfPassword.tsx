import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { TextInput, useForm, z, zodResolver } from '@tinycld/core/client/ui/form'
import { LockKeyhole } from 'lucide-react-native'
import { Text, View } from 'react-native'

// No `trim`: a space can be a part of a password
const passwordSchema = z.object({ password: z.string().min(1, 'Enter the password') })

interface PdfPasswordProps {
    /** The user gave a password before, and it did not open the file. */
    isWrong: boolean
    onPassword: (password: string) => void
    onCancel: () => void
}

/** Asks for the password of a PDF, in the place of its pages. */
export function PdfPassword({ isWrong, onPassword, onCancel }: PdfPasswordProps) {
    const touchTarget = useTouchTarget()
    const { control, handleSubmit } = useForm({
        resolver: zodResolver(passwordSchema),
        defaultValues: { password: '' },
    })
    const submit = handleSubmit(({ password }) => onPassword(password))
    return (
        <View className="mx-auto w-full max-w-sm gap-4 p-4 pt-12">
            <Text className="text-base text-foreground">
                This PDF has a password. Enter it to see the pages.
            </Text>
            <WrongPassword isVisible={isWrong} />
            <TextInput
                control={control}
                name="password"
                testID="pdf-password"
                label="Password of the PDF"
                labelIcon={LockKeyhole}
                secureTextEntry
                autoFocus
                autoCapitalize="none"
                // It is not the password of the account
                autoComplete="off"
                textContentType="none"
                onSubmitEditing={() => submit()}
            />
            <View className="flex-row justify-end gap-3">
                <Button variant="outline" className={touchTarget} onPress={onCancel}>
                    <ButtonText>Cancel</ButtonText>
                </Button>
                <Button className={touchTarget} onPress={() => submit()}>
                    <ButtonText>Open the PDF</ButtonText>
                </Button>
            </View>
        </View>
    )
}

function WrongPassword({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text accessibilityRole="alert" className="text-sm text-danger">
            The password is not correct. Try again.
        </Text>
    )
}
