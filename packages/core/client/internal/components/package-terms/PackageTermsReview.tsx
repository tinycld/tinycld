import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { TermsDocument } from '@tinycld/core/client/internal/components/package-terms/TermsDocument'
import { usePackageTermsPromptStore } from '@tinycld/core/client/internal/lib/stores/package-terms-prompt-store'
import {
    type Decision,
    type PackageTermsEntry,
    useTermsDecision,
} from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { useOpenAfterSave } from '@tinycld/core/client/internal/lib/use-open-after-save'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { useRef } from 'react'
import { ScrollView, Text, View } from 'react-native'

function useTermsReview(entry: PackageTermsEntry) {
    const markPrompted = usePackageTermsPromptStore(s => s.markPrompted)
    const openAfterSave = useOpenAfterSave()
    const openList = useRef(() => {})
    const { decide, isPending } = useTermsDecision({
        // After an acceptance the gate opens, and the page of the app takes this place
        onDecided: decision => {
            if (decision === 'declined') openList.current()
        },
    })
    const decideOn = (decision: Decision) => {
        openList.current = openAfterSave(appHref('settings/package-terms'))
        decide({ package: entry.package, version: entry.version, decision })
    }
    const leave = () => {
        // The start page would ask about the same terms
        markPrompted()
        openPage(appHref(''))
    }
    return { decideOn, leave, isPending }
}

/**
 * What the owner sees in the place of an app whose terms are not accepted. `Agree` has no shortcut on purpose: an
 * acceptance is a press that the owner thinks about.
 */
export function PackageTermsReview({ entry }: { entry: PackageTermsEntry }) {
    const { decideOn, leave, isPending } = useTermsReview(entry)
    return (
        // The gate is a live region, which would read all of the text without a pause
        <View testID="pkg-terms-review" accessibilityLiveRegion="none" className="flex-1">
            <ScrollView
                className="flex-1"
                contentContainerClassName="w-full max-w-[640px] self-center gap-3 p-5"
            >
                <PageHeading className="text-xl font-bold text-foreground">
                    {`Terms of ${entry.name}`}
                </PageHeading>
                <Text className="text-sm text-muted-foreground">
                    {`Nobody can use ${entry.name} here until you agree to these terms.`}
                </Text>
                <DeclinedNote isVisible={entry.isDeclined} />
                <TermsDocument version={entry.version} body={entry.body} />
            </ScrollView>
            <View className="border-t border-border">
                <View className="w-full max-w-[640px] flex-row justify-end gap-2 self-center px-5 py-3">
                    <Button
                        testID="pkg-terms-later"
                        variant="ghost"
                        className="min-h-11"
                        isDisabled={isPending}
                        onPress={leave}
                    >
                        <ButtonText>Not now</ButtonText>
                    </Button>
                    <DeclineButton
                        isVisible={!entry.isDeclined}
                        isDisabled={isPending}
                        onPress={() => decideOn('declined')}
                    />
                    <ServerActionButton
                        testID="pkg-terms-agree"
                        className="min-h-11"
                        isDisabled={isPending}
                        onPress={() => decideOn('accepted')}
                    >
                        <ButtonText>Agree</ButtonText>
                    </ServerActionButton>
                </View>
            </View>
        </View>
    )
}

function DeclinedNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text
            testID="pkg-terms-declined"
            className="rounded-md border border-border bg-surface-secondary p-3 text-sm text-foreground"
        >
            You declined these terms. The app stays closed until you agree.
        </Text>
    )
}

interface DeclineButtonProps {
    isVisible: boolean
    isDisabled: boolean
    onPress: () => void
}

function DeclineButton({ isVisible, isDisabled, onPress }: DeclineButtonProps) {
    if (!isVisible) return null
    return (
        <ServerActionButton
            testID="pkg-terms-decline"
            variant="outline"
            className="min-h-11"
            isDisabled={isDisabled}
            onPress={onPress}
        >
            <ButtonText>Decline</ButtonText>
        </ServerActionButton>
    )
}
