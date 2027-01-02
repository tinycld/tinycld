import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { useSurfaceShadow } from '@tinycld/core/client/ui/overlay/surface-shadow'
import {
    type Placement,
    Popover,
    type PopoverAnchor,
    type PopoverPresentation,
    placeSubmenu,
    type Rect,
    type SheetSide,
    type Size,
    usePopoverContext,
} from '@tinycld/core/client/ui/popover'
import { Check, ChevronRight, type LucideIcon } from 'lucide-react-native'
import React, {
    createContext,
    type Dispatch,
    type ReactElement,
    type ReactNode,
    type SetStateAction,
    useCallback,
    useContext,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
} from 'react'
import { createPortal } from 'react-dom'
import { Platform, Pressable, Text, View, type ViewInstance } from 'react-native'

/**
 * A list of commands on a Popover: `role="menu"`, arrow keys and typeahead,
 * one submenu level, and rows that close the whole surface when chosen. On
 * the mobile breakpoint the same rows render in a Sheet, hanging from the edge
 * nearest the trigger.
 *
 * Rows are props, not children: a row is a label with an icon, a shortcut
 * and a state, and a sheet must be able to draw the same row as a touch
 * target. `Menu.Custom` holds the rare widget (a color grid) a menu mixes in.
 */
export interface MenuProps {
    /** The element that opens the menu. Cloned with `onPress` and a ref. */
    trigger?: ReactElement
    /** For a controlled menu with no trigger of its own: a ref or a point. */
    anchor?: PopoverAnchor
    isOpen?: boolean
    onOpenChange?: (open: boolean) => void
    /** Close when the path changes (the default). See Dialog's `closesOnNavigate`. */
    closesOnNavigate?: boolean
    placement?: Placement
    /** `auto` is a sheet on the mobile breakpoint. Pin `popover` for two or three rows beside their trigger. */
    presentation?: PopoverPresentation
    width?: number
    /** Title of the sheet the menu becomes on a phone. */
    title?: string
    /** The name for a screen reader. Default: `title`, then the name of the trigger. See Popover's `label`. */
    label?: string
    /**
     * The edge that sheet rests on. Defaults to the edge nearest the trigger,
     * derived from the measured anchor; pass a side to override that.
     */
    sheetSide?: SheetSide
    className?: string
    testID?: string
    children: ReactNode
}

interface MenuContextValue {
    /** Which submenu is open. One at a time: opening a sibling closes the other. */
    activeSubId: string | null
    setActiveSubId: Dispatch<SetStateAction<string | null>>
}

const MenuContext = createContext<MenuContextValue | null>(null)

function useMenuContext(): MenuContextValue {
    const ctx = useContext(MenuContext)
    if (!ctx) throw new Error('Menu rows must be rendered inside <Menu>')
    return ctx
}

function MenuRoot({
    trigger,
    anchor,
    isOpen,
    onOpenChange,
    closesOnNavigate,
    placement = 'bottom-start',
    presentation = 'auto',
    width,
    title,
    label,
    sheetSide,
    className,
    testID,
    children,
}: MenuProps) {
    const [activeSubId, setActiveSubId] = useState<string | null>(null)
    const handleOpenChange = useCallback(
        (next: boolean) => {
            // A reopened menu must not flash the submenu from its last session.
            if (!next) setActiveSubId(null)
            onOpenChange?.(next)
        },
        [onOpenChange]
    )
    const context = useMemo(() => ({ activeSubId, setActiveSubId }), [activeSubId])

    return (
        <Popover
            trigger={trigger}
            anchor={anchor}
            isOpen={isOpen}
            onOpenChange={handleOpenChange}
            closesOnNavigate={closesOnNavigate}
            placement={placement}
            presentation={presentation}
            width={width}
            title={title}
            label={label}
            sheetSide={sheetSide}
            sheetContentClassName="pb-2"
            className={className}
            testID={testID}
            role="menu"
            focus="none"
            onKeyDown={handleMenuKeyDown}
        >
            <MenuContext.Provider value={context}>{children}</MenuContext.Provider>
        </Popover>
    )
}

