import { MiniCalendar } from '@tinycld/core/client/components/MiniCalendar'
import { timeText } from '@tinycld/core/client/internal/components/settings/audit/log-parts'
import { SearchField } from '@tinycld/core/client/internal/components/settings/list-parts'
import { searchTextOf, wordsOf } from '@tinycld/core/client/internal/lib/audit/audit-text'
import type {
    AuditCursor,
    AuditFilter,
} from '@tinycld/core/client/internal/lib/audit/use-audit-log'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type PickItem, PickMenu } from '@tinycld/core/client/ui/pick-menu'
import { Popover } from '@tinycld/core/client/ui/popover'
import { addDays, startOfDay } from '@tinycld/core/shared/lib/dates'
import { formatDate } from '@tinycld/core/shared/lib/format-utils'
import { CalendarDays } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

/** The filters that are not the search, which waits for the end of the typing. */
export type AuditChoices = Omit<AuditFilter, 'search'>

interface AuditFiltersProps {
    typed: string
    onType: (typed: string) => void
    choices: AuditChoices
    onChoose: (next: AuditChoices) => void
    /** What the log has. */
    verbs: string[]
    types: string[]
    labelOfType: (type: string) => string
}

export function AuditFilters(props: AuditFiltersProps) {
    const { typed, onType, choices, onChoose, verbs, types, labelOfType } = props
    return (
        <View className="gap-3 pb-4">
            <View>
                <SearchField
                    label="Search the changes"
                    placeholder="Search, 3 characters or more"
                    value={typed}
                    onChange={onType}
                />
                {/* The region is there before its text, because a screen reader can miss one that comes with the text */}
                <View accessibilityLiveRegion="polite">
                    <ShortWordHint
                        isVisible={typed.trim() !== '' && searchTextOf(typed) === null}
                    />
                </View>
            </View>
            <View className="flex-row flex-wrap items-center gap-2">
                <FilterMenu
                    purpose="Action"
                    all="All actions"
                    values={verbs}
                    labelOf={wordsOf}
                    selected={choices.verb}
                    onSelect={verb => onChoose({ ...choices, verb })}
                    testID="audit-verb"
                />
                <FilterMenu
                    purpose="Type"
                    all="All types"
                    values={types}
                    labelOf={labelOfType}
                    selected={choices.type}
                    onSelect={type => onChoose({ ...choices, type })}
                    testID="audit-type"
                />
                <DateFilter
                    before={choices.before}
                    onChange={before => onChoose({ ...choices, before })}
                />
            </View>
        </View>
    )
}

function ShortWordHint({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="pt-3 text-sm text-muted-foreground">
            The search starts with a word of 3 characters.
        </Text>
    )
}

interface FilterMenuProps {
    purpose: string
    /** The name of the choice that filters nothing. */
    all: string
    values: string[]
    labelOf: (value: string) => string
    selected: string | null
    onSelect: (value: string | null) => void
    testID: string
}

function FilterMenu({
    purpose,
    all,
    values,
    labelOf,
    selected,
    onSelect,
    testID,
}: FilterMenuProps) {
    const choices = values
        .map(value => ({ id: value, label: labelOf(value) }))
        .sort((a, b) => a.label.localeCompare(b.label))
    const items: PickItem[] = [
        { id: 'all', label: all, isSelected: selected === null, onSelect: () => onSelect(null) },
        ...choices.map(({ id, label }) => ({
            id,
            label,
            isSelected: id === selected,
            onSelect: () => onSelect(id),
        })),
    ]
    const label = selected === null ? all : labelOf(selected)
    return <PickMenu size="touch" label={label} purpose={purpose} items={items} testID={testID} />
}

/** The calendar has no width of its own. */
const CALENDAR_WIDTH = 300

interface DateFilterProps {
    before: AuditCursor | null
    onChange: (before: AuditCursor | null) => void
}

/** The last moment in the list, and its words. A list that starts at an entry shows the time too. */
function limitOf(before: AuditCursor | null) {
    if (before === null) return { last: Date.now(), label: 'All dates' }
    const { created, id } = before
    if (id !== '') return { last: created, label: `Until ${timeText(created)}` }
    // The start of the next day
    return { last: created - 1, label: `Until ${formatDate(created - 1)}` }
}

/** Shows the entries until the end of a day. It is the way to the entries that are too old for the list. */
function DateFilter({ before, onChange }: DateFilterProps) {
    const [isOpen, setIsOpen] = useState(false)
    const color = useThemeColor('muted-foreground')
    const { last, label } = limitOf(before)
    const pick = (date: Date) => {
        onChange({ created: startOfDay(addDays(date, 1)).getTime(), id: '' })
        setIsOpen(false)
    }
    const clear = () => {
        onChange(null)
        setIsOpen(false)
    }
    const trigger = (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Date: ${label}`}
            testID="audit-date"
            className="min-h-11 flex-row items-center gap-2 rounded-md border border-border px-3"
        >
            <Text className="text-sm text-foreground">{label}</Text>
            <CalendarDays size={14} color={color} />
        </Pressable>
    )
    return (
        <Popover
            isOpen={isOpen}
            onOpenChange={setIsOpen}
            width={CALENDAR_WIDTH}
            title="Show the changes until"
            trigger={trigger}
        >
            <MiniCalendar selectedDate={new Date(last)} onDateSelect={pick} />
            <ClearDate isVisible={before !== null} onPress={clear} />
        </Popover>
    )
}

function ClearDate({ isVisible, onPress }: { isVisible: boolean; onPress: () => void }) {
    if (!isVisible) return null
    return (
        <Button variant="outline" size="sm" className="m-3 min-h-11" onPress={onPress}>
            <ButtonText>All dates</ButtonText>
        </Button>
    )
}
