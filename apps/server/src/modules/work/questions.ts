import { and, asc, eq, type SQL } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { question } from './tables.ts'

/** Somebody still has to answer it. */
export const isPending = eq(question.status, 'pending')

/** What is waiting for somebody to answer, the oldest first. */
export const pendingQuestions = (tx: OrgTx, which: SQL) =>
  tx
    .select({ agentId: question.agentId, taskId: question.taskId, text: question.text })
    .from(question)
    .where(and(which, isPending))
    .orderBy(asc(question.askedAt))
