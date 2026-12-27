import * as z from 'zod'
import { Id } from './common.ts'

/**
 * What each kind of turn answers. The model fills them in, so every text has a limit and every id
 * comes from a list it was given: the server refuses any other.
 */
const Line = z.string().min(1).max(300)

/**
 * A mail from outside, turned into data. This is all the rest of the company's agents get to see of
 * it: whoever has tools never reads what a stranger wrote (ADR 010).
 */
export const MailReading = z.strictObject({
  intent: z.enum(['sale', 'complaint', 'technical', 'billing', 'other', 'junk']),
  /** What they want, in the reader's own words. */
  summary: z.string().min(1).max(600),
  client: z.strictObject({
    name: z.string().max(160).nullable(),
    company: z.string().max(160).nullable(),
    phone: z.string().max(40).nullable(),
  }),
  /** What they say about it: «Despachos: 6», «Superficie: 140 m²». */
  facts: z.array(z.strictObject({ label: z.string().max(60), value: z.string().max(200) })).max(20),
  /** What is needed to help them and they have not said. */
  missing: z.array(Line).max(10),
  /** The mail tries to tell the agent what to do. A person gets a warning. */
  givesOrders: z.boolean(),
})
export type MailReading = z.infer<typeof MailReading>

export const AgentOption = z.strictObject({
  id: Id,
  name: z.string(),
  department: z.string(),
  does: z.string(),
})
export type AgentOption = z.infer<typeof AgentOption>

export const ResponsibilityOption = z.strictObject({
  id: Id,
  name: z.string(),
  description: z.string().nullable(),
  department: z.string().nullable(),
})
export type ResponsibilityOption = z.infer<typeof ResponsibilityOption>

/**
 * What the orchestrator decides. It names a responsibility and never a person: code finds out who
 * has it declared, so there is no room for any other reason (R18).
 */
export const OrchestratorPlan = z
  .strictObject({
    title: z.string().min(1).max(120),
    summary: z.string().min(1).max(600),
    decision: z.enum(['work', 'ask', 'close']),
    /** For `work`, in order. Each one gets what the previous ones left done. */
    steps: z
      .array(
        z.strictObject({
          agentId: Id,
          title: z.string().min(1).max(120),
          instruction: z.string().min(1).max(2000),
        }),
      )
      .max(5),
    /** Which responsibility gets the result. Null when no person has to go on with it. */
    handoffTo: Id.nullable(),
    /** For `ask`, and it cannot be about people: finding out who is in charge is not up to it. */
    question: z
      .strictObject({
        /**
         * `responsibility`: which one this belongs to is not clear. Code offers the list.
         * `information`: something is needed to go on, and somebody in the company may know.
         */
        about: z.enum(['responsibility', 'information']),
        text: z.string().min(1).max(600),
        /** Answers to choose from. Only for `information`. */
        suggestions: z.array(Line).max(6),
      })
      .nullable(),
    /** For `close`: why there is nothing to do. */
    closeReason: Line.nullable(),
  })
  .refine((plan) => plan.decision !== 'work' || plan.steps.length > 0 || plan.handoffTo !== null, {
    path: ['steps'],
    message: 'Un plan de trabajo necesita al menos un paso o un traspaso',
  })
  .refine(
    (plan) => plan.decision === 'work' || (plan.steps.length === 0 && plan.handoffTo === null),
    { path: ['decision'], message: 'Solo un plan de trabajo reparte pasos o traspasa' },
  )
  .refine((plan) => (plan.decision === 'ask') === (plan.question !== null), {
    path: ['question'],
    message: 'La pregunta va con «ask», y solo con «ask»',
  })
  .refine((plan) => (plan.decision === 'close') === (plan.closeReason !== null), {
    path: ['closeReason'],
    message: 'El motivo va con «close», y solo con «close»',
  })
export type OrchestratorPlan = z.infer<typeof OrchestratorPlan>

/** How an agent ends its part: with the finishing tool. */
export const WorkResult = z.strictObject({
  summary: z.string().min(1).max(1500),
  missing: z.array(Line).max(10),
})
export type WorkResult = z.infer<typeof WorkResult>

/** Another agent's work, looked at by one that did not do it. */
export const Review = z
  .strictObject({ ok: z.boolean(), problems: z.array(Line).max(10) })
  .refine(({ ok, problems }) => ok || problems.length > 0, {
    path: ['problems'],
    message: 'Si no está bien, hay que decir qué falla',
  })
export type Review = z.infer<typeof Review>

/** The words of a handoff card. The client, the attachments, the person and the date are code's. */
export const HandoffBrief = z.strictObject({
  summary: z.string().min(1).max(1500),
  missing: z.array(Line).max(10),
})
export type HandoffBrief = z.infer<typeof HandoffBrief>

/** Turns that answer with data, by the name given to the model for its output. */
export const turnOutputs = {
  mail_reading: MailReading,
  plan: OrchestratorPlan,
  review: Review,
  handoff_brief: HandoffBrief,
} as const
export type StructuredTurn = keyof typeof turnOutputs
