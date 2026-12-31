import { type ReactNode, useEffect, useRef } from 'react'
import { cx } from './cx.ts'

export interface Column<Row> {
  key: string
  title: string
  cell: (row: Row) => ReactNode
  /** Figures that are compared with the ones above and below: to the right, and all as wide. */
  isNumber?: boolean
  /** Left out when there is no room. What it says has to be read somewhere else, or not be needed. */
  isExtra?: boolean
  /** The part of the table that it takes, «30%», so that several of them line up. All of them or none. */
  width?: string
}

export interface TableProps<Row> {
  /** What is in it. It is read aloud; on the screen it is already said by the title above. */
  caption: string
  /** The first one is what each row is about, and the others are what is said of it. */
  columns: readonly Column<Row>[]
  rows: readonly Row[]
  rowKey: (row: Row) => string
  /** The row that is open next to it. */
  current?: string | null
}

/**
 * For a list with one of its things open next to it, marked with `aria-current="true"`. It may have been
 * opened from an address, and be far down: it goes to it. What is in sight already does not move.
 */
export function useOpenInSight<Node extends HTMLElement>(current: string | null | undefined) {
  const list = useRef<Node>(null)
  useEffect(() => {
    if (!current) return
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [current])
  return list
}

export function Table<Row>({ caption, columns, rows, rowKey, current }: TableProps<Row>) {
  const table = useOpenInSight<HTMLTableElement>(current)
  const isFixed = columns.some(({ width }) => width)
  const look = ({ isNumber, isExtra }: Column<Row>) =>
    cx(
      'py-3 pr-6 last:pr-3 @max-xl:pr-3',
      isNumber && 'text-right tabular-nums',
      isExtra && '@max-xl:hidden',
    )
  return (
    // As wide as it is, and not as the window: next to an open panel there is less room.
    <div className="@container overflow-x-auto">
      <table
        ref={table}
        className={cx('w-full text-left align-top', isFixed && 'wrap-break-word table-fixed')}
      >
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-ink border-b-[1.5px]">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                style={{ width: column.width }}
                className={cx(
                  look(column),
                  'lettering-label py-2 align-bottom text-sm text-soft first:pl-3',
                )}
              >
                {column.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = rowKey(row)
            return (
              <tr
                key={key}
                aria-current={key === current ? 'true' : undefined}
                className="scroll-my-6 border-line border-b align-top transition-colors duration-150 hover:bg-board aria-current:bg-chosen aria-current:shadow-[inset_3px_0_0_var(--color-mat)]"
              >
                {columns.map((column, index) =>
                  index === 0 ? (
                    <th
                      key={column.key}
                      scope="row"
                      // What opens the row can take all of it: see `WHOLE_ROW`.
                      className={cx(look(column), 'relative pl-3 font-normal [--row-width:100cqw]')}
                    >
                      {column.cell(row)}
                    </th>
                  ) : (
                    <td key={column.key} className={look(column)}>
                      {column.cell(row)}
                    </td>
                  ),
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
