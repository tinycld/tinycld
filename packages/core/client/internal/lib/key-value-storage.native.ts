import { One } from 'one'

export const getKeyValueStorage = () => One.Storage

export const storedKeys = (): string[] => One.Storage.getAllKeys()
