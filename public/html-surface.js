// The script of the frame of `HtmlSurface`, on web and on native. It is a file, because the policy of a page permits no
// script in the text of a frame. `use-html-surface.ts` of core reads the messages.
//
// The fragment is hostile. It runs no script, but a name in it can hide a function: `<input name="hasAttribute">` hides that
// of its form, and `<img name="getElementById">` that of the document. So all that touches the fragment or the document
// comes from the prototypes. This script is in the head, so it saves them before the parser reads the fragment. After that,
// never read a property of a node of the fragment or of `document`.
//
// With no answer for this file, a document on web has no guard of its links. That is accepted: a document cannot cause it,
// the policy of the app permits no page of another site in a frame, and the pages of the app refuse to be in one.
;(() => {
    const method = (type, name) => Function.prototype.call.bind(type.prototype[name])
    const getter = (type, name) =>
        Function.prototype.call.bind(Object.getOwnPropertyDescriptor(type.prototype, name).get)

    const listen = method(EventTarget, 'addEventListener')
    const getPath = method(Event, 'composedPath')
    const prevent = method(Event, 'preventDefault')
    const getNamespace = getter(Element, 'namespaceURI')
    const getLocalName = getter(Element, 'localName')
    const hasAttribute = method(Element, 'hasAttribute')
    const getAttribute = method(Element, 'getAttribute')
    const setAttribute = method(Element, 'setAttribute')
    const scrollIntoView = method(Element, 'scrollIntoView')
    const getById = method(Document, 'getElementById')
    const getByName = method(Document, 'getElementsByName')
    const query = method(Document, 'querySelector')
    const queryAll = method(Document, 'querySelectorAll')
    const { documentElement: root, fonts, baseURI, currentScript } = document
    const { ReactNativeWebView: native, parent } = window

    // The fragment cannot know the nonce of its document, so another page in this frame cannot speak for the document
    const key = currentScript.nonce
    const tell = message => {
        const text = { source: 'tinycld-html-surface', key, ...message }
        if (native) native.postMessage(JSON.stringify(text))
        // The frame has no origin, so it cannot name the one of the app. Only the app makes such a frame.
        else parent.postMessage(text, '*')
    }

    // A document with `vh` in its CSS follows the height of the frame, which follows the document: each message would
    // bring the next one. So a change of the height needs a cause. With none, the document is cut at once: the frame keeps
    // its height, and the rest scrolls in it. When all is quiet, `settle` corrects the height.
    //
    // A document can also bring a cause itself, again and again: the end of a transition, a font of an `@media`, or a
    // scroll bar of the app that comes and goes with the height. So the causes are limited until the document is at rest
    // with its right height, and one that follows the height of its frame never is.
    const MAX_CAUSES = 20
    // A width and an image cost nothing the first time: a drag of the window has many widths
    const MAX_FIRST = 300
    const MAX_REPAIRS = 3
    const QUIET_MS = 1000
    let causes = 0
    let repairs = 0
    /** The widths and the images that were a cause already. */
    const seen = new Set()
    let settling
    let told = { height: null, isCut: false }
    let width = 0

    function measure() {
        // Not by its id only: the parser gives the `id` of an `<html>` in the fragment to the real one
        const surface = query(document, 'body > #surface')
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

    const isRight = height => height === told.height && !told.isCut

    function tellHeight(height, isCut) {
        told = { height, isCut }
        tell({ type: 'height', height, isCut })
    }

    function settleLater() {
        clearTimeout(settling)
        settling = setTimeout(settle, QUIET_MS)
    }

    function renew() {
        causes = 0
        repairs = 0
        seen.clear()
    }

    /** There was no cause and no change for some time. */
    function settle() {
        const height = measure()
        if (isRight(height)) {
            renew()
            return
        }
        if (repairs >= MAX_REPAIRS) return
        repairs += 1
        tellHeight(height, false)
        settleLater()
    }

    function isPermitted(first) {
        if (first !== undefined && !seen.has(first) && seen.size < MAX_FIRST) {
            seen.add(first)
            return true
        }
        causes += 1
        return causes <= MAX_CAUSES
    }

    /** `first` is the width or the image of the cause. */
    function onCause(first) {
        const height = measure()
        // A cause that changes nothing does not count: an image can load again and again in a right document
        if (isRight(height)) return
        settleLater()
        if (isPermitted(first)) tellHeight(height, false)
        else cut(height)
    }

    function cut(height) {
        if (height !== told.height && !told.isCut) tellHeight(told.height, true)
    }

    function onResize() {
        if (window.innerWidth !== width) {
            width = window.innerWidth
            onCause(width)
            return
        }
        const height = measure()
        if (isRight(height)) return
        settleLater()
        cut(height)
    }

    /** The user or the device did it. A document cannot repeat it, so all starts again. */
    function onUser() {
        renew()
        onCause()
    }

    /**
     * A pointer that goes in and out of a part with `:hover` uses up the repairs of a right document, and no event tells
     * of such a change. So each input permits the repairs again. They come only when all is quiet.
     */
    function onInput() {
        if (repairs >= MAX_REPAIRS) settleLater()
        repairs = 0
    }

    /** An image came or failed. An `<animate>` can give it a new address again and again, so only its first one counts. */
    function onLoad({ target }) {
        if (!seen.has(target)) onCause(target)
    }

    /**
     * The second protection, for a press that gets past the first one: the default action of each link is a new window, and
     * the sandbox and the web view refuse it. The `target` of `<base>` counts only for a link with no `target`.
     */
    function openNoLinkHere() {
        for (const link of queryAll(document, 'a, area, [href]')) {
            setAttribute(link, 'target', '_blank')
        }
    }

    function watch() {
        openNoLinkHere()
        // The events are also for a change that the observer cannot see: one of a part with an absolute place
        new ResizeObserver(onResize).observe(root)
        // A browser draws no frame below the visible part of the page, and then the observer waits
        listen(window, 'load', onLoad)
        // Not all of them go up, so on the way down
        for (const cause of ['load', 'error']) listen(document, cause, onLoad, true)
        for (const cause of ['toggle', 'change']) listen(document, cause, onUser, true)
        // Not `pointerover`, which also comes when a part moves below a pointer at rest
        for (const input of ['pointermove', 'pointerdown', 'keydown']) {
            listen(document, input, onInput, true)
        }
        for (const cause of ['transitionend', 'animationend']) {
            listen(document, cause, () => onCause())
        }
        listen(fonts, 'loadingdone', () => onCause())
        listen(window.matchMedia('(prefers-color-scheme: dark)'), 'change', onUser)
    }
    // Not before: the height of a part of the document is not that of the document
    listen(document, 'DOMContentLoaded', watch)

    let isTold = false
    listen(document, 'securitypolicyviolation', event => {
        if (isTold || !event.effectiveDirective.startsWith('img-src')) return
        isTold = true
        tell({ type: 'images-blocked' })
    })

    const SVG = 'http://www.w3.org/2000/svg'
    // The second name is that of a link in an SVG or in MathML
    const addressOf = node => getAttribute(node, 'href') ?? getAttribute(node, 'xlink:href')

    /**
     * True for each element that a browser can follow. Such a link could put another page in the place of the document. An
     * `<a>` of HTML with no address is only a name, and a part in it must react to a press.
     */
    function canHaveLink(node) {
        // An `<animate>` can give an `<a>` an address that is in no attribute. A `<use>` shows a copy of a part of an SVG,
        // and the browser does not tell of a link in the copy. The address of an `<image>` is not a link.
        if (getNamespace(node) === SVG) return ['a', 'use'].includes(getLocalName(node))
        // In some browsers, each element of MathML can have an address
        return hasAttribute(node, 'href') || hasAttribute(node, 'xlink:href')
    }

    const isLink = node => ['a', 'area'].includes(getLocalName(node))
    const elementsOf = event => getPath(event).filter(node => node instanceof Element)

    /** It cannot throw: a press that it cannot judge counts as one on a link. */
    function isOnLink(event) {
        try {
            return elementsOf(event).some(canHaveLink)
        } catch {
            return true
        }
    }

    function follow(href) {
        if (!href.startsWith('#')) {
            tell({ type: 'link', href: new URL(href, baseURI).href })
            return
        }
        const id = decodeURIComponent(href.slice(1))
        const target = getById(document, id) ?? getByName(document, id)[0]
        if (target !== undefined) scrollIntoView(target)
    }

    function onPress(event) {
        if (!isOnLink(event)) return
        prevent(event)
        // The right button opens the menu of the browser
        if (event.button > 1) return
        try {
            const link = elementsOf(event).find(node => isLink(node) && addressOf(node) !== null)
            // A browser does not read the spaces around an address
            if (link !== undefined) follow(addressOf(link).trim())
        } catch {
            // The address of a user can be no address, and then there is nothing to open
        }
    }
    listen(document, 'click', onPress, true)
    // The other buttons of a mouse
    listen(document, 'auxclick', onPress, true)
})()
