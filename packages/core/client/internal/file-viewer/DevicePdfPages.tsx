import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { PdfPassword } from '@tinycld/core/client/internal/file-viewer/PdfPassword'
import { type PdfLink, pdfLinkOf } from '@tinycld/core/client/internal/file-viewer/pdf-link'
import { useDevicePdf } from '@tinycld/core/client/internal/file-viewer/use-device-pdf'
import type { OnUnreadable } from '@tinycld/core/client/internal/file-viewer/use-pdf-file'
import { log } from '@tinycld/core/client/lib/logger'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { useState } from 'react'
import { Linking, Text, View } from 'react-native'
import Pdf from 'react-native-pdf'

const FILL = { flex: 1 }
const Waiting = () => <LoadingState />

interface DevicePdfPagesProps {
    /** A file of the device. The library never gets an address of a server. */
    path: string
    onPasswordCancel?: () => void
    onUnreadable?: OnUnreadable
}

/** The pages of a PDF on a device, with zoom by two fingers. Only through `PdfCanvasViewer`. */
export function DevicePdfPages({ path, onPasswordCancel, onUnreadable }: DevicePdfPagesProps) {
    const pdf = useDevicePdf({ onPasswordCancel, onUnreadable })
    const [link, setLink] = useState<PdfLink | null>(null)
    const [isRefused, setRefused] = useState(false)
    const pressLink = (url: string) => {
        const found = pdfLinkOf(url)
        setLink(found)
        setRefused(found === null)
    }
    const showPage = (page: number, count: number) => {
        setRefused(false)
        pdf.showPage(page, count)
    }
    if (pdf.sentence !== null) return <Sentence text={pdf.sentence} />
    if (pdf.isAsking) {
        return (
            <PdfPassword
                isWrong={pdf.isWrong}
                onPassword={pdf.openWith}
                onCancel={pdf.cancelPassword}
            />
        )
    }
    return (
        <View className="flex-1">
            <PageNumber page={pdf.page} count={pdf.count} />
            <RefusedLink isVisible={isRefused} />
            <Pdf
                // Another password loads the file again only in a new view
                key={pdf.attempt}
                source={{ uri: path }}
                password={pdf.password}
                // The library loads nothing here. Its default accepts each certificate
                trustAllCerts={false}
                style={FILL}
                renderActivityIndicator={Waiting}
                onLoadComplete={count => pdf.showPage(1, count)}
                onPageChanged={showPage}
                onError={pdf.fail}
                onPressLink={pressLink}
            />
            <LinkQuestion link={link} onClose={() => setLink(null)} />
        </View>
    )
}

function Sentence({ text }: { text: string }) {
    return (
        <View className="flex-1 items-center justify-center p-8">
            <Text accessibilityRole="alert" className="text-center text-foreground">
                {text}
            </Text>
        </View>
    )
}

function RefusedLink({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text accessibilityRole="alert" className="py-1 text-center text-xs text-foreground">
            This link cannot open from here.
        </Text>
    )
}

function PageNumber({ page, count }: { page: number; count: number }) {
    if (count === 0) return null
    return (
        <Text
            accessibilityLiveRegion="polite"
            className="py-1 text-center text-xs text-muted-foreground"
        >
            {`Page ${page} of ${count}`}
        </Text>
    )
}

/** The whole host, or the whole address of a mail. */
function questionOf(link: PdfLink | null): string | undefined {
    if (link === null) return undefined
    return link.kind === 'mail' ? `It starts a mail to ${link.to}.` : `It goes to ${link.to}.`
}

function LinkQuestion({ link, onClose }: { link: PdfLink | null; onClose: () => void }) {
    const open = () => {
        onClose()
        if (link === null) return
        // No line has the address: it is a part of the text of a user
        Linking.openURL(link.url).catch(() =>
            log.info('core.pdf', 'the device did not open a link')
        )
    }
    return (
        <ConfirmDialog
            isOpen={link !== null}
            onClose={onClose}
            onConfirm={open}
            title="Open this link?"
            message={questionOf(link)}
            confirmLabel="Open"
            requiresServer={false}
        />
    )
}
