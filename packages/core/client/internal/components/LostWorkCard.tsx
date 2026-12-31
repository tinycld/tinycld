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
    ended: 'The document was closed before your changes were sent.',
}

/** What a screen reader says of a notice. */
export function lostWorkSentence(work: LostWorkRecord, heading: string): string {
    return `${heading}. ${sentenceOf(work)}`
}

interface LostWorkCardProps {
    work: LostWorkRecord
    heading: string
    from: 'page' | 'shell'
    /** Null where the notice offers no "Open again". */
    onOpenAgain: (() => void) | null
    canDismiss: boolean
}

/**
 * One document whose changes the server does not take: what happened, and what the user can do. The place that shows it
 * says it to a screen reader, because that region must be there before the notice.
 */
export function LostWorkCard({ work, heading, from, onOpenAgain, canDismiss }: LostWorkCardProps) {
    const card = useLostWorkCard(work, from, onOpenAgain)
    const sentence = sentenceOf(work)
    const result = resultOf(card.save.isError, work.isCopied)
    const resultSaid = useSaid(result)
    return (
        <View
            testID="lost-work"
            // Only on web: on Android the label of a container takes the place of its texts for TalkBack
            {...(Platform.OS === 'web' && { role: 'group', accessibilityLabel: heading })}
            className="w-full max-w-md gap-2 rounded-lg border border-warning bg-background p-3 shadow-sm"
        >
            <Text className="text-sm font-semibold text-foreground">{heading}</Text>
            <Text className="text-sm text-foreground">{sentence}</Text>
            <SaveResult text={result} hasFailed={card.save.isError} />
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
            <Announcement {...resultSaid} />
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

function resultOf(hasFailed: boolean, isCopied: boolean): string {
    if (hasFailed) return 'The copy could not be saved. Try again.'
    return isCopied ? 'A copy is saved.' : ''
}

function SaveResult({ text, hasFailed }: { text: string; hasFailed: boolean }) {
    if (text === '') return null
    const tone = hasFailed ? 'text-danger' : 'text-muted-foreground'
    return <Text className={`text-sm ${tone}`}>{text}</Text>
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
