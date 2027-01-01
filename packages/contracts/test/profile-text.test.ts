import { describe, expect, it } from 'vitest'
import { checkProfileText } from '../src/index.ts'

const categories = (text: string) => checkProfileText(text).map((finding) => finding.category)

describe('checkProfileText', () => {
  it.each([
    ['Está de baja desde marzo', 'leave'],
    ['De baja.', 'leave'],
    ['Baja por enfermedad', 'leave'],
    ['Comercial de bajo rendimiento', 'appraisal'],
    ['Excedencia hasta septiembre', 'leave'],
    ['Tiene diabetes y come a las 13:00', 'health'],
    ['Embarazada, no puede cargar peso', 'health'],
    ['Bajo rendimiento este trimestre', 'appraisal'],
    ['Es un poco vago', 'appraisal'],
    ['Divorciado, prefiere las tardes', 'private-life'],
    ['Afiliada a un sindicato', 'private-life'],
  ])('warns about «%s»', (text, category) => {
    expect(categories(text)).toContain(category)
  })

  it.each([
    'Cierre de ventas y seguimiento de ofertas',
    'Instalaciones de baja tensión',
    'Altas y bajas de clientes en el CRM',
    'Equipos de baja potencia y de bajo rendimiento estacional',
    'Mantenimiento de equipos de alto rendimiento energético',
    'Responsable de prevención y salud laboral',
    'Atiende por teléfono de 9:00 a 14:00',
    'Técnica de climatización, zona norte',
  ])('lets a job description through: «%s»', (text) => {
    expect(categories(text)).toEqual([])
  })

  it('says where the first one of each kind is, whichever pattern finds it', () => {
    const written = 'Ana Ruiz (diabética, enferma)'
    expect(checkProfileText(written)).toMatchObject([
      { category: 'health', excerpt: 'diabética', index: written.indexOf('diabética') },
    ])
  })

  it('does not take for it the same letters inside another word', () => {
    expect(checkProfileText('Javagos, vago')).toMatchObject([{ excerpt: 'vago', index: 9 }])
  })

  it('quotes the words as they were written, accents included', () => {
    expect(checkProfileText('Lleva medicación diaria')[0]?.excerpt).toBe('medicación')
  })
})
