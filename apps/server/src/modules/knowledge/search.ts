import type { DocumentCard } from '@office/contracts/api'
import { inArray, isNull, or, type SQL, sql } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { document, documentPassage } from './tables.ts'

/** The departments whose documents are within reach, besides the common ones. Null: all of them. */
export type Reach = readonly string[] | null

/** Every query about documents goes through here: what is out of reach is as if it did not exist. */
export const inReach = (reach: Reach): SQL | undefined =>
  reach === null
    ? sql`true`
    : or(isNull(document.departmentId), inArray(document.departmentId, reach.filter(isUuid)))

export interface Search {
  query: string
  reach: Reach
  kind: DocumentCard['kind']
}

export interface Found {
  documentId: string
  /** The passage that answers best, with what has to be read before it, and the part it is in. */
  excerpt: string
  part: number
}

const FOUND_MAX = 10

/**
 * The documents that talk about something, the best first, each with its best passage. Agents and
 * people search with this same function.
 *
 * A passage counts with the title of its document and those of its sections. If none has all the
 * words, some of them are enough. A word that few documents have is worth more than one that is in
 * all of them, which Postgres on its own does not look at.
 */
export async function findDocuments(tx: OrgTx, { query, reach, kind }: Search): Promise<Found[]> {
  const words = await rootsOf(tx, query)
  if (words.length === 0) return []
  const { rows } = await tx.execute<Found & Record<string, unknown>>(sql`
    WITH passage AS MATERIALIZED (
      SELECT ${document.id}, ${document.title}, ${documentPassage.position},
        ${document.titleSearch} AS above, ${documentPassage.search} AS inside
      FROM ${document} JOIN ${documentPassage} ON ${documentPassage.documentId} = ${document.id}
      WHERE ${document.kind} = ${kind} AND ${inReach(reach)}
    ), hit AS MATERIALIZED (
      -- Apart, because added together the title would hide which passage talks about it.
      SELECT id, title, position, word, ts_rank(above, root) + ts_rank(inside, root) AS weight
      FROM passage JOIN (
        SELECT word, quote_literal(word)::tsquery AS root
        FROM unnest(${sql.param(words)}::text[]) AS word
      ) AS asked ON above @@ root OR inside @@ root
    ), rarity AS (
      SELECT word, ln(1 + (SELECT count(DISTINCT id) FROM passage)::float8 / count(DISTINCT id)) AS rarity
      FROM hit GROUP BY word
    ), scored AS (
      SELECT id, title, position, count(*) = ${words.length} AS complete,
        round(sum(weight * rarity)::numeric, 6) AS score
      FROM hit JOIN rarity USING (word) GROUP BY id, title, position
    ), best AS (
      SELECT DISTINCT ON (id) * FROM scored
      WHERE complete OR NOT EXISTS (SELECT FROM scored WHERE complete)
      ORDER BY id, score DESC, position
    )
    SELECT best.id AS "documentId", ${documentPassage.part},
      ${documentPassage.context} || ${documentPassage.text} AS excerpt
    FROM best JOIN ${documentPassage}
      ON ${documentPassage.documentId} = best.id AND ${documentPassage.position} = best.position
    ORDER BY best.score DESC, best.title, best.id
    LIMIT ${FOUND_MAX}`)
  return rows.map(({ documentId, excerpt, part }) => ({
    documentId,
    excerpt: excerpt.trim(),
    part,
  }))
}

/** Words that only ask. The ones Postgres knows are left out by itself, but with their accents on. */
const ASKING = /\b(?:cuant[oa]s?|cuales|mas|tambien|si|segun)\b/g

/** The roots of the words of a question, each once: «¿Cuánto cuesta instalarlo?» → cuest, instal. */
async function rootsOf(tx: OrgTx, query: string): Promise<string[]> {
  const { rows } = await tx.execute<{ lexeme: string }>(
    sql`SELECT lexeme FROM unnest(${toVector(toSearchable(query).replace(ASKING, ' '))})`,
  )
  return rows.map(({ lexeme }) => lexeme)
}

/** What is searched of a title. It goes apart from its passages, and weighs more than any of them. */
export const titleToSearch = (title: string) =>
  sql`setweight(${toVector(toSearchable(title))}, 'A')`

const toVector = (words: string) => sql`to_tsvector('spanish', ${words})`

/**
 * What is kept and what is asked for are written in the same way before looking for their roots.
 * People write without accents, and Postgres gives some words another root without them, or in plural:
 * 18 of 134 everyday nouns. With this, 3.
 */
export const toSearchable = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    // The same number: 1.120 and 1120, 2,5 and 2.5.
    .replace(/(?<![\d.,])\d{1,3}(?:\.\d{3})+(?![\d.])/g, (number) => number.replaceAll('.', ''))
    .replace(/(\d),(?=\d)/g, '$1.')
    // The same root: «unidades» and «unidad», «años» and «año», «splits» and «split».
    .replace(/([aeiou][dlnr])es\b/g, '$1')
    .replace(/\b([a-z]{2,3}[aeo])s\b/g, '$1')
    .replace(/([bcdfgklmnprt])s\b/g, '$1')
    // This one the other way round: only in plural is it the root of «instalar».
    .replace(/([cs])ion\b/g, '$1iones')
    .replace(/[^\p{L}\p{N}.]+|(?<!\d)\.|\.(?!\d)/gu, ' ')
    .trim()
