import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { downloadFile } from '@tinycld/core/client/file-viewer/download'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import {
    type SubmissionSummary,
    useDeleteSubmission,
    useSubmission,
    useSubmissionFiles,
    useSubmissionPages,
} from '@tinycld/core/client/internal/lib/web-forms/use-submissions'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import {
    type Answer,
    answersOf,
    previewKeysOf,
    previewOf,
    removedAnswersOf,
} from '@tinycld/core/shared/internal/lib/web-forms/submission-answers'
import { formatTimeAgo } from '@tinycld/core/shared/lib/format-utils'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

interface SubmissionsTabProps {
    formId: string
    /** The saved form: the draft in the editor names no answer yet. */
    definition: FormDefinition
    isVisible: boolean
}

// Mounted only while the tab shows, so the list is read only then
export function SubmissionsTab({ isVisible, ...props }: SubmissionsTabProps) {
    if (!isVisible) return null
    return <SubmissionsPanel {...props} />
}

function useSubmissionsPanel(formId: string, definition: FormDefinition) {
    const pages = useSubmissionPages(formId, previewKeysOf(definition))
    const isMobile = useBreakpoint() === 'mobile'
    // Which submission is open: local to this panel
    const [openId, setOpenId] = useState<string | null>(null)
    return { ...pages, isMobile, openId, open: setOpenId, close: () => setOpenId(null) }
}

function SubmissionsPanel({ formId, definition }: Omit<SubmissionsTabProps, 'isVisible'>) {
    const p = useSubmissionsPanel(formId, definition)
    const rows = p.submissions.map(submission => (
        <SummaryRow
            key={submission.id}
            submission={submission}
            definition={definition}
            isCard={p.isMobile}
            onOpen={p.open}
        />
    ))
    return (
        <View className="gap-2 pb-4" testID="web-form-submissions">
            <Text className="text-foreground text-lg font-semibold">Submissions</Text>
            <Note text="Loading…" isVisible={!p.isLoaded && !p.isError} />
            <Note text="No submissions yet." isVisible={p.isLoaded && rows.length === 0} />
            <LoadError isVisible={p.isError} onRetry={p.retry} />
            <TableHead isVisible={!p.isMobile && rows.length > 0} />
            <View className={p.isMobile ? 'gap-2' : ''}>{rows}</View>
            <ShowMore isVisible={p.hasMore} isDisabled={p.isLoading} onPress={p.loadMore} />
            <SubmissionDialog id={p.openId} definition={definition} onClose={p.close} />
        </View>
    )
}