// ── Keyboard ──

const ROW_SELECTOR = '[role="menuitem"], [role="menuitemcheckbox"]'
// A disabled row that the keys still reach, because its text says why it is disabled
const REASON_MARK = 'data-has-reason'

/**
 * Roving focus for the rows of whichever menu surface holds focus — the root
 * or an open submenu, both `role="menu"`. Arrow keys wrap, Home and End jump,
 * a printable character jumps to the next row starting with it. Enter and
 * Space are the row's own business.
 */
function handleMenuKeyDown(event: KeyboardEvent) {
    if (Platform.OS !== 'web') return
    const surface = event.currentTarget as HTMLElement
    const active = document.activeElement as HTMLElement | null
    // A search field inside the menu owns its own keys: typing must not
    // become typeahead, and the arrows must not leave the caret. ArrowDown has
    // no use in a field of one line, and it is the only way to the rows: they
    // are no Tab stops. While an IME is open, the arrow picks a word in it.
    const leavesField =
        event.key === 'ArrowDown' && event.target instanceof HTMLInputElement && !event.isComposing
    if (isEditable(event.target) && !leavesField) return
    const isPrintable = event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey
    // Also a letter that no row starts with: the page below would run its one-key shortcut. Not Space: React reads the
    // key above this node, and the row stops it there
    if (isPrintable && event.key !== ' ') event.stopPropagation()
    // In a sheet, the focus can be on its close button, which is outside the menu
    const scope =
        active?.closest<HTMLElement>('[role="menu"]') ??
        surface.querySelector<HTMLElement>('[role="menu"]') ??
        surface
    const rows = Array.from(scope.querySelectorAll<HTMLElement>(ROW_SELECTOR)).filter(
        row =>
            row.closest('[role="menu"]') === scope &&
            (row.getAttribute('aria-disabled') !== 'true' || row.hasAttribute(REASON_MARK))
    )
    if (rows.length === 0) return
    const index = active ? rows.indexOf(active) : -1

    // A key the menu answers is the menu's: it must not also reach the
    // screen's shortcuts (a list's j/k) through the window listener.
    const focusAt = (next: number) => {
        event.preventDefault()
        event.stopPropagation()
        rows[(next + rows.length) % rows.length]?.focus()
    }

    switch (event.key) {
        case 'ArrowDown':
            return focusAt(index + 1)
        case 'ArrowUp': {
            const field = index === 0 ? fieldAbove(scope, rows[0]) : undefined
            if (field === undefined) return focusAt(index === -1 ? rows.length - 1 : index - 1)
            event.preventDefault()
            event.stopPropagation()
            field.focus()
            return
        }
        case 'Home':
            return focusAt(0)
        case 'End':
            return focusAt(rows.length - 1)
    }

    if (isPrintable) {
        const wanted = event.key.toLowerCase()
        for (let step = 1; step <= rows.length; step += 1) {
            const candidate = rows[(index + step) % rows.length]
            if (candidate.textContent?.trim().toLowerCase().startsWith(wanted)) {
                focusAt(index + step)
                return
            }
        }
    }
}

