import { useAuth } from '@tinycld/core/client/lib/auth'
import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { DIALOG_SUBMIT_SHORTCUT, Dialog } from '@tinycld/core/client/ui/dialog'
import {
    ButtonGroup,
    type Control,
    type FieldErrors,
    FormErrorSummary,
    TextAreaInput,
    TextInput,
    useForm,
    useFormErrors,
    useWatch,
    zodResolver,
} from '@tinycld/core/client/ui/form'
import {
    emailDefaults,
    parseAddresses,
    type ReportEmailValues,
    reportEmailSchema,
    senderNameOf,
    sentToastTitle,
} from '@tinycld/core/shared/internal/reports/export-email-form'
import { EXPORT_FORMATS } from '@tinycld/core/shared/internal/reports/export-format'
import { type RefObject, useRef } from 'react'
import { useFormState } from 'react-hook-form'
import { Text, type TextInputInstance, View } from 'react-native'
import type { ReportExportModel } from '../../hooks/use-report-export'
import { sendReportEmail } from '../../lib/export-client'

const TITLE = 'Email report'
const SEND = 'Send'
const SENDING = 'Sending…'

const FORMAT_OPTIONS = EXPORT_FORMATS.map(entry => ({ label: entry.label, value: entry.format }))

interface ReportEmailDialogProps {
    model: ReportExportModel
    heading: string
    periodWords: string
}

/**
 * The "Email report" dialog: a sheet on a phone. It is drawn only while open, so each open starts from the defaults and
 * no address is kept between sends.
 */
export function ReportEmailDialog({ model, heading, periodWords }: ReportEmailDialogProps) {
    if (!model.email.isOpen) return null
    return <OpenEmailDialog model={model} heading={heading} periodWords={periodWords} />
}

/**
 * The server's refusal, at the top of the body so the reader sees it without a scroll. Only the refusal shows here; field
 * errors draw under their fields.
 */
function RefusalSummary({
    errors,
    isSubmitted,
}: {
    errors: FieldErrors<ReportEmailValues>
    isSubmitted: boolean
}) {
    const message = errors.root?.message
    if (!isSubmitted || !message) return null
    const serverErrors = { form: { type: 'server', message } }
    return (
        <View className="mb-3">
            <FormErrorSummary
                errors={serverErrors}
                isEnabled
                title={null}
                variant="destructive"
                testID="report-email-refusal"
            />
        </View>
    )
}

// Every hook runs here, outside the Dialog's content: on native the overlay host drops the consumer's contexts.
function OpenEmailDialog({ model, heading, periodWords }: ReportEmailDialogProps) {
    const { user } = useAuth()
    const serverFetch = useServerFetch()
    const toRef = useRef<TextInputInstance>(null)
    const { control, handleSubmit, setError, getValues } = useForm<ReportEmailValues>({
        resolver: zodResolver(reportEmailSchema),
        defaultValues: emailDefaults({
            title: model.title,
            heading,
            periodWords,
            senderName: senderNameOf(user),
        }),
    })
    const format = useWatch({ control, name: 'format' })
    // Not `formState.errors`: a refusal of the server is written into the same object, and nothing draws again
    const errors = useFormErrors({ control })
    const { isSubmitted } = useFormState({ control })
    const showRefusal = handleMutationErrorsWithForm({
        setError,
        getValues,
        operation: 'reports.email',
        rootMessage: true,
    })
    const send = useMutation({
        mutationKey: ['reports', 'email'],
        // Offline is a refusal to show now, not a request to hold.
        networkMode: 'always',
        mutationFn: (values: ReportEmailValues) =>
            sendReportEmail(serverFetch, model.request ?? missingRequest(), values.format, {
                to: parseAddresses(values.to),
                cc: parseAddresses(values.cc),
                subject: values.subject,
                message: values.message,
            }),
        onSuccess: (answer, values) => {
            model.email.onClose()
            const notices = sentNotice(values, answer.refused ?? [])
            useToastStore.getState().addToast(notices)
        },
        onError: showRefusal,
    })
    const isSending = send.isPending
    // A rerun that lands while the dialog is open (a change by someone else) disables Send until the attachment line
    // names the file the server will make again.
    const isSendDisabled = isSending || model.isDisabled
    const onSend = () => void handleSubmit(values => send.mutate(values))()
    const onClose = isSending ? () => {} : model.email.onClose
    return (
        <Dialog
            isOpen
            onClose={onClose}
            title={TITLE}
            size="lg"
            testID="report-email-dialog"
            initialFocusRef={toRef}
        >
            <Dialog.Body>
                <RefusalSummary errors={errors} isSubmitted={isSubmitted} />
                <EmailFields
                    control={control}
                    toRef={toRef}
                    isSending={isSending}
                    attachmentName={model.fileNameOf(format)}
                />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.CancelButton
                    onPress={model.email.onClose}
                    isDisabled={isSending}
                    testID="report-email-cancel"
                />
                <Dialog.ActionButton
                    label={isSending ? SENDING : SEND}
                    onPress={onSend}
                    isDisabled={isSendDisabled}
                    shortcut={DIALOG_SUBMIT_SHORTCUT}
                    testID="report-email-send"
                />
            </Dialog.Footer>
        </Dialog>
    )
}

/** What the send did: the mail server can refuse some addresses and take the mail for the others. */
function sentNotice(values: ReportEmailValues, refused: readonly string[]) {
    const left = (text: string) => parseAddresses(text).filter(one => !refused.includes(one))
    const title = sentToastTitle(left(values.to), left(values.cc))
    if (refused.length === 0) return { title, variant: 'success' as const, duration: 4000 }
    const body = `The mail server refused ${refused.join(', ')}. No mail went there.`
    return { title, body, variant: 'warning' as const, duration: 12000 }
}

/** The send is offered only with a request (Export is disabled without one). */
function missingRequest(): never {
    throw new Error('The report has no export request.')
}

interface EmailFieldsProps {
    control: Control<ReportEmailValues>
    toRef: RefObject<TextInputInstance | null>
    isSending: boolean
    attachmentName: string
}

function EmailFields({ control, toRef, isSending, attachmentName }: EmailFieldsProps) {
    const isEditable = !isSending
    return (
        <>
            <TextInput
                control={control}
                name="to"
                label="To"
                testID="report-email-to"
                inputRef={toRef}
                hint="Separate addresses with commas, semicolons or spaces."
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                editable={isEditable}
            />
            <TextInput
                control={control}
                name="cc"
                label="Cc"
                testID="report-email-cc"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                editable={isEditable}
            />
            <TextInput
                control={control}
                name="subject"
                label="Subject"
                testID="report-email-subject"
                editable={isEditable}
            />
            <TextAreaInput
                control={control}
                name="message"
                label="Message"
                testID="report-email-message"
                numberOfLines={6}
                editable={isEditable}
            />
            <ButtonGroup
                control={control}
                name="format"
                label="Attach as"
                options={FORMAT_OPTIONS}
                horizontal
                disabled={isSending}
            />
            <Text testID="report-email-attachment" className="text-sm text-muted-foreground">
                {attachmentName}
            </Text>
        </>
    )
}
