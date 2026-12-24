/**
 * Goes back from a public page. It uses the history of the browser, because that restores the full state of the page
 * before. The Back of One has lost the inner state of a private page, and would open the landing page. `page-moves` hears
 * the event of the browser.
 */
export const leavePublicPage = () => window.history.back()
