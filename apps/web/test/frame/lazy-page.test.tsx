// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lazyPage } from '../../src/frame/lazy-page.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const file = { default: () => <h1>Lista</h1> }
const lost = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
const open = (load: () => Promise<typeof file>) => {
  const Page = lazyPage(load)
  return render(
    <main tabIndex={-1}>
      <Page />
    </main>,
    { wrapper: StrictMode },
  )
}

describe('a page in a file of its own', () => {
  it('says that it is on its way, and shows up when it comes', async () => {
    let arrive = (_: typeof file) => {}
    open(() => new Promise((resolve) => (arrive = resolve)))
    expect(screen.getByText('Abriendo la página…')).toBeTruthy()
    await act(async () => arrive(file))
    expect(screen.getByRole('heading', { name: 'Lista' })).toBeTruthy()
    expect(screen.queryByText('Abriendo la página…')).toBeNull()
  })

  it('says it when it does not come, and tries again when it is asked to', async () => {
    vi.stubGlobal('fetch', vi.fn(lost))
    const load = vi.fn<() => Promise<typeof file>>(lost)
    open(load)
    const notice = await screen.findByRole('alert')
    expect(notice.textContent).toContain('Esta página no ha llegado')
    const again = screen.getByRole('button', { name: 'Volver a intentar' })
    again.focus()
    await userEvent.keyboard('{Enter}')
    // It has not come yet, and the keyboard is still where it was.
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Volver a intentar' }))

    load.mockResolvedValue(file)
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('heading', { name: 'Lista' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('main'))
  })

  it('tries again on its own when somebody comes back to it', async () => {
    const load = vi.fn<() => Promise<typeof file>>(lost)
    const Page = lazyPage(load)
    const { unmount } = render(<Page />)
    await screen.findByRole('alert')
    unmount()
    load.mockResolvedValue(file)
    render(<Page />)
    expect(await screen.findByRole('heading', { name: 'Lista' })).toBeTruthy()
  })

  it('needs no connection if it was brought before', async () => {
    const load = vi.fn(async () => file)
    const Page = lazyPage(load)
    await Page.bring()
    load.mockImplementation(lost)
    render(<Page />)
    expect(screen.getByRole('heading', { name: 'Lista' })).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(1)
  })
})
