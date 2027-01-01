import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { usePendingFiles } from '@tinycld/core/client/internal/lib/web-forms/pending-files-store'
import type { FormHost } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { useForm } from '@tinycld/core/client/ui/form'
import { FormRenderer, useHostUi, useSchemaRefResolver } from '@tinycld/core/client/ui/forms'
import { EMPTY_DEFINITION, EMPTY_STATE } from '@tinycld/core/client/ui/forms/empty-schema'
import { WEB_FORM_HOST_KEY } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import {
    firstPublicValues,
    type RuledForm,
} from '@tinycld/core/shared/internal/lib/forms/rule-hidden'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { applyDefaults, type EvalContext, evaluate } from '@tinycld/core/shared/lib/forms/logic'
import { buildSchema } from '@tinycld/core/shared/lib/forms/values'
import { useEffect, useState } from 'react'
import { Text } from 'react-native'
import { PreviewFrame, type PreviewViewport, PreviewViewportToggle } from './PreviewViewport'
import { fromDraft, type useEditorForm } from './use-editor-form'

export interface PreviewDialogProps {
    editor: ReturnType<typeof useEditorForm>
    context: EvalContext
    isOpen: boolean
    onClose: () => void
}

type PreviewBodyProps = Omit<PreviewDialogProps, 'isOpen'> & {
    host: FormHost
    viewport: PreviewViewport
}

/** What a new record of the host starts with, or a visitor of its public page. */
function firstValues(form: RuledForm, isPublic: boolean) {
    return isPublic ? firstPublicValues(form) : applyDefaults(form.def, form.ctx)
}

function PreviewBody({ editor, host, context, onClose, viewport }: PreviewBodyProps) {
    const ui = useHostUi(host)
    const parsed = definitionSchema.safeParse(fromDraft(editor.form.getValues(), host))
    const definition = parsed.success ? parsed.data : null
    // A visitor fills a web form, and a user of the app fills each other form
    const isPublic = host.key === WEB_FORM_HOST_KEY
    const defaults = definition
        ? firstValues({ def: definition, host, ctx: context }, isPublic)
        : {}
    // The files that a person picks here stay in the page, and nothing sends them
    useEffect(() => () => usePendingFiles.getState().clear(), [])
    const initialSchema = definition
        ? buildSchema(definition, host, evaluate(definition, defaults, context))
        : buildSchema(EMPTY_DEFINITION, host, EMPTY_STATE)
    const { schemaRef, resolver } = useSchemaRefResolver(initialSchema)
    const form = useForm({ resolver, defaultValues: defaults })

    if (!definition) {
        const issue = parsed.success ? undefined : parsed.error.issues[0]
        return (
            <Text className="text-destructive">
                {issue?.path.join('.')} {issue?.message}
            </Text>
        )
    }
    return (
        <PreviewFrame viewport={viewport}>
            <FormRenderer
                host={host}
                ui={ui}
                definition={definition}
                layout="wizard"
                form={form}
                context={context}
                schemaRef={schemaRef}
                pendingFiles={isPublic}
                submitLabel="Done"
                onSubmit={onClose}
            />
        </PreviewFrame>
    )
}

export function PreviewDialog({ editor, context, isOpen, onClose }: PreviewDialogProps) {
    const { host } = editor
    const [viewport, setViewport] = useState<PreviewViewport>('desktop')
    const isMobile = useBreakpoint() === 'mobile'
    // The toggle hides on mobile; a Phone choice made before the window
    // narrowed must not keep a frame that can be wider than the sheet.
    const shownViewport = isMobile ? 'desktop' : viewport
    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title="Preview"
            size="full"
            testID="form-preview-dialog"
        >
            <Dialog.Body>
                <PreviewViewportToggle
                    value={viewport}
                    onChange={setViewport}
                    isVisible={!isMobile}
                />
                <OpenPreview
                    isVisible={isOpen}
                    editor={editor}
                    host={host}
                    context={context}
                    onClose={onClose}
                    viewport={shownViewport}
                />
            </Dialog.Body>
        </Dialog>
    )
}

type OpenPreviewProps = Omit<PreviewBodyProps, 'host'> & {
    isVisible: boolean
    host: PreviewDialogProps['editor']['host']
}

/** The preview reads the draft only while the dialog is open. */
function OpenPreview({ isVisible, host, ...props }: OpenPreviewProps) {
    if (!isVisible || !host) return null
    return <PreviewBody host={host} {...props} />
}
