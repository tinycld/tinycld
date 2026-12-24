import type { SlotEntry } from 'ferrobase:packages'
import { useQueries } from '@tanstack/react-query'
import { isComposingKey } from '@tinycld/core/client/internal/lib/is-composing-key'
import {
    type LoadedSearch,
    loadSearch,
    searchEntryOf,
} from '@tinycld/core/client/internal/lib/search/registry'
import { listText, resultNotes } from '@tinycld/core/client/internal/lib/search/search-texts'
import { useSearchResults } from '@tinycld/core/client/internal/lib/search/use-search-results'
import { useSelectedRow } from '@tinycld/core/client/internal/lib/search/use-selected-row'
import {
    type RowKey,
    useSearchPaletteStore,
} from '@tinycld/core/client/internal/lib/stores/search-palette-store'
import {
    buildSections,
    type SearchPackage,
} from '@tinycld/core/shared/internal/lib/search/build-sections'
import { chipsToText, createPickQueue } from '@tinycld/core/shared/internal/lib/search/chip-text'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
    AccessibilityInfo,
    Platform,
    type TextInputInstance,
    type TextInputKeyPressEvent,
} from 'react-native'

/** The hook of a package that opens its rows. */
export interface GivenActions extends Pick<LoadedSearch, 'useSearchActions'> {
    name: string
    entry: SlotEntry<unknown>
}

/** What each package gives to the search. A package that did not load has its query in the state of an error. */
function useLoadedSearches(packages: SearchPackage[]) {
    return useQueries({
        queries: packages.map(({ name }) => ({
            // The first part is the text in the log of a failure, so it has the name
            queryKey: [`core.search.load.${name}`],
            queryFn: () => loadSearch(name),
            staleTime: Number.POSITIVE_INFINITY,
            structuralSharing: false,
            networkMode: 'always' as const,
        })),
    })
}

/** Speaks a new text on native. On web the live regions of the search do it. */
function useNativeAnnouncement(text: string): void {
    useEffect(() => {
        if (Platform.OS === 'web' || text === '') return
        AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })
    }, [text])
}

function groupByPackage(rows: readonly SearchRow[]): Record<string, SearchRow[]> {
    const groups: Record<string, SearchRow[]> = {}
    for (const row of rows) {
        const group = groups[row.package] ?? []
        group.push(row)
        groups[row.package] = group
    }
    return groups
}

const countText = (count: number) => (count === 1 ? '1 result' : `${count} results`)

/** The keys that work now. The `:` and the ⌫ show only when they do something. */
function keyHintsOf(fieldText: string, chips: string[], packages: SearchPackage[]): string[] {
    const typed = fieldText.trim().toLowerCase()
    const pending = packages.find(({ name }) => name === typed && !chips.includes(name))
    const lastChip = packages.find(({ name }) => fieldText === '' && name === chips.at(-1))
    return [
        '↑↓ move',
        '↵ open',
        ...(pending ? [`: scope to ${pending.name}`] : []),
        ...(lastChip ? [`⌫ remove ${lastChip.label}`] : []),
        'Esc close',
    ]
}

/** The state of the open search. It starts and ends with the dialog, so nothing goes into the next opening. */
export function useSearchPalette(installed: SearchPackage[]) {
    const { text, selected: chosen, setText, select, close } = useSearchPaletteStore()
    const loaded = useLoadedSearches(installed)
    const packages = installed.map((entry, index) => ({
        ...entry,
        label: loaded[index]?.data?.label ?? entry.label,
    }))
    const labelOf = (name: string) => packages.find(entry => entry.name === name)?.label ?? name

    const { typed, result, searchId, problem, isSearching } = useSearchResults(text, packages)
    const { chips, remainder } = typed
    const sections = buildSections(groupByPackage(result.rows), packages, chips, result.rows)
    // In the order of the screen
    const rows = sections.flatMap(section => section.rows)
    const selected = useSelectedRow({ rows, chosen, searchId })

    const listId = useId()
    const optionId = (row: RowKey) => `${listId}-${row.package}-${row.id}`
    const input = useRef<TextInputInstance>(null)

    // The queue ends with the dialog, so a row that waits cannot open in a later search
    const [picks] = useState(createPickQueue)
    const [waitsFor, setWaitsFor] = useState<string | null>(null)
    const onReady = useCallback(
        (name: string, onSelect: (row: SearchRow) => void) => {
            if (picks.register(name, onSelect)) close()
        },
        [picks, close]
    )
    const pick = (row: SearchRow) => {
        if (picks.pick(row)) {
            close()
            return
        }
        setWaitsFor(row.package)
        const load = loaded[installed.findIndex(({ name }) => name === row.package)]
        if (load?.isError) void load.refetch()
    }
    const waitsForLoad = loaded.some(
        ({ isFetching }, index) => isFetching && installed[index]?.name === waitsFor
    )
    const openNote =
        waitsFor === null || waitsForLoad ? [] : ['Could not open this result. Try again.']

    const changeText = (nextChips: string[], rest: string) => {
        picks.forget()
        setWaitsFor(null)
        setText(chipsToText(nextChips) + rest)
    }
    // The `:` makes the chip, and the user then types the space that `chipsToText` has already
    const setFieldText = (next: string) => changeText(chips, next.trimStart())
    const removeChip = (name: string) => {
        changeText(
            chips.filter(chip => chip !== name),
            remainder
        )
        // On web a press moves the focus to the chip, which goes away
        input.current?.focus()
    }
    const moveSelection = (step: 1 | -1) => {
        if (selected === undefined) return
        const next = rows[(rows.indexOf(selected) + step + rows.length) % rows.length]
        if (next === undefined) return
        select(next)
        // The keys come only on web. Each row is already on the page.
        if (Platform.OS === 'web') {
            document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' })
        }
    }
    const onKeyPress = (event: TextInputKeyPressEvent) => {
        const native = event.nativeEvent as Partial<KeyboardEvent>
        if (isComposingKey(native)) return
        const lastChip = chips.at(-1)
        if (native.key === 'ArrowDown') moveSelection(1)
        else if (native.key === 'ArrowUp') moveSelection(-1)
        else if (native.key === 'Backspace' && remainder === '' && lastChip) removeChip(lastChip)
        else return
        event.preventDefault()
    }

    const emptyText = listText({ problem, isSearching, result })
    const notes = [...openNote, ...resultNotes(result, labelOf)]
    const count = rows.length === 0 ? [] : [countText(rows.length)]
    useNativeAnnouncement(isSearching ? '' : [emptyText, ...count, ...notes].join(' ').trim())

    return {
        actions: installed.flatMap(({ name }, index): GivenActions[] => {
            const data = loaded[index]?.data
            const entry = searchEntryOf(name)
            if (!data || !entry) return []
            return [{ name, entry, useSearchActions: data.useSearchActions }]
        }),
        onReady,
        chips: chips.map(name => ({ name, label: labelOf(name) })),
        removeChip,
        input,
        fieldText: remainder,
        setFieldText,
        onKeyPress,
        sections,
        rows,
        selected,
        select,
        pick,
        pickSelected: () => {
            if (selected) pick(selected)
        },
        listId,
        optionId,
        labelOf,
        emptyText,
        notes,
        keyHints: keyHintsOf(remainder, chips, packages),
        isSearching,
        close,
    }
}
