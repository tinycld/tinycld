import { usePickFiles } from '@tinycld/core/client/file-viewer/use-pick-files'
import {
    type FileUpload,
    useFileUploads,
} from '@tinycld/core/client/internal/lib/forms/file-uploads-store'
import { usePendingFiles } from '@tinycld/core/client/internal/lib/web-forms/pending-files-store'
import { View } from 'react-native'
import {
    FileRow,
    mimeTypesOf,
    PickButton,
    showPickerFailure,
    UploadStatus,
    usePickButton,
} from './file-parts'

export interface PendingFileFieldProps {
    value: string | string[] | null
    onChange: (value: string | string[] | null) => void
    multiple: boolean
    accept: string[]
    disabled?: boolean
    testID: string
    accessibilityLabel?: string
}

function idsOf(value: PendingFileFieldProps['value']): string[] {
    if (!value) return []
    return Array.isArray(value) ? value : [value]
}

function usePendingFileField(p: PendingFileFieldProps) {
    const { pickFiles } = usePickFiles()
    const files = usePendingFiles(s => s.files)
    const add = usePendingFiles(s => s.add)
    const remove = usePendingFiles(s => s.remove)
    const uploads = useFileUploads(s => s.uploads)
    // A save takes a file out of the page when another person removed it from the record, and the value still has its id
    const ids = idsOf(p.value).filter(id => files[id] !== undefined)
    const emit = (next: string[]) => {
        if (p.multiple) p.onChange(next.length ? next : null)
        else p.onChange(next[0] ?? null)
    }
    const take = async () => {
        const picked = await pickFiles({
            multiple: p.multiple,
            mimeTypes: mimeTypesOf(p.accept),
        })
        if (picked.length === 0) return
        const added = add(picked)
        if (!p.multiple) for (const old of ids) remove(old)
        emit(p.multiple ? [...ids, ...added] : added.slice(-1))
    }
    return {
        rows: ids.map(id => ({ id, name: files[id]?.name ?? '' })),
        /** The files that a save of a new record sends now. */
        sending: ids.flatMap((id): FileUpload[] => (uploads[id] ? [uploads[id]] : [])),
        pick: () => {
            take().catch(showPickerFailure)
        },
        drop: (id: string) => {
            remove(id)
            emit(ids.filter(i => i !== id))
        },
    }
}

/**
 * The files of a field of a record that is not stored yet: of a public page, or of a create form. They wait in the page
 * until the form is sent.
 */
export function PendingFileField(p: PendingFileFieldProps) {
    const f = usePendingFileField(p)
    const { button, focus } = usePickButton()
    const isSending = f.sending.length > 0
    const drop = (id: string) => {
        f.drop(id)
        focus()
    }
    const rows = f.rows.map(r => (
        <FileRow
            key={r.id}
            name={r.name}
            testID={p.testID}
            onRemove={p.disabled || isSending ? undefined : () => drop(r.id)}
        />
    ))
    const part = f.sending.reduce((sum, upload) => sum + upload.part, 0) / (f.sending.length || 1)
    const uploading = f.sending.find(upload => upload.phase === 'uploading')
    return (
        <View>
            {rows}
            <UploadStatus
                isVisible={isSending}
                part={part}
                label={p.accessibilityLabel ?? 'the files'}
                onCancel={uploading?.cancel}
                testID={`${p.testID}-cancel`}
            />
            <PickButton
                buttonRef={button}
                isDisabled={p.disabled || isSending}
                multiple={p.multiple}
                onPress={f.pick}
                testID={`${p.testID}-pick`}
                accessibilityLabel={p.accessibilityLabel}
            />
        </View>
    )
}
