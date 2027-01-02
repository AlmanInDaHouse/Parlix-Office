import { Component, type ReactNode } from 'react'

interface SafelyProps {
  /** What is inside, as it was written. */
  text: string
  children: ReactNode
}

/**
 * What cannot be drawn is read as it was written, and what is around it stays. Without this, a single text that
 * comes from outside could take the whole page away.
 */
export class Safely extends Component<SafelyProps, { hasFailed: boolean }> {
  override state = { hasFailed: false }

  static getDerivedStateFromError() {
    return { hasFailed: true }
  }

  override componentDidUpdate({ text }: SafelyProps) {
    if (this.state.hasFailed && text !== this.props.text) this.setState({ hasFailed: false })
  }

  override render() {
    const { text, children } = this.props
    if (!this.state.hasFailed) return children
    return <p className="wrap-break-word whitespace-pre-wrap">{text}</p>
  }
}
