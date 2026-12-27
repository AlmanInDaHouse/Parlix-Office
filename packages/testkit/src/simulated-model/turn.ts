import type { ContextPart, StructuredTurn } from '@office/contracts'

/** What the simulated model understands of a call, whoever made it. */
export interface SimulatedTurn {
  /** The context the compiler gave, back in parts. */
  parts: ContextPart[]
  /** The structured answer that is wanted, or null for a turn with tools or a chat. */
  output: StructuredTurn | null
  /** Names of `TOOLS`, plus `work.finish` in a working turn. */
  tools: string[]
  /** What has been called so far in this turn and what came back, in order. */
  used: SimulatedCall[]
  /** Only in a chat: what has been said, oldest first. */
  conversation: { from: 'person' | 'agent'; text: string }[]
}

export interface SimulatedCall {
  tool: string
  input: unknown
  output: unknown
  /** Why it did not work: the gate said no, or the tool failed. */
  failed: string | null
}

export type SimulatedAnswer =
  | { kind: 'data'; data: unknown }
  | { kind: 'text'; text: string }
  | { kind: 'tools'; calls: { tool: string; input: unknown }[] }

export const textOf = (parts: readonly ContextPart[], kind: ContextPart['kind']) =>
  parts
    .filter((part) => part.kind === kind)
    .map(({ text }) => text)
    .join('\n\n')

/** Without accents and in lower case, so that patterns only have to be written once. */
export const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