/** The search field above the first row. ArrowDown left it, so ArrowUp goes back. */
function fieldAbove(scope: HTMLElement, first: HTMLElement): HTMLInputElement | undefined {
    if (Platform.OS !== 'web') return undefined
    return Array.from(scope.querySelectorAll('input')).find(
        field =>
            field.closest('[role="menu"]') === scope &&
            (field.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    )
}

function isEditable(target: EventTarget | null): boolean {
    if (Platform.OS !== 'web' || !(target instanceof HTMLElement)) return false
    return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
}

// ── Rows ──

export interface MenuItemProps {
    label: string
    /** A second, muted line under the label (why a row is disabled, what it does). */
    description?: string
    icon?: LucideIcon
    /** Any leading node; takes precedence over `icon` and `colorDot`. */
    leading?: ReactNode
    colorDot?: string
    onSelect?: () => void
    /** Renders the row as a link on web; `onSelect` still runs on a plain click. */
    href?: string
    /** Shown right-aligned, as written (`⌘B`). */
    shortcut?: string
    /** A check mark: the current choice among alternatives. */
    isSelected?: boolean
    isDisabled?: boolean
    /**
     * `description` says why the row is disabled. The row then takes the focus of the keys, so that a person with no
     * pointer can read the reason. The keys do nothing on it.
     */
    isReasonDescribed?: boolean
    isDestructive?: boolean
    /** Levels of leading space before the leading node, to show a hierarchy. */
    indent?: number
    /** Stable identity for tests when labels are not unique. */
    testID?: string
}

function MenuItem({
    label,
    description,
    icon,
    leading,
    colorDot,
    onSelect,
    href,
    shortcut,
    isSelected = false,
    isDisabled = false,
    isReasonDescribed = false,
    isDestructive = false,
    indent,
    testID,
}: MenuItemProps) {
    const { close, focusTrigger } = usePopoverContext()
    // The focus goes to the trigger first: this row leaves the page as the
    // menu closes, and a dialog the row opens keeps whatever held the focus
    // to hand it back on close.
    const select = useCallback(() => {
        focusTrigger()
        onSelect?.()
        close()
    }, [focusTrigger, onSelect, close])
    return (
        <MenuRow
            rowRole="menuitem"
            label={label}
            description={description}
            leading={<RowLeading icon={icon} leading={leading} colorDot={colorDot} />}
            trailing={<RowTrailing shortcut={shortcut} isChecked={isSelected} />}
            onActivate={select}
            href={href}
            isDisabled={isDisabled}
            hasReason={isDisabled && isReasonDescribed}
            isDestructive={isDestructive}
            indent={indent}
            testID={testID}
        />
    )
}

export interface MenuCheckboxItemProps {
    label: string
    isChecked: boolean
    onToggle: () => void
    colorDot?: string
    isDisabled?: boolean
    testID?: string
}

/** A row that toggles and stays open, for filters and view options. */
function MenuCheckboxItem({
    label,
    isChecked,
    onToggle,
    colorDot,
    isDisabled = false,
    testID,
}: MenuCheckboxItemProps) {
    return (
        <MenuRow
            rowRole="menuitemcheckbox"
            isChecked={isChecked}
            label={label}
            leading={<CheckboxSwatch colorDot={colorDot} isChecked={isChecked} />}
            trailing={<RowTrailing isChecked={isChecked} />}
            onActivate={onToggle}
            isDisabled={isDisabled}
            testID={testID}
        />
    )
}

function CheckboxSwatch({ colorDot, isChecked }: { colorDot?: string; isChecked: boolean }) {
    if (!colorDot) return null
    return (
        <View
            style={{
                width: 14,
                height: 14,
                borderRadius: 3,
                borderWidth: 2,
                backgroundColor: isChecked ? colorDot : 'transparent',
                borderColor: colorDot,
            }}
        />
    )
}

function RowLeading({
    icon: Icon,
    leading,
    colorDot,
}: {
    icon?: LucideIcon
    leading?: ReactNode
    colorDot?: string
}) {
    const { isSheet } = usePopoverContext()
    const mutedColor = useThemeColor('muted-foreground')
    if (leading) return <>{leading}</>
    if (Icon) return <Icon size={isSheet ? 18 : 16} color={mutedColor} />
    if (colorDot) {
        return (
            <View
                style={{
                    width: 12,
                    height: 12,
                    borderRadius: 6,
                    marginHorizontal: 2,
                    backgroundColor: colorDot,
                }}
            />
        )
    }
    return <View className={isSheet ? 'w-[18px]' : 'w-4'} />
}

function RowTrailing({ shortcut, isChecked }: { shortcut?: string; isChecked?: boolean }) {
    const primaryColor = useThemeColor('primary')
    if (isChecked) return <Check size={14} color={primaryColor} style={TRAILING_STYLE} />
    if (shortcut) {
        return (
            <Text className="text-xs text-muted-foreground pl-6" style={TRAILING_STYLE}>
                {shortcut}
            </Text>
        )
    }
    return null
}

const TRAILING_STYLE = { marginLeft: 'auto' } as const

interface MenuRowProps {
    rowRole: 'menuitem' | 'menuitemcheckbox'
    isChecked?: boolean
    label: string
    description?: string
    leading?: ReactNode
    trailing?: ReactNode
    onActivate: () => void
    href?: string
    isDisabled: boolean
    /** The disabled row stays in the order of the keys, because it says why it is disabled. */
    hasReason?: boolean
    isDestructive?: boolean
    indent?: number
    testID?: string
    /** Extra keys the row answers (a submenu trigger opens on ArrowRight). */
    onKeyDown?: (event: React.KeyboardEvent) => void
    /** Pointer hover, for a submenu trigger's hover intent. */
    onHoverIn?: () => void
    onHoverOut?: () => void
    /** Open state of the submenu this row triggers. */
    isExpanded?: boolean
    rowRef?: React.Ref<ViewInstance>
}

const ROW_CLASS = 'flex-row items-center gap-2 px-3 py-2 rounded-md mx-1'
const SHEET_ROW_CLASS = 'flex-row items-center gap-3 px-5 py-3'
// The pixel values of `gap-2` and `gap-3` above.
const ROW_GAP = 8
const SHEET_ROW_GAP = 12
const INDENT_STEP = 12

// The spacer is a flex child, so the row's gap would add to it once; the negative
// margin takes that gap back, so every level is exactly one step.
function RowIndent({ indent, gap }: { indent?: number; gap: number }) {
    // `!indent` also drops NaN and 0.
    if (!indent || indent < 0) return null
    return <View style={{ width: indent * INDENT_STEP, marginRight: -gap }} />
}

// A disabled row dims its label, icon and trailing mark. Its description stays at
// full strength: it says why the row is disabled, and dimmed muted text is
// unreadable (worst in dark mode).
const DISABLED_CLASS = 'opacity-40'

/** The row's leading or trailing node, dimmed when the row is disabled. */
function RowPart({
    isDisabled,
    isTrailing = false,
    children,
}: {
    isDisabled: boolean
    /** The wrapper takes the trailing node's push to the row's end. */
    isTrailing?: boolean
    children: ReactNode
}) {
    if (!isDisabled || !children) return <>{children}</>
    const style = isTrailing ? TRAILING_STYLE : undefined
    return (
        <View className={`${DISABLED_CLASS} flex-row items-center`} style={style}>
            {children}
        </View>
    )
}

/**
 * The row's label, and under it the muted description when there is one. A
 * row without a description draws the label alone, as it always has.
 */
function RowLabel({
    label,
    description,
    textClass,
    isDisabled,
    testID,
}: {
    label: string
    description?: string
    textClass: string
    isDisabled: boolean
    testID?: string
}) {
    const labelClass = isDisabled ? `${textClass} ${DISABLED_CLASS}` : textClass
    const labelText = (
        <Text className={labelClass} numberOfLines={1}>
            {label}
        </Text>
    )
    if (!description) return labelText
    const descriptionTestID = testID ? `${testID}-description` : undefined
    return (
        <View className="flex-shrink min-w-0">
            {labelText}
            <Text
                className="text-xs text-muted-foreground"
                numberOfLines={1}
                testID={descriptionTestID}
            >
                {description}
            </Text>
        </View>
    )
}

/**
 * One row, in whichever presentation the surface has. On web a `div` (or an
 * `a` with `href`) with a menu role, also in a sheet: React Native Web's
 * Pressable takes Space only for a button, and it has no role for a row with a
 * check mark. A pointer that
 * moves over a row focuses it, so the pointer and the arrow keys agree on which
 * row is current. Entering alone does not: the browser also fires mouseenter
 * when a row slides under a resting pointer (options that load after the open,
 * a surface that re-places), and that row must not take the focus from a
 * search field. Mousedown never steals focus from a text editor the menu acts on.
 */
function MenuRow({
    rowRole,
    isChecked,
    label,
    description,
    leading,
    trailing,
    onActivate,
    href,
    isDisabled,
    hasReason = false,
    isDestructive = false,
    indent,
    testID,
    onKeyDown,
    onHoverIn,
    onHoverOut,
    isExpanded,
    rowRef,
}: MenuRowProps) {
    const { isSheet } = usePopoverContext()
    const touchTarget = useTouchTarget()
    const activate = () => {
        if (!isDisabled) onActivate()
    }
    const textClass = `${isSheet ? 'text-[15px]' : 'text-[14px]'} ${
        isDestructive ? 'text-danger' : 'text-foreground'
    }`
    // A refused row that takes the focus shows it. Its content stays faded, so it still looks disabled
    const focusClass = hasReason ? 'focus:bg-accent' : ''
    const rowClass = `${isSheet ? `${SHEET_ROW_CLASS} ${touchTarget}` : ROW_CLASS} ${
        isDisabled ? focusClass : 'hover:bg-accent focus:bg-accent'
    } web:outline-none web:cursor-pointer`
    const content = (
        <>
            <RowIndent indent={indent} gap={isSheet ? SHEET_ROW_GAP : ROW_GAP} />
            <RowPart isDisabled={isDisabled}>{leading}</RowPart>
            <RowLabel
                label={label}
                description={description}
                textClass={textClass}
                isDisabled={isDisabled}
                testID={testID}
            />
            <RowPart isDisabled={isDisabled} isTrailing>
                {trailing}
            </RowPart>
        </>
    )

    if (Platform.OS === 'web') {
        // WebKit sends move events with no movement after a scroll or a
        // reflow puts a row under a resting pointer; only a real move focuses.
        const focusOnPointerMove = (
            e: React.PointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>
        ) => {
            const isRealMove = e.movementX !== 0 || e.movementY !== 0
            if (!isRealMove) return
            if (document.activeElement !== e.currentTarget) e.currentTarget.focus()
        }
        const shared = {
            'aria-disabled': isDisabled || undefined,
            [REASON_MARK]: hasReason || undefined,
            'aria-haspopup': isExpanded === undefined ? undefined : ('menu' as const),
            'aria-expanded': isExpanded,
            'data-testid': testID,
            className: rowClass,
            style: { display: 'flex', cursor: isDisabled ? 'default' : 'pointer' } as const,
            onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
            onMouseEnter: onHoverIn,
            onMouseLeave: onHoverOut,
            // A finger that moves scrolls the rows, and points at none
            onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
                if (e.pointerType !== 'touch') focusOnPointerMove(e)
            },
            onMouseMove: focusOnPointerMove,
        }
        // The surface is portaled, but React still bubbles its clicks up the
        // component tree, so a menu inside a pressable row would also press
        // the row. A native Pressable row stops its own click; this does too.
        const handleClick = (e: React.MouseEvent) => {
            e.stopPropagation()
            activate()
        }
        // Space as well as Enter: both activate per ARIA, and Space would
        // otherwise scroll the surface.
        const handleKeyDown = (e: React.KeyboardEvent) => {
            onKeyDown?.(e)
            if (e.defaultPrevented) return
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                activate()
            }
        }
        if (href) {
            return (
                <a
                    ref={rowRef as unknown as React.Ref<HTMLAnchorElement>}
                    href={href}
                    role="menuitem"
                    tabIndex={-1}
                    onKeyDown={handleKeyDown}
                    {...shared}
                    style={{ ...shared.style, textDecoration: 'none', color: 'inherit' }}
                    onClick={e => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey) {
                            e.stopPropagation()
                            return
                        }
                        e.preventDefault()
                        handleClick(e)
                    }}
                >
                    {content}
                </a>
            )
        }
        // Two literal roles rather than one variable: the a11y lint reads the
        // role off the element to know the div is interactive.
        if (rowRole === 'menuitemcheckbox') {
            return (
                <div
                    ref={rowRef as unknown as React.Ref<HTMLDivElement>}
                    role="menuitemcheckbox"
                    aria-checked={isChecked}
                    tabIndex={-1}
                    onKeyDown={handleKeyDown}
                    onClick={handleClick}
                    {...shared}
                >
                    {content}
                </div>
            )
        }
        return (
            <div
                ref={rowRef as unknown as React.Ref<HTMLDivElement>}
                role="menuitem"
                tabIndex={-1}
                onKeyDown={handleKeyDown}
                onClick={handleClick}
                {...shared}
            >
                {content}
            </div>
        )
    }

    return (
        <Pressable
            ref={rowRef}
            onPress={activate}
            disabled={isDisabled}
            testID={testID}
            accessibilityRole="menuitem"
            accessibilityState={{ disabled: isDisabled, checked: isChecked, expanded: isExpanded }}
            onHoverIn={onHoverIn}
            onHoverOut={onHoverOut}
            className={rowClass}
        >
            {content}
        </Pressable>
    )
}

