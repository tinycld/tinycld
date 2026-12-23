import { EDITOR_CONTENT_STYLES } from '../editor-content-styles'

/**
 * The style sheet of the page: the one that the web has too, and the rules for a page that is only the editor. The host
 * sends each color and each size as a custom property, because the page does not know the theme.
 */
export const PAGE_STYLES = `
* {
    -webkit-tap-highlight-color: transparent;
    box-sizing: border-box;
}
html, body {
    margin: 0;
    padding: 0;
    background-color: var(--editor-background-color, transparent);
}
body {
    overflow-wrap: break-word;
}
/* A press below the last line is in the editor too */
#root, #root > div, .ProseMirror {
    min-height: 100vh;
}
${EDITOR_CONTENT_STYLES}`
