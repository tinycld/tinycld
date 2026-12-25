import { OverlayProvider as DrawerPortalProvider } from '@gluestack-ui/core/overlay/creator'
import { AppErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'
import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { HelpTopicView } from '@tinycld/core/client/internal/components/help/HelpTopicView'
import {
    packageHelpTitle,
    UNKNOWN_TOPIC,
} from '@tinycld/core/client/internal/components/help/help-texts'
import { PackageTopicList } from '@tinycld/core/client/internal/components/help/PackageTopicList'
import { RootErrorBoundary } from '@tinycld/core/client/internal/components/RootErrorBoundary'
import { ListMessage } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useHelpStore } from '@tinycld/core/client/internal/lib/help/store'
import { useHelpGroup, useHelpTopic } from '@tinycld/core/client/internal/lib/help/use-help-topics'
import { focusHelpOpener, noteHelpOpener } from '@tinycld/core/client/internal/lib/layer-opener'
import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import {
    Drawer,
    DrawerBackdrop,
    DrawerBody,
    DrawerCloseButton,
    DrawerContent,
    DrawerFooter,
    DrawerHeader,
} from '@tinycld/core/client/ui/drawer'
import { OverlayPortal } from '@tinycld/core/client/ui/overlay'
import { ArrowLeft, X } from 'lucide-react-native'
import { Platform, Pressable, Text } from 'react-native'

interface HelpDrawerProps {
    /** Off where the pages of the help cannot open, such as in the setup of a new server. */
    hasReadAllLink?: boolean
}

/** The help beside the page. The frame of the app mounts it one time, and `openHelp` opens it. */
export function HelpDrawer({ hasReadAllLink = true }: HelpDrawerProps) {
    const isOpen = useHelpStore(state => state.isOpen)
    // The hooks below ask the server for the values of the help, so they wait for the first opening
    if (!isOpen) return null
    // A drawer draws below each dialog, and an open dialog makes it inert. A help icon can be in a dialog, so this drawer
    // has a portal of its own in the host of the dialogs, where the last layer to open is on top.
    return (
        <OverlayPortal>
            <DrawerPortalProvider>
                <OpenDrawer hasReadAllLink={hasReadAllLink} />
            </DrawerPortalProvider>
        </OverlayPortal>
    )
}

function OpenDrawer({ hasReadAllLink }: Required<HelpDrawerProps>) {
    const close = useHelpStore(state => state.close)
    const { title, ...content } = useDrawerContent()
    // Four fifths of a phone leave too little of a line
    const size = useBreakpoint() === 'mobile' ? 'full' : 'md'
    return (
        <Drawer
            isOpen
            onClose={close}
            anchor="right"
            size={size}
            onRestoreFocus={Platform.OS === 'web' ? undefined : focusHelpOpener}
        >
            <DrawerBackdrop hasOwnClose />
            <DrawerContent aria-label={title}>
                <Header title={title} />
                <DrawerBody className="flex-1">
                    {/* The page stays when the text of a topic cannot show. The key gives another topic its own try. */}
                    <RootErrorBoundary
                        key={content.topic?.id ?? content.packageName}
                        view={AppErrorBoundary}
                    >
                        <Content {...content} />
                    </RootErrorBoundary>
                </DrawerBody>
                <ReadAllFooter isVisible={hasReadAllLink} />
            </DrawerContent>
        </Drawer>
    )
}

function useDrawerContent() {
    const mode = useHelpStore(state => state.mode)
    const topic = useHelpTopic(useHelpStore(state => state.topicId))
    const packageName = useHelpStore(state => state.packageName)
    const group = useHelpGroup(packageName ?? '')
    if (mode === 'topic') return { title: topic?.title ?? 'Help', topic, packageName: null }
    return { title: group ? packageHelpTitle(group.label) : 'Help', topic: null, packageName }
}

type ContentProps = Omit<ReturnType<typeof useDrawerContent>, 'title'>

function Content({ topic, packageName }: ContentProps) {
    if (packageName !== null) return <PackageTopicList packageName={packageName} />
    if (topic === null) return <ListMessage text={UNKNOWN_TOPIC} />
    return <HelpTopicView topic={topic} />
}

function Header({ title }: { title: string }) {
    const color = useThemeColor('muted-foreground')
    return (
        <DrawerHeader className="items-start gap-2 pb-0">
            <BackButton />
            <Text
                accessibilityRole="header"
                className="min-w-0 flex-1 text-xl font-semibold text-foreground"
            >
                {title}
            </Text>
            <DrawerCloseButton className="-mr-3 -mt-2 p-3 web:focus-visible:ring-2 web:focus-visible:ring-ring">
                <X size={20} color={color} />
            </DrawerCloseButton>
        </DrawerHeader>
    )
}

function BackButton() {
    const color = useThemeColor('muted-foreground')
    const cameFrom = useHelpStore(state => state.cameFrom)
    const back = useHelpStore(state => state.back)
    if (cameFrom === null) return null
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to package help"
            onPress={back}
            className="-ml-3 -mt-2 rounded-sm p-3 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring"
        >
            <ArrowLeft size={20} color={color} />
        </Pressable>
    )
}

function ReadAllFooter({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <DrawerFooter className="border-t border-border">
            <ReadAllLink />
        </DrawerFooter>
    )
}

function ReadAllLink() {
    const close = useHelpStore(state => state.close)
    const padding = useCoarsePointer() ? 'py-3.5' : 'py-1.5'
    const readAll = () => {
        noteHelpOpener(undefined)
        // The page can be open already, and then no change of the page closes the drawer
        close()
        openPage(appHref('help'), { action: 'navigate' })
    }
    return (
        <Pressable
            accessibilityRole="link"
            onPress={readAll}
            className={`rounded-sm ${padding} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
        >
            <Text className="text-sm text-link">Read all help</Text>
        </Pressable>
    )
}
