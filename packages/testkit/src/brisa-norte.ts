import type { Avatar, OfficePlan, ToolName } from '@office/contracts'
import { brisaNortePlan } from './brisa-norte-plan.ts'
import { demoId } from './demo-id.ts'

/**
 * «Brisa Norte», the example company: it sells and installs air conditioning for offices. Every
 * name, address and number is made up, and the mail domains end in `.example`, which cannot exist.
 */
export interface DemoCompany {
  id: string
  name: string
  slug: string
  departments: DemoDepartment[]
  responsibilities: DemoResponsibility[]
  people: DemoPerson[]
  agents: DemoAgent[]
  plan: OfficePlan
}
export interface DemoDepartment {
  id: string
  name: string
  color: string
  description: string
}
export interface DemoResponsibility {
  id: string
  name: string
  description: string
  departmentId: string
}
export interface DemoPerson {
  id: string
  name: string
  jobTitle: string
  departmentId: string
  responsibilityIds: string[]
  email: string
  avatar: Avatar
}
export interface DemoAgent {
  id: string
  name: string
  departmentId: string | null
  orchestrator: boolean
  color: string
  instructions: string
  /** The orchestrator's are fixed: `ORCHESTRATOR_TOOLS`. */
  tools: ToolName[]
}

const department = {
  management: demoId('department', 1),
  sales: demoId('department', 2),
  it: demoId('department', 3),
  support: demoId('department', 4),
}
const responsibility = {
  accounts: demoId('responsibility', 1),
  closing: demoId('responsibility', 2),
  offers: demoId('responsibility', 3),
  followUp: demoId('responsibility', 4),
  devices: demoId('responsibility', 5),
  incidents: demoId('responsibility', 6),
  complaints: demoId('responsibility', 7),
  visits: demoId('responsibility', 8),
}

const avatar = (look: Partial<Avatar>): Avatar => ({
  build: 'regular',
  skin: 'tone-3',
  hair: 'short',
  hairColor: '#3a2a20',
  top: 'shirt',
  topColor: '#5b7c99',
  bottomColor: '#2f3640',
  glasses: false,
  ...look,
})

