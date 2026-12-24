import { MentionInput } from '@tinycld/core/client/internal/components/comments/MentionInput'
import { useCommentDraftStore } from '@tinycld/core/client/internal/lib/comments/draft-store'
import { isHandled } from '@tinycld/core/client/internal/lib/handled-errors'
import { ariaKeyShortcuts, formatHint } from '@tinycld/core/client/internal/lib/shortcuts/hint'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { log } from '@tinycld/core/client/lib/logger'
import type { WrittenComment } from '@tinycld/core/client/lib/use-comment-mutations'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { useForm, z, zodResolver } from '@tinycld/core/client/ui/form'
import { FieldError } from '@tinycld/core/client/ui/form/FieldError'
import { commentProblem } from '@tinycld/core/shared/lib/comments'
import { useEffect, useId } from 'react'
import { Text, View } from 'react-native'

export interface CommentComposerProps {
    /**
     * Names the text, such as `new:<document>`. The text stays until it is sent or canceled, also when the field goes
     * away: until the app closes or the user changes.
     */
    draftKey: string
    /** What a screen reader says for the field. */
    label?: string
    placeholder?: string
    submitLabel?: string
    /** Saves the comment. The text goes away only after it resolves. Give `mutateAsync`, which tells the user of a failure. */
    onSubmit: (written: WrittenComment) => Promise<unknown>
    /** The text is sent, or the user canceled it. */
    onDone?: () => void
    /** Shows the button Cancel. */
    canCancel?: boolean
    autoFocus?: boolean
    /** Enter sends, and Shift+Enter makes a new line. ⌘Enter always sends. */
    submitOnEnter?: boolean
}

const schema = z.object({
    body: z.string().superRefine((body, context) => {
        const message = commentProblem(body)
        if (message !== null) context.addIssue({ code: 'custom', message })
    }),
})

const SEND_KEYS = '$mod+Enter'

function useComposer({ draftKey, onSubmit, onDone }: CommentComposerProps) {
    const kept = useCommentDraftStore(({ drafts }) => drafts[draftKey]?.body ?? '')
    const { write, noteFocus, drop } = useCommentDraftStore.getState()
    const form = useForm({ defaultValues: { body: kept }, resolver: zodResolver(schema) })
    const { setValue, handleSubmit, clearErrors, formState } = form
    // The field took the focus with its first render
    useEffect(() => {
        if (useCommentDraftStore.getState().drafts[draftKey]?.wantsFocus) noteFocus(draftKey)
    }, [draftKey, noteFocus])

    const change = (body: string) => {
        write(draftKey, body)
        setValue('body', body, { shouldDirty: true })
        clearErrors('body')
    }
    const send = handleSubmit(async ({ body }) => {
        write(draftKey, body)
        const { record } = useCommentDraftStore.getState().drafts[draftKey]
        try {
            await onSubmit({ body, record })
        } catch (error) {
            if (!isHandled(error)) log.error('core.comments.send', error)
            return
        }
        // The user can go on to write while the server answers
        if (useCommentDraftStore.getState().drafts[draftKey]?.body !== body) return
        drop(draftKey)
        setValue('body', '')
        onDone?.()
    })
    const cancel = () => {
        drop(draftKey)
        setValue('body', '')
        clearErrors('body')
        onDone?.()
    }
    return {
        body: kept,
        change,
        send: () => {
            if (!formState.isSubmitting) void send()
        },
        cancel,
        error: formState.errors.body?.message,
        isPending: formState.isSubmitting,
    }
}

/** A field for a comment, with its button. */
export function CommentComposer(props: CommentComposerProps) {
    const {
        label = 'New comment',
        placeholder = 'Write a comment. Type @ to mention a person.',
        submitLabel = 'Comment',
        canCancel = false,
        autoFocus,
        submitOnEnter,
    } = props
    const { body, change, send, cancel, error, isPending } = useComposer(props)
    const errorId = useId()
    return (
        <View className="gap-2">
            <MentionInput
                value={body}
                onChange={change}
                onSubmit={send}
                label={label}
                placeholder={placeholder}
                autoFocus={autoFocus}
                submitOnEnter={submitOnEnter}
                errorId={error === undefined ? undefined : errorId}
            />
            <FieldError message={error} id={errorId} />
            <View className="flex-row items-center justify-end gap-2">
                <KeyHint />
                <CancelButton isVisible={canCancel} isDisabled={isPending} onPress={cancel} />
                <SendButton label={submitLabel} isPending={isPending} onPress={send} />
            </View>
        </View>
    )
}

/** Only with a mouse: a phone has no such keys. */
function KeyHint() {
    if (useCoarsePointer()) return null
    return (
        <Text aria-hidden className="text-xs text-muted-foreground">
            {formatHint(SEND_KEYS).text}
        </Text>
    )
}

interface CancelButtonProps {
    isVisible: boolean
    isDisabled: boolean
    onPress: () => void
}

function CancelButton({ isVisible, isDisabled, onPress }: CancelButtonProps) {
    const className = useTouchTarget()
    if (!isVisible) return null
    return (
        <Button
            size="sm"
            variant="ghost"
            isDisabled={isDisabled}
            onPress={onPress}
            className={className}
        >
            <ButtonText>Cancel</ButtonText>
        </Button>
    )
}

interface SendButtonProps {
    label: string
    isPending: boolean
    onPress: () => void
}

function SendButton({ label, isPending, onPress }: SendButtonProps) {
    const className = useTouchTarget()
    return (
        <ServerActionButton
            size="sm"
            isDisabled={isPending}
            onPress={onPress}
            className={className}
            aria-keyshortcuts={ariaKeyShortcuts(SEND_KEYS)}
        >
            <ButtonText>{label}</ButtonText>
        </ServerActionButton>
    )
}
