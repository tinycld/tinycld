// The public page of a published form. It can be in a frame of another site (docs/v1/gaps/g11.md): it has no link into
// the app and no sign-in, it uses no session, and it reads only the public routes of its form.
import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { usePageTheme } from '@tinycld/core/client/internal/lib/stores/page-theme-store'
import type { ThemePreference } from '@tinycld/core/client/internal/lib/use-theme-preference'
import { reportHeight } from '@tinycld/core/client/internal/lib/web-forms/parent-messages'
import { usePendingFiles } from '@tinycld/core/client/internal/lib/web-forms/pending-files-store'
import { browserCanSolvePow } from '@tinycld/core/client/internal/lib/web-forms/pow-capability'
import {
    type PublicForm,
    usePublicForm,
} from '@tinycld/core/client/internal/lib/web-forms/use-public-form'
import { usePublicSubmit } from '@tinycld/core/client/internal/lib/web-forms/use-public-submit'
import { useFormHost } from '@tinycld/core/client/lib/forms/use-form-hosts'
import { useForm, zodResolver } from '@tinycld/core/client/ui/form'
import { FormRenderer, useSchemaRefResolver } from '@tinycld/core/client/ui/forms'
import { WEB_FORM_HOST_KEY } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { firstPublicValues } from '@tinycld/core/shared/internal/lib/forms/rule-hidden'
import { fileLimitIssues } from '@tinycld/core/shared/internal/lib/web-forms/file-limits'
import { outgoingValues } from '@tinycld/core/shared/internal/lib/web-forms/sent-values'
import { answersIssue, MAX_FILES } from '@tinycld/core/shared/internal/lib/web-forms/submission'
import { toDateString } from '@tinycld/core/shared/lib/dates'
import { type EvalContext, evaluate, type FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { buildSchema } from '@tinycld/core/shared/lib/forms/values'
import { useLocalSearchParams } from 'one'
import { type ReactNode, type RefObject, useMemo, useRef } from 'react'
import type { Resolver } from 'react-hook-form'
import {
    type LayoutChangeEvent,
    type ScrollViewInstance,
    Text,
    TextInput,
    View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ConfirmationText } from './Confirmation'

/** `?theme=` of the address, else that of the device. */
function themeOf(raw: string | undefined): ThemePreference {
    return raw === 'light' || raw === 'dark' ? raw : 'system'
}

const onContentLayout = (e: LayoutChangeEvent) => reportHeight(e.nativeEvent.layout.height)

interface ThemedProps {
    theme: ThemePreference
    scrollRef: RefObject<ScrollViewInstance | null>
    children: ReactNode
}

// Scrolls on its own when opened directly; inside an iframe the embedding
// page sizes the frame to the reported content height.
function Themed({ theme, scrollRef, children }: ThemedProps) {
    const insets = useSafeAreaInsets()
    // Not the theme that a signed-in user of this device chose: the owner of a form sees what a visitor sees
    usePageTheme(theme)
    return (
        <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
            <KeyboardScrollView ref={scrollRef}>
                <View className="p-4" onLayout={onContentLayout}>
                    {children}
                </View>
            </KeyboardScrollView>
        </View>
    )
}

function Message({ text, testID }: { text: string; testID: string }) {
    return (
        <Text className="text-foreground text-base" testID={testID}>
            {text}
        </Text>
    )
}

const Gone = () => <Message text="This form is not available." testID="web-form-gone" />

/** For an address below that of the forms which names none: the screen of a wrong token. */
export function NoFormScreen() {
    const params = useLocalSearchParams<{ theme?: string }>()
    const scrollRef = useRef<ScrollViewInstance>(null)
    return (
        <Themed theme={themeOf(params.theme)} scrollRef={scrollRef}>
            <Gone />
        </Themed>
    )
}

/** More files than one submission can have, on the last field that has files. */
function fileCountIssue(form: PublicForm, values: FormValues) {
    let count = 0
    let last: string | null = null
    for (const field of form.definition.fields) {
        if (field.kind !== 'file') continue
        const picked = [values[field.key] ?? []].flat().length
        count += picked
        if (picked > 0) last = field.key
    }
    if (count <= MAX_FILES || last === null) return []
    return [{ path: [last], message: `Send at most ${MAX_FILES} files` }]
}

// The renderer's schema plus the upload limits, checked before anything is
// sent: the pending files live outside the form values, so the zod refine
// reads them from their store. Only the values that go out are checked.
function useWebFormResolver(
    form: PublicForm,
    schemaRef: ReturnType<typeof useSchemaRefResolver>['schemaRef'],
    outgoing: (values: FormValues) => FormValues
) {
    const resolver: Resolver<FormValues> = (values, context, options) => {
        const schema = schemaRef.current.superRefine((v, ctx) => {
            const files = usePendingFiles.getState().files
            const fileKeys = new Set(
                form.definition.fields.filter(f => f.kind === 'file').map(f => f.key as string)
            )
            const answers = Object.entries(v).filter(([key]) => !fileKeys.has(key))
            const tooLong = answersIssue(Object.fromEntries(answers))
            const issues = [
                ...fileLimitIssues(form.definition, v, files, form.maxUploadMb),
                ...fileCountIssue(form, v),
                ...(tooLong ? [tooLong] : []),
            ]
            for (const issue of issues) ctx.addIssue({ code: 'custom', ...issue })
        })
        return zodResolver(schema)(outgoing(values), context, options)
    }
    return resolver
}

function sendLabel(isSubmitting: boolean, percent: number | null) {
    if (!isSubmitting) return 'Send'
    return percent === null ? 'Sending…' : `Sending… ${percent}%`
}

function usePublicFormBody(token: string, form: PublicForm, receivedAt: number) {
    const host = useFormHost(WEB_FORM_HOST_KEY)
    if (!host) throw new Error('core:web_form host missing from the registry')
    const today = toDateString(new Date())
    const context: EvalContext = useMemo(() => ({ today, userId: '' }), [today])
    const outgoing = (values: FormValues) => outgoingValues(form.definition, host, values, context)
    const defaults = firstPublicValues({ def: form.definition, host, ctx: context })
    const initialSchema = buildSchema(
        form.definition,
        host,
        evaluate(form.definition, defaults, context)
    )
    const { schemaRef } = useSchemaRefResolver(initialSchema)
    const resolver = useWebFormResolver(form, schemaRef, outgoing)
    const rhf = useForm<FormValues>({ resolver, defaultValues: defaults })
    const submit = usePublicSubmit({ token, form, receivedAt, host, rhf, outgoing })
    return {
        host,
        context,
        schemaRef,
        rhf,
        submit,
        submitLabel: sendLabel(submit.isSubmitting, submit.percent),
    }
}

// Off-screen and hidden from assistive tech; people never fill it, bots do.
function Honeypot({ onChangeText }: { onChangeText: (v: string) => void }) {
    return (
        <View
            style={{ position: 'absolute', left: -10000, width: 1, height: 1, overflow: 'hidden' }}
            aria-hidden
            importantForAccessibility="no-hide-descendants"
        >
            <TextInput
                onChangeText={onChangeText}
                autoComplete="off"
                tabIndex={-1}
                testID="web-form-hp"
            />
        </View>
    )
}

interface PublicFormBodyProps {
    token: string
    form: PublicForm
    receivedAt: number
    scrollRef: RefObject<ScrollViewInstance | null>
}

function PublicFormBody(p: PublicFormBodyProps) {
    const b = usePublicFormBody(p.token, p.form, p.receivedAt)
    if (b.submit.isGone) return <Gone />
    if (b.submit.isDone) {
        return (
            <View testID="web-form-confirmation">
                <ConfirmationText body={p.form.confirmation} />
            </View>
        )
    }
    return (
        <View>
            <Honeypot onChangeText={b.submit.honeypot.onChangeText} />
            <FormRenderer
                host={b.host}
                ui={null}
                definition={p.form.definition}
                layout="wizard"
                form={b.rhf}
                context={b.context}
                schemaRef={b.schemaRef}
                pendingFiles
                scrollRef={p.scrollRef}
                submitLabel={b.submitLabel}
                onSubmit={b.submit.submit}
                testID="web-form"
            />
        </View>
    )
}

type FormState = ReturnType<typeof usePublicForm>

interface ContentProps {
    token: string
    state: FormState
    scrollRef: RefObject<ScrollViewInstance | null>
}

function Content({ token, state, scrollRef }: ContentProps) {
    if (state.status === 'loading') return null
    if (state.status === 'gone') return <Gone />
    if (state.status === 'error') {
        return (
            <Message
                text="The form could not load. Please reload the page."
                testID="web-form-error"
            />
        )
    }
    if (state.form.requirePow && !browserCanSolvePow()) {
        return (
            <Message
                text="This form needs a secure (https) connection."
                testID="web-form-insecure"
            />
        )
    }
    return (
        <>
            <DocumentTitle title={state.form.name} includeOrg={false} />
            <PublicFormBody
                token={token}
                form={state.form}
                receivedAt={state.receivedAt}
                scrollRef={scrollRef}
            />
        </>
    )
}

export default function PublicFormScreen() {
    const params = useLocalSearchParams<{ token: string; theme?: string }>()
    const token = params.token ?? ''
    const state = usePublicForm(token)
    const scrollRef = useRef<ScrollViewInstance>(null)
    return (
        <Themed theme={themeOf(params.theme)} scrollRef={scrollRef}>
            <Content key={token} token={token} state={state} scrollRef={scrollRef} />
        </Themed>
    )
}
