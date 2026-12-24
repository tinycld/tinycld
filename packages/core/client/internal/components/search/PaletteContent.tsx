import { SlotEntryBoundary } from '@tinycld/core/client/components/SlotEntries'
import { ScrollAboveKeyboard } from '@tinycld/core/client/internal/components/ScrollAboveKeyboard'
import { SearchBar } from '@tinycld/core/client/internal/components/search/SearchBar'
import { SearchFailure } from '@tinycld/core/client/internal/components/search/SearchFailure'
import {
    type GivenActions,
    useSearchPalette,
} from '@tinycld/core/client/internal/components/search/use-search-palette'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { getIcon } from '@tinycld/core/client/internal/components/workspace/package-icon-map'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import type {
    SearchPackage,
    SearchSection,
} from '@tinycld/core/shared/internal/lib/search/build-sections'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'
import { X } from 'lucide-react-native'
import { type ComponentProps, useLayoutEffect, useState } from 'react'
import { Platform, Pressable, ScrollView, Text, type TextInputProps, View } from 'react-native'

type Palette = ReturnType<typeof useSearchPalette>

interface PaletteContentProps {
    packages: SearchPackage[]
    /** The full screen, in place of a small dialog at the top of the window. */
    isFull: boolean
}

export function PaletteContent({ packages, isFull }: PaletteContentProps) {
    const palette = useSearchPalette(packages)
    const actions = palette.actions.map(given => (
        <SlotEntryBoundary key={given.name} entry={given.entry}>
            <ActionsHook {...given} onReady={palette.onReady} />
        </SlotEntryBoundary>
    ))
    return (
        <>
            {actions}
            <Field palette={palette} />
            <CountAnnouncement text={palette.countText} />
            <SearchFailure failure={palette.openFailure} />
            {/* On a phone, the keyboard covers what is below the list */}
            <Notes isVisible={isFull} notes={palette.notes} border="border-b" />
            <Results palette={palette} isFull={isFull} />
            <Notes isVisible={!isFull} notes={palette.notes} border="border-t" />
            <KeyHints hints={palette.keyHints} />
        </>
    )
}

interface ActionsHookProps extends GivenActions {
    onReady: Palette['onReady']
}

/** A component for each package, because its actions are a hook, and the list of the packages can change. */
function ActionsHook({ name, useSearchActions, onReady }: ActionsHookProps) {
    // Kept for this mount: another function would call other hooks
    const [useActions] = useState(() => useSearchActions)
    const { onSelect } = useActions()
    // Before the paint: a row that waited for it opens now
    useLayoutEffect(() => onReady(name, onSelect), [name, onSelect, onReady])
    return null
}

function Field({ palette }: { palette: Palette }) {
    const { rows, chips, selected, optionId } = palette
    // The focus stays in the field, so a screen reader learns the selected row from these. React Native has no types for them.
    const webProps =
        Platform.OS === 'web'
            ? ({
                  role: 'combobox',
                  'aria-autocomplete': 'list',
                  'aria-expanded': rows.length > 0,
                  'aria-controls': palette.listId,
                  'aria-activedescendant': selected && optionId(selected),
              } as TextInputProps)
            : null
    const items = chips.map(({ name, label }) => (
        <Chip key={name} name={name} label={label} onRemove={() => palette.removeChip(name)} />
    ))
    return (
        <SearchBar
            {...webProps}
            inputRef={palette.input}
            value={palette.fieldText}
            onChangeText={palette.setFieldText}
            onKeyPress={palette.onKeyPress}
            onSubmitEditing={palette.enter}
            placeholder={chips.length === 0 ? 'Search everywhere…' : 'Search…'}
            isBusy={palette.isSearching}
            onClose={palette.close}
        >
            {items}
        </SearchBar>
    )
}

function Chip({ name, label, onRemove }: { name: string; label: string; onRemove: () => void }) {
    const color = useThemeColor('muted-foreground')
    const touchTarget = useTouchTarget()
    return (
        <Pressable
            testID={`search-chip-${name}`}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${label}`}
            onPress={onRemove}
            className={`flex-row items-center gap-1 rounded-md bg-foreground/10 px-2 py-1 ${touchTarget} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
        >
            <Text className="text-xs font-medium text-foreground">{label}</Text>
            <X size={12} color={color} />
        </Pressable>
    )
}

// React Native has no type for this role
const LIST_ROLE = Platform.OS === 'web' ? ({ role: 'listbox' } as object) : null

/** On native, `useSearchPalette` gives the texts to the screen reader itself. */
const LIVE = Platform.OS === 'web' ? 'polite' : undefined

/** Says the number of the results. It is empty while a search runs, so the same number after another search is new too. */
function CountAnnouncement({ text }: { text: string }) {
    if (Platform.OS !== 'web') return null
    return (
        <Text aria-live="polite" className="sr-only">
            {text}
        </Text>
    )
}

