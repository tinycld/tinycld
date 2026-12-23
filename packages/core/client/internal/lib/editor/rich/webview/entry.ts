import { makeMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import { EDITOR_READY } from '@tinycld/core/client/lib/editor/rich/webview/protocol'
import { APP_PAGE_ERROR } from './messages'
import { startEditorPage } from './page'
import { pageErrorOf } from './page-error'

declare global {
    interface Window {
        /** The web view adds it. */
        ReactNativeWebView?: { postMessage: (data: string) => void }
    }
}

const post = (message: object) => window.ReactNativeWebView?.postMessage(JSON.stringify(message))

const postError = (doing: string, error: unknown) =>
    post(makeMessage('app', APP_PAGE_ERROR, pageErrorOf(doing, error)))

// Nobody sees the console of the page
window.addEventListener('error', ({ error }) => postError('an event', error))
window.addEventListener('unhandledrejection', ({ reason }) => postError('a promise', reason))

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
