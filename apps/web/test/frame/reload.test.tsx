// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { lazyPage } from '../../src/frame/lazy-page.tsx'
import { ReloadButton } from '../../src/frame/Reload.tsx'

/** The window cannot be loaded again here: only whether it is asked to. */
const load = vi.fn()
const answer = vi.fn<(url: string, init: RequestInit) => Promise<Partial<Response>>>()
beforeEach(() => {
  vi.stubGlobal('fetch', answer)
  vi.stubGlobal(
    'location',
    Object.create(window.location, { reload: { value: load }, href: { value: '/' } }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

const press = () => userEvent.click(screen.getByRole('button'))

it('loads the page again when there is somebody to give it', async () => {
  answer.mockResolvedValue({ ok: true })
  render(<ReloadButton />)
  await press()
  expect(load).toHaveBeenCalledOnce()
})

it('without a connection leaves everything as it was, and can be pressed again', async () => {
  answer.mockRejectedValue(new TypeError('Failed to fetch'))
  render(<ReloadButton />)
  await press()
  expect(load).not.toHaveBeenCalled()
  expect(screen.getByRole('button').textContent).toBe('Volver a cargar')
  await press()
  expect(answer).toHaveBeenCalledTimes(2)
})

it('gives up on a server that does not answer', async () => {
  const limit = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)
  answer.mockImplementation(
    (_url, { signal }) =>
      new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason))),
  )
  render(<ReloadButton />)
  await press()
  expect(screen.getByRole('button').textContent).toBe('Volviendo a cargar…')
  expect(timeout).toHaveBeenCalledWith(5000)
  await act(async () => limit.abort())
  expect(screen.getByRole('button').textContent).toBe('Volver a cargar')
  expect(load).not.toHaveBeenCalled()
})

it('loads all of it again if the file of a page is not there and the server is: it is a new version', async () => {
  answer.mockResolvedValue({ ok: true })
  const Page = lazyPage(() => Promise.reject(new TypeError('Failed to fetch')))
  render(<Page />)
  await screen.findByRole('alert')
  expect(load).not.toHaveBeenCalled()
  await press()
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce())
})
