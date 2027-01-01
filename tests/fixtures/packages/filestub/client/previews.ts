import type { PreviewContribution } from '@tinycld/core/client/file-viewer/types'
import { MessageCircleQuestionMark } from 'lucide-react-native'
import { lazy } from 'react'

const ORDER = 'application/x-order'
const AskDialog = lazy(() => import('./AskDialog'))

const contribution: PreviewContribution = {
    previews: { [ORDER]: { load: () => import('./OrderPreview') } },
    renderedHtml: {
        [ORDER]: ({ fileId }, options) =>
            `/api/filestub/render/${fileId}?${new URLSearchParams(options)}`,
    },
    actions: {
        'filestub.ask': () => ({
            id: 'ask',
            icon: MessageCircleQuestionMark,
            label: 'Ask about the file',
            // Only for the files of its spec: the others count the buttons
            isApplicable: ({ displayName }) => displayName.startsWith('ask-'),
            dialog: AskDialog,
        }),
    },
}
export default contribution
