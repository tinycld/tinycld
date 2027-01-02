import type { SlotEntry } from 'ferrobase:packages'
import { useQueries } from '@tanstack/react-query'
import type { Failure } from '@tinycld/core/client/internal/components/search/SearchFailure'
import { isComposingKey, type PressedKey } from '@tinycld/core/client/internal/lib/is-composing-key'
import { recoveryOf } from '@tinycld/core/client/internal/lib/search/load-recovery'
import { LOAD_RETRY } from '@tinycld/core/client/internal/lib/search/load-retry'
import {
    type LoadedSearch,
    loadSearch,
    searchEntryOf,
} from '@tinycld/core/client/internal/lib/search/registry'
import { listText, resultNotes } from '@tinycld/core/client/internal/lib/search/search-texts'
import { useHeldEnter } from '@tinycld/core/client/internal/lib/search/use-held-enter'
import { useSearchResults } from '@tinycld/core/client/internal/lib/search/use-search-results'
import {
    isSameRow,
    useSelectedRow,
} from '@tinycld/core/client/internal/lib/search/use-selected-row'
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
            ...LOAD_RETRY,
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

const countTextOf = (count: number) => (count === 1 ? '1 result' : `${count} results`)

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

    const { typed, typedId, result, searchId, problem, isSearching } = useSearchResults(
        text,
        packages
    )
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
        const load = loadOf(row.package)
        if (load?.isError) void load.refetch()
    }
    const loadOf = (name: string) =>
        loaded[installed.findIndex(installedOne => installedOne.name === name)]
    const waitedLoad = waitsFor === null ? undefined : loadOf(waitsFor)
    const openFailure: Failure | null =
        waitedLoad === undefined || waitedLoad.isFetching
            ? null
            : {
                  text: 'Could not open this result.',
                  // The queue still has the row, so it opens after a load that works
                  recovery: recoveryOf(() => void waitedLoad.refetch()),
              }
    const { enter, forget } = useHeldEnter({
        typedId,
        canOpen: selected !== undefined && searchId === typedId,
        isChosen: selected !== undefined && isSameRow(selected, chosen),
        isSearching,
        open: () => {
            if (selected) pick(selected)
        },
    })

    const changeText = (nextChips: string[], rest: string) => {
        forget()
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
        const native: PressedKey = event.nativeEvent
        if (isComposingKey(native)) return
        // `onSubmitEditing` comes after this one
        if (native.key !== 'Enter') forget()
        const lastChip = chips.at(-1)
        if (native.key === 'ArrowDown') moveSelection(1)
        else if (native.key === 'ArrowUp') moveSelection(-1)
        else if (native.key === 'Backspace' && remainder === '' && lastChip) removeChip(lastChip)
        else return
        event.preventDefault()
    }

    const emptyText = listText({ problem, isSearching, result })
    // A screen reader speaks these two. So not for each package that answers, and not again for the last text: only when
    // the search has its end.
    const notes = isSearching ? [] : resultNotes(result, labelOf)
    const countText = isSearching || rows.length === 0 ? '' : countTextOf(rows.length)
    const spoken = [openFailure?.text, emptyText, countText, ...notes].filter(Boolean).join(' ')
    useNativeAnnouncement(isSearching ? '' : spoken)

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
        enter,
        listId,
        optionId,
        labelOf,
        emptyText,
        countText,
        openFailure,
        notes,
        keyHints: keyHintsOf(remainder, chips, packages),
        isSearching,
        close,
    }
}
