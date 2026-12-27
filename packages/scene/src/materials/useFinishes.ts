import type { Floor, FloorFinish } from '@office/contracts'
import { useEffect, useMemo } from 'react'
import { type Finish, finishOf } from './finishes.ts'
import type { Photos } from './textures.ts'

export type Finishes = ReadonlyMap<FloorFinish, Finish>

/** The finishes of the rooms, drawn once for whoever lays them and for whoever paints on them. */
export function useFinishes(floor: Floor, photos: Photos): Finishes {
  const names = [...new Set(floor.rooms.map((room) => room.floor))].sort().join()
  const finishes = useMemo(
    () =>
      new Map(
        (names ? (names.split(',') as FloorFinish[]) : []).map((name) => [
          name,
          finishOf(name, photos),
        ]),
      ),
    [names, photos],
  )
  useEffect(
    () => () => {
      for (const { map } of finishes.values()) map.dispose()
    },
    [finishes],
  )
  return finishes
}
