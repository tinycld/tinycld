import { newNonce, policyParts } from '@tinycld/core/client/internal/file-viewer/surface-document'
import { escapeHtml } from '@tinycld/core/shared/internal/lib/html-document'

interface SurfaceShell {
    /** The page and the key of `surfaceDocument`. */
    page: string
    key: string
    origin: string
}

/** The same place as the full view. The document scrolls in the frame, so the shell itself never scrolls. */
const CSS = 'html, body, iframe { display: block; width: 100%; height: 100%; margin: 0; border: 0 }'

// The library gives `ReactNativeWebView` to each frame. The document does not use it: here, only its own window counts.
const RELAY = `addEventListener('message', ({ source, data }) => {
    if (source === null || source !== document.querySelector('iframe').contentWindow) return
    ReactNativeWebView.postMessage(JSON.stringify(data))
})`

/**
 * The page of the web view on Android, with the document in a frame. The library there permits a load when the app does not
 * answer in 250 ms, and it blocks none in native code. In the frame, the web view itself blocks them: the policy of this
 * page permits no address in a frame, and the sandbox no window and no other page in the place of this one. So a document
 * cannot load an address, also when its own script did not come.
 *
 * A `srcdoc` frame also gets the policy of its parent. So this one permits what the document needs, and nothing more.
 *
 * The frame has no `title`: the web view has the name of the document, and a name here would load the document again when it
 * changes.
 */
export function surfaceShell({ page, key, origin }: SurfaceShell): string {
    const nonce = newNonce()
    const policy = [...policyParts(origin, [key, nonce]), "frame-src 'none'"].join('; ')
    return [
        '<!doctype html><html><head><meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<style>${CSS}</style>`,
        // Before the frame, so that no message is lost
        `<script nonce="${nonce}">${RELAY}</script>`,
        `</head><body><iframe sandbox="allow-scripts" srcdoc="${escapeHtml(page)}"></iframe></body></html>`,
    ].join('\n')
}