// ── Structure ──

function MenuSection({
    label,
    children,
    testID,
}: {
    label: string
    children: ReactNode
    testID?: string
}) {
    const { isSheet } = usePopoverContext()
    // A screen reader announces the rows as one named group, so a row's
    // heading is heard with it. Roving focus still finds the rows: it reads
    // every row under the menu, not only its direct children.
    return (
        <View role="group" aria-label={label}>
            <Text
                testID={testID}
                className={`uppercase text-muted-foreground ${isSheet ? 'px-5 pt-3 pb-1' : 'px-3 py-1'}`}
                style={{ fontSize: 11, fontWeight: '600', letterSpacing: 0.5 }}
            >
                {label}
            </Text>
            {children}
        </View>
    )
}

function MenuSeparator() {
    return <View className="h-px bg-border my-1" />
}

/** A widget among rows: a color grid, a search field. Prefer a Popover when nothing is a row. */
function MenuCustom({ children, className }: { children: ReactNode; className?: string }) {
    return <View className={className ?? 'px-2 py-1'}>{children}</View>
}

// ── Submenu ──

// Time for the cursor to cross the gap between a trigger row and its submenu
// diagonally before the close timer fires. Below ~80ms feels snippy, above
// ~180ms sluggish.
const SUB_HOVER_CLOSE_MS = 120

