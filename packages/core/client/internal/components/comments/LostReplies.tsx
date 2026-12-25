import { CommentText } from '@tinycld/core/client/internal/components/comments/PersonName'
import {
    replyKey,
    useCommentDraftStore,
} from '@tinycld/core/client/internal/lib/comments/draft-store'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ScrollView, Text, View } from 'react-native'

interface LostRepliesProps {
    threadIds: readonly string[]
    /** The button of the reply is gone after it. */
    onDiscard: () => void
}

/** The replies that the user writes to threads that somebody deleted. The user can copy the text. */
export function LostReplies({ threadIds, onDiscard }: LostRepliesProps) {
    return threadIds.map(id => <LostReply key={id} draftKey={replyKey(id)} onDiscard={onDiscard} />)
}

function LostReply({ draftKey, onDiscard }: { draftKey: string; onDiscard: () => void }) {
    const body = useCommentDraftStore(({ drafts }) => drafts[draftKey]?.body ?? '')
    const touchTarget = useTouchTarget()
    const discard = () => {
        onDiscard()
        useCommentDraftStore.getState().drop(draftKey)
    }
    if (body.trim() === '') return null
    return (
        <View testID="lost-reply" className="mb-2 gap-2 rounded-lg border border-border p-3">
            <Text accessibilityRole="alert" className="text-sm font-medium text-foreground">
                This thread was deleted, so you cannot send your reply. Copy the text to keep it.
            </Text>
            <ScrollView className="max-h-32 grow-0">
                <CommentText body={body} />
            </ScrollView>
            <View className="flex-row justify-end">
                <Button size="sm" variant="outline" onPress={discard} className={touchTarget}>
                    <ButtonText>Discard reply</ButtonText>
                </Button>
            </View>
        </View>
    )
}
