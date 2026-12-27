import { Outlet } from '@tanstack/react-router'
import { Announcer } from '../ui/index.ts'

/** What is there whatever the page, also when there is none or nobody has signed in. */
export function Root() {
  return (
    <>
      <Outlet />
      <Announcer />
    </>
  )
}
