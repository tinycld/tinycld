// The script of the frame of `HtmlSurface`, on web and on native. It is a file, because the policy of a page permits no
// script in the text of a frame. `use-html-surface.ts` of core reads the messages.
;(() => {
    const native = window.ReactNativeWebView
    const tell = message => {
        const text = { source: 'tinycld-html-surface', ...message }
        if (native) native.postMessage(JSON.stringify(text))
        // The frame has no origin, so it cannot name the one of the app. No message has a secret.
        else window.parent.postMessage(text, '*')
    }

    // A document with `vh` in its CSS follows the height of the frame, which follows the document: each message would
    // bring the next one. So the height can change only this many times with no other cause.
    const MAX_CHANGES = 5
    // A CSS transition is such a loop too, when it starts again with each height
    const MAX_ENDS = 20
    const root = document.documentElement
    let changes = 0
    let ends = 0
    let told = null
    let width = 0

    const allowChanges = () => {
        changes = 0
        ends = 0
    }

    function measure() {
        const surface = document.getElementById('surface')
        if (surface !== null) {
            // A part with an absolute place gives no height to what is around it, and the surface would cut it off
            surface.style.minHeight = ''
            const { scrollHeight, clientHeight, offsetHeight } = surface
            if (scrollHeight > clientHeight) {
                surface.style.minHeight = `${scrollHeight + offsetHeight - clientHeight}px`
            }
        }
        // Not its `scrollHeight`, which is never less than the height of the frame: a document could not become shorter
        return Math.ceil(root.getBoundingClientRect().height)
    }

    function tellHeight() {
        if (window.innerWidth !== width) allowChanges()
        width = window.innerWidth
        const height = measure()
        if (height !== told && changes >= MAX_CHANGES) {
            // The rest scrolls in the frame
            tell({ type: 'height', height: told, isCut: true })
            return
        }
        if (height !== told) changes += 1
        told = height
        tell({ type: 'height', height })
    }

    /** For a cause that a document cannot repeat with no end. */
    function onCause() {
        allowChanges()
        // The observer told the last height already, or it cannot see the change: one of a part with an absolute place
        tellHeight()
    }

    /** The steps of a transition use up the changes, so its end can always tell one more height. */
    function onEnd() {
        if (ends < MAX_ENDS && measure() !== told) {
            ends += 1
            changes = Math.min(changes, MAX_CHANGES - 1)
        }
        tellHeight()
    }

    function watch() {
        new ResizeObserver(tellHeight).observe(root)
        // A browser draws no frame below the visible part of the page, and then the observer waits
        window.addEventListener('load', onCause)
        // An image that came or failed, and a part that the user opened. Not all of them go up, so on the way down.
        for (const cause of ['load', 'error', 'toggle', 'change']) {
            document.addEventListener(cause, onCause, true)
        }
        document.fonts.addEventListener('loadingdone', onCause)
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', onCause)
        document.addEventListener('transitionend', onEnd)
        document.addEventListener('animationend', onEnd)
    }
    // Not before: the height of a part of the document is not that of the document
    document.addEventListener('DOMContentLoaded', watch)

    let isTold = false
    document.addEventListener('securitypolicyviolation', event => {
        if (isTold || !event.effectiveDirective.startsWith('img-src')) return
        isTold = true
        tell({ type: 'images-blocked' })
    })

    const isLink = node => node.localName === 'a' || node.localName === 'area'
    // The second name is that of a link in an SVG
    const addressOf = link => link.getAttribute('href') ?? link.getAttribute('xlink:href')
    const SVG = 'http://www.w3.org/2000/svg'
    const MATHML = 'http://www.w3.org/1998/Math/MathML'

    /**
     * True for each element that a browser can follow. Such a link could put another page in the place of the document. An
     * `<a>` of HTML with no address is only a name, and a part in it must react to a press.
     */
    function canHaveLink(node) {
        if (!(node instanceof Element)) return false
        const { namespaceURI, localName } = node
        // In some browsers, each element of MathML can have an address
        if (node.hasAttribute('href') || namespaceURI === MATHML) return true
        // An `<animate>` can give an `<a>` an address that is in no attribute. A `<use>` shows a copy of a part of an SVG,
        // and the browser does not tell of a link in the copy.
        return namespaceURI === SVG && (localName === 'a' || localName === 'use')
    }

    function follow(href) {
        try {
            if (!href.startsWith('#')) {
                tell({ type: 'link', href: new URL(href, document.baseURI).href })
                return
            }
            const id = decodeURIComponent(href.slice(1))
            const target = document.getElementById(id) ?? document.getElementsByName(id)[0]
            target?.scrollIntoView()
        } catch {
            // The address of a user can be no address, and then there is nothing to open
        }
    }

    document.addEventListener(
        'click',
        event => {
            const path = event.composedPath()
            if (path.some(canHaveLink)) event.preventDefault()
            const link = path.find(node => isLink(node) && addressOf(node) !== null)
            if (link !== undefined) follow(addressOf(link))
        },
        true
    )
})()
