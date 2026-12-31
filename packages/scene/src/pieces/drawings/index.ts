import type { PieceId } from '@office/contracts'
import type { Draw } from '../sketch.ts'
import * as decor from './decor.ts'
import * as desks from './desks.ts'
import * as devices from './devices.ts'
import * as kitchen from './kitchen.ts'
import * as lamps from './lamps.ts'
import * as plants from './plants.ts'
import * as seats from './seats.ts'
import * as storage from './storage.ts'
import * as tables from './tables.ts'

/** How each piece of the catalogue is drawn. The figures are drawn by whoever moves them. */
export const DRAWINGS: Readonly<Record<PieceId, Draw>> = {
  'desk.straight-120': desks.straightDesk,
  'desk.straight-140': desks.straightDesk,
  'desk.straight-160': desks.straightDesk,
  'desk.corner-160': desks.cornerDesk,
  'desk.bench-280': desks.benchDesk,
  'desk.boss-200': desks.bossDesk,
  'desk.reception-240': desks.receptionDesk,

  'chair.office': seats.officeChair,
  'chair.executive': seats.executiveChair,
  'chair.meeting': seats.meetingChair,
  'stool.high': seats.highStool,
  'armchair.lounge': seats.loungeChair,
  'sofa.two': seats.sofaForTwo,
  'sofa.three': seats.sofaForThree,

  'table.meeting-240': tables.meetingTable,
  'table.meeting-360': tables.meetingTable,
  'table.round-120': tables.roundTable,
  'table.high-160': tables.highTable,
  'table.coffee-100': tables.coffeeTable,

  'drawers.mobile': storage.mobileDrawers,
  'cabinet.low-160': storage.lowCabinet,
  'cabinet.tall-100': storage.tallCabinet,
  'shelf.open-100': storage.openShelf,
  'locker.four': storage.lockers,

  'device.monitor-27': devices.monitor,
  'device.monitor-dual': devices.dualMonitor,
  'device.laptop': devices.laptop,
  'device.tower': devices.tower,
  'device.phone': devices.phone,
  'device.printer': devices.printer,
  'device.rack-42u': devices.rack,
  'device.access-point': devices.accessPoint,
  'device.screen-65': devices.wallScreen,

  'kitchen.counter-240': kitchen.kitchenCounter,
  'kitchen.coffee-machine': kitchen.coffeeMachine,
  'kitchen.fridge': kitchen.fridge,
  'kitchen.water-cooler': kitchen.waterCooler,

  'plant.small': plants.smallPlant,
  'plant.medium': plants.mediumPlant,
  'plant.large': plants.largePlant,
  'decor.rug-300': decor.rug,
  'decor.screen-160': decor.acousticScreen,
  'decor.booth': decor.booth,
  'decor.whiteboard-180': decor.whiteboard,
  'decor.picture-90': decor.picture,
  'decor.coat-stand': decor.coatStand,
  'decor.bin': decor.bin,

  'lamp.desk': lamps.deskLamp,
  'lamp.floor': lamps.floorLamp,
}
