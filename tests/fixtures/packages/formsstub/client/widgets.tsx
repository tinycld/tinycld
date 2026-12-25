import { usePackage } from '@ferrobase/client/react'
import { useLiveQuery } from '@tanstack/react-db'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { type FormHost, useFormHosts } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { useFormsOfHost } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { ChoiceGroup } from '@tinycld/core/client/ui/choice'
import {
    FormRenderer,
    useFormCreate,
    useHostUi,
    useSaveRecordWithFiles,
} from '@tinycld/core/client/ui/forms'
import type { SplitValues } from '@tinycld/core/shared/lib/forms/values'
import { useState } from 'react'
import { Text, View } from 'react-native'
import schema from '../schema'
import { WIDGET_HOST_KEY } from '../shared/hosts'
import { LoadFailed } from './load-failed'
import { RecordList } from './record-list'
import { useFormContext } from './use-form-context'
import { WidgetEdit } from './widget-edit'

const textOf = (value: unknown) => (typeof value === 'string' ? value : null)

function useWidgetCreate(host: FormHost, onCreated: () => void) {
    const widgets = usePackage('formsstub').collection(schema.widgets)
    const context = useFormContext()
    const ui = useHostUi(host)
    const { forms } = useFormsOfHost(host.key)
    const create = useFormCreate(host, undefined, context)
    const record = useNewRecordId()
    const saveRecord = useSaveRecordWithFiles(host)

    const save = useMutation({
        mutationFn: async (split: SplitValues) => {
            const { definition, formId } = create
            if (!definition) return
            await saveRecord(widgets, record, {
                definition,
                split,
                values: ({ columns, fields }) => ({
                    name: String(columns.name ?? ''),
                    notes: textOf(columns.notes),
                    due: textOf(columns.due),
                    form: formId,
                    fields,
                }),
                insert: (id, values) => {
                    widgets.insert({ id, ...values })
                },
                change: (id, changed) =>
                    widgets.update(id, draft => {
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

interface FormChoiceProps {
    forms: { id: string; name: string }[]
    chosen: string
    onChoose: (id: string) => void
}

/** Which form of the host the new record gets. */
function FormChoice({ forms, chosen, onChoose }: FormChoiceProps) {
    const options = forms.map(form => ({
        value: form.id,
        label: form.name,
        testID: `formsstub-form-${form.id}`,
        className:
            form.id === chosen
                ? 'border border-primary rounded-md px-3 py-2'
                : 'border border-border rounded-md px-3 py-2',
        content: <Text className="text-foreground text-sm">{form.name}</Text>,
    }))
    return (
        <ChoiceGroup
            label="Form"
            options={options}
            value={chosen}
            onChoose={onChoose}
            arrowKeys="choose"
            className="flex-row flex-wrap gap-1"
        />
    )
}

function WidgetCreate({ host, onCreated }: { host: FormHost; onCreated: () => void }) {
    const { create, forms, ui, context, onCreate, isSaving } = useWidgetCreate(host, onCreated)
    if (!create.definition) return null
    return (
        <View className="gap-3">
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
                testID="formsstub-widget-create"
                className="self-start"
            >
                <ButtonText>Create</ButtonText>
            </ServerActionButton>
        </View>
    )
}

function useWidgetList() {
    const widgets = usePackage('formsstub').collection(schema.widgets)
    const {
        data,
        isLoading,
        isLoadingError: isError,
    } = useLiveQuery({
        queryKey: ['formsstub-widgets'],
        query: q => q.from({ widget: widgets }).orderBy(({ widget }) => widget.name, 'asc'),
    })
    return { records: data ?? [], isLoading, isError }
}

export function Widgets() {
    const { hosts, isReady, isFailed, retry } = useFormHosts()
    const host = hosts.find(found => found.key === WIDGET_HOST_KEY)
    const { records, isLoading, isError } = useWidgetList()
    // 0 while no draft is open. Each draft has its own record id and its own form
    const [draft, setDraft] = useState(0)
    const [count, setCount] = useState(0)
    const [openId, setOpenId] = useState<string | null>(null)
    const onNew = () => {
        setCount(value => value + 1)
        setDraft(count + 1)
        setOpenId(null)
    }
    const onOpen = (id: string) => {
        setOpenId(id)
        setDraft(0)
    }
    const open = records.find(record => record.id === openId)
    if (isLoading || !isReady) return <LoadingState size="small" />
    if (isError) return <LoadFailed what="widgets" />
    if (isFailed && !host) return <LoadFailed what="widget form" onRetry={retry} />
    return (
        <View className="gap-3">
            <RecordList
                id="formsstub-widget"
                newLabel="New widget"
                records={records}
                onNew={onNew}
                onOpen={onOpen}
            />
            {host && draft > 0 ? (
                <WidgetCreate key={draft} host={host} onCreated={() => setDraft(0)} />
            ) : null}
            {host && open ? <WidgetEdit key={open.id} host={host} widget={open} /> : null}
        </View>
    )
}
