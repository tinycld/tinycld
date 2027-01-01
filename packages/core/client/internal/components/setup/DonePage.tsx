import { PageHeading } from '@tinycld/core/client/internal/components/setup/PageHeading'
import { useOpenApps } from '@tinycld/core/client/internal/lib/closed-packages'
import { useMemberRows } from '@tinycld/core/client/internal/lib/members/use-members'
import {
    SETUP_DONE_OPEN_TEST_ID,
    SETUP_DONE_TEST_ID,
} from '@tinycld/core/client/internal/lib/setup/step-ids'
import { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Check } from 'lucide-react-native'
import { Text, View } from 'react-native'

const LATER = 'You can change each of these choices at any time in the settings.'

/** A count of 0 is left out: the people are also 0 while their read runs, and after it failed. */
function summaryOf(appCount: number, peopleCount: number): string {
    const apps = appCount === 1 ? '1 app is ready.' : `${appCount} apps are ready.`
    const people = `Your organization has ${peopleCount === 1 ? '1 person' : `${peopleCount} people`}.`
    return [appCount > 0 && apps, peopleCount > 0 && people, LATER].filter(Boolean).join(' ')
}

interface DonePageProps {
    /** The press on the button. */
    onOpenApp: () => void
    /** The press saves the end of the setup. Without that, the button also works with no connection. */
    savesEnd: boolean
    isBusy: boolean
}

/** The page after the last step. */
export function DonePage({ onOpenApp, savesEnd, isBusy }: DonePageProps) {
    const OpenButton = savesEnd ? ServerActionButton : Button
    const { branding } = useOrgBranding()
    const appCount = useOpenApps().length
    const peopleCount = useMemberRows().data?.length ?? 0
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
                    {summaryOf(appCount, peopleCount)}
                </Text>
            </View>
            <OpenButton
                testID={SETUP_DONE_OPEN_TEST_ID}
                size="lg"
                className="min-h-11"
                onPress={onOpenApp}
                isDisabled={isBusy}
            >
                <ButtonText numberOfLines={1}>{`Open ${branding?.name || 'the app'}`}</ButtonText>
            </OpenButton>
        </View>
    )
}