export const brisaNorte: DemoCompany = {
  id: demoId('organization', 1),
  name: 'Brisa Norte',
  slug: 'brisa-norte',
  departments: [
    {
      id: department.management,
      name: 'Dirección',
      color: '#7a6a9b',
      description: 'Rumbo de la empresa, administración y cuentas.',
    },
    {
      id: department.sales,
      name: 'Marketing y ventas',
      color: '#c4633f',
      description: 'Ofertas, tarifas y cierre de instalaciones nuevas.',
    },
    {
      id: department.it,
      name: 'Ciberseguridad e IT',
      color: '#2f7d84',
      description: 'Equipos, red, copias de seguridad e incidentes.',
    },
    {
      id: department.support,
      name: 'Atención al cliente',
      color: '#5a8048',
      description: 'Primera respuesta, averías, citas y reclamaciones.',
    },
  ],
  responsibilities: [
    {
      id: responsibility.accounts,
      name: 'Facturas y cobros',
      description: 'Emitir facturas, vencimientos y formas de pago.',
      departmentId: department.management,
    },
    {
      id: responsibility.closing,
      name: 'Cierre de ventas',
      description: 'Negociar y firmar instalaciones nuevas.',
      departmentId: department.sales,
    },
    {
      id: responsibility.offers,
      name: 'Tarifas y materiales comerciales',
      description: 'Mantener al día la tarifa, los folletos y las plantillas de oferta.',
      departmentId: department.sales,
    },
    {
      id: responsibility.followUp,
      name: 'Seguimiento de ofertas',
      description: 'Llamar a quien ya tiene una oferta y resolver sus dudas.',
      departmentId: department.sales,
    },
    {
      id: responsibility.devices,
      name: 'Equipos y red',
      description: 'Ordenadores, servidores, impresoras y conexión.',
      departmentId: department.it,
    },
    {
      id: responsibility.incidents,
      name: 'Incidentes de seguridad',
      description: 'Correos sospechosos, accesos raros y pérdidas de datos.',
      departmentId: department.it,
    },
    {
      id: responsibility.complaints,
      name: 'Quejas y reclamaciones',
      description: 'Decidir qué se ofrece a un cliente descontento.',
      departmentId: department.support,
    },
    {
      id: responsibility.visits,
      name: 'Averías y citas técnicas',
      description: 'Diagnóstico y visita de un técnico.',
      departmentId: department.support,
    },
  ],
  people: [
    {
      id: demoId('person', 1),
      name: 'Marta Quiroga',
      jobTitle: 'Directora general',
      departmentId: department.management,
      responsibilityIds: [],
      email: 'marta.quiroga@brisanorte.example',
      avatar: avatar({ hair: 'bob', hairColor: '#6b4a2f', top: 'blazer', topColor: '#3d4a5c' }),
    },
    {
      id: demoId('person', 2),
      name: 'Iván Peralta',
      jobTitle: 'Administración y cuentas',
      departmentId: department.management,
      responsibilityIds: [responsibility.accounts],
      email: 'ivan.peralta@brisanorte.example',
      avatar: avatar({ skin: 'tone-2', hair: 'buzz', topColor: '#8a9a7b', glasses: true }),
    },
    {
      id: demoId('person', 3),
      name: 'Laura Benítez',
      jobTitle: 'Responsable comercial',
      departmentId: department.sales,
      responsibilityIds: [responsibility.closing],
      email: 'laura.benitez@brisanorte.example',
      avatar: avatar({ skin: 'tone-4', hair: 'long', hairColor: '#2a1c16', topColor: '#b5533c' }),
    },
    {
      id: demoId('person', 4),
      name: 'Diego Sanz',
      jobTitle: 'Técnico de marketing',
      departmentId: department.sales,
      responsibilityIds: [responsibility.offers],
      email: 'diego.sanz@brisanorte.example',
      avatar: avatar({ hair: 'curly', hairColor: '#4a3322', top: 'sweater', topColor: '#d9a441' }),
    },
    {
      id: demoId('person', 5),
      name: 'Carla Ferrer',
      jobTitle: 'Comercial interna',
      departmentId: department.sales,
      responsibilityIds: [responsibility.followUp],
      email: 'carla.ferrer@brisanorte.example',
      avatar: avatar({ build: 'slim', skin: 'tone-1', hair: 'bun', hairColor: '#a5642f' }),
    },
    {
      id: demoId('person', 6),
      name: 'Omar Haddad',
      jobTitle: 'Responsable de IT',
      departmentId: department.it,
      responsibilityIds: [responsibility.devices],
      email: 'omar.haddad@brisanorte.example',
      avatar: avatar({ build: 'broad', skin: 'tone-5', top: 'tshirt', topColor: '#33565b' }),
    },
    {
      id: demoId('person', 7),
      name: 'Elena Rivas',
      jobTitle: 'Técnica de ciberseguridad',
      departmentId: department.it,
      responsibilityIds: [responsibility.incidents],
      email: 'elena.rivas@brisanorte.example',
      avatar: avatar({ skin: 'tone-2', hair: 'short', hairColor: '#1f1a1a', glasses: true }),
    },
    {
      id: demoId('person', 8),
      name: 'Nuria Campos',
      jobTitle: 'Responsable de atención al cliente',
      departmentId: department.support,
      responsibilityIds: [responsibility.complaints],
      email: 'nuria.campos@brisanorte.example',
      avatar: avatar({ hair: 'bob', hairColor: '#7d7468', top: 'sweater', topColor: '#6f8f5e' }),
    },
    {
      id: demoId('person', 9),
      name: 'Pablo Ortega',
      jobTitle: 'Técnico de soporte',
      departmentId: department.support,
      responsibilityIds: [responsibility.visits],
      email: 'pablo.ortega@brisanorte.example',
      avatar: avatar({ build: 'broad', skin: 'tone-6', hair: 'none', topColor: '#4d6a8a' }),
    },
    {
      id: demoId('person', 10),
      name: 'Sofía Lemos',
      jobTitle: 'Atención telefónica',
      departmentId: department.support,
      responsibilityIds: [],
      email: 'sofia.lemos@brisanorte.example',
      avatar: avatar({ build: 'slim', hair: 'long', hairColor: '#8c5a33', topColor: '#c98fa0' }),
    },
  ],
  // Agents are named after what they do, never like a person (section 12 of the brief).
  agents: [
    {
      id: demoId('agent', 1),
      name: 'Orquestador',
      departmentId: null,
      orchestrator: true,
      color: '#e0a11b',
      instructions:
        'Recibes el trabajo, decides qué departamento lo hace y a qué persona se entrega. No haces el trabajo de los departamentos ni decides por las personas.',
      tools: [],
    },
    {
      id: demoId('agent', 2),
      name: 'Agente de administración',
      departmentId: department.management,
      orchestrator: false,
      color: '#8f7fb3',
      instructions: 'Preparas respuestas sobre facturas, vencimientos y formas de pago.',
      tools: ['documents.search', 'documents.read', 'directory.find', 'work.request'],
    },
    {
      id: demoId('agent', 3),
      name: 'Agente de marketing',
      departmentId: department.sales,
      orchestrator: false,
      color: '#e07a4f',
      instructions:
        'Preparas ofertas con la tarifa y las condiciones del departamento. Si falta un dato, lo dices; no te inventas precios ni cierras ventas.',
      tools: ['documents.search', 'documents.read', 'offers.prepare', 'work.find', 'work.request'],
    },
    {
      id: demoId('agent', 4),
      name: 'Agente de IT',
      departmentId: department.it,
      orchestrator: false,
      color: '#3f9aa3',
      instructions: 'Respondes sobre los equipos de la oficina con los datos del inventario.',
      tools: ['devices.find', 'devices.read', 'documents.search', 'documents.read', 'work.request'],
    },
    {
      id: demoId('agent', 5),
      name: 'Agente de seguridad',
      departmentId: department.it,
      orchestrator: false,
      color: '#5f7fbf',
      instructions: 'Revisas correos sospechosos y explicas qué hacer. Nunca abres enlaces.',
      tools: ['documents.search', 'documents.read', 'mail.read_thread', 'work.request'],
    },
    {
      id: demoId('agent', 6),
      name: 'Agente de atención',
      departmentId: department.support,
      orchestrator: false,
      color: '#79a361',
      instructions:
        'Lees los correos de clientes, te presentas como asistente de IA y pides los datos que faltan. No das precios ni prometes fechas.',
      tools: [
        'documents.search',
        'documents.read',
        'mail.read_thread',
        'mail.reply',
        'work.find',
        'work.request',
      ],
    },
  ],
  plan: brisaNortePlan,
}
