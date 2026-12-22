import { inArray } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { TermsDialog } from '@tinycld/core/components/package-terms/TermsDialog'
import { useAutoUpgrade } from '@tinycld/core/components/setup/use-auto-upgrade'
import { SetupContinueButton } from '@tinycld/core/components/setup/wizard/SetupContinueButton'
import { StepHeading } from '@tinycld/core/components/setup/wizard/StepHeading'
import { getIcon } from '@tinycld/core/components/workspace/package-icon-map'
import { useBreakpoint } from '@tinycld/core/components/workspace/useBreakpoint'
import { captureException, errorToString } from '@tinycld/core/lib/errors'
import { mutation, useMutation } from '@tinycld/core/lib/mutations'
import { notify } from '@tinycld/core/lib/notify'
import { packageRegistry } from '@tinycld/core/lib/packages/static-registry'
import {
    type PackageTermsEntry,
    usePackageTermsList,
    useTermsBlocked,
    useTermsDecision,
} from '@tinycld/core/lib/packages/use-package-terms'
import { pb, useStore } from '@tinycld/core/lib/pocketbase'
import { enabledStatusFor } from '@tinycld/core/lib/setup/set-package-enabled'
import type { SetupStepProps } from '@tinycld/core/lib/setup/types'
import { useThemeColor } from '@tinycld/core/lib/use-app-theme'
import { useCurrentRole } from '@tinycld/core/lib/use-current-role'
import { Check } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { type AppChoice, appChoicesOf, autoUpdateChoiceOf } from './app-choices'

// Package management and pkg_registry writes are owner-only.
export function useIsStepVisible() {
    return useCurrentRole().isOwner
}

const NO_CHOICES: AppChoice[] = []

function useAppChoices() {
    const [pkgRegistry] = useStore('pkg_registry')
    // `installed` is included because enabling writes it and the server hook
    // only then corrects a bundled slug back to `bundled`; without it the card
    // would vanish for the length of that round trip. The core row is dropped
    // by appChoicesOf, which already skips it, so the query excludes nothing.
    const { data: rows = [] } = useLiveQuery(query =>
        query
            .from({ p: pkgRegistry })
            .where(({ p }) => inArray(p.status, ['bundled', 'installed', 'disabled']))
            .select(({ p }) => ({ id: p.id, slug: p.slug, status: p.status }))
    )
    // Hiding an app only flips its status; nothing is rebuilt, so the change
    // applies at once.
    const toggle = useMutation({
        mutationFn: mutation(function* (choice: AppChoice) {
            yield pkgRegistry.update(choice.id, draft => {
                draft.status = enabledStatusFor(!choice.isOn)
            })
        }),
        onError: err => {
            captureException('setup.apps', err)
            notify.emit({
                event: 'mutation.error',
                title: 'Could not change the app',
                body: errorToString(err),
                data: { operation: 'setup.apps', error: errorToString(err) },
            })
        },
    })
    // An app with terms the owner has not accepted shows as off, whatever its
    // status: it turns on when the owner agrees in the terms dialog.
    const { blocked, isReady } = useTermsBlocked()
    // No cards until the terms state is known: before that every app with terms
    // reads closed, and a press would turn on an app with unaccepted terms.
    const choices = isReady ? appChoicesOf(rows, packageRegistry, blocked) : NO_CHOICES
    return { choices, toggle: toggle.mutate }
}

/** The terms dialog of this step: which app's terms are open, and the decision. */
function useAppTerms() {
    const { entries } = usePackageTermsList()
    // Local: only this step opens the dialog.
    const [openSlug, setOpenSlug] = useState<string | null>(null)
    const close = () => setOpenSlug(null)
    const { decide, isPending } = useTermsDecision({ onDecided: close })
    return {
        entry: entries.find(e => e.slug === openSlug) ?? null,
        open: setOpenSlug,
        close,
        isPending,
        // Agreeing here also turns the app on: that is what the owner pressed the card for.
        decide: (entry: PackageTermsEntry, decision: 'accepted' | 'declined') =>
            decide({ entry, decision, shouldEnable: true }),
    }
}

const CARD_CLASS = {
    on: 'flex-row items-center gap-3 rounded-xl border-2 border-primary bg-accent p-3',
    off: 'flex-row items-center gap-3 rounded-xl border-2 border-border bg-background p-3',
} as const

