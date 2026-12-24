import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { StepHeading } from '@tinycld/core/client/components/setup/wizard/StepHeading'
import { BrandColorFields } from '@tinycld/core/client/internal/components/settings/BrandColorFields'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { OrgLogoSection } from '@tinycld/core/client/internal/components/settings/OrgLogoSection'
import { SETUP_WORKSPACE_NAME_TEST_ID } from '@tinycld/core/client/internal/lib/setup/step-ids'
import { useSetupWizardState } from '@tinycld/core/client/internal/lib/setup/use-setup-wizard-state'
import { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import type { SetupStepProps } from '@tinycld/core/client/lib/setup/types'
import {
    FormErrorSummary,
    TextInput,
    useForm,
    useWatch,
    z,
    zodResolver,
} from '@tinycld/core/client/ui/form'
import type { BrandingRow } from '@tinycld/core/shared/internal/lib/branding'
import { brandColorSchema, orgNameSchema } from '@tinycld/core/shared/internal/lib/branding-schemas'
import { useFormState } from 'react-hook-form'
import { View } from 'react-native'

const workspaceSchema = z.object({ ...orgNameSchema.shape, ...brandColorSchema.shape })

type Workspace = z.infer<typeof workspaceSchema>

/** The name, the logo and the color of the organization. It has no `useIsStepDone`: a seed can give a name too. */
export default function WorkspaceStep({ next }: SetupStepProps) {
    const branding = useSetupBranding()
    return (
        <View>
            <StepHeading
                title="Your organization"
                lead="The name and the logo show in the app and on the sign-in page."
                helpTopic="core:organization-branding"
            />
            {branding.isReady ? (
                <WorkspaceForm branding={branding} next={next} />
            ) : (
                <LoadingOrFailure
                    testID="branding-failure"
                    isError={branding.isError}
                    onRetry={branding.retry}
                />
            )}
        </View>
    )
}

/**
 * The branding, whose `save` first makes the row of the setup. An organization with a branding and no such row counts as
 * one that needs no setup, and the setup would not open again.
 */
function useSetupBranding() {
    const { start } = useSetupWizardState()
    const branding = useOrgBranding()
    const save = async (patch: BrandingRow): Promise<void> => {
        await start()
        await branding.save(patch)
    }
    return { ...branding, save }
}

interface WorkspaceFormProps extends SetupStepProps {
    branding: ReturnType<typeof useSetupBranding>
}

function useWorkspaceForm({ branding: { branding, save }, next }: WorkspaceFormProps) {
    const stored = { name: branding?.name ?? '', brand_color: branding?.brand_color ?? '' }
    const form = useForm<Workspace>({
        resolver: zodResolver(workspaceSchema),
        values: stored,
        // The logo and another manager change the row too, and that must not take away what the user typed
        resetOptions: { keepDirtyValues: true, keepErrors: true },
    })
    const { control, handleSubmit, setValue, setError, clearErrors, getValues } = form
    const { errors } = useFormState({ control })
    const send = useMutation({
        mutationFn: async ({ name, brand_color }: Workspace) => {
            const patch: BrandingRow = {
                ...(name !== stored.name && { name }),
                ...(brand_color !== stored.brand_color && { brand_color: brand_color || null }),
            }
            if (Object.keys(patch).length > 0) await save(patch)
        },
        onSuccess: next,
        onError: handleMutationErrorsWithForm({
            setError,
            getValues,
            operation: 'setup.workspace',
            rootMessage: true,
        }),
    })
    const sendValues = handleSubmit(values => send.mutate(values))
    return {
        control,
        color: useWatch({ control, name: 'brand_color' }),
        rootErrors: { root: { type: 'server', message: errors.root?.message ?? '' } },
        isSaving: send.isPending,
        // A refusal is about the text before
        clearRefusal: () => clearErrors('root'),
        setColor: (value: string) => {
            clearErrors('root')
            setValue('brand_color', value, { shouldDirty: true, shouldValidate: true })
        },
        submit: () => {
            // The button disables itself. This also stops the Enter key.
            if (!send.isPending) void sendValues()
        },
    }
}

function WorkspaceForm(props: WorkspaceFormProps) {
    const { branding, save } = props.branding
    const form = useWorkspaceForm(props)
    return (
        <View className="gap-4">
            <FormErrorSummary
                testID="setup-workspace-error"
                errors={form.rootErrors}
                title={null}
                isEnabled
            />
            <TextInput
                control={form.control}
                name="name"
                label="Name of the organization"
                placeholder="Harbor Dental"
                autoCorrect={false}
                onValueChange={form.clearRefusal}
                onSubmitEditing={form.submit}
                testID={SETUP_WORKSPACE_NAME_TEST_ID}
            />
            <OrgLogoSection variant="field" branding={branding} save={save} />
            <BrandColorFields
                control={form.control}
                name="brand_color"
                label="Brand color"
                text={form.color}
                onSelect={form.setColor}
                onValueChange={form.clearRefusal}
                onSubmit={form.submit}
            />
            <SetupContinueButton onPress={form.submit} isDisabled={form.isSaving} />
        </View>
    )
}
