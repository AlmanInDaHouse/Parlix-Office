import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react'

export interface Tab {
  key: string
  label: string
  content: ReactNode
}

export interface TabsProps {
  /** What the tabs are parts of. It is read aloud before the first one. */
  label: string
  tabs: readonly Tab[]
  /** Only when somebody else leads it, like the address of the page. Alone, it starts by the first. */
  current?: string
  onChange?: (key: string) => void
}

/** The dividers of a folder: several sheets about the same thing, and one of them in front. */
export function Tabs({ label, tabs, current, onChange }: TabsProps) {
  const id = useId()
  const [own, setOwn] = useState(tabs[0]?.key)
  const list = useRef<HTMLDivElement>(null)
  const chosen = tabs.find(({ key }) => key === (current ?? own)) ?? tabs[0]
  if (!chosen) return null

  const choose = (key: string) => {
    setOwn(key)
    onChange?.(key)
  }
  const move = (event: KeyboardEvent) => {
    const at = tabs.indexOf(chosen)
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: -1 }[event.key]
    const next = to === undefined ? undefined : tabs.at(to % tabs.length)
    if (!next) return
    event.preventDefault()
    choose(next.key)
    list.current?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(next.key)}"]`)?.focus()
  }

  return (
    <div>
      <div
        ref={list}
        role="tablist"
        aria-label={label}
        className="flex gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-rule)]"
      >
        {tabs.map(({ key, label: name }) => {
          const isChosen = key === chosen.key
          return (
            <button
              key={key}
              type="button"
              role="tab"
              id={`${id}-${key}`}
              data-tab={key}
              aria-selected={isChosen}
              aria-controls={isChosen ? `${id}-panel` : undefined}
              // One stop for the keyboard; inside, the arrows.
              tabIndex={isChosen ? 0 : -1}
              className="-outline-offset-2 min-h-control shrink-0 rounded-t-sheet border border-transparent px-4 text-soft transition-colors duration-150 hover:text-ink aria-selected:border-rule aria-selected:border-b-card aria-selected:bg-card aria-selected:text-ink"
              onClick={() => choose(key)}
              onKeyDown={move}
            >
              {name}
            </button>
          )
        })}
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-${chosen.key}`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a panel of only text has to be reachable
        tabIndex={0}
        className="-outline-offset-2 pt-4"
      >
        {chosen.content}
      </div>
    </div>
  )
}