function Results({ palette, isFull }: { palette: Palette; isFull: boolean }) {
    const sections = palette.sections.map((section, index) => (
        <Section key={section.title ?? index} section={section} palette={palette} />
    ))
    const List = isFull ? FullList : PaletteList
    return (
        <>
            {/* Also with no text: a screen reader can miss a live region that comes with its text in it */}
            <View aria-live={LIVE} className="px-4">
                <EmptyText text={palette.emptyText} />
            </View>
            <List {...LIST_ROLE} id={palette.listId} aria-label="Results">
                {sections}
            </List>
        </>
    )
}

type ListProps = ComponentProps<typeof ScrollView>

const PaletteList = (props: ListProps) => (
    <ScrollView keyboardShouldPersistTaps="handled" className="shrink grow-0" {...props} />
)

function FullList(props: ListProps) {
    const keyboard = useKeyboardCover(true)
    return <ScrollAboveKeyboard keyboard={keyboard} {...props} />
}

function EmptyText({ text }: { text: string }) {
    if (text === '') return null
    return <ListMessage text={text} />
}

function Section({ section, palette }: { section: SearchSection; palette: Palette }) {
    const { selected, optionId } = palette
    const rows = section.rows.map(row => (
        <ResultRow
            key={optionId(row)}
            id={optionId(row)}
            row={row}
            badge={section.showBadges ? palette.labelOf(row.package) : undefined}
            isSelected={row === selected}
            onPress={() => palette.pick(row)}
            onPointerMove={() => palette.select(row)}
        />
    ))
    return (
        <View role="group" aria-label={section.title}>
            <SectionHeading title={section.title} icon={section.icon} />
            {rows}
        </View>
    )
}

function SectionHeading({ title, icon = '' }: { title?: string; icon?: string }) {
    const color = useThemeColor('muted-foreground')
    if (title === undefined) return null
    const Icon = getIcon(icon)
    return (
        <View
            testID="search-section-heading"
            className="flex-row items-center gap-2 px-4 pb-1 pt-3"
        >
            <Icon size={14} color={color} />
            <Text className="text-xs font-medium text-muted-foreground">{title}</Text>
        </View>
    )
}

interface ResultRowProps {
    id: string
    row: SearchRow
    /** The name of the package, when nothing else tells it. */
    badge: string | undefined
    isSelected: boolean
    onPress: () => void
    /** Not `onHoverIn`: a pointer that rests gets that event too, when a row appears or scrolls below it. */
    onPointerMove: () => void
}

function ResultRow({ id, row, badge, isSelected, ...events }: ResultRowProps) {
    // On web the keys move the selection and not the focus, so Tab goes past the rows
    const roleProps =
        Platform.OS === 'web'
            ? ({ role: 'option', 'aria-selected': isSelected, tabIndex: -1 } as const)
            : ({ accessibilityRole: 'button' } as const)
    return (
        <Pressable
            {...roleProps}
            {...events}
            id={id}
            className={`flex-row items-center gap-3 px-4 py-3 web:outline-none ${isSelected ? 'bg-foreground/10' : ''}`}
        >
            <View className="min-w-0 flex-1">
                <Text numberOfLines={1} className="text-base font-medium text-foreground">
                    {row.title}
                </Text>
                <Detail text={row.subtitle} className="mt-0.5 text-sm" />
            </View>
            <Detail text={row.meta} className="max-w-[30%] text-xs" />
            <Detail text={badge} className="rounded bg-foreground/10 px-2 py-0.5 text-xs" />
        </Pressable>
    )
}

function Detail({ text, className }: { text: string | undefined; className: string }) {
    if (!text) return null
    return (
        <Text numberOfLines={1} className={`text-muted-foreground ${className}`}>
            {text}
        </Text>
    )
}

interface NotesProps {
    isVisible: boolean
    notes: string[]
    /** The edge that touches the list. */
    border: 'border-t' | 'border-b'
}

function Notes({ isVisible, notes, border }: NotesProps) {
    if (!isVisible) return null
    const lines = notes.map(note => (
        <Text key={note} className="px-4 py-2 text-xs text-muted-foreground">
            {note}
        </Text>
    ))
    return (
        <View aria-live={LIVE} className={notes.length > 0 ? `${border} border-border` : ''}>
            {lines}
        </View>
    )
}

/** Only with a mouse: a phone has no such keys. */
function KeyHints({ hints }: { hints: string[] }) {
    if (useCoarsePointer()) return null
    const texts = hints.map(hint => (
        <Text key={hint} className="text-xs text-muted-foreground">
            {hint}
        </Text>
    ))
    return (
        <View
            aria-hidden
            className="flex-row flex-wrap gap-x-4 gap-y-1 border-t border-border px-4 py-2"
        >
            {texts}
        </View>
    )
}
