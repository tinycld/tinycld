import { CommentText } from '@tinycld/core/client/internal/components/comments/PersonName'
import {
    isReplyKey,
    useCommentDraftStore,
} from '@tinycld/core/client/internal/lib/comments/draft-store'
import type {
    HiddenDraft,
    HiddenReason,
} from '@tinycld/core/client/internal/lib/comments/hidden-drafts'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ScrollView, Text, View } from 'react-native'

interface HiddenDraftsProps {
    drafts: readonly HiddenDraft[]
    /** The button of the text is gone after it. */
    onDiscard: () => void
}

/** The replies and edits that the user writes and that no field shows. The user can copy the text. */
export function HiddenDrafts({ drafts, onDiscard }: HiddenDraftsProps) {
    return drafts.map(draft => <Hidden key={draft.draftKey} {...draft} onDiscard={onDiscard} />)
}

function whyOf(reason: HiddenReason, isReply: boolean): string {
    if (reason === 'readOnly')
        return 'You cannot write comments here now. Copy the text to keep it.'
    if (isReply)
        return 'This thread was deleted, so you cannot send your reply. Copy the text to keep it.'
    return 'This comment was deleted, so you cannot save your change. Copy the text to keep it.'
}

function Hidden({ draftKey, reason, onDiscard }: HiddenDraft & { onDiscard: () => void }) {
    const body = useCommentDraftStore(({ drafts }) => drafts[draftKey]?.body ?? '')
    const touchTarget = useTouchTarget()
    const isReply = isReplyKey(draftKey)
    const discard = () => {
        onDiscard()
        useCommentDraftStore.getState().drop(draftKey)
    }
    return (
        <View
            testID={isReply ? 'lost-reply' : 'lost-edit'}
            className="mb-2 gap-2 rounded-lg border border-border p-3"
        >
            <Text accessibilityRole="alert" className="text-sm font-medium text-foreground">
                {whyOf(reason, isReply)}
            </Text>
            <ScrollView className="max-h-32 grow-0">
                <CommentText body={body} />
            </ScrollView>
            <View className="flex-row justify-end">
                <Button size="sm" variant="outline" onPress={discard} className={touchTarget}>
                    <ButtonText>{isReply ? 'Discard reply' : 'Discard change'}</ButtonText>
                </Button>
            </View>
        </View>
    )
}
