import { Navigator } from 'one'

/** The state of the root navigator and the way to set it. On web it works inside `Navigator`. */
export const useRootNavigation = () => Navigator.useContext()
