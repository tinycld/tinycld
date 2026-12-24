import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { PdfPassword } from '@tinycld/core/client/internal/file-viewer/PdfPassword'
import { useWebStylesheet } from '@tinycld/core/client/lib/use-web-styles'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { Document, Page, PasswordResponses, pdfjs } from 'react-pdf'

// `scripts/copy-pdf-assets.mjs` writes these files
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf-viewer/worker.js'
const TEXT_LAYER = '/pdf-viewer/text-layer.css'
const ANNOTATION_LAYER = '/pdf-viewer/annotation-layer.css'

const PADDING = 16

export interface PdfPagesProps {
    file: string | Blob
    onFail: () => void
    onPasswordCancel: () => void
}

type LoadedPdf = Parameters<NonNullable<React.ComponentProps<typeof Document>['onLoadSuccess']>>[0]

interface Pages {
    count: number
    /** The height of the first page for a width of 1: a page that did not load yet takes that place. */
    ratio: number
}

/** The pages of a PDF, one below the other. For the web, and only through `PdfCanvasViewer`: `react-pdf` is large. */
export default function PdfPages({ file, onFail, onPasswordCancel }: PdfPagesProps) {
    const [pages, setPages] = useState<Pages | null>(null)
    const [width, setWidth] = useState(0)
    const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
    useWebStylesheet('pdf-text-layer', TEXT_LAYER)
    useWebStylesheet('pdf-annotation-layer', ANNOTATION_LAYER)
    const [question, setQuestion] = useState<PasswordQuestion | null>(null)
    const isMounted = useIsMounted()

    const measure = async (pdf: LoadedPdf) => {
        try {
            const { width, height } = (await pdf.getPage(1)).getViewport({ scale: 1 })
            setPages({ count: pdf.numPages, ratio: height / width })
        } catch {
            // After the unmount, the document is only gone, and the parent can have another file already
            if (isMounted.current) onFail()
        }
    }

    // For a link in the PDF. `react-pdf` itself scrolls only to a page that is drawn. The ref is necessary: the library
    // keeps the function of its first render, where `scroller` is null.
    const places = useRef<HTMLDivElement | null>(null)
    places.current = scroller
    const goToPage = ({ pageNumber }: { pageNumber: number }) =>
        places.current?.querySelector(`[data-place="${pageNumber}"]`)?.scrollIntoView()

    const waiting = (
        <WaitingPdf
            question={question}
            onPassword={password => {
                setQuestion(null)
                question?.answer(password)
            }}
            onCancel={onPasswordCancel}
        />
    )

    return (
        <View
            className="flex-1"
            onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width - 2 * PADDING)}
        >
            <div
                ref={setScroller}
                data-testid="pdf-pages"
                style={{ flex: 1, overflow: 'auto', padding: PADDING }}
            >
                <Document
                    file={file}
                    externalLinkTarget="_blank"
                    externalLinkRel="noopener noreferrer nofollow"
                    onItemClick={goToPage}
                    onPassword={(answer: PasswordQuestion['answer'], reason: number) =>
                        setQuestion({
                            answer,
                            isWrong: reason === PasswordResponses.INCORRECT_PASSWORD,
                        })
                    }
                    loading={waiting}
                    error={null}
                    onLoadSuccess={measure}
                    onLoadError={onFail}
                >
                    <PageList pages={pages} width={width} scroller={scroller} />
                </Document>
            </div>
        </View>
    )
}

/** `react-pdf` waits for `answer`, for each password again. */
interface PasswordQuestion {
    answer: (password: string) => void
    isWrong: boolean
}

interface WaitingPdfProps {
    question: PasswordQuestion | null
    onPassword: (password: string) => void
    onCancel: () => void
}

function WaitingPdf({ question, onPassword, onCancel }: WaitingPdfProps) {
    if (question === null) return <LoadingState />
    return <PdfPassword isWrong={question.isWrong} onPassword={onPassword} onCancel={onCancel} />
}

function useIsMounted() {
    const isMounted = useRef(false)
    useEffect(() => {
        isMounted.current = true
        return () => {
            isMounted.current = false
        }
    }, [])
    return isMounted
}

interface PageListProps {
    pages: Pages | null
    width: number
    scroller: HTMLDivElement | null
}

function PageList({ pages, width, scroller }: PageListProps) {
    if (pages === null || width <= 0 || scroller === null) return null
    const numbers = Array.from({ length: pages.count }, (_, index) => index + 1)
    return numbers.map(number => (
        <PdfPage
            key={number}
            number={number}
            width={width}
            firstRatio={pages.ratio}
            scroller={scroller}
        />
    ))
}

interface PdfPageProps {
    number: number
    width: number
    firstRatio: number
    scroller: HTMLDivElement
}

/** Draws its page only near the screen: the pixels of one page can take 40 MB. Its place always has the full height. */
function PdfPage({ number, width, firstRatio, scroller }: PdfPageProps) {
    const [place, setPlace] = useState<HTMLDivElement | null>(null)
    const isNear = useIsNear(place, scroller)
    const [ratio, setRatio] = useState(firstRatio)
    return (
        <div
            ref={setPlace}
            data-place={number}
            className="mb-4 overflow-hidden border border-border"
            style={{ height: width * ratio, boxSizing: 'content-box' }}
        >
            <DrawnPage
                isVisible={isNear}
                pageNumber={number}
                width={width}
                loading={null}
                onLoadSuccess={page => setRatio(page.originalHeight / page.originalWidth)}
            />
        </div>
    )
}

function DrawnPage({
    isVisible,
    ...page
}: { isVisible: boolean } & React.ComponentProps<typeof Page>) {
    if (!isVisible) return null
    return <Page {...page} />
}

/** True while `place` is in the visible part of `scroller`, or less than one screen above or below it. */
function useIsNear(place: Element | null, scroller: Element): boolean {
    const [isNear, setIsNear] = useState(false)
    useEffect(() => {
        if (place === null) return
        const observer = new IntersectionObserver(
            entries => setIsNear(entries.at(-1)?.isIntersecting ?? false),
            // Without `root`, the margin has no effect: the scroller cuts off what is outside it
            { root: scroller, rootMargin: '100% 0px' }
        )
        observer.observe(place)
        return () => observer.disconnect()
    }, [place, scroller])
    return isNear
}
