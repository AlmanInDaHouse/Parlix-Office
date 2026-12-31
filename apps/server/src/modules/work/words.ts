import { tidy, tidyLine } from '../knowledge/index.ts'

/** Cut where it has to be, without leaving half a letter behind. */
export const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).toWellFormed()}…` : text

/** What goes in one line, like a title. Whoever wrote it may have left it empty, or with nothing to see. */
export const line = (text: string, max: number, otherwise = 'Sin título') =>
  cut(tidyLine(text), max) || otherwise

/** What a model has written, fit to be kept: Postgres does not take all that it can write. */
export const words = (text: string, max: number) => cut(tidy(text).trim(), max)

/** «Primera línea de lo que se pide». What a task is called until the orchestrator gives it a name. */
export const firstLine = (text: string) => line(text.trim().split('\n')[0] ?? '', 120)

export const quoted = (text: string) => `«${text}»`
