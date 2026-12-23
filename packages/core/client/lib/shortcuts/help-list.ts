import { log } from '@tinycld/core/client/lib/logger'
import { create } from '@tinycld/core/client/lib/store'
import { firingRank, isScopeActive, pickFiring } from './matcher'
import { nextScopeId, topScopeEntry } from './scopes'
import type { Shortcut } from './types'

interface HelpState {
    isOpen: boolean
    /**
     * The first scope id the overlay itself can own, read when it opens. The
     * overlay is a Dialog, whose `LayerEscape` pushes a `modal` scope after
     * this, so judging the list against the stack below this id leaves out the
     * overlay's own entry — which would otherwise shadow every key of the
     * screen the user asked about.
     */
    scopeFloor: number | null
    open: () => void
    close: () => void
    toggle: () => void
}

export const useShortcutHelpStore = create<HelpState>(set => ({
    isOpen: false,
    scopeFloor: null,
    open: () => set({ isOpen: true, scopeFloor: nextScopeId() }),
    close: () => set({ isOpen: false, scopeFloor: null }),
    toggle: () =>
        set(s =>
            s.isOpen
                ? { isOpen: false, scopeFloor: null }
                : { isOpen: true, scopeFloor: nextScopeId() }
        ),
}))

export function useShortcutHelp() {
    return useShortcutHelpStore()
}

/**
 * The shortcuts the help overlay lists, by group. `floor` is the store's
 * `scopeFloor`: activity is judged against the scope stack below it, or the
 * live stack when it is null.
 */
export function helpGroups(
    shortcuts: ReadonlyMap<string, Shortcut>,
    floor: number | null
): Record<string, Shortcut[]> {
    const top = topScopeEntry(floor ?? undefined)
    const byKeys = new Map<string, Shortcut[]>()
    for (const s of shortcuts.values()) {
        // The "Help" group documents how to open/close this very overlay, so
        // showing it inside the overlay is redundant.
        if (s.group === 'Help') continue
        // Only what can actually fire on the screen under the overlay. The
        // registry holds every MOUNTED screen's shortcuts, which is more than
        // the live set two ways: an inner scope shadows the screen underneath
        // (a list's keys cannot fire while a record is open), unless that
        // screen opted to stay active under it (`activeUnder`), and
        // `freezeOnBlur` keeps a departed package's screens registered.
        // Listing those advertises keys that do nothing, and duplicates every
        // entry the two screens have in common.
        if (!isScopeActive(s, top)) continue
        const sameKeys = byKeys.get(s.keys)
        if (sameKeys) sameKeys.push(s)
        else byKeys.set(s.keys, [s])
    }
    const groups: Record<string, Shortcut[]> = {}
    for (const registered of byKeys.values()) {
        const sameKeys = settleByWhen(registered)
        // Only the entry that wins these keys is listed (the matcher's rule,
        // `pickFiring`): a global whose keys an active scoped shortcut also
        // binds never fires, nor does an older active scope's shortcut whose
        // keys a newer active scope owns.
        const winner = pickFiring(sameKeys, top)
        const winningRank = winner ? firingRank(winner, top) : null
        // Two mounted instances of one component register the same entry:
        // list it one time, whether or not one of them can fire now.
        const listed = new Set<string>()
        for (const s of sameKeys) {
            if (firingRank(s, top) !== winningRank) continue
            // Left out only here, after the winner is picked, so an unlisted
            // guard still hides the keys it shadows, as the matcher does.
            if (s.isUnlisted) continue
            if (listed.has(s.description)) continue
            listed.add(s.description)
            addToGroup(groups, s)
        }
    }
    for (const key of Object.keys(groups)) {
        groups[key].sort((a, b) => a.description.localeCompare(b.description))
    }
    return groups
}

/**
 * `when` only settles a group of active registrations of the same keys: the
 * sheet lists every key, including one gated on focus (a table's row keys),
 * so a lone registration is listed whatever its `when` returns. In a group,
 * the ones that can fire now win, so a guard registered on the same keys
 * neither lists a second copy nor shadows the one that can fire. When none
 * can fire, all of them stay.
 */
function settleByWhen(sameKeys: Shortcut[]): Shortcut[] {
    if (sameKeys.length < 2) return sameKeys
    const firing = sameKeys.filter(canFireNow)
    return firing.length > 0 ? firing : sameKeys
}

/** A `when` that throws is treated as false, and logged so the bug is seen. */
function canFireNow(s: Shortcut): boolean {
    if (!s.when) return true
    try {
        return s.when()
    } catch (err) {
        log.warn('shortcuts.help', 'a shortcut when() threw; it counts as false', {
            id: s.id,
            error: err instanceof Error ? err.message : String(err),
        })
        return false
    }
}

function addToGroup(groups: Record<string, Shortcut[]>, s: Shortcut) {
    const key = s.group ?? 'General'
    if (!groups[key]) groups[key] = []
    groups[key].push(s)
}
