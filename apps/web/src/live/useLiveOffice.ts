import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { connectLive } from './connect.ts'
import { keepFresh } from './freshness.ts'

/** Once, in the frame of the app: while it is on screen, what it shows is up to date. */
export function useLiveOffice() {
  const queries = useQueryClient()
  useEffect(() => connectLive(keepFresh(queries)), [queries])
}
