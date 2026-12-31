import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { downloadFile } from '@tinycld/core/client/file-viewer/download'
import {
    DeliveryFailure,
    SubmissionDestinations,
} from '@tinycld/core/client/internal/components/forms-builder/SubmissionDestinations'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import {
    type Delivery,
    deliveriesOf,
} from '@tinycld/core/client/internal/lib/web-forms/delivery-status'
import { useDeliveries } from '@tinycld/core/client/internal/lib/web-forms/use-deliveries'
import {
    type SubmissionSummary,
    useDeleteSubmission,
    useSubmission,
    useSubmissionFiles,
    useSubmissionPages,
} from '@tinycld/core/client/internal/lib/web-forms/use-submissions'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import {
    type Answer,
    type AnswerRows,
    answersOf,
    type Cell,
    previewKeysOf,
    previewOf,
    removedAnswersOf,
} from '@tinycld/core/shared/internal/lib/web-forms/submission-answers'
import { formatDateTime, formatTimeAgo } from '@tinycld/core/shared/lib/format-utils'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'
import { useRef, useState } from 'react'
import { type HostInstance, Pressable, Text, View } from 'react-native'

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
    const focus = useFocusAfterClose(pages.submissions)
    // One call for the whole list, and none for a row
    const deliveries = useDeliveries({
        formId,
        submissionIds: pages.submissions.map(submission => submission.id),
    })
    const delivered = deliveriesOf(deliveries.runs ?? [])
    return {
        ...pages,
        ...focus,
        delivered,
        hasNoDelivery: deliveries.isError,
        retryDelivery: deliveries.retry,
        isMobile,
        openId,
        open: (id: string) => {
            focus.focusNext(id)
            setOpenId(id)
        },
        close: () => setOpenId(null),
        closeDeleted: () => {
            focus.focusAfterDeleted(openId)
            setOpenId(null)
        },
    }
}

/**
 * Where the focus goes when the dialog of a submission closes: to its row, after a delete to the next row, and to the
 * title when that row is not there.
 */
function useFocusAfterClose(submissions: SubmissionSummary[]) {
    const rows = useRef(new Map<string, HostInstance>())
    const title = useRef<HostInstance>(null)
    const next = useRef<string>(undefined)
    return {
        title,
        rowRef: (id: string) => (row: HostInstance | null) => {
            if (row) rows.current.set(id, row)
            else rows.current.delete(id)
        },
        focusNext: (id: string | undefined) => {
            next.current = id
        },
        focusAfterDeleted: (id: string | null) => {
            const index = submissions.findIndex(submission => submission.id === id)
            next.current = index < 0 ? undefined : submissions[index + 1]?.id
        },
        restoreFocus: () => {
            const target = rows.current.get(next.current ?? '') ?? title.current
            if (target) moveFocus(target)
        },
    }
}

