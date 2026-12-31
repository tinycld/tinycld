import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { StepHeading } from '@tinycld/core/client/components/setup/wizard/StepHeading'
import { BrandColorFields } from '@tinycld/core/client/internal/components/settings/BrandColorFields'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { OrgLogoSection } from '@tinycld/core/client/internal/components/settings/OrgLogoSection'
import { isFormGone } from '@tinycld/core/client/internal/lib/gone-forms'
import { SETUP_WORKSPACE_NAME_TEST_ID } from '@tinycld/core/client/internal/lib/setup/step-ids'
import { useSetupWizardState } from '@tinycld/core/client/internal/lib/setup/use-setup-wizard-state'
import { useOrgBranding } from '@tinycld/core/client/internal/lib/use-org-branding'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import type { SetupStepProps } from '@tinycld/core/client/lib/setup/types'
import { FormErrorSummary, TextInput, useWatch, z } from '@tinycld/core/client/ui/form'
import { useLiveForm } from '@tinycld/core/client/ui/forms'
import type { BrandingRow } from '@tinycld/core/shared/internal/lib/branding'
import { brandColorSchema, orgNameSchema } from '@tinycld/core/shared/internal/lib/branding-schemas'
import { useFormState } from 'react-hook-form'
import { View } from 'react-native'

const workspaceSchema = z.object({ ...orgNameSchema.shape, ...brandColorSchema.shape })

type Workspace = z.infer<typeof workspaceSchema>

/** The name, the logo and the color of the organization. It has no `useIsStepDone`: a seed can give a name too. */
export default function WorkspaceStep({ next }: SetupStepProps) {
    return (
        <View>
            <StepHeading
                title="Your organization"
                lead="The name and the logo show in the app and on the sign-in page."
                helpTopic="core:organization-branding"
            />
            <LoadedWorkspaceForm next={next} />
        </View>
    )
}

/** The form starts with the stored values, so it mounts only when they are here. */
function LoadedWorkspaceForm({ next }: SetupStepProps) {
    const branding = useSetupBranding()
    if (branding.isReady) return <WorkspaceForm branding={branding} next={next} />
    return (
        <LoadingOrFailure
            testID="branding-failure"
            isError={branding.isError}
            onRetry={branding.retry}
        />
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
    const live = useLiveForm<Workspace>({
        schema: workspaceSchema,
        name: 'core.setup.workspace',
        values: { name: branding?.name ?? '', brand_color: branding?.brand_color ?? '' },
        operation: 'setup.workspace',
        rootMessage: true,
    })
    const { control, setValue, clearErrors } = live.form
    const { errors } = useFormState({ control })
    const send = useMutation({
        mutationFn: async ({ name, brand_color }: Partial<Workspace>) => {
            const patch: BrandingRow = {
                ...(name !== undefined && { name }),
                ...(brand_color !== undefined && { brand_color: brand_color || null }),
            }
            if (Object.keys(patch).length > 0) await save(patch)
        },
        onSuccess: (_saved, changes) => {
            const { isClean } = live.markSaved(changes)
            // The user can have typed more during the save. A user who opened another step gets this one as done, and
            // `next` leaves the page as it is, unless they came back here.
            if (isClean || isFormGone(live.form.setError)) next()
        },
        onError: live.onError,
    })
    const sendChanges = async () => {
        const changes = await live.changes()
        if (changes) send.mutate(changes)
    }
    return {
        control,
        color: useWatch({ control, name: 'brand_color' }),
        rootErrors: { root: { type: 'server', message: errors.root?.message ?? '' } },
        isSaving: send.isPending || live.isReading,
        // A refusal is about the text before
        clearRefusal: () => clearErrors('root'),
        setColor: (value: string) => {
            clearErrors('root')
            setValue('brand_color', value, { shouldDirty: true, shouldValidate: true })
        },
        submit: () => {
            // The button disables itself. This also stops the Enter key.
            if (!send.isPending && !live.isReading) void sendChanges()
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
