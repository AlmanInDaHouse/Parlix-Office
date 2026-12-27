import type { DeviceCard } from '@office/contracts/api'
import {
  type Application,
  applicationDocument,
  type CycloneDxDocument,
  type Hardware,
  hardwareDocument,
  type Software,
  softwareDocument,
} from './cyclonedx.ts'
import { demoId } from './demo-id.ts'

export interface DemoDevice {
  id: string
  /** The label stuck on it. */
  code: string
  name: string
  kind: DeviceCard['kind']
  /** Who uses it. Null when it belongs to nobody in particular. */
  personId: string | null
  purpose: string
  /** The object of the example plan that stands for it. */
  objectId: string
  documents: {
    hardware: CycloneDxDocument
    software: CycloneDxDocument
    application: CycloneDxDocument | null
  }
}

const KINDS: Record<DeviceCard['kind'], string> = {
  desktop: 'Ordenador de sobremesa',
  laptop: 'Portátil',
  server: 'Servidor',
  printer: 'Impresora',
  network: 'Equipo de red',
  other: 'Equipo',
}

function device(
  index: number,
  code: string,
  name: string,
  kind: DeviceCard['kind'],
  use: { person: number | null; purpose: string; objectId: string },
  hardware: Hardware,
  software: Software,
  application: Application | null = null,
): DemoDevice {
  return {
    id: demoId('device', index),
    code,
    name,
    kind,
    personId: use.person === null ? null : demoId('person', use.person),
    purpose: use.purpose,
    objectId: use.objectId,
    documents: {
      hardware: hardwareDocument(index * 10 + 1, code, KINDS[kind], hardware),
      software: softwareDocument(index * 10 + 2, code, software),
      application: application && applicationDocument(index * 10 + 3, application),
    },
  }
}

const windows11 = { name: 'Windows 11 Pro', version: '24H2' }
const nvme = (gb: number): [string, number] => [`SSD NVMe Kelter K7 ${gb} GB`, gb]

const firefox = (version = '145.0'): Software['apps'][number] => ['Firefox', version, 'Mozilla']
const office = (version = '25.8'): Software['apps'][number] => [
  'LibreOffice',
  version,
  'The Document Foundation',
]
const mail: Software['apps'][number] = ['Thunderbird', '140.5', 'Mozilla']
const files: Software['apps'][number] = ['Nextcloud Desktop', '3.17', 'Nextcloud']
const passwords: Software['apps'][number] = ['KeePassXC', '2.7.10', 'KeePassXC']

const laptop: Hardware = {
  maker: 'Norvia',
  model: 'Arcus 14',
  processor: { name: 'Intel Core Ultra 5 125U', threads: 14 },
  memoryGb: 16,
  disks: [nvme(512)],
  screen: 'Panel de 14" 1920 × 1200',
  firmware: '1.18',
}
const desktop: Hardware = {
  maker: 'Norvia',
  model: 'Torre T3',
  processor: { name: 'Intel Core i5-12400', threads: 12 },
  memoryGb: 16,
  disks: [nvme(512)],
  screen: 'Kelter 27" 2560 × 1440',
  firmware: '2.07',
}

/**
 * Twelve devices with something to ask about each: one still on Windows 10, two short of memory, a
 * laptop on Linux, a server with an application of its own and a printer without an operating
 * system. The makers of the machines are made up; the programs exist.
 */
