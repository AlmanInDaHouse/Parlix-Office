import type { Action, ActionEffect, JsonValue, ToolName } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'

type Json = Record<string, JsonValue>

/** What code adds to what an agent asks for. Nobody has approved it yet. */
export interface Prepared {
  /** See `Action.resolved`. It is approved together with the rest. */
  resolved: Json
  /** Who it is for, as people call them. Null when it is for nobody. */
  recipient: string | null
  /** Whether it is the first time that the company addresses them through an agent. */
  isNew: boolean
  /** The thread that it answers, when it answers somebody from outside. */
  answering: string | null
}

/** What an agent asks for, in what it writes: without its reason, which is not part of what will be done. */
export interface Wanted {
  agent: { id: string; name: string }
  taskId: string
  args: Json
}

/**
 * How a tool that reaches outside the company is done. The module that it belongs to exports it, and whoever
 * starts the server takes it here. It is the only thing that knows how: the gate does not do anything.
 */
export interface OutsideTool {
  /** Changes nothing. It is asked again right before carrying it out, and has to say the same. */
  prepare(tx: OrgTx, wanted: Wanted): Promise<Prepared>
  /**
   * Does what was approved, to the letter, in the transaction that writes down that it is done: what leaves goes
   * to the outbox, and nowhere else. If it throws, none of it has happened.
   */
  carryOut(tx: OrgTx, action: LetThrough): Promise<void>
}

export interface LetThrough extends Wanted, Pick<Action, 'resolved'> {
  id: string
  /** Nobody has had to approve it: what its agent may do by itself was enough. */
  byItself: boolean
}

/** The ones that there are. What is not here is not done yet. */
export type OutsideTools = { readonly [T in ToolName]?: OutsideTool }

export type OutsideEffect = Exclude<ActionEffect, 'read' | 'internal'>
/** What is never done while a model answers: it is proposed, and code carries it out later. */
export const isOutside = (effect: ActionEffect): effect is OutsideEffect =>
  effect !== 'read' && effect !== 'internal'
