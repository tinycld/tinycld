import { usePickFiles } from '@tinycld/core/client/file-viewer/use-pick-files'
import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { usePendingFiles } from '@tinycld/core/client/internal/lib/web-forms/pending-files-store'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Pressable, Text, View } from 'react-native'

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

// The picker filters by MIME type; extension entries are checked by the server.
function mimeTypesOf(accept: string[]): string[] | undefined {
    const types = accept.filter(a => a.includes('/'))
    return types.length ? types : undefined
}

function showPickerFailure(error: unknown) {
    log.error('core.web_forms.pick', error)
    useToastStore.getState().addToast({
        title: 'The file could not be added',
        body: errorToString(error),
        variant: 'error',
        duration: 5000,
    })
}

function usePendingFileField(p: PendingFileFieldProps) {
    const { pickFiles } = usePickFiles()
    const files = usePendingFiles(s => s.files)
    const add = usePendingFiles(s => s.add)
    const remove = usePendingFiles(s => s.remove)
    const ids = idsOf(p.value)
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
        pick: () => {
            take().catch(showPickerFailure)
        },
        drop: (id: string) => {
            remove(id)
            emit(ids.filter(i => i !== id))
        },
    }
}

function FileRow({
    name,
    onRemove,
    testID,
}: {
    name: string
    onRemove: () => void
    testID: string
}) {
    const target = useFingerTarget()
    return (
        <View className="flex-row items-center gap-2 py-1">
            <Text className="text-foreground flex-1" numberOfLines={1}>
                {name}
            </Text>
            <Pressable
                onPress={onRemove}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${name}`}
                testID={testID}
                className={target}
            >
                <Text className="text-muted-foreground">Remove</Text>
            </Pressable>
        </View>
    )
}

/** The files of a field of a public page, which wait there until the visitor sends the form. */
export function PendingFileField(p: PendingFileFieldProps) {
    const f = usePendingFileField(p)
    const target = useFingerTarget()
    const rows = f.rows.map(r => (
        <FileRow
            key={r.id}
            name={r.name}
            onRemove={() => f.drop(r.id)}
            testID={`${p.testID}-remove`}
        />
    ))
    return (
        <View>
            {rows}
            <Button
                variant="outline"
                size="sm"
                className={`self-start ${target}`}
                onPress={f.pick}
                isDisabled={p.disabled}
                testID={`${p.testID}-pick`}
                accessibilityLabel={p.accessibilityLabel}
            >
                <ButtonText>{p.multiple ? 'Add files' : 'Choose file'}</ButtonText>
            </Button>
        </View>
    )
}