export interface MenuSubProps {
    label: string
    icon?: LucideIcon
    leading?: ReactNode
    isDisabled?: boolean
    testID?: string
    children: ReactNode
}

/**
 * One level of nesting. Opens on hover, click, Enter, Space and ArrowRight;
 * closes on ArrowLeft, on hovering away, or when a sibling opens. In a sheet
 * the rows render inline under a section heading — a phone has no hover and
 * no room for a second column.
 */
function MenuSub({ label, icon, leading, isDisabled = false, testID, children }: MenuSubProps) {
    const { isSheet } = usePopoverContext()
    if (isSheet) {
        return (
            <MenuSection label={label} testID={testID}>
                {children}
            </MenuSection>
        )
    }
    return (
        <OpenableSub
            label={label}
            icon={icon}
            leading={leading}
            isDisabled={isDisabled}
            testID={testID}
        >
            {children}
        </OpenableSub>
    )
}

function OpenableSub({ label, icon, leading, isDisabled = false, testID, children }: MenuSubProps) {
    const id = useId()
    const { activeSubId, setActiveSubId } = useMenuContext()
    const isOpen = activeSubId === id
    const [rowRect, setRowRect] = useState<Rect | null>(null)
    const rowRef = useRef<ViewInstance | null>(null)
    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const mutedColor = useThemeColor('muted-foreground')

    const cancelClose = useCallback(() => {
        if (closeTimer.current != null) {
            clearTimeout(closeTimer.current)
            closeTimer.current = null
        }
    }, [])
    useEffect(() => cancelClose, [cancelClose])

    const open = useCallback(() => {
        if (isDisabled) return
        cancelClose()
        const node = rowRef.current
        if (Platform.OS === 'web' && node) {
            const rect = (node as unknown as HTMLElement).getBoundingClientRect()
            setRowRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height })
        } else if (node) {
            node.measureInWindow((x, y, width, height) => setRowRect({ x, y, width, height }))
        }
        setActiveSubId(id)
    }, [isDisabled, cancelClose, id, setActiveSubId])

    // Only clears the active id if it is OURS: a delayed close from this
    // submenu must not stomp a sibling that has just opened.
    const close = useCallback(() => {
        setActiveSubId(prev => (prev === id ? null : prev))
    }, [id, setActiveSubId])

    const scheduleClose = useCallback(() => {
        cancelClose()
        closeTimer.current = setTimeout(() => {
            close()
            closeTimer.current = null
        }, SUB_HOVER_CLOSE_MS)
    }, [cancelClose, close])

    const panelRef = useRef<ViewInstance | null>(null)
    // The panel mounts on the state change this follows and stays hidden
    // until it is placed, so a focus that does not land now is left pending
    // for SubSurface, which serves it when the panel shows. A panel already
    // shown takes the focus at once.
    const pendingFocus = useRef(false)
    const focusFirstRow = () => {
        if (Platform.OS !== 'web') return
        pendingFocus.current = !focusFirstPanelRow(panelRef)
    }

    return (
        <>
            <MenuRow
                rowRole="menuitem"
                rowRef={rowRef}
                label={label}
                leading={<RowLeading icon={icon} leading={leading} />}
                trailing={<ChevronRight size={14} color={mutedColor} style={TRAILING_STYLE} />}
                // Open, never toggle: a pointer hovers the row open before it
                // clicks, so a toggling click would close what the hover opened.
                onActivate={() => {
                    open()
                    focusFirstRow()
                }}
                isDisabled={isDisabled}
                isExpanded={isOpen}
                testID={testID}
                onHoverIn={open}
                onHoverOut={scheduleClose}
                onKeyDown={e => {
                    if (e.key === 'ArrowRight') {
                        e.preventDefault()
                        open()
                        focusFirstRow()
                    }
                }}
            />
            <SubSurface
                label={label}
                panelRef={panelRef}
                pendingFocus={pendingFocus}
                isOpen={isOpen}
                rowRect={rowRect}
                onHoverIn={cancelClose}
                onHoverOut={scheduleClose}
                onCloseKey={() => {
                    close()
                    if (Platform.OS !== 'web') return
                    ;(rowRef.current as unknown as HTMLElement | null)?.focus?.()
                }}
            >
                {children}
            </SubSurface>
        </>
    )
}

