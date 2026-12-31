import { usePackage } from '@ferrobase/client/react'
import { useLiveQuery } from '@tanstack/react-db'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { type FormHost, useFormHosts } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { useFormsOfHost } from '@tinycld/core/client/lib/forms/use-forms-of-host'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import {
    FormRenderer,
    useFormCreate,
    useHostUi,
    useSaveRecordWithFiles,
} from '@tinycld/core/client/ui/forms'
import type { SplitValues } from '@tinycld/core/shared/lib/forms/values'
import { type ComponentProps, useState } from 'react'
import { View } from 'react-native'
import schema from '../schema'
import { WIDGET_HOST_KEY } from '../shared/hosts'
import { FormChoice } from './form-choice'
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
                    lead: textOf(columns.lead) || null,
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
            <NewWidget host={host} draft={draft} onCreated={() => setDraft(0)} />
            <OpenWidget host={host} widget={open} />
        </View>
    )
}

type Host = ComponentProps<typeof WidgetCreate>['host']

function NewWidget({
    host,
    draft,
    onCreated,
}: {
    host: Host | undefined
    draft: number
    onCreated: () => void
}) {
    if (!host || draft === 0) return null
    return <WidgetCreate key={draft} host={host} onCreated={onCreated} />
}

type OpenWidgetProps = {
    host: Host | undefined
    widget: ComponentProps<typeof WidgetEdit>['widget'] | undefined
}

function OpenWidget({ host, widget }: OpenWidgetProps) {
    if (!host || !widget) return null
    return <WidgetEdit key={widget.id} host={host} widget={widget} />
}
