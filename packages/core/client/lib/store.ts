// The one place that imports zustand: the app takes a store and its helpers from here (`biome.json` refuses the library)
import { getKeyValueStorage } from '@tinycld/core/client/internal/lib/key-value-storage'
import { create, createStore, type StoreApi, useStore } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { useShallow } from 'zustand/react/shallow'

export { create, createStore, persist, type StoreApi, useShallow, useStore }
export const asyncStorage = createJSONStorage(getKeyValueStorage)
