import { useSaid } from '@tinycld/core/client/internal/lib/use-said'
import { log } from '@tinycld/core/client/lib/logger'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import type { LostWorkProblem, LostWorkRecord } from '@tinycld/core/client/lib/realtime/types'
import { saveFile } from '@tinycld/core/client/lib/save-file'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { Announcement } from './Announcement'

const SENTENCES: Record<LostWorkProblem, string> = {
    refused: 'The server did not accept your changes.',
    too_large: 'Your changes are too large to send.',
    read_only:
        'You cannot change this document now. Your changes are sent when you can change it again.',
    closed: 'This document was deleted, or you can no longer open it.',
}

interface LostWorkCardProps {
    work: LostWorkRecord
    heading: string
    from: 'page' | 'shell'
    /** Null where the notice offers no "Open again". */
    onOpenAgain: (() => void) | null
    canDismiss: boolean
}

/** One document whose changes the server does not take: what happened, and what the user can do. */
export function LostWorkCard({ work, heading, from, onOpenAgain, canDismiss }: LostWorkCardProps) {
    const card = useLostWorkCard(work, from, onOpenAgain)
    const sentence = sentenceOf(work)
    const announcement = useSaid(`${heading}. ${sentence}`)
    return (
        <View
            testID="lost-work"
            role="group"
            accessibilityLabel={heading}
            className="w-full max-w-md gap-2 rounded-lg border border-warning bg-background p-3 shadow-sm"
        >
            <Text className="text-sm font-semibold text-foreground">{heading}</Text>
            <Text className="text-sm text-foreground">{sentence}</Text>
            <SaveResult hasFailed={card.save.isError} isCopied={work.isCopied} />
            <View className="flex-row flex-wrap gap-2">
                <SaveButton
                    isVisible={work.getCopy !== null}
                    isPending={card.save.isPending}
                    onPress={() => card.save.mutate()}
                />
                <ActionButton
                    isVisible={onOpenAgain !== null}
                    label="Open again"
                    onPress={() => card.ask('openAgain')}
                />
                <ActionButton
                    isVisible={canDismiss}
                    label="Dismiss"
                    onPress={() => card.ask('dismiss')}
                />
            </View>
            <ConfirmDialog
                isOpen={card.asked !== null}
                onClose={card.cancel}
                onConfirm={card.confirm}
                title={card.asked === 'openAgain' ? 'Open the document again?' : 'Dismiss this?'}
                message={
                    card.asked === 'openAgain'
                        ? 'Your changes that are not saved are removed.'
                        : 'Without a copy, you can lose these changes.'
                }
                confirmLabel={card.asked === 'openAgain' ? 'Open again' : 'Dismiss'}
                isDestructive
                requiresServer={false}
                confirmTestID="lost-work-confirm"
            />
            <Announcement {...announcement} />
        </View>
    )
}

type Action = 'openAgain' | 'dismiss'

function useLostWorkCard(
    work: LostWorkRecord,
    from: 'page' | 'shell',
    onOpenAgain: (() => void) | null
) {
    const [asked, setAsked] = useState<Action | null>(null)
    const save = useMutation({
        mutationFn: async () => {
            if (work.getCopy !== null) await saveFile(await work.getCopy())
        },
        // On a device the share sheet also ends after a cancel, so nobody knows that there is a copy. The notices stay
        // there, and each end of them asks first
        onSuccess: () => {
            if (Platform.OS === 'web') work.noteCopied(from)
        },
        // The card says it
        onError: error => log.error('core.realtime.copy', error),
    })
    const run = (action: Action) => {
        if (action === 'openAgain') onOpenAgain?.()
        else work.dismiss()
    }
    return {
        asked,
        save,
        ask: (action: Action) => (work.isCopied ? run(action) : setAsked(action)),
        cancel: () => setAsked(null),
        confirm: () => {
            setAsked(null)
            if (asked !== null) run(asked)
        },
    }
}

// With no way to a copy, changes that do not go out again are lost
function sentenceOf({ problem, getCopy }: LostWorkRecord): string {
    const isForGood = problem !== 'read_only'
    const lost = getCopy === null && isForGood ? ' These changes are lost.' : ''
    return `${SENTENCES[problem]}${lost}`
}

function SaveResult({ hasFailed, isCopied }: { hasFailed: boolean; isCopied: boolean }) {
    if (hasFailed) {
        return (
            <Text accessibilityLiveRegion="polite" className="text-sm text-danger">
                The copy could not be saved. Try again.
            </Text>
        )
    }
    if (!isCopied) return null
    return <Text className="text-sm text-muted-foreground">A copy is saved.</Text>
}

interface SaveButtonProps {
    isVisible: boolean
    isPending: boolean
    onPress: () => void
}

function SaveButton({ isVisible, isPending, onPress }: SaveButtonProps) {
    if (!isVisible) return null
    return (
        <Button size="sm" onPress={onPress} isDisabled={isPending}>
            <ButtonText>{isPending ? 'Saving…' : 'Save a copy'}</ButtonText>
        </Button>
    )
}

interface ActionButtonProps {
    isVisible: boolean
    label: string
    onPress: () => void
}

function ActionButton({ isVisible, label, onPress }: ActionButtonProps) {
    if (!isVisible) return null
    return (
        <Button size="sm" variant="outline" onPress={onPress}>
            <ButtonText>{label}</ButtonText>
        </Button>
    )
}
