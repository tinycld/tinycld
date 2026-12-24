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
    const root = document.documentElement
    let changes = 0
    let told = null
    let width = 0

    const allowChanges = () => {
        changes = 0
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
        if (height !== told) changes += 1
        if (changes > MAX_CHANGES) {
            // The rest scrolls in the frame
            tell({ type: 'height', height: told, isCut: true })
            return
        }
        told = height
        tell({ type: 'height', height })
    }

    // Not before: the height of a part of the document is not that of the document
    const watch = () => new ResizeObserver(tellHeight).observe(root)
    document.addEventListener('DOMContentLoaded', watch)
    // A browser draws no frame below the visible part of the page, and then the observer waits
    window.addEventListener('load', () => {
        allowChanges()
        tellHeight()
    })
    // An image that came or failed, and a part that the user opened. Not all of them go up, so on the way down.
    for (const cause of ['load', 'error', 'toggle', 'change']) {
        document.addEventListener(cause, allowChanges, true)
    }
    document.fonts.addEventListener('loadingdone', allowChanges)

    let isTold = false
    document.addEventListener('securitypolicyviolation', event => {
        if (isTold || !event.effectiveDirective.startsWith('img-src')) return
        isTold = true
        tell({ type: 'images-blocked' })
    })

    const isLink = node => node.localName === 'a' || node.localName === 'area'
    // A `<use>` shows a copy of a part of an SVG, and the browser does not tell of a link in the copy
    const canHaveLink = node => isLink(node) || node.localName === 'use'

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
            // Before the read of the address: an `<animate>` can give one that is in no attribute. Such a link could put
            // another page in the place of the document.
            if (path.some(canHaveLink)) event.preventDefault()
            const link = path.find(isLink)
            // The second name is that of a link in an SVG
            const href = link?.getAttribute('href') ?? link?.getAttribute('xlink:href')
            if (href != null) follow(href)
        },
        true
    )
})()