/** Focus the panel's first row; whether the focus landed (a hidden panel takes none). */
function focusFirstPanelRow(panelRef: React.MutableRefObject<ViewInstance | null>) {
    if (Platform.OS !== 'web') return false
    const panel = panelRef.current as unknown as HTMLElement | null
    const row = panel?.querySelector<HTMLElement>(ROW_SELECTOR)
    if (!row) return false
    row.focus()
    return document.activeElement === row
}

function SubSurface({
    label,
    panelRef,
    pendingFocus,
    isOpen,
    rowRect,
    onHoverIn,
    onHoverOut,
    onCloseKey,
    children,
}: {
    label: string
    panelRef: React.MutableRefObject<ViewInstance | null>
    /** Raised by an activation of the row: focus the first row once the panel shows. */
    pendingFocus: React.MutableRefObject<boolean>
    isOpen: boolean
    rowRect: Rect | null
    onHoverIn: () => void
    onHoverOut: () => void
    onCloseKey: () => void
    children: ReactNode
}) {
    const { surfaceRect, subSlot } = usePopoverContext()
    const viewportWidth = useWindowSizeStore(s => s.width)
    const viewportHeight = useWindowSizeStore(s => s.height)
    const insets = useDeviceInsets()
    const [size, setSize] = useState<Size | null>(null)
    const shadow = useSurfaceShadow(24)

    // DOM listeners rather than props: RN's View types have neither mouse
    // nor key handlers, and only web needs them.
    const handlers = useRef({ onHoverIn, onHoverOut, onCloseKey })
    handlers.current = { onHoverIn, onHoverOut, onCloseKey }
    useEffect(() => {
        if (Platform.OS !== 'web' || !isOpen) return
        const node = panelRef.current as unknown as HTMLElement | null
        if (!node) return
        const enter = () => handlers.current.onHoverIn()
        const leave = () => handlers.current.onHoverOut()
        const key = (e: KeyboardEvent) => {
            if (e.key !== 'ArrowLeft') return
            e.preventDefault()
            e.stopPropagation()
            handlers.current.onCloseKey()
        }
        node.addEventListener('mouseenter', enter)
        node.addEventListener('mouseleave', leave)
        node.addEventListener('keydown', key)
        return () => {
            node.removeEventListener('mouseenter', enter)
            node.removeEventListener('mouseleave', leave)
            node.removeEventListener('keydown', key)
        }
    }, [isOpen, panelRef])

    const isShown = Boolean(surfaceRect && rowRect && size)
    // Tried when the panel opens and again when it shows: focus() does
    // nothing while it is hidden, and an environment with no layout never
    // shows it. Served once; a close drops a request not yet served.
    useEffect(() => {
        if (!isOpen) {
            pendingFocus.current = false
            return
        }
        if (Platform.OS !== 'web' || !pendingFocus.current) return
        if (focusFirstPanelRow(panelRef) || isShown) pendingFocus.current = false
    }, [isOpen, isShown, panelRef, pendingFocus])

    if (!isOpen) return null

    // Window coordinates from the pure function, then converted into the
    // parent surface's box (its border is outside the padding box the slot
    // sits in, hence the 1px).
    const placedStyle =
        surfaceRect && rowRect
            ? (() => {
                  const { top, left } = placeSubmenu({
                      parent: surfaceRect,
                      row: rowRect,
                      size,
                      viewport: { width: viewportWidth, height: viewportHeight },
                      insets,
                  })
                  return {
                      top: top - surfaceRect.y - 1,
                      left: left - surfaceRect.x - 1,
                      opacity: size ? 1 : 0,
                  }
              })()
            : { opacity: 0 }
    // As the root surface: on web an unplaced panel is also `visibility:
    // hidden`, so it takes no clicks and no focus at its unplaced spot while
    // keeping the layout box onLayout measures. Native keeps opacity alone.
    const panelClassName = `absolute min-w-[200px] border border-border bg-background rounded-lg py-1 ${isShown ? '' : 'web:invisible'}`

    const panel = (
        <View
            ref={panelRef}
            role="menu"
            aria-label={label}
            onLayout={e => {
                const { width, height } = e.nativeEvent.layout
                setSize(prev =>
                    prev?.width === width && prev.height === height ? prev : { width, height }
                )
            }}
            className={panelClassName}
            style={[shadow, placedStyle, { zIndex: 50 }]}
        >
            {children}
        </View>
    )

    // On web the panel leaves the scroll region (which clips and traps it)
    // for the slot beside it, staying a DOM descendant of the surface so an
    // outside-press check still reads a submenu click as inside.
    if (Platform.OS !== 'web') return panel
    if (!subSlot) return null
    return createPortal(panel, subSlot)
}

const Menu = Object.assign(MenuRoot, {
    Item: MenuItem,
    CheckboxItem: MenuCheckboxItem,
    Section: MenuSection,
    Separator: MenuSeparator,
    Custom: MenuCustom,
    Sub: MenuSub,
})

export { Menu }
