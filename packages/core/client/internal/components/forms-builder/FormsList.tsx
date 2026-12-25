import { SortableDragHandle, SortableList } from '@tinycld/core/client/components/SortableList'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useFormAdmin } from '@tinycld/core/client/internal/lib/forms/use-form-admin'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { useFormHost, useFormHosts } from '@tinycld/core/client/lib/forms/use-form-hosts'
import type { FormRow } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import { type NewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { useShortcutScope } from '@tinycld/core/client/lib/shortcuts/scopes'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { PromptDialog } from '@tinycld/core/client/ui/PromptDialog'
import { ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import { Pressable, Text, View } from 'react-native'
import { FormActionsMenu } from './FormActionsMenu'
import { NewFormDialog } from './NewFormDialog'

export interface FormsListProps {
    hostKey: string
    onOpen: (formId: string) => void
}

type DialogKind = 'new' | 'rename' | 'delete'
type ActionKind = 'rename' | 'default' | 'archive' | 'delete'

function Badge({ label, isVisible }: { label: string; isVisible: boolean }) {
    if (!isVisible) return null
    return <Text className="text-xs text-muted-foreground ml-2">{label}</Text>
}

interface RowProps {
    form: FormRow
    deleteBlockedBy: string | null
    isDuplicating: boolean
    onOpen: () => void
    onDuplicate: (copy: NewRecord) => void
    onAction: (kind: ActionKind) => void
}

function Row(props: RowProps) {
    const { form, deleteBlockedBy, isDuplicating, onOpen, onDuplicate, onAction } = props
    // One for each row: after a lost answer, only a press for the same form is a second try of that copy
    const copy = useNewRecordId()
    // A finger needs a target of 44pt
    const open = useCoarsePointer() ? 'min-h-11' : ''
    return (
        <View
            className="flex-row items-center py-2 border-b border-border"
            testID={`forms-row-${form.id}`}
        >
            <SortableDragHandle testID={`forms-drag-${form.id}`} />
            <Pressable
                onPress={onOpen}
                className={`flex-1 flex-row items-center px-2 ${open}`}
                accessibilityRole="button"
                testID={`forms-open-${form.id}`}
            >
                <Text className="text-foreground">{form.name}</Text>
                <Badge label="Default" isVisible={form.is_default} />
                <Badge label="Archived" isVisible={form.archived} />
            </Pressable>
            <FormActionsMenu
                form={form}
                deleteBlockedBy={deleteBlockedBy}
                isDuplicating={isDuplicating}
                onRename={() => onAction('rename')}
                onDuplicate={() => onDuplicate(copy)}
                onSetDefault={() => onAction('default')}
                onArchive={() => onAction('archive')}
                onDelete={() => onAction('delete')}
            />
        </View>
    )
}

function useFormsListActions(hostKey: string, onOpen: (id: string) => void) {
    const admin = useFormAdmin(hostKey)
    const { dialog, open, close } = useDialogs<DialogKind, FormRow>('new')
    const run = async (fn: () => Promise<unknown>) => {
        try {
            await fn()
            close()
        } catch {
            // useMutation's default onError already toasts and reports; the
            // dialog stays open so the user can retry.
        }
    }
    const act = (form: FormRow, kind: ActionKind) => {
        if (kind === 'rename' || kind === 'delete') open(kind, form)
        else if (kind === 'default') run(() => admin.setDefault.mutateAsync(form.id))
        else run(() => admin.archive.mutateAsync({ id: form.id, archived: !form.archived }))
    }
    const { create, duplicate } = admin
    return {
        admin,
        dialog,
        open,
        close,
        run,
        act,
        create: (name: string, record: NewRecord) =>
            run(async () => onOpen(await create.mutateAsync({ name, record }))),
        duplicate: ({ id: sourceId }: FormRow, record: NewRecord) =>
            run(async () => onOpen(await duplicate.mutateAsync({ sourceId, record }))),
        isDuplicating: ({ id }: FormRow) =>
            duplicate.isPending && duplicate.variables.sourceId === id,
    }
}

/** The host's name over its forms, where the admin picked it from several. */
function HostHeading({ hostKey }: { hostKey: string }) {
    const hosts = useFormHosts()
    const host = useFormHost(hostKey)
    if (hosts.length <= 1 || !host) return null
    return (
        <Text className="text-foreground text-lg font-semibold mb-2" testID="forms-host-heading">
            {host.label}
        </Text>
    )
}

const DELETE_MESSAGE =
    'Records using this form must change type first; the server refuses to delete a form in use.'

export function FormsList({ hostKey, onOpen }: FormsListProps) {
    const actions = useFormsListActions(hostKey, onOpen)
    const { admin, dialog, close, run } = actions
    const scopeOwner = useShortcutScope('list')
    const deleteBlockedBy = (form: FormRow) => {
        if (form.is_default) return 'default form'
        if (admin.forms.length <= 1) return 'only form'
        return null
    }
    const isOpen = (kind: DialogKind) => dialog.isOpen && dialog.kind === kind
    const { row } = dialog
    return (
        <View>
            <HostHeading hostKey={hostKey} />
            <SortableList
                data={admin.forms}
                keyExtractor={f => f.id}
                labelOf={f => f.name}
                onReorder={rows => run(() => admin.reorder.mutateAsync(rows.map(r => r.id)))}
                renderItem={({ item }) => (
                    <Row
                        form={item}
                        deleteBlockedBy={deleteBlockedBy(item)}
                        isDuplicating={actions.isDuplicating(item)}
                        onOpen={() => onOpen(item.id)}
                        onDuplicate={copy => actions.duplicate(item, copy)}
                        onAction={kind => actions.act(item, kind)}
                    />
                )}
            />
            <ShortcutButton
                label="New form"
                shortcut={{ keys: 'n', scope: 'list' }}
                scopeOwner={scopeOwner}
                serverAction
                variant="outline"
                onPress={() => actions.open('new')}
                testID="forms-new"
                className="mt-3 self-start"
            />
            <NewFormDialog
                key={dialog.id}
                isOpen={isOpen('new')}
                onClose={close}
                isSubmitting={admin.create.isPending}
                onCreate={actions.create}
            />
            <PromptDialog
                isOpen={isOpen('rename')}
                onClose={close}
                title="Rename form"
                defaultValue={row?.name ?? ''}
                required
                maxLength={120}
                isSubmitting={admin.rename.isPending}
                onSubmit={name => row && run(() => admin.rename.mutateAsync({ id: row.id, name }))}
            />
            <ConfirmDialog
                isOpen={isOpen('delete')}
                onClose={close}
                title="Delete form"
                message={DELETE_MESSAGE}
                confirmLabel="Delete"
                isDestructive
                isSubmitting={admin.remove.isPending}
                onConfirm={() => row && run(() => admin.remove.mutateAsync(row.id))}
            />
        </View>
    )
}
