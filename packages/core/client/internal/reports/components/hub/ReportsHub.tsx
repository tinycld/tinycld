import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import type { ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { useHubActions } from '../../hooks/useHubActions'
import {
    HUB_TABS,
    type HubRow,
    type HubTab,
    type ReportsHubModel,
    useReportsHub,
} from '../../hooks/useReportsHub'
import { REPORT_TAP_TARGET } from '../../lib/tap-target'
import { MessageBody } from '../MessageBody'
import { ReportShareDialog } from '../share/ReportShareDialog'
import { HubList } from './HubList'
import { HubRowMenu } from './HubRowMenu'

const EMPTY: Record<HubTab, string> = {
    mine: 'You have no reports yet.',
    shared: 'No one has shared a report with you.',
    published: 'No reports are published.',
}

function emptyMessage(hub: ReportsHubModel): string {
    if (hub.view !== 'package') return EMPTY[hub.view]
    return `There are no reports from ${hub.packageLabel} that you can open.`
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

interface ReportsHubViewProps {
    hub: ReportsHubModel
    menuFor(row: HubRow): ReactNode
    banner: ReactNode
}

function ReportsHubView({ hub, menuFor, banner }: ReportsHubViewProps) {
    const breakpoint = useBreakpoint()
    const isEmpty = hub.state === 'ready' && hub.rows.length === 0
    const retry = { label: 'Retry', testID: 'reports-hub-retry', onPress: hub.retry }
    return (
        <ScrollView
            testID="reports-hub"
            className="flex-1 bg-background"
            contentContainerClassName="w-full gap-4 p-4"
        >
            <Text testID="reports-hub-heading" className="text-2xl font-semibold text-foreground">
                Reports
            </Text>
            {banner}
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
