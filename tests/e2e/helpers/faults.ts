import type { Page } from '@playwright/test'

/**
 * What does not fit across. The page itself and also whatever scrolls on its own inside: a table that
 * is cut at the edge of a phone does not make the page any wider, and nobody would find the rest.
 */
export const tooWide = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('html, body *')]
      // What is only to be read aloud is one pixel wide, and it does not matter.
      .filter((node) => node.clientWidth > 1 && node.scrollWidth > node.clientWidth + 1)
      .filter((node) => node.matches('html') || getComputedStyle(node).overflowX !== 'visible')
      .filter((node) => getComputedStyle(node).textOverflow !== 'ellipsis')
      // Over the model, the tag of whoever is half out of sight is cut on purpose: the view moves.
      .filter((node) => !node.matches('.office-tags'))
      .map((node) => `${node.tagName.toLowerCase()} «${node.textContent?.trim().slice(0, 40)}»`),
  )

/**
 * Half way from one colour to the other, or while it shows up, nothing has enough contrast. The little
 * scale of what is on its way never ends, and is not waited for.
 */
export const settle = (page: Page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(({ effect }) => effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
        // What leaves the page half way does not finish either.
        .map(({ finished }) => finished.catch(() => {})),
    ),
  )
