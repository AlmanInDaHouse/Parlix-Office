import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
} from '@tanstack/react-router'
import { Frame } from './frame/Frame.tsx'
import { OfficePage } from './pages/OfficePage.tsx'
import { Crashed, NotFound } from './pages/Trouble.tsx'

const root = createRootRoute({ component: Outlet, notFoundComponent: NotFound })
/** What belongs to a company: it has the menu, and it knows who is looking. */
const frame = createRoute({ getParentRoute: () => root, id: 'frame', component: Frame })
const office = createRoute({ getParentRoute: () => frame, path: '/', component: OfficePage })
const list = createRoute({
  getParentRoute: () => frame,
  path: '/lista',
  component: lazyRouteComponent(() => import('./pages/ListPage.tsx')),
})
const chart = createRoute({
  getParentRoute: () => frame,
  path: '/organigrama',
  component: lazyRouteComponent(() => import('./pages/ChartPage.tsx')),
})
const editor = createRoute({
  getParentRoute: () => frame,
  path: '/editor',
  component: lazyRouteComponent(() => import('./pages/EditPage.tsx')),
})
const lab = createRoute({
  getParentRoute: () => root,
  path: '/lab',
  component: lazyRouteComponent(() => import('./office3d/LabPage.tsx')),
})
/** Only while developing: the product does not even carry the file. */
const workshop = import.meta.env.DEV
  ? [
      createRoute({
        getParentRoute: () => root,
        path: '/componentes',
        component: lazyRouteComponent(() => import('./pages/ComponentsPage.tsx')),
      }),
    ]
  : []

export const router = createRouter({
  routeTree: root.addChildren([frame.addChildren([office, list, chart, editor]), lab, ...workshop]),
  defaultErrorComponent: Crashed,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
