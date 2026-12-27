import type { ReactNode } from 'react'
import { cx } from './cx.ts'

export interface Column<Row> {
  key: string
  title: string
  cell: (row: Row) => ReactNode
  /** Figures that are compared with the ones above and below: to the right, and all as wide. */
  isNumber?: boolean
  /** Left out when there is no room. What it says has to be read somewhere else, or not be needed. */
  isExtra?: boolean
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

export function Table<Row>({ caption, columns, rows, rowKey, current }: TableProps<Row>) {
  const look = ({ isNumber, isExtra }: Column<Row>) =>
    cx(
      'py-3 pr-6 last:pr-3 @max-xl:pr-3',
      isNumber && 'text-right tabular-nums',
      isExtra && '@max-xl:hidden',
    )
  return (
    // As wide as it is, and not as the window: next to an open panel there is less room.
    <div className="@container overflow-x-auto">
      <table className="w-full text-left align-top">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-ink border-b-[1.5px]">
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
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
                className="border-line border-b align-top transition-colors duration-150 hover:bg-board aria-current:bg-chosen aria-current:shadow-[inset_3px_0_0_var(--color-mat)]"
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
