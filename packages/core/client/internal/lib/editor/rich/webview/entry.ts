import { makeMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import { EDITOR_READY } from '@tinycld/core/client/lib/editor/rich/webview/protocol'
import { APP_PAGE_ERROR } from './messages'
import { startEditorPage } from './page'

declare global {
    interface Window {
        /** The web view adds it. */
        ReactNativeWebView?: { postMessage: (data: string) => void }
    }
}

const post = (message: object) => window.ReactNativeWebView?.postMessage(JSON.stringify(message))

function postError(message: string, error: unknown) {
    const stack = error instanceof Error ? error.stack?.slice(0, 800) : undefined
    post(makeMessage('app', APP_PAGE_ERROR, { message, stack }))
}

// Nobody sees the console of the page
window.addEventListener('error', ({ message, error }) => postError(message, error))
window.addEventListener('unhandledrejection', ({ reason }) => postError(String(reason), reason))

const root = document.getElementById('root')
if (root) {
    const page = startEditorPage({ root, post, onError: postError })
    const receive = (event: Event) => {
        if ('data' in event) page.receive(event.data)
    }
    // iOS gives the messages of the host to the window, and Android to the document
    window.addEventListener('message', receive)
    document.addEventListener('message', receive)
    post({ type: EDITOR_READY })
}
