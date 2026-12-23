import { getKeyValueStorage } from '@tinycld/core/client/internal/lib/key-value-storage'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

export { create, persist }
export const asyncStorage = createJSONStorage(getKeyValueStorage)
