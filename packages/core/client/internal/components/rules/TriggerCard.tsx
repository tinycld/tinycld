import { FormPickerRow } from '@tinycld/core/client/internal/components/rules/FormPickerRow'
import { RuleCard } from '@tinycld/core/client/internal/components/rules/RuleCard'
import {
    OptionMenu,
    Problem,
    problemAt,
    SelectButton,
} from '@tinycld/core/client/internal/components/rules/rule-parts'
import { usePackageGroups } from '@tinycld/core/client/internal/components/rules/use-package-groups'
import type { RuleForm } from '@tinycld/core/client/internal/lib/automation/use-rule-draft'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { FORM_SUBMITTED_TRIGGER } from '@tinycld/core/client/lib/automation/form-trigger'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { PickMenu } from '@tinycld/core/client/ui/pick-menu'
import type {
    CatalogResponse,
    CatalogTrigger,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'
import { useRef } from 'react'
import { Text, type TextInputInstance, View } from 'react-native'

interface TriggerCardProps {
    form: RuleForm
    catalog: CatalogResponse
    trigger: CatalogTrigger | undefined
    /** The rule exists: another trigger would be another rule. */
    isLocked: boolean
    /** Shows only the triggers of this package, and those with no record, such as a schedule. */
    presetPkg?: string
}

/** The WHEN of the rule. */
export function TriggerCard(props: TriggerCardProps) {
    const { form, catalog, trigger, isLocked, presetPkg } = props
    const { draft, errors, setTriggerConfig } = form
    const { cron = '', form: formId } = draft.triggerConfig
    const triggers = catalog.triggers.filter(
        ({ pkg, synthetic }) => !presetPkg || pkg === presetPkg || synthetic !== undefined
    )
    return (
        <RuleCard title="WHEN">
            <LockedTrigger isVisible={isLocked} triggerRef={draft.trigger} trigger={trigger} />
            <TriggerMenu
                isVisible={!isLocked}
                triggers={triggers}
                trigger={trigger}
                isInvalid={problemAt(errors, 'trigger') !== undefined}
                onSelect={form.selectTrigger}
            />
            <Problem text={problemAt(errors, 'trigger')} />
            <Schedule
                isVisible={trigger?.synthetic === 'schedule'}
                cron={cron}
                problem={problemAt(errors, 'triggerConfig.cron')}
                onChange={next => setTriggerConfig({ ...draft.triggerConfig, cron: next })}
            />
            <FormPickerRow
                isVisible={draft.trigger === FORM_SUBMITTED_TRIGGER}
                value={formId}
                problem={problemAt(errors, 'triggerConfig.form')}
                onChange={next => setTriggerConfig({ ...draft.triggerConfig, form: next })}
            />
        </RuleCard>
    )
}

interface LockedTriggerProps {
    isVisible: boolean
    triggerRef: string
    trigger: CatalogTrigger | undefined
}

function LockedTrigger({ isVisible, triggerRef, trigger }: LockedTriggerProps) {
    if (!isVisible) return null
    return (
        <Text className="text-sm text-foreground">
            {trigger?.label ?? triggerRef}
            <Text className="text-xs text-muted-foreground"> ({parseRefSafe(triggerRef).pkg})</Text>
        </Text>
    )
}

interface TriggerMenuProps {
    isVisible: boolean
    triggers: CatalogTrigger[]
    trigger: CatalogTrigger | undefined
    isInvalid: boolean
    onSelect: (ref: string) => void
}

function TriggerMenu({ isVisible, triggers, trigger, isInvalid, onSelect }: TriggerMenuProps) {
    const groups = usePackageGroups(triggers)
    if (!isVisible) return null
    const sections = groups.map(({ pkg, label, items }) => ({
        id: pkg,
        label,
        testID: `trigger-group-${pkg}`,
        options: items.map(item => ({
            id: item.ref,
            label: item.label,
            testID: `trigger-option-${item.ref}`,
            isSelected: item.ref === trigger?.ref,
        })),
    }))
    return (
        <OptionMenu
            title="Trigger"
            trigger={
                <SelectButton
                    purpose="Trigger"
                    text={trigger?.label ?? 'Select a trigger…'}
                    isInvalid={isInvalid}
                />
            }
            sections={sections}
            onSelect={onSelect}
        />
    )
}

const CUSTOM = 'Custom…'
const SCHEDULES = [
    { id: 'hour', cron: '0 * * * *', label: 'Every hour' },
    { id: 'day', cron: '0 8 * * *', label: 'Every day at 8:00' },
    { id: 'monday', cron: '0 8 * * 1', label: 'Every Monday at 8:00' },
]

interface ScheduleProps {
    isVisible: boolean
    cron: string
    problem: string | undefined
    onChange: (cron: string) => void
}

function Schedule({ isVisible, cron, problem, onChange }: ScheduleProps) {
    const input = useRef<TextInputInstance>(null)
    const placeholderColor = useThemeColor('field-placeholder')
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    const known = SCHEDULES.find(item => item.cron === cron.trim())
    const items = SCHEDULES.map(item => ({
        id: item.id,
        label: item.label,
        isSelected: item === known,
        onSelect: () => onChange(item.cron),
    }))
    const custom = {
        id: 'custom',
        label: CUSTOM,
        isSelected: known === undefined,
        onSelect: () => input.current?.focus(),
    }
    const border = problem === undefined ? 'border-border' : 'border-danger'
    return (
        <View className="gap-2">
            <PickMenu
                purpose="Schedule"
                label={known?.label ?? CUSTOM}
                items={[...items, custom]}
                size="touch"
                testID="rule-schedule-preset"
            />
            <PlainInput
                ref={input}
                value={cron}
                onChangeText={onChange}
                accessibilityLabel="Schedule as a cron text"
                placeholder="* * * * *"
                placeholderTextColor={placeholderColor}
                autoCapitalize="none"
                autoCorrect={false}
                className={`rounded-lg border bg-background px-2.5 py-1.5 font-mono text-sm text-foreground ${border} ${touchTarget}`}
                testID="rule-schedule"
            />
            <Problem text={problem} />
            <Text className="text-xs text-muted-foreground">
                Minute, hour, day, month and weekday. The times are in UTC.
            </Text>
        </View>
    )
}
