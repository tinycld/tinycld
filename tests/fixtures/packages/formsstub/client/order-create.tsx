import { usePackage } from '@ferrobase/client/react'
import type { FormHost } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { useFormsOfHost } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { ScopeProvider, useShortcutScope } from '@tinycld/core/client/lib/shortcuts/scopes'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import {
    FormRenderer,
    useFormCreate,
    useHostUi,
    useSaveRecordWithFiles,
} from '@tinycld/core/client/ui/forms'
import type { SplitValues } from '@tinycld/core/shared/lib/forms/values'
import { useFormState } from 'react-hook-form'
import { View } from 'react-native'
import schema from '../schema'
import { FormChoice } from './form-choice'
import { OrderList, type OrderListProps } from './order-list'
import { lineMapper } from './order-rows'
import { useFormContext } from './use-form-context'

function useOrderCreate(host: FormHost, onCreated: () => void) {
    const orders = usePackage('formsstub').collection(schema.orders)
    const orderLines = usePackage('formsstub').collection(schema.order_lines)
    const context = useFormContext()
    const ui = useHostUi(host)
    const create = useFormCreate(host, undefined, context)
    const { forms } = useFormsOfHost(host.key)
    const record = useNewRecordId()
    const saveRecord = useSaveRecordWithFiles(host)

    const save = useMutation({
        mutationFn: async (split: SplitValues) => {
            const { definition, formId } = create
            if (!definition) return
            // The lines are values too: after a lost answer, core writes what the user changed in them
            const lines = (split.tables.lines ?? []).map((row, position) => ({
                id: row.id,
                ...lineMapper.toRecord(row, position),
            }))
            await saveRecord(orders, record, {
                definition,
                split,
                values: ({ columns, fields }) => ({
                    name: String(columns.name ?? ''),
                    form: formId,
                    fields,
                    lines,
                }),
                rows: {
                    lines: { collection: orderLines, parent: 'parent', position: 'position' },
                },
                // With no `atomic`: core puts these writes and the rows of the files in one
                insert: (id, { lines: rows, ...order }) => {
                    orders.insert({ id, ...order })
                    for (const line of rows) orderLines.insert({ ...line, parent: id })
                },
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
    return { create, forms, ui, context, onCreate, isSaving: save.isPending }
}

interface OrderCreateProps {
    host: FormHost
    list: OrderListProps
    onCreated: () => void
}

export function OrderCreate({ host, list, onCreated }: OrderCreateProps) {
    const { create, forms, ui, context, onCreate, isSaving } = useOrderCreate(host, onCreated)
    const scopeOwner = useShortcutScope('compose')
    const { isDirty } = useFormState({ control: create.form.control })
    if (!create.definition) return null
    return (
        <View className="gap-3">
            <OrderList {...list} isDirty={isDirty} />
            <ScopeProvider owner={scopeOwner}>
                <FormChoice forms={forms} chosen={create.formId} onChoose={create.switchForm} />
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
