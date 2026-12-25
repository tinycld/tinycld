import { usePackage } from '@ferrobase/client/react'
import type { FormHost } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { Button, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import {
    FormRenderer,
    type PatchResult,
    useFormEdit,
    useHostUi,
} from '@tinycld/core/client/ui/forms'
import { useState } from 'react'
import { View } from 'react-native'
import schema from '../schema'
import { useFormContext } from './use-form-context'

/** Each field of the form is in a column or in the JSON column of the widget. */
type WidgetPatch = PatchResult & { id: string }

interface Widget extends Record<string, unknown> {
    id: string
}

function useWidgetEdit(host: FormHost, widget: Widget) {
    const widgets = usePackage('formsstub').collection(schema.widgets)
    const context = useFormContext()
    const ui = useHostUi(host)
    const edit = useFormEdit(host, widget, context)
    const save = useMutation({
        mutationFn: ({ id, columns, fields }: WidgetPatch) => {
            const custom = Object.keys(fields).length > 0 ? { fields } : {}
            return widgets.update(id, draft => {
                Object.assign(draft, columns, custom)
            })
        },
        onSuccess: (_saved, result) => edit.markSaved(result.written),
        onError: edit.onError,
    })
    const onSave = async () => {
        const result = await edit.patch()
        if (result) save.mutate({ ...result, id: widget.id })
    }
    return { edit, ui, context, onSave, isSaving: save.isPending || edit.isReading }
}

export function WidgetEdit({ host, widget }: { host: FormHost; widget: Widget }) {
    const { edit, ui, context, onSave, isSaving } = useWidgetEdit(host, widget)
    // For the specs: a record that the user can only read
    const [isViewOnly, setViewOnly] = useState(false)
    if (!edit.definition) return null
    return (
        <View className="gap-3">
            <Button
                variant="outline"
                onPress={() => setViewOnly(value => !value)}
                testID="formsstub-widget-view"
                className="self-start"
            >
                <ButtonText>{isViewOnly ? 'Edit' : 'View only'}</ButtonText>
            </Button>
            <FormRenderer
                host={host}
                ui={ui}
                definition={edit.definition}
                layout="sections"
                summary="root"
                form={edit.form}
                schemaRef={edit.schemaRef}
                context={context}
                recordId={widget.id}
                readOnly={isViewOnly}
            />
            <ServerActionButton
                onPress={onSave}
                isDisabled={isSaving || isViewOnly}
                testID="formsstub-widget-save"
                className="self-start"
            >
                <ButtonText>Save</ButtonText>
            </ServerActionButton>
        </View>
    )
}
