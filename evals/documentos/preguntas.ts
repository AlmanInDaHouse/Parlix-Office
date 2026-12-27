/**
 * Twenty things that somebody in Brisa Norte would ask, with the answer that its documents give.
 *
 * They were written before the search and are not changed to make it pass: when one fails, what has to
 * change is the search, or the number that is told. Some use other words than the document on purpose,
 * because that is how people ask.
 */
export interface DocumentQuestion {
  question: string
  /** The department whose agent gets asked. */
  asks: string
  /** Titles of the documents that have the answer. */
  documents: string[]
  /** What has to be in the fragment that comes back, word for word. */
  answer: string
}

const SALES = 'Marketing y ventas'
const SUPPORT = 'Atención al cliente'
const MANAGEMENT = 'Dirección'
const IT = 'Ciberseguridad e IT'

const PRICES = 'Tarifa 2027 de equipos e instalación'
const CONDITIONS = 'Condiciones de venta e instalación'
const MARGINS = 'Márgenes y descuentos autorizados'
const OFFERS = 'Cómo se prepara una oferta'
const WARRANTY = 'Garantía y mantenimiento'
const FIRST_ANSWER = 'Primera respuesta a un cliente'
const BREAKDOWNS = 'Averías: comprobaciones y citas'
const COMPLAINTS = 'Quejas y reclamaciones'
const INVOICES = 'Facturas, pagos y vencimientos'
const SECURITY = 'Normas de seguridad informática'
const LEAFLET = 'Folleto del fabricante: serie Ventora Slim'

export const documentQuestions: DocumentQuestion[] = [
  {
    question: '¿Cuánto cuesta instalar un split?',
    asks: SALES,
    documents: [PRICES],
    answer: '290 € por unidad',
  },
  {
    question: '¿Qué precio tiene un equipo de conductos?',
    asks: SALES,
    documents: [PRICES],
    answer: '2.650 €',
  },
  {
    question: '¿Cuánto se cobra por retirar un aparato viejo?',
    asks: SALES,
    documents: [PRICES],
    answer: '75 € por unidad',
  },
  {
    question: '¿Cuántos kilovatios hacen falta por metro cuadrado?',
    asks: SALES,
    documents: [PRICES],
    answer: '0,12 kW por metro cuadrado',
  },
  {
    question: '¿Cuánto tiempo es válida una oferta?',
    asks: SALES,
    documents: [CONDITIONS],
    answer: '30 días desde su fecha',
  },
  {
    question: '¿Qué parte se paga al firmar y qué parte al acabar?',
    asks: SALES,
    documents: [CONDITIONS],
    answer: '40 % al aceptar y 60 % al terminar la obra',
  },
  {
    question: '¿Entra en el precio la obra de albañilería?',
    asks: SALES,
    documents: [CONDITIONS],
    answer: '**No incluye.** Obra de albañilería',
  },
  {
    question: '¿Qué descuento puedo hacer sin pedir permiso?',
    asks: SALES,
    documents: [MARGINS],
    answer: 'Hasta un 5 % de descuento',
  },
  {
    question: '¿Qué datos hay que tener para preparar un presupuesto?',
    asks: SALES,
    documents: [OFFERS],
    answer: 'Metros de cada estancia y altura del techo',
  },
  {
    question: '¿Hace mucho ruido la Ventora Slim?',
    asks: SALES,
    documents: [LEAFLET],
    answer: 'desde 19 dB',
  },
  {
    question: '¿Cuántos años de garantía tienen los equipos?',
    asks: SUPPORT,
    documents: [WARRANTY, CONDITIONS],
    answer: 'tres años en equipos',
  },
  {
    question: '¿Cuánto vale la revisión anual?',
    asks: SUPPORT,
    documents: [WARRANTY],
    answer: '65 € por equipo',
  },
  {
    question: '¿Qué le pregunto a un cliente que tiene una avería?',
    asks: SUPPORT,
    documents: [FIRST_ANSWER],
    answer: 'Qué equipo es, qué hace y qué horario le viene bien',
  },
  {
    question: '¿Se puede dar un precio por correo?',
    asks: SUPPORT,
    documents: [FIRST_ANSWER],
    answer: 'No se dan precios ni descuentos',
  },
  {
    question: '¿A qué horas van los técnicos?',
    asks: SUPPORT,
    documents: [BREAKDOWNS],
    answer: 'de lunes a viernes, de 8:00 a 18:00',
  },
  {
    question: 'cuanto cuesta la visita si no hay garantia',
    asks: SUPPORT,
    documents: [BREAKDOWNS],
    answer: 'La visita cuesta 60 €',
  },
  {
    question: 'Un cliente quiere que le devolvamos el dinero. ¿Quién lo decide?',
    asks: SUPPORT,
    documents: [COMPLAINTS],
    answer: 'la persona encargada de quejas y reclamaciones, que decide',
  },
  {
    question: '¿Cuándo vencen las facturas de un ayuntamiento?',
    asks: MANAGEMENT,
    documents: [INVOICES],
    answer: 'A empresas públicas, a 60',
  },
  {
    question: '¿Se puede pagar con cheque?',
    asks: MANAGEMENT,
    documents: [INVOICES],
    answer: 'No se admiten cheques',
  },
  {
    question: '¿Cada cuánto se hace copia de seguridad?',
    asks: IT,
    documents: [SECURITY],
    answer: 'copia de seguridad del servidor cada noche',
  },
]
