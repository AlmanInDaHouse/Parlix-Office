/**
 * An employee record describes a job, not a life (section 12 of the brief). This check runs in the
 * browser while typing and again on the server before saving, so both always say the same.
 */
export type ProfileTextCategory = 'health' | 'leave' | 'appraisal' | 'private-life'

export interface ProfileTextFinding {
  category: ProfileTextCategory
  /** The words that raised the warning, as written. */
  excerpt: string
  /** Where they start. */
  index: number
  message: string
}

export const PROFILE_TEXT_MAX = 280

const MESSAGES: Record<ProfileTextCategory, string> = {
  health: 'Parece un dato de salud. La ficha no los admite.',
  leave: 'Parece una baja o un permiso. La ficha no los admite.',
  appraisal: 'Parece una valoración de la persona. La ficha solo describe su trabajo.',
  'private-life': 'Parece un dato de su vida personal. La ficha no los admite.',
}

/** Matched against text without accents and in lower case. */
const PATTERNS: Record<ProfileTextCategory, RegExp[]> = {
  health: [
    /\b(enferm(o|a|os|as|edad(es)?)|diagnostic\w*|medicacion|medicad[oa]s?|psicolog\w+|psiquiatr\w+)\b/,
    /\b(depresi(on|v[oa])|ansiedad|cancer|diabet\w+|epilep\w+|alergi(a|as|c[oa]s?)|vih)\b/,
    /\b(discapaci(dad|tad[oa]s?)|minusvalia|embarazad\w+|operacion de)\b/,
  ],
  leave: [
    // «de baja» on its own or with a reason, but not «de baja tensión» or «de baja potencia».
    /\bde baja(?=\s*([.,;:)]|$)| (desde|hasta|por|medica|laboral|temporal|indefinida)\b)/,
    /\bbaja (medica|laboral|maternal|paternal|por)\b/,
    /\b(incapacidad (temporal|permanente)|excedencia|permiso de (maternidad|paternidad|lactancia))\b/,
  ],
  appraisal: [
    /\b(vag[oa]s?|perezos[oa]s?|conflictiv[oa]s?|torpes?|incompetentes?|inutil(es)?|problematic[oa]s?)\b/,
    // About a person, not about a machine: «equipos de alto rendimiento energético» is fine.
    /(?<!\bde )\b(bajo|mal|buen|alto|poco) rendimiento\b(?! (energetic|termic|estacional|frigorific))/,
    /\b(persona|emplead[oa]|trabajador(a)?|comercial|tecnic[oa]) de (bajo|mal|poco) rendimiento\b/,
    /\b(rinde (poco|mal|bien|mucho)|siempre llega tarde|no se esfuerza|poco fiable)\b/,
  ],
  'private-life': [
    /\b(divorciad[oa]s?|solter[oa]s?|casad[oa]s?|separad[oa] de su|embaraz\w*|su (marido|mujer|novi[oa]|pareja))\b/,
    /\b(religion|catolic[oa]s?|musulman(a|es)?|judi[oa]s?|ate[oa]s?|afiliad[oa] a|vota a|sindicalistas?)\b/,
    /\b(homosexual(es)?|gays?|lesbianas?|bisexual(es)?|transexual(es)?|orientacion sexual)\b/,
  ],
}

/**
 * One warning of each kind, about the first words of that kind in the text: whoever cuts it there leaves
 * none of them before.
 */
export function checkProfileText(text: string): ProfileTextFinding[] {
  const plain = stripAccents(text)
  return (Object.keys(PATTERNS) as ProfileTextCategory[]).flatMap((category) => {
    const [first] = PATTERNS[category]
      .map((pattern) => pattern.exec(plain))
      .filter((match) => match !== null)
      .toSorted((one, other) => one.index - other.index)
    if (!first) return []
    const { index } = first
    const excerpt = text.slice(index, index + first[0].length)
    return { category, excerpt, index, message: MESSAGES[category] }
  })
}

/** Keeps the length, so positions in the plain text are valid in the original one. */
function stripAccents(text: string) {
  return Array.from(text.normalize('NFC'), (char) => {
    const base = char.normalize('NFD').charAt(0).toLowerCase()
    return base.length === char.length ? base : char
  }).join('')
}
