import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { listSearch, officeSearch, parseSearch, stringifySearch, thingSearch } from './address.ts'
import { Frame } from './frame/Frame.tsx'
import { lazyPage } from './frame/lazy-page.tsx'
import { Root } from './frame/Root.tsx'
import { OfficePage } from './pages/OfficePage.tsx'
import { Crashed, NotFound } from './pages/Trouble.tsx'

const ListPage = lazyPage(() => import('./pages/ListPage.tsx'))
const ChartPage = lazyPage(() => import('./pages/ChartPage.tsx'))
const EditPage = lazyPage(() => import('./pages/EditPage.tsx'))

const root = createRootRoute({ component: Root, notFoundComponent: NotFound })
/** What belongs to a company: it has the menu, and it knows who is looking. */
const frame = createRoute({
  getParentRoute: () => root,
  id: 'frame',
  component: Frame,
  // They weigh almost nothing. Once they are here, going from one to another needs no connection.
  onEnter: () => {
    for (const page of [ListPage, ChartPage, EditPage]) page.bring().catch(() => {})
  },
})
const office = createRoute({
  getParentRoute: () => frame,
  path: '/',
  validateSearch: officeSearch,
  component: OfficePage,
})
const list = createRoute({
  getParentRoute: () => frame,
  path: '/lista',
  validateSearch: listSearch,
  component: ListPage,
})
const chart = createRoute({
  getParentRoute: () => frame,
  path: '/organigrama',
  validateSearch: thingSearch,
  component: ChartPage,
})
const editor = createRoute({ getParentRoute: () => frame, path: '/editor', component: EditPage })
const lab = createRoute({
  getParentRoute: () => root,
  path: '/lab',
  component: lazyPage(() => import('./office3d/LabPage.tsx')),
})
/** Only while developing: the product does not even carry the file. */
const workshop = import.meta.env.DEV
  ? [
      createRoute({
        getParentRoute: () => root,
        path: '/componentes',
        component: lazyPage(() => import('./pages/ComponentsPage.tsx')),
      }),
    ]
  : []

export const router = createRouter({
  routeTree: root.addChildren([frame.addChildren([office, list, chart, editor]), lab, ...workshop]),
  defaultErrorComponent: Crashed,
  parseSearch,
  stringifySearch,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
