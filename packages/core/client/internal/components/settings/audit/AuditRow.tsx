import { Avatar } from '@tinycld/core/client/components/Avatar'
import {
    rowBox,
    timeText,
    usePerson,
} from '@tinycld/core/client/internal/components/settings/audit/log-parts'
import {
    type AuditDetail,
    detailsOf,
    typeLabel,
    valueText,
    wordsOf,
} from '@tinycld/core/client/internal/lib/audit/audit-text'
import { fieldTypeOf } from '@tinycld/core/client/internal/lib/audit/field-type'
import type { AuditEntry } from '@tinycld/core/client/internal/lib/audit/use-audit-log'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ChevronDown, ChevronUp } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

interface AuditRowProps {
    entry: AuditEntry
    isOpen: boolean
    isFirst: boolean
    isLast: boolean
    onToggle: () => void
}

/** One change: who did what, and when. It opens in place to what the record had. */
export function AuditRow({ entry, isOpen, isFirst, isLast, onToggle }: AuditRowProps) {
    const color = useThemeColor('muted-foreground')
    const Chevron = isOpen ? ChevronUp : ChevronDown
    return (
        <View testID="audit-row" className={`overflow-hidden ${rowBox(isFirst, isLast)}`}>
            <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: isOpen }}
                aria-expanded={isOpen}
                onPress={onToggle}
                className="min-h-16 flex-row items-center gap-3 px-4 py-2 hover:bg-foreground/5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-inset web:focus-visible:ring-ring"
            >
                <Actor entry={entry} />
                <Chevron size={16} color={color} />
            </Pressable>
            <Details entry={entry} isVisible={isOpen} />
        </View>
    )
}

function Actor({ entry }: { entry: AuditEntry }) {
    // With no actor, a name that is null says that no person did it. The server writes an empty one for a person that it
    // did not find, and keeps the name of a user who is gone.
    if (entry.actor === null && entry.actor_name === null) {
        return <Summary entry={entry} name="System" />
    }
    return <Person entry={entry} />
}

function Person({ entry }: { entry: AuditEntry }) {
    const { record, name } = usePerson(entry.actor, entry.actor_name)
    return (
        <>
            <View aria-hidden>
                <Avatar user={{ ...record, name }} size={32} palette="soft" />
            </View>
            <Summary entry={entry} name={name} />
        </>
    )
}

function Summary({ entry, name }: { entry: AuditEntry; name: string }) {
    return (
        <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
                <Text className="shrink text-base text-foreground">{name}</Text>
                <VerbMark verb={entry.verb} />
                <Text className="shrink text-sm text-muted-foreground">
                    {typeLabel(entry.resource_type)}
                </Text>
            </View>
            <RecordLabel label={entry.resource_label} />
            <Text className="text-sm text-muted-foreground">{timeText(entry.created)}</Text>
        </View>
    )
}

const PLAIN = { box: 'border border-border bg-background', text: 'text-foreground' }
const MARKS: Readonly<Record<string, typeof PLAIN>> = {
    created: { box: 'bg-success-soft', text: 'text-success-soft-foreground' },
    deleted: { box: 'bg-danger-soft', text: 'text-danger' },
}

function VerbMark({ verb }: { verb: string }) {
    const { box, text } = MARKS[verb] ?? PLAIN
    return (
        <View className={`rounded-full px-2 py-0.5 ${box}`}>
            <Text className={`text-xs font-semibold ${text}`}>{wordsOf(verb)}</Text>
        </View>
    )
}

function RecordLabel({ label }: { label: string | null }) {
    if (!label) return null
    return (
        <Text className="text-sm text-foreground" numberOfLines={2}>
            {label}
        </Text>
    )
}

function Details({ entry, isVisible }: { entry: AuditEntry; isVisible: boolean }) {
    if (!isVisible) return null
    const rows = detailsOf(entry).map(detail => (
        <DetailRow key={detail.field} detail={detail} type={entry.resource_type} />
    ))
    return (
        <View testID="audit-details" className="gap-3 px-4 pb-4 pt-1">
            {rows}
            <Field label="Record">
                <Text selectable className="text-sm text-foreground">
                    {entry.resource_id}
                </Text>
            </Field>
        </View>
    )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <View className="gap-0.5">
            <Text className="text-sm text-muted-foreground">{label}</Text>
            {children}
        </View>
    )
}

function DetailRow({ detail, type }: { detail: AuditDetail; type: string }) {
    const [first, second] = detail.values
    const kind = fieldTypeOf(type, detail.field)
    if (detail.values.length === 1) {
        return (
            <Field label={wordsOf(detail.field)}>
                <Value value={first} kind={kind} />
            </Field>
        )
    }
    return (
        <Field label={wordsOf(detail.field)}>
            <Value prefix="Old: " value={first} kind={kind} />
            <Value prefix="New: " value={second} kind={kind} />
        </Field>
    )
}

interface ValueProps {
    prefix?: string
    value: unknown
    kind: ReturnType<typeof fieldTypeOf>
}

function Value({ prefix = '', value, kind }: ValueProps) {
    if (kind === 'person' && typeof value === 'string' && valueText(value) === value) {
        return <PersonValue prefix={prefix} id={value} />
    }
    const text = kind === 'date' && typeof value === 'number' ? timeText(value) : valueText(value)
    return <ValueText text={`${prefix}${text}`} />
}

function PersonValue({ prefix, id }: { prefix: string; id: string }) {
    const { name } = usePerson(id)
    return <ValueText text={`${prefix}${name}`} />
}

function ValueText({ text }: { text: string }) {
    return (
        <Text selectable className="text-sm text-foreground">
            {text}
        </Text>
    )
}