function Note({ text, isVisible }: { text: string; isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-muted-foreground text-sm">{text}</Text>
}

function LoadError({ isVisible, onRetry }: { isVisible: boolean; onRetry: () => void }) {
    const target = useFingerTarget()
    if (!isVisible) return null
    return (
        <View className="gap-2 items-start">
            <Text className="text-danger text-sm">The submissions did not load.</Text>
            <Button variant="outline" size="sm" className={target} onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}

const DATE_COLUMN = 'w-28'

function TableHead({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View className="flex-row gap-3 px-3 pb-1 border-b border-border">
            <Text className={`${DATE_COLUMN} text-xs text-muted-foreground`}>Received</Text>
            <Text className="flex-1 text-xs text-muted-foreground">Answers</Text>
        </View>
    )
}

interface SummaryRowProps {
    submission: SubmissionSummary
    definition: FormDefinition
    isCard: boolean
    onOpen: (id: string) => void
}

/** A row of the table, and a card on a phone. */
function SummaryRow({ submission, definition, isCard, onOpen }: SummaryRowProps) {
    const target = useFingerTarget()
    const preview = previewOf(definition, submission.texts) || 'No text answers'
    const shape = isCard
        ? 'rounded-lg border border-border bg-surface-secondary p-3 gap-1'
        : 'flex-row items-center gap-3 px-3 py-2 border-b border-border'
    return (
        <Pressable
            onPress={() => onOpen(submission.id)}
            accessibilityRole="button"
            className={`${shape} ${target}`}
            testID="submission-row"
        >
            <Text className={`${isCard ? '' : DATE_COLUMN} text-xs text-muted-foreground`}>
                {formatTimeAgo(submission.created)}
            </Text>
            <Text className={`${isCard ? '' : 'flex-1'} text-sm text-foreground`} numberOfLines={1}>
                {preview}
            </Text>
        </Pressable>
    )
}

interface ShowMoreProps {
    isVisible: boolean
    isDisabled: boolean
    onPress: () => void
}

function ShowMore({ isVisible, isDisabled, onPress }: ShowMoreProps) {
    const target = useFingerTarget()
    if (!isVisible) return null
    return (
        <Button
            variant="outline"
            size="sm"
            className={`self-start ${target}`}
            onPress={onPress}
            isDisabled={isDisabled}
            testID="web-form-submissions-more"
        >
            <ButtonText>Show more</ButtonText>
        </Button>
    )
}

interface SubmissionDialogProps {
    id: string | null
    definition: FormDefinition
    onClose: () => void
}

function SubmissionDialog({ id, definition, onClose }: SubmissionDialogProps) {
    return (
        <Dialog
            isOpen={id !== null}
            onClose={onClose}
            title="Submission"
            size="lg"
            testID="web-form-submission-detail"
        >
            <SubmissionDetail id={id} definition={definition} onClose={onClose} />
        </Dialog>
    )
}

function SubmissionDetail({ id, definition, onClose }: SubmissionDialogProps) {
    if (id === null) return null
    return <OpenSubmission key={id} id={id} definition={definition} onClose={onClose} />
}

function useOpenSubmission(id: string, definition: FormDefinition) {
    const { record, isLoading } = useSubmission(id)
    const files = useSubmissionFiles(id)
    const fileIds = new Set(files.map(file => file.file))
    return {
        record,
        isLoading,
        files,
        answers: record ? answersOf(definition, record.answers, fileIds) : [],
        removed: record ? removedAnswersOf(definition, record.answers) : [],
    }
}

function OpenSubmission({
    id,
    definition,
    onClose,
}: {
    id: string
    definition: FormDefinition
    onClose: () => void
}) {
    const s = useOpenSubmission(id, definition)
    return (
        <>
            <Dialog.Body contentClassName="px-5 pb-3 gap-4">
                <Note text="Loading…" isVisible={s.isLoading && !s.record} />
                <Note text="This submission was deleted." isVisible={!s.isLoading && !s.record} />
                <Note
                    text={formatTimeAgo(s.record?.created ?? null)}
                    isVisible={s.record !== undefined}
                />
                <AnswerList answers={s.answers} />
                <RemovedAnswers answers={s.removed} />
                <FileList files={s.files} />
            </Dialog.Body>
            <Dialog.Footer>
                <DeleteSubmission
                    submissionId={id}
                    isVisible={s.record !== undefined}
                    onDeleted={onClose}
                />
            </Dialog.Footer>
        </>
    )
}

function AnswerList({ answers }: { answers: Answer[] }) {
    const rows = answers.map(answer => (
        <View key={answer.key} className="gap-0.5">
            <Text className="text-xs text-muted-foreground">{answer.label}</Text>
            <Text selectable className="text-sm text-foreground">
                {answer.text || '—'}
            </Text>
        </View>
    ))
    return <View className="gap-2">{rows}</View>
}

function RemovedAnswers({ answers }: { answers: Answer[] }) {
    if (answers.length === 0) return null
    return (
        <View className="gap-2" testID="web-form-removed-answers">
            <Text className="text-sm font-semibold text-foreground">Removed fields</Text>
            <AnswerList answers={answers} />
        </View>
    )
}

type FileRow = ReturnType<typeof useSubmissionFiles>[number]

// A download, never a page: the file is from a visitor
const download = ({ file, name, size }: FileRow) =>
    downloadFile({ fileId: file, displayName: name, mimeType: '', size })

function FileList({ files }: { files: FileRow[] }) {
    const target = useFingerTarget()
    if (files.length === 0) return null
    const rows = files.map(file => (
        <View key={file.id} className="flex-row items-center justify-between gap-2">
            <Text className="text-sm text-foreground flex-1" numberOfLines={1}>
                {file.name}
            </Text>
            <Button
                variant="outline"
                size="sm"
                className={target}
                onPress={() => void download(file)}
                accessibilityLabel={`Download ${file.name}`}
            >
                <ButtonText>Download</ButtonText>
            </Button>
        </View>
    ))
    return (
        <View className="gap-2">
            <Text className="text-sm font-semibold text-foreground">Files</Text>
            {rows}
        </View>
    )
}

function useDeleteConfirm(submissionId: string, onDeleted: () => void) {
    const remove = useDeleteSubmission()
    // Whether the confirm is open: local UI state
    const [isConfirming, setIsConfirming] = useState(false)
    return {
        isConfirming,
        isDeleting: remove.isPending,
        ask: () => setIsConfirming(true),
        cancel: () => setIsConfirming(false),
        confirm: () => remove.mutate(submissionId, { onSuccess: onDeleted }),
    }
}

function DeleteSubmission({
    submissionId,
    isVisible,
    onDeleted,
}: {
    submissionId: string
    isVisible: boolean
    onDeleted: () => void
}) {
    const d = useDeleteConfirm(submissionId, onDeleted)
    const target = useFingerTarget()
    if (!isVisible) return null
    return (
        <>
            <Button
                variant="outline"
                size="sm"
                className={target}
                onPress={d.ask}
                testID="web-form-delete-submission"
            >
                <ButtonText>Delete</ButtonText>
            </Button>
            <ConfirmDialog
                isOpen={d.isConfirming}
                title="Delete this submission?"
                message="Its files are deleted too. Cards and rows already made stay."
                confirmLabel="Delete"
                isDestructive
                isSubmitting={d.isDeleting}
                confirmTestID="web-form-delete-confirm"
                onConfirm={d.confirm}
                onClose={d.cancel}
            />
        </>
    )
}
