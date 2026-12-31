import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { HelpIcon } from '@tinycld/core/client/components/help/HelpIcon'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { type ScopeOwner, useShortcutScope } from '@tinycld/core/client/lib/shortcuts/scopes'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import { type ReactNode, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { useHubActions } from '../../hooks/use-hub-actions'
import {
    HUB_TABS,
    type HubRow,
    type HubTab,
    type ReportsHubModel,
    useReportsHub,
} from '../../hooks/use-reports-hub'
import { REPORT_TAP_TARGET } from '../../lib/tap-target'
import { MessageBody } from '../MessageBody'
import { ReportShareDialog } from '../share/ReportShareDialog'
import { HubList } from './HubList'
import { HubRowMenu } from './HubRowMenu'
import { NewReportDialog } from './NewReportDialog'

const EMPTY: Record<HubTab, string> = {
    mine: 'You have no reports yet. Use New report to make one.',
    shared: 'No one has shared a report with you.',
    published: 'No reports are published.',
}

function emptyMessage(hub: ReportsHubModel): string {
    if (hub.view !== 'package') return EMPTY[hub.view]
    return `There are no reports from ${hub.packageLabel} that you can open. Use New report to make one.`
}

function TabPill({
    item,
    isSelected,
    onChange,
}: {
    item: (typeof HUB_TABS)[number]
    isSelected: boolean
    onChange: (tab: HubTab) => void
}) {
    const pillClass = isSelected ? 'border-primary bg-primary' : 'border-border'
    const textClass = isSelected ? 'text-primary-foreground' : 'text-foreground'
    return (
        <Pressable
            testID={`reports-hub-tab-${item.id}`}
            accessibilityRole="tab"
            aria-selected={isSelected}
            onPress={() => onChange(item.id)}
            className={`justify-center rounded-full border px-3 ${pillClass}`}
            style={{ minHeight: REPORT_TAP_TARGET }}
        >
            <Text className={`text-sm font-medium ${textClass}`}>{item.label}</Text>
        </Pressable>
    )
}

// A package view lists every report of the package the reader can open, so it has
// no tabs to choose between.
function Tabs({
    isVisible,
    tab,
    onChange,
}: {
    isVisible: boolean
    tab: HubTab
    onChange: (tab: HubTab) => void
}) {
    if (!isVisible) return null
    const pills = HUB_TABS.map(item => (
        <TabPill key={item.id} item={item} isSelected={item.id === tab} onChange={onChange} />
    ))
    return (
        <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-2"
            accessibilityRole="tablist"
        >
            {pills}
        </ScrollView>
    )
}

function Loading({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <View testID="reports-hub-loading">
            <LoadingState />
        </View>
    )
}

// The title and New report, with the dialog that asks what to report on
function HubHeader({ hub, scopeOwner }: { hub: ReportsHubModel; scopeOwner: ScopeOwner }) {
    // The New report dialog is a modal toggle: local UI state.
    const [isChoosing, setChoosing] = useState(false)
    const onPick = (source: string) => {
        setChoosing(false)
        hub.onNew(source)
    }
    return (
        <View className="flex-row items-center justify-between gap-2">
            <View className="flex-row items-center gap-1">
                <Text
                    testID="reports-hub-heading"
                    className="text-2xl font-semibold text-foreground"
                >
                    Reports
                </Text>
                <HelpIcon topic="core:reports" />
            </View>
            <ShortcutButton
                testID="reports-hub-new"
                label="New report"
                shortcut={{ keys: 'n', scope: 'list' }}
                scopeOwner={scopeOwner}
                onPress={() => setChoosing(true)}
                isDisabled={!hub.isCatalogReady}
            />
            <NewReportDialog
                isOpen={isChoosing}
                sources={hub.sources}
                onClose={() => setChoosing(false)}
                onPick={onPick}
            />
        </View>
    )
}

interface ReportsHubViewProps {
    hub: ReportsHubModel
    menuFor(row: HubRow): ReactNode
    banner: ReactNode
}

function ReportsHubView({ hub, menuFor, banner }: ReportsHubViewProps) {
    const breakpoint = useBreakpoint()
    const scopeOwner = useShortcutScope('list')
    const retryCatalog = {
        label: 'Retry',
        testID: 'reports-hub-catalog-retry',
        onPress: hub.retryCatalog,
    }
    const isEmpty = hub.state === 'ready' && hub.rows.length === 0
    const retry = { label: 'Retry', testID: 'reports-hub-retry', onPress: hub.retry }
    return (
        <ScrollView
            testID="reports-hub"
            className="flex-1 bg-background"
            contentContainerClassName="w-full gap-4 p-4"
        >
            <HubHeader hub={hub} scopeOwner={scopeOwner} />
            {banner}
            <MessageBody
                isVisible={hub.isCatalogError}
                testID="reports-hub-catalog-error"
                message="Could not load the kinds of report, so New report is not available"
                action={retryCatalog}
            />
            <Tabs isVisible={hub.view !== 'package'} tab={hub.tab} onChange={hub.setTab} />
            <Loading isVisible={hub.state === 'loading'} />
            <MessageBody
                isVisible={hub.state === 'error'}
                testID="reports-hub-error"
                message="Could not load reports"
                action={retry}
            />
            <MessageBody
                isVisible={isEmpty}
                testID="reports-hub-empty"
                message={emptyMessage(hub)}
            />
            <HubList
                hub={hub}
                isPhone={breakpoint === 'mobile'}
                showOwner={breakpoint === 'desktop'}
                menuFor={menuFor}
            />
        </ScrollView>
    )
}

function PackageBanner({ hub }: { hub: ReportsHubModel }) {
    if (!hub.packageName) return null
    return (
        <View
            testID="reports-hub-filter"
            className="flex-row flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-secondary px-3 py-2"
        >
            <Text className="text-sm text-foreground">{`Showing reports from ${hub.packageLabel}`}</Text>
            <Button
                testID="reports-hub-show-all"
                variant="outline"
                size="sm"
                onPress={hub.onShowAll}
            >
                <ButtonText>Show all reports</ButtonText>
            </Button>
        </View>
    )
}

export function ReportsHub() {
    const hub = useReportsHub()
    const actions = useHubActions()
    const menuFor = (row: HubRow) => (
        <HubRowMenu row={row} actions={actions} onOpen={() => hub.onOpen(row.report)} />
    )
    return (
        <>
            <DocumentTitle title="Reports" />
            <ReportsHubView hub={hub} menuFor={menuFor} banner={<PackageBanner hub={hub} />} />
            <ReportShareDialog />
        </>
    )
}
