import { openPage } from '@tinycld/core/client/lib/open-page'
import type { Href } from 'one'

const openPackage = (href: Href) => openPage(href, { action: 'navigate' })

/** The move of a package switcher. */
export const useOpenPackage = () => openPackage
