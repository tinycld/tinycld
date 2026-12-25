import { usePackage } from '@ferrobase/client/react'
import type { FormHost } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { atomic, useMutation } from '@tinycld/core/client/lib/mutations'
import { saveNewRecord, useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { ScopeProvider, useShortcutScope } from '@tinycld/core/client/lib/shortcuts/scopes'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { FormRenderer, useFormCreate, useHostUi } from '@tinycld/core/client/ui/forms'
import type { SplitValues } from '@tinycld/core/shared/lib/forms/values'
import { useFormState } from 'react-hook-form'
import { View } from 'react-native'
import schema from '../schema'
import { OrderList, type OrderListProps } from './order-list'
import { lineMapper } from './order-rows'
import { useFormContext } from './use-form-context'

function useOrderCreate(host: FormHost, onCreated: () => void) {
    const orders = usePackage('formsstub').collection(schema.orders)
    const orderLines = usePackage('formsstub').collection(schema.order_lines)
    const context = useFormContext()
    const ui = useHostUi(host)
    const create = useFormCreate(host, undefined, context)
    const record = useNewRecordId()

    const save = useMutation({
        mutationFn: ({ columns, fields, tables }: SplitValues) => {
            const order = { name: String(columns.name ?? ''), form: create.formId, fields }
            // The lines are values too: after a lost answer, core writes what the user changed in them
            const lines = (tables.lines ?? []).map((row, position) => ({
                id: row.id,
                ...lineMapper.toRecord(row, position),
            }))
            return saveNewRecord(orders, record, {
                values: { ...order, lines },
                rows: {
                    lines: { collection: orderLines, parent: 'parent', position: 'position' },
                },
                // The order and its lines are stored together, or not at all
                insert: id =>
                    atomic(() => {
                        orders.insert({ id, ...order })
                        for (const line of lines) orderLines.insert({ ...line, parent: id })
                    }),
                // `changed` has no lines
                change: (id, changed) =>
                    orders.update(id, draft => {
                        Object.assign(draft, changed)
                    }),
            })
        },
        onSuccess: onCreated,
        onError: create.onError,
    })
    const onCreate = async () => {
        const split = await create.submit()
        if (split) save.mutate(split)
    }
    return { create, ui, context, onCreate, isSaving: save.isPending }
}

interface OrderCreateProps {
    host: FormHost
    list: OrderListProps
    onCreated: () => void
}

export function OrderCreate({ host, list, onCreated }: OrderCreateProps) {
    const { create, ui, context, onCreate, isSaving } = useOrderCreate(host, onCreated)
    const scopeOwner = useShortcutScope('compose')
    const { isDirty } = useFormState({ control: create.form.control })
    if (!create.definition) return null
    return (
        <View className="gap-3">
            <OrderList {...list} isDirty={isDirty} />
            <ScopeProvider owner={scopeOwner}>
                <FormRenderer
                    host={host}
                    ui={ui}
                    definition={create.definition}
                    layout="sections"
                    form={create.form}
                    schemaRef={create.schemaRef}
                    context={context}
                />
                <ServerActionButton
                    onPress={onCreate}
                    isDisabled={isSaving}
                    testID="formsstub-order-create"
                    className="self-start"
                >
                    <ButtonText>Create</ButtonText>
                </ServerActionButton>
            </ScopeProvider>
        </View>
    )
}
