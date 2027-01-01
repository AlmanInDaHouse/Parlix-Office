import { create } from 'zustand'

/**
 * What somebody is writing about each thing, by its identifier and apart from its form: the form goes away when
 * somebody else gets there first, when a link is followed or when its panel is closed, and what this person had
 * written does not go with it. It lives as long as the page, and is not kept.
 */
export function draftsOf<Draft extends object>(nothing: Draft) {
  const useAll = create<Record<string, Draft>>(() => ({}))
  return {
    useAll,
    useOne: (id: string) => useAll((all) => all[id] ?? nothing),
    keep: (id: string, change: Partial<Draft>) =>
      useAll.setState((all) => ({ [id]: { ...(all[id] ?? nothing), ...change } })),
    drop: (id: string) =>
      useAll.setState(
        (all) => Object.fromEntries(Object.entries(all).filter(([other]) => other !== id)),
        true,
      ),
  }
}

const squeezed = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim()
/** Whether two texts say the same. The server tidies up what it is given, so the spaces do not count. */
export const isSameText = (one: string | null, other: string | null) =>
  squeezed(one) === squeezed(other)