export const brisaNorteDevices: DemoDevice[] = [
  device(
    1,
    'NB-DIR-01',
    'Portátil de Marta',
    'laptop',
    { person: 1, purpose: 'Dirección y reuniones', objectId: 'marta-laptop' },
    laptop,
    { system: windows11, apps: [firefox(), mail, office(), files, passwords] },
  ),
  device(
    2,
    'PC-ADM-01',
    'Ordenador de administración',
    'desktop',
    { person: 2, purpose: 'Facturas, cobros y contabilidad', objectId: 'ivan-screen' },
    {
      ...desktop,
      model: 'Torre T1',
      processor: { name: 'Intel Core i5-8400', threads: 6 },
      memoryGb: 8,
      disks: [['SSD SATA Kelter S2 256 GB', 256]],
      firmware: '1.44',
    },
    {
      system: { name: 'Windows 10 Pro', version: '22H2' },
      apps: [
        firefox('128.14 ESR'),
        mail,
        office('24.2'),
        ['FacturaClara', '7.2', 'Clara Software'],
      ],
    },
  ),
  device(
    3,
    'NB-COM-01',
    'Portátil de Laura',
    'laptop',
    { person: 3, purpose: 'Visitas y cierre de ventas', objectId: 'laura-laptop' },
    laptop,
    { system: windows11, apps: [firefox(), mail, office(), files] },
  ),
  device(
    4,
    'PC-MKT-01',
    'Ordenador de diseño',
    'desktop',
    { person: 4, purpose: 'Folletos, planos y presentaciones', objectId: 'diego-dual' },
    {
      ...desktop,
      model: 'Torre T5',
      processor: { name: 'AMD Ryzen 7 7700', threads: 16 },
      memoryGb: 32,
      disks: [nvme(1000)],
      graphics: 'NVIDIA GeForce RTX 4060',
      firmware: '3.02',
    },
    {
      system: windows11,
      apps: [
        firefox(),
        office(),
        files,
        ['Inkscape', '1.4.2', 'Inkscape'],
        ['GIMP', '3.0.4', 'GIMP'],
        ['Blender', '4.5.2', 'Blender Foundation'],
      ],
    },
  ),
  device(
    5,
    'NB-COM-02',
    'Portátil de Carla',
    'laptop',
    { person: 5, purpose: 'Seguimiento de ofertas por teléfono', objectId: 'carla-laptop' },
    { ...laptop, model: 'Arcus 13', memoryGb: 8, disks: [nvme(256)], firmware: '1.09' },
    {
      system: { name: 'Windows 11 Pro', version: '23H2' },
      apps: [firefox('139.0'), mail, office('24.8')],
    },
  ),
  device(
    6,
    'PC-IT-01',
    'Estación de Omar',
    'desktop',
    { person: 6, purpose: 'Administrar equipos y red', objectId: 'omar-dual' },
    { ...desktop, memoryGb: 32, disks: [nvme(1000)] },
    {
      system: windows11,
      apps: [
        firefox(),
        mail,
        passwords,
        ['Visual Studio Code', '1.105', 'Microsoft'],
        ['PuTTY', '0.83', 'Simon Tatham'],
        ['Wireshark', '4.4.9', 'Wireshark Foundation'],
      ],
    },
  ),
  device(
    7,
    'NB-SEG-01',
    'Portátil de Elena',
    'laptop',
    { person: 7, purpose: 'Revisar incidentes de seguridad', objectId: 'elena-laptop' },
    { ...laptop, model: 'Arcus 14 Pro', memoryGb: 32, disks: [nvme(1000)], firmware: '1.21' },
    {
      system: { name: 'Debian GNU/Linux', version: '13.1' },
      apps: [
        firefox('140.4 ESR'),
        passwords,
        ['Wireshark', '4.4.7', 'Wireshark Foundation'],
        ['Nmap', '7.95', 'Nmap Project'],
      ],
    },
  ),
  device(
    8,
    'PC-ATC-01',
    'Ordenador de Nuria',
    'desktop',
    { person: 8, purpose: 'Reclamaciones y turnos', objectId: 'nuria-screen' },
    desktop,
    { system: windows11, apps: [firefox(), mail, office(), files] },
  ),
  device(
    9,
    'NB-ATC-01',
    'Portátil de Pablo',
    'laptop',
    { person: 9, purpose: 'Diagnóstico de averías en casa del cliente', objectId: 'pablo-laptop' },
    { ...laptop, model: 'Arcus 14 Rugged', firmware: '1.15' },
    { system: windows11, apps: [firefox(), mail, ['ClimaTest', '3.1', 'Ventora']] },
  ),
  device(
    10,
    'PC-ATC-02',
    'Ordenador de centralita',
    'desktop',
    { person: 10, purpose: 'Atender llamadas', objectId: 'sofia-screen' },
    { ...desktop, model: 'Torre T1', memoryGb: 8, disks: [nvme(256)], firmware: '1.44' },
    { system: windows11, apps: [firefox(), mail, ['Linphone', '5.2.6', 'Belledonne']] },
  ),
  device(
    11,
    'SRV-01',
    'Servidor de archivos y citas',
    'server',
    { person: null, purpose: 'Archivos compartidos y portal de citas', objectId: 'it-servidor' },
    {
      maker: 'Norvia',
      model: 'Rack R2',
      processor: { name: 'Intel Xeon E-2436', threads: 12 },
      memoryGb: 64,
      disks: [
        ['SSD NVMe Kelter K7 1000 GB', 1000],
        ['Disco Kelter N4 4000 GB', 4000],
        ['Disco Kelter N4 4000 GB', 4000],
      ],
      firmware: '4.31',
    },
    {
      system: { name: 'Ubuntu Server', version: '24.04.3 LTS' },
      apps: [
        ['PostgreSQL', '16.10', 'PostgreSQL Global Development Group'],
        ['Nextcloud', '31.0.8', 'Nextcloud'],
        ['nginx', '1.24.0', 'nginx'],
        ['Node.js', '22.19.0', 'OpenJS Foundation'],
        ['Portal de citas', '2.3.0', 'Brisa Norte'],
      ],
    },
    {
      name: 'portal-de-citas',
      version: '2.3.0',
      description: 'Web donde los clientes piden visita técnica.',
      libraries: [
        { name: 'express', version: '4.21.2', uses: ['cookie', 'send'] },
        { name: 'cookie', version: '0.7.1' },
        { name: 'send', version: '0.19.0' },
        { name: 'pg', version: '8.13.1', uses: ['pg-protocol'] },
        { name: 'pg-protocol', version: '1.7.0' },
        { name: 'nodemailer', version: '6.9.16' },
        { name: 'ejs', version: '3.1.10' },
      ],
    },
  ),
  device(
    12,
    'IMP-01',
    'Impresora multifunción',
    'printer',
    {
      person: null,
      purpose: 'Imprimir y escanear, para toda la oficina',
      objectId: 'atencion-impresora',
    },
    { maker: 'Norvia', model: 'PrintStation C320', firmware: '4.12' },
    { system: null, apps: [] },
  ),
]
