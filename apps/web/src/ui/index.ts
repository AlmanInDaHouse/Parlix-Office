/**
 * What every panel is made of. In all their states, at /componentes with `pnpm dev`.
 *
 * To do something, a `Button`, with words that say what it does. Only one `primary` on each screen:
 * what the screen is for. `IconButton` only where words do not fit and everybody knows the drawing
 * (close, undo, more). What leads to another page is a link, with `buttonLook` if it has to weigh as
 * much as a button. Several actions on the same thing go in a `Menu`. What has to be at hand on every page,
 * with more in it than a few actions, in a `Flyout`.
 *
 * To ask for something, a `TextField`, or a `TextArea` if it takes more than a line. To choose, a
 * `Choice` while all the answers fit in sight, up to four; from there on, a `SelectField`. A yes or
 * no, a `Check`.
 *
 * To show many things of the same kind, a `Table`. To show one without leaving the office or the
 * list, a `SidePanel`, placed by `WithPanel`, and inside of it `Facts`; if it has several parts,
 * `Tabs`. A `Dialog` stops everything, so it is only for what cannot go on without an answer, and
 * `Confirm` for what cannot be undone: before a dialog, try with the panel.
 *
 * To say something, a `Notice` next to what it is about, never one that leaves on its own. The tone
 * `problem` is the red pencil: only if somebody has to do something. How an agent is, always with
 * `AgentStatus` (on a screen, with `AgentMark` of `src/waiting`), and how a task is, with `TaskMark` of `src/work`. While an answer is on its way, `Loading`; if it does not come, `Failure`; if there
 * is nothing, `Blank`; if it is not built yet, `Pending`.
 */
export { AgentStatus, type AgentStatusProps } from './AgentStatus.tsx'
export { Announcer, announce } from './Announcer.tsx'
export {
  Button,
  type ButtonKind,
  type ButtonProps,
  buttonLook,
  IconButton,
  type IconButtonProps,
} from './Button.tsx'
export { Choice, type ChoiceOption, type ChoiceProps } from './Choice.tsx'
export { cx } from './cx.ts'
export { Confirm, type ConfirmProps, Dialog, type DialogProps } from './Dialog.tsx'
export { Fact, Facts } from './Facts.tsx'
export {
  Check,
  type CheckProps,
  SelectField,
  type SelectFieldProps,
  TextArea,
  type TextAreaProps,
  TextField,
  type TextFieldProps,
  WHOLE_ROW,
} from './Field.tsx'
export { Flyout, type FlyoutProps } from './Flyout.tsx'
export { Icon, type IconName } from './Icon.tsx'
export { Menu, MenuItem, type MenuItemProps, type MenuProps } from './Menu.tsx'
export { Notice, type NoticeProps } from './Notice.tsx'
export { SidePanel, type SidePanelProps, WithPanel } from './SidePanel.tsx'
export { StatusMark, type StatusMarkProps } from './StatusMark.tsx'
export { Blank, Failure, type FailureProps, Loading, Middle, Pending } from './states.tsx'
export { type Column, Table, type TableProps, useOpenInSight } from './Table.tsx'
export { type Tab, Tabs, type TabsProps } from './Tabs.tsx'
