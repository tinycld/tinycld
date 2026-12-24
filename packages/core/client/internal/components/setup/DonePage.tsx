import { PageHeading } from '@tinycld/core/client/internal/components/setup/PageHeading'
import type { useSetupAction } from '@tinycld/core/client/internal/components/setup/use-setup'
import { useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import {
    SETUP_DONE_OPEN_TEST_ID,
    SETUP_DONE_TEST_ID,
} from '@tinycld/core/client/internal/lib/setup/step-ids'
import { completeWizard } from '@tinycld/core/client/internal/lib/setup/wizard-logic'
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

/** The end of the setup. Its button saves the end, and the app then opens. */
export function DonePage({ run, isBusy }: ReturnType<typeof useSetupAction>) {
    const { branding } = useOrgBranding()
    const appCount = useOpenApps().length
    const onPrimary = useThemeColor('primary-foreground')
    const finish = () => void run(state => completeWizard(state, new Date().toISOString()))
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
                onPress={finish}
                isDisabled={isBusy}
            >
                <ButtonText>Open the app</ButtonText>
            </ServerActionButton>
        </View>
    )
}
