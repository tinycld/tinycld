import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import type { FormHost } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { ScopeProvider, useShortcutScope } from '@tinycld/core/client/lib/shortcuts/scopes'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import {
    FormRenderer,
    type PatchResult,
    useFormEdit,
    useHostUi,
} from '@tinycld/core/client/ui/forms'
import {
    type StoredRows,
    storedRowsOf,
    updatedFieldsOf,
} from '@tinycld/core/shared/lib/forms/table-rows'
import { useFormState } from 'react-hook-form'
import { Text, View } from 'react-native'
import schema from '../schema'
import { OrderList, type OrderListProps } from './order-list'
import { lineMapper, type Order } from './order-rows'
import { useFormContext } from './use-form-context'

/** The id is that of the record of the patch: the form can have another record when the write starts. */
type OrderPatch = PatchResult & { id: string }

function useStoredLines(orderId: string): Record<string, StoredRows> {
    const orderLines = usePackage('formsstub').collection(schema.order_lines)
    const { data, isReady } = useLiveQuery({
        queryKey: ['formsstub-lines', orderId],
        query: q => q.from({ line: orderLines }).where(({ line }) => eq(line.parent, orderId)),
    })
    // A table is left out until its rows have loaded
    return isReady && data ? { lines: storedRowsOf(data, lineMapper) } : {}
}

function useOrderEdit(host: FormHost, order: Order) {
    const orders = usePackage('formsstub').collection(schema.orders)
    const orderLines = usePackage('formsstub').collection(schema.order_lines)
    const context = useFormContext()
    const ui = useHostUi(host)
    const tables = useStoredLines(order.id)
    const edit = useFormEdit(host, order, context, {}, tables)

    const save = useMutation({
        mutationFn: ({ id, columns, fields, tableWrites }: OrderPatch) =>
            atomic(() => {
                const custom = Object.keys(fields).length > 0 ? { fields } : {}
                const changes = { ...columns, ...custom }
                if (Object.keys(changes).length > 0)
                    orders.update(id, draft => {
                        Object.assign(draft, changes)
                    })
                const plan = tableWrites.lines
                if (!plan) return
                for (const { row, position } of plan.insert)
                    orderLines.insert({
                        id: row.id,
                        parent: id,
                        ...lineMapper.toRecord(row, position),
                    })
                for (const update of plan.update)
                    orderLines.update(update.id, draft => {
                        Object.assign(draft, updatedFieldsOf(lineMapper, update))
                    })
                for (const lineId of plan.remove) orderLines.delete(lineId)
            }),
        onSuccess: (_saved, result) => edit.markSaved(result.written),
        onError: edit.onError,
    })
    const onSave = async () => {
        const result = await edit.patch()
        if (result) save.mutate({ ...result, id: order.id })
    }
    const isSaved = save.isSuccess && save.variables.id === order.id
    return { edit, ui, context, onSave, isSaving: save.isPending || edit.isReading, isSaved }
}

function SavedNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text testID="formsstub-order-saved" className="text-muted-foreground text-sm">
            Saved
        </Text>
    )
}

interface OrderEditProps {
    host: FormHost
    order: Order
    list: OrderListProps
}

export function OrderEdit({ host, order, list }: OrderEditProps) {
    const { edit, ui, context, onSave, isSaving, isSaved } = useOrderEdit(host, order)
    const scopeOwner = useShortcutScope('compose')
    const { isDirty } = useFormState({ control: edit.form.control })
    if (!edit.definition) return null
    return (
        <View className="gap-3">
            <OrderList {...list} isDirty={isDirty} />
            <ScopeProvider owner={scopeOwner}>
                <FormRenderer
                    host={host}
                    ui={ui}
                    definition={edit.definition}
                    layout="sections"
                    summary="root"
                    form={edit.form}
                    schemaRef={edit.schemaRef}
                    context={context}
                    recordId={order.id}
                />
                <ServerActionButton
                    onPress={onSave}
                    isDisabled={isSaving}
                    testID="formsstub-order-save"
                    className="self-start"
                >
                    <ButtonText>Save</ButtonText>
                </ServerActionButton>
                <SavedNote isVisible={isSaved && !isDirty} />
            </ScopeProvider>
        </View>
    )
}