// Two columns where the card has room; one on a phone, so descriptions stay readable.
// A width, not a basis: React Native does not apply a changed flex-basis to a card that
// is already laid out, so a rotation across the breakpoint kept the old layout.
const CARD_WIDTH_CLASS = {
    wide: 'min-w-[200px] grow shrink w-[46%]',
    narrow: 'w-full',
} as const

const ICON_BOX_CLASS = {
    on: 'size-10 items-center justify-center rounded-lg bg-primary',
    off: 'size-10 items-center justify-center rounded-lg bg-surface-secondary',
} as const

const CHECK_CLASS = {
    on: 'size-5 items-center justify-center rounded-full bg-primary',
    off: 'size-5 items-center justify-center rounded-full border-2 border-border',
} as const

function CheckMark({ isOn }: { isOn: boolean }) {
    const onPrimary = useThemeColor('primary-foreground')
    if (!isOn) return <View className={CHECK_CLASS.off} />
    return (
        <View className={CHECK_CLASS.on}>
            <Check size={12} color={onPrimary} strokeWidth={3} />
        </View>
    )
}

function AppCard({
    choice,
    widthClass,
    onToggle,
}: {
    choice: AppChoice
    widthClass: string
    onToggle: (c: AppChoice) => void
}) {
    const onPrimary = useThemeColor('primary-foreground')
    const muted = useThemeColor('muted-foreground')
    const Icon = getIcon(choice.icon)
    const state = choice.isOn ? 'on' : 'off'
    return (
        <Pressable
            testID={`setup-app-${choice.slug}`}
            onPress={() => onToggle(choice)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: choice.isOn }}
            aria-checked={choice.isOn}
            accessibilityLabel={choice.name}
            className={`${CARD_CLASS[state]} ${widthClass}`}
        >
            <View className={ICON_BOX_CLASS[state]}>
                <Icon size={18} color={choice.isOn ? onPrimary : muted} />
            </View>
            <View className="flex-1 gap-0.5">
                <Text className="text-sm font-semibold text-foreground">{choice.name}</Text>
                <Text className="text-xs leading-4 text-muted-foreground" numberOfLines={2}>
                    {choice.description}
                </Text>
                <TermsHint isVisible={choice.needsTerms} slug={choice.slug} />
            </View>
            <CheckMark isOn={choice.isOn} />
        </Pressable>
    )
}

function TermsHint({ isVisible, slug }: { isVisible: boolean; slug: string }) {
    if (!isVisible) return null
    return (
        <Text testID={`setup-app-terms-${slug}`} className="text-xs font-medium text-primary">
            Has terms and conditions. Press to read them.
        </Text>
    )
}

function AutoUpdateChoice() {
    const au = useAutoUpgrade(pb)
    const choice = autoUpdateChoiceOf(au.status, au.isOn, au.isReady)
    if (!choice.isVisible) return null
    return (
        <Pressable
            testID="setup-autoupgrade"
            onPress={() => au.setOn(!choice.isOn)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: choice.isOn }}
            aria-checked={choice.isOn}
            accessibilityLabel="Upgrade apps automatically when new versions are available"
            className="mb-6 flex-row items-center gap-3"
        >
            <CheckMark isOn={choice.isOn} />
            <Text className="flex-1 text-sm text-foreground">
                Upgrade apps automatically when new versions are available
            </Text>
        </Pressable>
    )
}

export default function AppsStep({ next }: SetupStepProps) {
    const { choices, toggle } = useAppChoices()
    const terms = useAppTerms()
    const press = (c: AppChoice) => (c.needsTerms ? terms.open(c.slug) : toggle(c))
    const widthClass =
        useBreakpoint() === 'mobile' ? CARD_WIDTH_CLASS.narrow : CARD_WIDTH_CLASS.wide
    const cards = choices.map(c => (
        <AppCard key={c.slug} choice={c} widthClass={widthClass} onToggle={press} />
    ))
    return (
        <View>
            <StepHeading
                title="Choose your apps"
                lead="These apps come with your server. Clear an app to hide it from everyone. You can show it again, or add more apps, at any time in Settings → Packages. An app with terms and conditions turns on when you agree to them."
            />
            <View className="mb-6 flex-row flex-wrap gap-3">{cards}</View>
            <AutoUpdateChoice />
            <SetupContinueButton onPress={next} requiresServer={false} />
            <TermsDialog
                entry={terms.entry}
                onClose={terms.close}
                onDecide={terms.decide}
                isSubmitting={terms.isPending}
            />
        </View>
    )
}
