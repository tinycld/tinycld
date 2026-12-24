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

    // Not `scrollHeight`, which is never less than the height of the frame: a document could not become shorter
    const root = document.documentElement
    const tellHeight = () =>
        tell({ type: 'height', height: Math.ceil(root.getBoundingClientRect().height) })
    new ResizeObserver(tellHeight).observe(root)
    // A browser draws no frame below the visible part of the page, and then the observer waits
    window.addEventListener('load', tellHeight)

    let isTold = false
    document.addEventListener('securitypolicyviolation', event => {
        if (isTold || !event.effectiveDirective.startsWith('img-src')) return
        isTold = true
        tell({ type: 'images-blocked' })
    })

    const isLink = node => node.localName === 'a' || node.localName === 'area'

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
            const link = event.composedPath().find(isLink)
            // The second name is that of a link in an SVG
            const href = link?.getAttribute('href') ?? link?.getAttribute('xlink:href')
            if (href == null) return
            event.preventDefault()
            follow(href)
        },
        true
    )
})()
