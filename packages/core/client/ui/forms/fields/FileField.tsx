// The file field of a stored record of a form host. Each change saves at once, and not with the form: a file is uploaded,
// and then one `atomic` inserts its row, removes the row that it replaces and writes the value of the field.
import type { FerrobaseCollection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import type { CollectionHandle } from '@ferrobase/client/schema'
import { and, eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { PreviewModal } from '@tinycld/core/client/file-viewer/PreviewModal'
import { Thumbnail } from '@tinycld/core/client/file-viewer/Thumbnail'
import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { usePickFiles } from '@tinycld/core/client/file-viewer/use-pick-files'
import {
    type FileUpload,
    useFileUploads,
} from '@tinycld/core/client/internal/lib/forms/file-uploads-store'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { sendFiles } from '@tinycld/core/client/internal/lib/forms/record-files'
import {
    type FieldFiles,
    writeFieldFiles,
} from '@tinycld/core/client/internal/lib/forms/write-record-files'
import { hasCode, showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useFiles } from '@tinycld/core/client/lib/use-files'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { fileIdsOf } from '@tinycld/core/shared/internal/lib/forms/file-fields'
import { mimeFromFilename } from '@tinycld/core/shared/lib/file-naming'
import { useEffect, useRef, useState } from 'react'
import { useWatch } from 'react-hook-form'
import { Text, View } from 'react-native'
import type { FieldKindProps } from '../field-kinds'
import {
    FileRow,
    mimeTypesOf,
    PickButton,
    showPickerFailure,
    UploadStatus,
    usePickButton,
} from './file-parts'

export interface FileFieldProps {
    host: FormHost
    fieldKey: string
    label: string
    /** A built-in has its value in a column of the record, a custom field in the JSON column. */
    isColumn: boolean
    recordId: string
    value: unknown
    multiple: boolean
    accept: string[]
    /** The files show and open, and nothing changes them. */
    disabled: boolean
    testID: string
    accessibilityLabel?: string
}

type Files = NonNullable<FormHost['files']>

interface StoredFile {
    id: string
    name: string
    size: number
}

// The collections and their columns are names that the host gives at run time, which no type of a schema can follow
function useHostCollections(host: FormHost, files: Files) {
    const ferrobase = useFerrobase()
    const rows = ferrobase.collectionByName(files.collection)
    const records = ferrobase.collectionByName(host.collection)
    return rows && records
        ? {
              rows: rows as unknown as FerrobaseCollection<CollectionHandle>,
              records: records as unknown as FerrobaseCollection<CollectionHandle>,
          }
        : null
}

const columnOf = (row: object, name: string) => (row as Record<string, string>)[name]

/** The rows of the field, in the order of its value. */
function useStoredFiles(props: FileFieldProps, files: Files) {
    const { host, recordId, fieldKey, value } = props
    const ferrobase = useFerrobase()
    const rows = ferrobase.collectionByName(files.collection)
    const { data } = useLiveQuery({
        queryKey: ['core.form-files', host.key, recordId, fieldKey],
        query: q => {
            if (!rows) return null
            return q
                .from({ file: rows })
                .where(({ file }) =>
                    and(
                        eq(columnOf(file, files.recordColumn), recordId),
                        eq(columnOf(file, files.fieldColumn), fieldKey)
                    )
                )
                .orderBy(({ file }) => columnOf(file, 'id'))
        },
    })
    const stored = ((data ?? []) as unknown as Record<string, unknown>[]).map(
        (row): StoredFile & { fileId: string } => ({
            id: String(row.id),
            fileId: String(row[files.fileColumn] ?? ''),
            name: String(row[files.nameColumn] ?? ''),
            size: Number(row[files.sizeColumn] ?? 0),
        })
    )
    const order = fileIdsOf(value)
    const at = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length)
    return stored.sort((a, b) => at(a.id) - at(b.id))
}

/** True while the field is on the screen: after that a failure of its upload is a message. */
function useIsShown() {
    const shown = useRef(false)
    useEffect(() => {
        shown.current = true
        return () => {
            shown.current = false
        }
    }, [])
    return shown
}

/** Nothing is left to send, and the names of the refused files stay until the user discards them. */
const keepRefusals = (key: string) =>
    useFileUploads.getState().change(key, { phase: 'failed', message: undefined, picked: [] })

/** For a field that is not on the screen, which cannot name them. */
function sayRefused(refused: FileUpload['refused'] = []) {
    for (const { name, message } of refused)
        showRefusal('save a file', {})(new UserError(`${name}: ${message}`))
}

interface Job {
    key: string
    upload: FileUpload
    field: FieldFiles
    signal: AbortSignal
}

function useUpload(props: FileFieldProps, field: FieldFiles | null) {
    const { uploadFile } = useFiles()
    const key = `${props.host.key}/${props.recordId}/${props.fieldKey}`
    const upload = useFileUploads(s => s.uploads[key])
    const isShown = useIsShown()
    const send = useMutation({
        mutationFn: async ({ key, upload, field, signal }: Job) => {
            const { change, end } = useFileUploads.getState()
            const sent = await sendFiles({ uploadFile }, upload.picked, {
                accept: props.accept,
                signal,
                cache: upload.sent,
                onProgress: part => change(key, { part }),
                onRefused: (file, error) => {
                    const held = useFileUploads.getState().uploads[key]
                    if (!held) return
                    const refusal = { name: file.name, message: errorToString(error) }
                    change(key, {
                        picked: held.picked.filter(other => other !== file),
                        refused: [...(held.refused ?? []), refusal],
                    })
                },
            })
            change(key, { phase: 'saving', part: 1 })
            if (sent.length > 0) await writeFieldFiles(field, { sent })
            const refused = useFileUploads.getState().uploads[key]?.refused
            if (!refused) return end(key)
            // What could go is stored. The names of the others stay until the user discards them
            keepRefusals(key)
            if (!isShown.current) sayRefused(refused)
        },
        onError: (error, { key, upload }) => {
            const { change, end } = useFileUploads.getState()
            const refused = useFileUploads.getState().uploads[key]?.refused
            // A cancel
            if (error instanceof Error && error.name === 'AbortError') {
                return refused ? keepRefusals(key) : end(key)
            }
            // The server deleted an upload that no record had for a day: a second try sends it again
            if (hasCode('invalid_row')(error)) upload.sent.clear()
            change(key, { phase: 'failed', message: errorToString(error) })
            if (isShown.current) return
            showRefusal('save a file', {})(error)
            sayRefused(refused)
        },
    })
    const start = (
        picked: FileUpload['picked'],
        sent: FileUpload['sent'],
        refused?: FileUpload['refused']
    ) => {
        if (!field) return
        const controller = new AbortController()
        const next: FileUpload = {
            phase: 'uploading',
            part: 0,
            cancel: () => controller.abort(),
            picked,
            sent,
            refused,
        }
        useFileUploads.getState().start(key, next)
        send.mutate({ key, upload: next, field, signal: controller.signal })
    }
    return {
        upload,
        start: (picked: FileUpload['picked']) => {
            // A field with many files must not lose the ones that failed, and their second try
            const failed = useFileUploads.getState().uploads[key]
            if (!props.multiple || failed?.phase !== 'failed') return start(picked, new Map())
            start([...failed.picked, ...picked], failed.sent)
        },
        retry: () => upload && start(upload.picked, upload.sent, upload.refused),
        discard: () => useFileUploads.getState().end(key),
    }
}

function useRecordFileField(props: FileFieldProps, files: Files) {
    const { user } = useAuth()
    const { pickFiles } = usePickFiles()
    const collections = useHostCollections(props.host, files)
    const stored = useStoredFiles(props, files)
    const { recordId, fieldKey, isColumn, multiple } = props
    const field: FieldFiles | null = collections && {
        ...collections,
        host: props.host,
        files,
        recordId,
        fieldKey,
        isColumn,
        multiple,
        userId: user.id,
    }
    const { upload, start, retry, discard } = useUpload(props, field)
    const remove = useMutation({
        mutationFn: async (id: string) => {
            if (field) await writeFieldFiles(field, { removed: [id] })
        },
    })
    const take = async () => {
        const picked = await pickFiles({ multiple, mimeTypes: mimeTypesOf(props.accept) })
        if (picked.length > 0) start(multiple ? picked : picked.slice(0, 1))
    }
    return {
        stored,
        upload,
        retry,
        discard,
        pick: () => {
            take().catch(showPickerFailure)
        },
        remove: (id: string) => remove.mutate(id),
    }
}

function sourceOf(files: Files, file: StoredFile & { fileId: string }): FilePreviewSource {
    return {
        fileId: file.fileId,
        displayName: file.name,
        mimeType: mimeFromFilename(file.name),
        size: file.size,
        record: { collection: files.collection, id: file.id },
    }
}

function FailedUpload({
    upload,
    onRetry,
    onDiscard,
    testID,
}: {
    upload: FileUpload | undefined
    onRetry: () => void
    onDiscard: () => void
    testID: string
}) {
    const target = useFingerTarget()
    if (upload?.phase !== 'failed') return null
    const names = upload.picked.map(file => file.name).join(', ')
    const lines = [
        ...(upload.picked.length > 0 ? [`${names}: ${upload.message}`] : []),
        ...(upload.refused ?? []).map(({ name, message }) => `${name}: ${message}`),
    ]
    const texts = lines.map((line, index) => (
        // Two files can have one name, so the place is part of the key
        <Text key={`${index}-${line}`} className="text-destructive text-sm">
            {line}
        </Text>
    ))
    return (
        <View className="gap-1 py-1" role="alert">
            {texts}
            <View className="flex-row gap-2">
                <RetryButton
                    isVisible={upload.picked.length > 0}
                    onPress={onRetry}
                    testID={`${testID}-retry`}
                />

                <Button
                    variant="ghost"
                    size="sm"
                    onPress={onDiscard}
                    testID={`${testID}-discard`}
                    className={target}
                >
                    <ButtonText>Discard</ButtonText>
                </Button>
            </View>
        </View>
    )
}

function RetryButton({
    isVisible,
    onPress,
    testID,
}: {
    isVisible: boolean
    onPress: () => void
    testID: string
}) {
    const target = useFingerTarget()
    if (!isVisible) return null
    return (
        <Button variant="outline" size="sm" onPress={onPress} testID={testID} className={target}>
            <ButtonText>Try again</ButtonText>
        </Button>
    )
}

function NoFiles({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-muted-foreground py-1">No files</Text>
}

function RecordFiles({ files, ...props }: FileFieldProps & { files: Files }) {
    const f = useRecordFileField(props, files)
    const { button, focus } = usePickButton()
    // Local: which file the viewer shows
    const [openId, setOpenId] = useState<string | null>(null)
    const open = f.stored.find(file => file.id === openId)
    const { disabled, testID, multiple } = props
    const isBusy = f.upload !== undefined && f.upload.phase !== 'failed'
    const remove = (id: string) => {
        f.remove(id)
        focus()
    }
    const rows = f.stored.map(file => (
        <FileRow
            key={file.id}
            name={file.name}
            testID={testID}
            thumbnail={<Thumbnail source={sourceOf(files, file)} size={32} />}
            onOpen={() => setOpenId(file.id)}
            onRemove={disabled ? undefined : () => remove(file.id)}
        />
    ))
    return (
        <View testID={testID}>
            {rows}
            <NoFiles isVisible={disabled && f.stored.length === 0} />
            <UploadStatus
                isVisible={isBusy}
                part={f.upload?.part ?? 0}
                label={props.label}
                onCancel={f.upload?.phase === 'uploading' ? f.upload.cancel : undefined}
                testID={`${testID}-cancel`}
            />
            <FailedUpload
                upload={f.upload}
                onRetry={f.retry}
                onDiscard={f.discard}
                testID={testID}
            />
            <PickButton
                buttonRef={button}
                isVisible={!disabled}
                isDisabled={isBusy}
                multiple={multiple}
                onPress={f.pick}
                testID={`${testID}-pick`}
                accessibilityLabel={props.accessibilityLabel}
            />
            <PreviewModal
                isVisible={open !== undefined}
                source={open ? sourceOf(files, open) : null}
                onClose={() => setOpenId(null)}
            />
        </View>
    )
}

export function NoFileStorage({ host }: { host: FormHost }) {
    return <Text className="text-muted-foreground py-2">{host.label} has no file storage.</Text>
}

export function FileField(props: FileFieldProps) {
    const { files } = props.host
    if (!files) return <NoFileStorage host={props.host} />
    return <RecordFiles {...props} files={files} />
}

/** The input of the kind `file` for a stored record. */
export function FileKind(p: FieldKindProps) {
    const value = useWatch({ control: p.control, name: p.field.key })
    const { custom, builtin } = p.resolved
    const file = custom?.kind === 'file' ? custom : undefined
    if (p.recordId === undefined) return null
    return (
        <FileField
            // The viewer and the focus of one record must not stay for the next one
            key={p.recordId}
            host={p.host}
            fieldKey={p.field.key}
            label={p.label}
            isColumn={builtin !== undefined}
            recordId={p.recordId}
            value={value}
            multiple={file?.multiple ?? builtin?.multiple ?? false}
            accept={file?.accept ?? []}
            disabled={p.disabled}
            testID={p.testID}
            accessibilityLabel={p.label}
        />
    )
}
