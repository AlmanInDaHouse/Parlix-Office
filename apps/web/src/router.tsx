import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import {
  listSearch,
  officeSearch,
  parseSearch,
  stringifySearch,
  taskSearch,
  tasksSearch,
  thingSearch,
} from './address.ts'
import { Frame } from './frame/Frame.tsx'
import { lazyPage } from './frame/lazy-page.tsx'
import { Root } from './frame/Root.tsx'
import { OfficePage } from './pages/OfficePage.tsx'
import { Crashed, NotFound } from './pages/Trouble.tsx'

const ListPage = lazyPage(() => import('./pages/ListPage.tsx'))
const ChartPage = lazyPage(() => import('./pages/ChartPage.tsx'))
const EditPage = lazyPage(() => import('./pages/EditPage.tsx'))
const TasksPage = lazyPage(() => import('./pages/TasksPage.tsx'))
const TaskPage = lazyPage(() => import('./pages/TaskPage.tsx'))
const DocumentPage = lazyPage(() => import('./pages/DocumentPage.tsx'))
const ApprovalPage = lazyPage(() => import('./pages/ApprovalPage.tsx'))

const root = createRootRoute({ component: Root, notFoundComponent: NotFound })
/** What belongs to a company: it has the menu, and it knows who is looking. */
const frame = createRoute({
  getParentRoute: () => root,
  id: 'frame',
  component: Frame,
  // They weigh almost nothing. Once they are here, going from one to another needs no connection.
  onEnter: () => {
    const pages = [ListPage, ChartPage, EditPage, TasksPage, TaskPage, DocumentPage, ApprovalPage]
    for (const page of pages) page.bring().catch(() => {})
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
const tasks = createRoute({
  getParentRoute: () => frame,
  path: '/tareas',
  validateSearch: tasksSearch,
  component: TasksPage,
})
const task = createRoute({
  getParentRoute: () => frame,
  path: '/tareas/$taskId',
  validateSearch: taskSearch,
  component: TaskPage,
})
const document = createRoute({
  getParentRoute: () => frame,
  path: '/documentos/$documentId',
  component: DocumentPage,
})
const approval = createRoute({
  getParentRoute: () => frame,
  path: '/aprobaciones/$approvalId',
  component: ApprovalPage,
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
  routeTree: root.addChildren([
    frame.addChildren([office, list, chart, tasks, task, document, approval, editor]),
    lab,
    ...workshop,
  ]),
  defaultErrorComponent: Crashed,
  parseSearch,
  stringifySearch,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