function SubmissionsPanel({ formId, definition }: Omit<SubmissionsTabProps, 'isVisible'>) {
    const p = useSubmissionsPanel(formId, definition)
    const rows = p.submissions.map(submission => (
        <SummaryRow
            key={submission.id}
            submission={submission}
            definition={definition}
            isCard={p.isMobile}
            delivery={p.delivered.get(submission.id)}
            hasDeliveryColumn={p.delivered.size > 0}
            onOpen={p.open}
            rowRef={p.rowRef(submission.id)}
        />
    ))
    return (
        <View className="gap-2 pb-4" testID="web-form-submissions">
            <Text
                ref={p.title}
                // Takes the focus when no row can
                {...({ tabIndex: -1 } as object)}
                accessibilityRole="header"
                className="text-foreground text-lg font-semibold"
                testID="web-form-submissions-title"
            >
                Submissions
            </Text>
            <Note text="Loading…" isVisible={!p.isLoaded && !p.isError} />
            <Note text="No submissions yet." isVisible={p.isLoaded && rows.length === 0} />
            <LoadError isVisible={p.isError} onRetry={p.retry} />
            <DeliveryFailure isVisible={p.hasNoDelivery} onRetry={p.retryDelivery} />
            <TableHead
                isVisible={!p.isMobile && rows.length > 0}
                hasDeliveryColumn={p.delivered.size > 0}
            />
            <View className={p.isMobile ? 'gap-2' : ''}>{rows}</View>
            <ShowMore isVisible={p.hasMore} isDisabled={p.isLoading} onPress={p.loadMore} />
            <SubmissionDialog
                formId={formId}
                id={p.openId}
                definition={definition}
                onClose={p.close}
                onDeleted={p.closeDeleted}
                onRestoreFocus={p.restoreFocus}
            />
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
const DELIVERY_COLUMN = 'w-32'

interface TableHeadProps {
    isVisible: boolean
    hasDeliveryColumn: boolean
}

function TableHead({ isVisible, hasDeliveryColumn }: TableHeadProps) {
    if (!isVisible) return null
    return (
        <View className="flex-row gap-3 px-3 pb-1 border-b border-border">
            <Text className={`${DATE_COLUMN} text-xs text-muted-foreground`}>Received</Text>
            <Text className="flex-1 text-xs text-muted-foreground">Answers</Text>
            <DeliveryHead isVisible={hasDeliveryColumn} />
        </View>
    )
}

function DeliveryHead({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className={`${DELIVERY_COLUMN} text-xs text-muted-foreground`}>Delivery</Text>
}

interface SummaryRowProps {
    submission: SubmissionSummary
    definition: FormDefinition
    isCard: boolean
    delivery: Delivery | undefined
    hasDeliveryColumn: boolean
    onOpen: (id: string) => void
    rowRef: (row: HostInstance | null) => void
}

/** A row of the table, and a card on a phone. */
function SummaryRow(props: SummaryRowProps) {
    const { submission, definition, isCard, delivery, hasDeliveryColumn, onOpen, rowRef } = props
    const target = useFingerTarget()
    const preview = previewOf(definition, submission.texts) || 'No text answers'
    const shape = isCard
        ? 'rounded-lg border border-border bg-surface-secondary p-3 gap-1'
        : 'flex-row items-center gap-3 px-3 py-2 border-b border-border'
    return (
        <Pressable
            ref={rowRef}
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
            <DeliveryCell
                // A table keeps the place of the column in a row with no destination
                isVisible={isCard ? delivery !== undefined : hasDeliveryColumn}
                submissionId={submission.id}
                delivery={delivery}
                width={isCard ? '' : DELIVERY_COLUMN}
            />
        </Pressable>
    )
}

interface DeliveryCellProps {
    isVisible: boolean
    submissionId: string
    delivery: Delivery | undefined
    width: string
}

function DeliveryCell({ isVisible, submissionId, delivery, width }: DeliveryCellProps) {
    if (!isVisible) return null
    if (delivery === undefined) return <View className={width} />
    const color = delivery.failed > 0 ? 'text-danger' : 'text-muted-foreground'
    return (
        <Text className={`${width} text-xs ${color}`} testID={`web-form-delivery-${submissionId}`}>
            {`${delivery.delivered} of ${delivery.total} delivered`}
        </Text>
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
    formId: string
    id: string | null
    definition: FormDefinition
    onClose: () => void
    onDeleted: () => void
    onRestoreFocus: () => void
}

function SubmissionDialog({ onClose, onRestoreFocus, ...props }: SubmissionDialogProps) {
    return (
        <Dialog
            isOpen={props.id !== null}
            onClose={onClose}
            onRestoreFocus={onRestoreFocus}
            title="Submission"
            size="lg"
            testID="web-form-submission-detail"
        >
            <SubmissionDetail {...props} />
        </Dialog>
    )
}

type DetailProps = Pick<SubmissionDialogProps, 'formId' | 'id' | 'definition' | 'onDeleted'>

function SubmissionDetail({ id, ...props }: DetailProps) {
    if (id === null) return null
    return <OpenSubmission key={id} id={id} {...props} />
}

function useOpenSubmission(id: string, definition: FormDefinition) {
    const { record, isLoading } = useSubmission(id)
    const { files, isLoading: areFilesLoading } = useSubmissionFiles(id)
    const fileIds = new Set(files.map(file => file.file))
    // Without the file rows, the id of a file cannot be told from a text
    const shown = areFilesLoading ? undefined : record
    return {
        record,
        files,
        isWaiting: (isLoading && !record) || (record !== undefined && areFilesLoading),
        isDeleted: !isLoading && !record,
        received: formatDateTime(record?.created ?? null),
        answers: shown ? answersOf(definition, shown.answers, fileIds) : [],
        removed: shown ? removedAnswersOf(definition, shown.answers, fileIds) : [],
    }
}

function OpenSubmission({
    formId,
    id,
    definition,
    onDeleted,
}: {
    formId: string
    id: string
    definition: FormDefinition
    onDeleted: () => void
}) {
    const s = useOpenSubmission(id, definition)
    return (
        <>
            <Dialog.Body contentClassName="px-5 pb-3 gap-4">
                <Note text="Loading…" isVisible={s.isWaiting} />
                <Note text="This submission was deleted." isVisible={s.isDeleted} />
                <Received text={s.received} />
                <AnswerList answers={s.answers} />
                <RemovedAnswers answers={s.removed} />
                <FileList files={s.files} />
                <SubmissionDestinations formId={formId} submissionId={id} />
            </Dialog.Body>
            <Dialog.Footer>
                <DeleteSubmission
                    submissionId={id}
                    isVisible={s.record !== undefined}
                    onDeleted={onDeleted}
                />
            </Dialog.Footer>
        </>
    )
}

function Received({ text }: { text: string }) {
    if (!text) return null
    return (
        <Text className="text-muted-foreground text-sm" testID="web-form-submission-received">
            {text}
        </Text>
    )
}

function AnswerList({ answers }: { answers: Answer[] }) {
    const rows = answers.map(answer => (
        <View key={answer.key} className="gap-0.5">
            <Text className="text-xs text-muted-foreground">{answer.label}</Text>
            <Text selectable className="text-sm text-foreground">
                {answer.text || '—'}
            </Text>
            <RowList rows={answer.rows} />
        </View>
    ))
    return <View className="gap-2">{rows}</View>
}

function RowList({ rows }: { rows?: AnswerRows }) {
    if (!rows) return null
    return <PartedRows rows={rows} />
}

/** A table can have thousands of rows, so they show in parts. */
const ROWS_AT_ONCE = 50

function useRowsShown(count: number) {
    // How far the reader asked to see: local to this answer
    const [limit, setLimit] = useState(ROWS_AT_ONCE)
    return {
        shown: Math.min(limit, count),
        hasMore: count > limit,
        showMore: () => setLimit(limit + ROWS_AT_ONCE),
    }
}

// Each cell has a line of its own, so that no table is wider than the dialog
function PartedRows({ rows }: { rows: AnswerRows }) {
    const r = useRowsShown(rows.count)
    const parts = Array.from({ length: r.shown }, (_, index) => (
        <RowCells key={`row-${index}`} cells={rows.cellsAt(index)} />
    ))
    return (
        <View className="gap-1 pl-3 border-l border-border">
            {parts}
            <ShowMoreRows isVisible={r.hasMore} onPress={r.showMore} />
        </View>
    )
}

function RowCells({ cells }: { cells: Cell[] }) {
    const lines = cells.map(cell => (
        <View key={cell.key} className="flex-row flex-wrap gap-x-2">
            <Text className="text-xs text-muted-foreground shrink">{cell.label}</Text>
            <Text selectable className="text-sm text-foreground shrink">
                {cell.text}
            </Text>
        </View>
    ))
    return <View className="pb-1 border-b border-border">{lines}</View>
}

function ShowMoreRows({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    const target = useFingerTarget()
    if (!isVisible) return null
    return (
        <Button variant="outline" size="sm" className={`self-start ${target}`} onPress={onPress}>
            <ButtonText>Show more rows</ButtonText>
        </Button>
    )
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

type FileRow = ReturnType<typeof useSubmissionFiles>['files'][number]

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
