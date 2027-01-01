/**
 * The browser of the tests knows that a popover is hidden, and not how to open it. Here they open and close as in
 * the real one, as far as the app listens to it. Where they are drawn is seen in tests/e2e.
 */
const open = new Set<HTMLElement>()

function change(node: HTMLElement, newState: 'open' | 'closed') {
  if (open.has(node) === (newState === 'open')) return
  const tell = (name: string) =>
    node.dispatchEvent(Object.assign(new Event(name), { newState, oldState: '' }))
  tell('beforetoggle')
  if (newState === 'open') open.add(node)
  else open.delete(node)
  node.style.display = newState === 'open' ? 'block' : ''
  tell('toggle')
}

if (typeof HTMLElement !== 'undefined' && !HTMLElement.prototype.showPopover) {
  HTMLElement.prototype.showPopover = function showPopover() {
    change(this, 'open')
  }
  HTMLElement.prototype.hidePopover = function hidePopover() {
    change(this, 'closed')
  }
  document.addEventListener('click', ({ target }) => {
    const button = target instanceof Element && target.closest('button[popovertarget]')
    const node = button && document.getElementById(button.getAttribute('popovertarget') ?? '')
    if (node) change(node, open.has(node) ? 'closed' : 'open')
  })
}
