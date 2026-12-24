import { PageHeading } from '@tinycld/core/client/internal/components/setup/PageHeading'
import { useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import {
    SETUP_DONE_OPEN_TEST_ID,
    SETUP_DONE_TEST_ID,
} from '@tinycld/core/client/internal/lib/setup/step-ids'
import { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Check } from 'lucide-react-native'
import { Text, View } from 'react-native'

const LATER = 'You can change each of these choices at any time in the settings.'

function summaryOf(appCount: number): string {
    if (appCount === 0) return LATER
    return `${appCount === 1 ? '1 app is' : `${appCount} apps are`} ready. ${LATER}`
}

/** The page after the last step. `onOpenApp` is the press on its button. */
export function DonePage({ onOpenApp, isBusy }: { onOpenApp: () => void; isBusy: boolean }) {
    const { branding } = useOrgBranding()
    const appCount = useOpenApps().length
    const onPrimary = useThemeColor('primary-foreground')
    return (
        <View testID={SETUP_DONE_TEST_ID} className="items-center gap-6 py-6">
            <View className="h-16 w-16 items-center justify-center rounded-full bg-primary">
                <Check size={30} color={onPrimary} strokeWidth={3} />
            </View>
            <View className="items-center gap-2">
                <PageHeading
                    text={`${branding?.name || 'Your organization'} is ready`}
                    className="text-center"
                />
                <Text className="text-center text-base text-muted-foreground">
                    {summaryOf(appCount)}
                </Text>
            </View>
            <ServerActionButton
                testID={SETUP_DONE_OPEN_TEST_ID}
                size="lg"
                className="min-h-11"
                onPress={onOpenApp}
                isDisabled={isBusy}
            >
                <ButtonText>Open the app</ButtonText>
            </ServerActionButton>
        </View>
    )
}
