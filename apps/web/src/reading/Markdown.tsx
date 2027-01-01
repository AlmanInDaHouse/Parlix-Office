import type { JSX } from 'react'
import { cx } from '../ui/index.ts'
import { type Block, parseMarkdown, piecesOf } from './markdown.ts'
import { Safely } from './Safely.tsx'

interface MarkdownProps {
  text: string
  /** The level of its first title. */
  top: number
}

/**
 * A document as it is read. All of it is made of our own elements, with its text inside as text: nothing that is
 * written in it can become a part of the page, whoever wrote it, and if it cannot be drawn only it is left undrawn.
 */
export function Markdown(props: MarkdownProps) {
  return (
    <Safely text={props.text}>
      <Drawn {...props} />
    </Safely>
  )
}

function Drawn({ text, top }: MarkdownProps) {
  return (
    <div className="wrap-break-word @container space-y-4">
      <Blocks blocks={leveled(parseMarkdown(text), top)} />
    </div>
  )
}

/**
 * What is read may be a part of a longer document, and start by a title of the third level. Here the first ones
 * go right under the title above them, and none is skipped: that is how a screen reader tells what is in what.
 */
function leveled(blocks: readonly Block[], top: number): Block[] {
  let highest = 6
  each(blocks, (level) => {
    highest = Math.min(highest, level)
    return level
  })
  let last = top - 1
  return each(blocks, (level) => {
    last = Math.min(level - highest + top, last + 1, 6)
    return last
  })
}
/** The level of every title, also of those that are inside of a quote or of a list, in the order they are read. */
function each(blocks: readonly Block[], levelOf: (level: number) => number): Block[] {
  return blocks.map((block) => {
    if (block.type === 'heading') return { ...block, level: levelOf(block.level) }
    if (block.type === 'quote') return { ...block, blocks: each(block.blocks, levelOf) }
    if (block.type !== 'list') return block
    return { ...block, items: block.items.map((item) => each(item, levelOf)) }
  })
}

const LOOK = ['', 'text-lg', 'text-lg', 'text-base', 'text-base', 'text-base', 'text-base']

function Blocks({ blocks }: { blocks: readonly Block[] }) {
  return blocks.map((block, index) => <One key={index} block={block} />)
}

function One({ block }: { block: Block }) {
  switch (block.type) {
    case 'heading': {
      const { level } = block
      const Title = `h${level}` as keyof Pick<JSX.IntrinsicElements, 'h2'>
      return (
        <Title className={cx('lettering-title not-first:pt-4', LOOK[level])}>
          <Words text={block.text} />
        </Title>
      )
    }
    case 'paragraph':
      return (
        <p>
          <Words text={block.text} />
        </p>
      )
    case 'list': {
      const List = block.isOrdered ? 'ol' : 'ul'
      return (
        <List
          start={block.isOrdered ? block.start : undefined}
          className={cx(
            'space-y-1.5 pl-6 marker:text-soft',
            block.isOrdered ? 'list-decimal' : "list-['–__']",
          )}
        >
          {block.items.map((item, at) => {
            const [first, ...rest] = item
            return (
              <li key={at}>
                {first?.type === 'paragraph' ? (
                  <Words text={first.text} />
                ) : (
                  first && <Blocks blocks={[first]} />
                )}
                {rest.length > 0 && (
                  <div className="mt-1.5 space-y-1.5">
                    <Blocks blocks={rest} />
                  </div>
                )}
              </li>
            )
          })}
        </List>
      )
    }
    case 'table':
      return <Rows {...block} />
    case 'quote':
      return (
        <blockquote className="space-y-4 border-rule border-l pl-4 text-soft">
          <Blocks blocks={block.blocks} />
        </blockquote>
      )
    case 'code':
      return <pre className="whitespace-pre-wrap text-sm">{block.text}</pre>
    case 'plain':
      return <p className="whitespace-pre-wrap">{block.text}</p>
    case 'line':
      return <hr className="border-line" />
  }
}

/** «1.120,00 €», «2 ud», «21 %»: figures that are compared with the ones above and below. */
const FIGURE = /^-?\d[\d.,]*(?:\s?[€$%]|\s[\p{L}²³]{1,4}\.?)?$/u

function Rows({ header, rows }: Pick<Extract<Block, { type: 'table' }>, 'header' | 'rows'>) {
  // By what is written and not by rows and columns: with many of both there would be millions of empty cells.
  const areFigures: (boolean | undefined)[] = []
  for (const row of rows) {
    row.slice(0, header.length).forEach((cell, column) => {
      if (cell) areFigures[column] = areFigures[column] !== false && FIGURE.test(cell)
    })
  }
  const look = (column: number) =>
    cx(
      'py-2 pr-4 align-top last:pr-0 @max-md:pr-2.5',
      areFigures[column] && 'whitespace-nowrap text-right tabular-nums',
    )
  return (
    <div className="overflow-x-auto">
      {/* Each cell has its own line. With lines that two rows share, the browser goes through the whole grid, also
          where nothing is written, and a few thousand columns would leave the page without answering. */}
      <table className="w-full border-separate border-spacing-0 text-left @max-md:text-sm">
        <thead>
          <tr>
            {header.map((cell, column) => (
              <th
                key={column}
                scope="col"
                className={cx(
                  look(column),
                  'lettering-label border-ink border-b-[1.5px] align-bottom text-sm text-soft',
                )}
              >
                <Words text={cell} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.slice(0, header.length).map((cell, column) => (
                <td key={column} className={cx(look(column), 'border-line border-b')}>
                  <Words text={cell} />
                </td>
              ))}
              {row.length < header.length && (
                <td colSpan={header.length - row.length} className="border-line border-b" />
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const TAGS = { strong: 'strong', emphasis: 'em', code: 'code' } as const

function Words({ text }: { text: string }) {
  return piecesOf(text).map(({ type, text }, index) => {
    if (type === 'text') return text
    const Tag = TAGS[type]
    return (
      <Tag key={index} className={type === 'strong' ? 'font-[620]' : undefined}>
        {text}
      </Tag>
    )
  })
}
