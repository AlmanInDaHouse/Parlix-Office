import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
} from '@tanstack/react-router'
import { OfficePage } from './pages/OfficePage.tsx'

const root = createRootRoute({ component: Outlet })
const office = createRoute({ getParentRoute: () => root, path: '/', component: OfficePage })
const editor = createRoute({
  getParentRoute: () => root,
  path: '/editor',
  component: lazyRouteComponent(() => import('./office3d/EditorPage.tsx')),
})
const lab = createRoute({
  getParentRoute: () => root,
  path: '/lab',
  component: lazyRouteComponent(() => import('./office3d/LabPage.tsx')),
})

export const router = createRouter({ routeTree: root.addChildren([office, editor, lab]) })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
