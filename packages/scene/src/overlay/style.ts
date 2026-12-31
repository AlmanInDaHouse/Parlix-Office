/**
 * What floats over the canvas. The package brings its own style because the page only looks for class
 * names in its own files. The colours are the ones of docs/direccion-visual.md.
 */
export const STYLE = /* css */ `
.office-scene {
  --office-card: #ffffff;
  --office-ink: #17211d;
  --office-soft: #53615b;
  --office-line: #cfd6d2;
  --office-mat: #1d5a4b;
  --office-on-mat: #ffffff;
  --office-pencil: #bb2f1d;
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  outline: none;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-tap-highlight-color: transparent;
}
.office-scene[data-theme='dark'] {
  --office-card: #17221e;
  --office-ink: #e7eeea;
  --office-soft: #9fb0a8;
  --office-line: #2b3a34;
  --office-mat: #7fd3b6;
  --office-on-mat: #0c1a15;
  --office-pencil: #ff8571;
}
.office-scene:focus-visible::after {
  content: '';
  position: absolute;
  inset: 3px;
  border: 2px solid var(--office-mat);
  border-radius: 3px;
  pointer-events: none;
}
.office-tags {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}
.office-tag {
  --office-tone: var(--office-state, currentColor);
  --office-face: var(--office-card);
  position: absolute;
  left: 0;
  top: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: 26px;
  margin: 0;
  padding: 0 9px 0 5px;
  border: 1px solid var(--office-line);
  border-radius: 3px;
  background: var(--office-face);
  color: var(--office-ink);
  box-shadow: 0 1px 2px rgb(8 18 14 / 0.18), 0 5px 14px rgb(8 18 14 / 0.14);
  font: inherit;
  font-size: 13px;
  font-stretch: 84%;
  font-weight: 560;
  letter-spacing: 0.02em;
  line-height: 1;
  white-space: nowrap;
  cursor: default;
  pointer-events: auto;
  opacity: 0;
  /* Its own layer: moving it does not make the browser paint the others again. */
  will-change: transform;
}
button.office-tag {
  cursor: pointer;
}
.office-tag:focus-visible {
  outline: 2px solid var(--office-mat);
  outline-offset: 2px;
}
.office-tag svg {
  flex: none;
  width: 17px;
  height: 17px;
  fill: var(--office-tone);
}
.office-tag svg.office-clock {
  width: 13px;
  height: 13px;
  margin-left: -1px;
  fill: var(--office-soft);
}
.office-tag b,
.office-tag i {
  display: none;
  max-width: 236px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-style: normal;
}
.office-tag b {
  font-weight: 640;
}
.office-tag i {
  font-weight: 460;
  color: var(--office-soft);
}
/*
  The tail: a corner under the box and, only when it has gone up to make room, a line to the head.
  Its colour comes in a variable: inheriting the background, moving the box made the browser work out
  its whole style again, twenty times slower.
*/
.office-tag::before {
  content: '';
  position: absolute;
  left: calc(var(--office-tail, 13px) - 4px);
  bottom: -5px;
  width: 7px;
  height: 7px;
  border: solid var(--office-line);
  border-width: 0 1px 1px 0;
  background: var(--office-face);
  transform: rotate(45deg);
}
.office-tag::after {
  content: '';
  position: absolute;
  left: calc(var(--office-tail, 13px) - 0.5px);
  top: calc(100% + 4px);
  width: 1px;
  height: calc((var(--office-stem, 9px) - 14px) * 99);
  max-height: calc(var(--office-stem, 9px) - 5px);
  background: var(--office-soft);
}
.office-tag[data-size='icon'] {
  gap: 0;
  padding: 0 4px;
}
/* Who needs nothing: small, and with less shadow than whoever does. */
.office-tag[data-size='icon'][data-quiet] {
  gap: 2px;
  height: 20px;
  padding: 0 3px;
  box-shadow: 0 1px 2px rgb(8 18 14 / 0.2);
}
.office-tag[data-size='icon'][data-quiet] svg {
  width: 13px;
  height: 13px;
}
.office-tag[data-size='icon'][data-quiet] svg.office-clock {
  width: 11px;
  height: 11px;
}
.office-tag[data-size='icon'] span {
  display: none;
}
.office-tag[data-size='full'] {
  display: grid;
  grid-template-columns: auto auto auto;
  justify-content: start;
  align-items: center;
  height: auto;
  padding: 7px 11px 8px 7px;
  row-gap: 5px;
  text-align: left;
}
.office-tag[data-size='full'] b,
.office-tag[data-size='full'] i {
  display: block;
  grid-column: 2 / -1;
}
.office-tag[data-size='full'] b {
  grid-row: 1;
}
.office-tag[data-size='full'] svg:first-child {
  grid-row: 1;
  grid-column: 1;
}
.office-tag[data-size='full'] span {
  grid-row: 2;
  grid-column: 2;
  color: var(--office-tone);
}
.office-tag[data-size='full'] svg.office-clock {
  grid-row: 2;
  grid-column: 3;
}
/* A finger needs more room than a cursor. */
@media (pointer: coarse) {
  .office-tag {
    justify-content: center;
    min-width: 24px;
    min-height: 24px;
  }
}
/* The red pencil is only for what waits for a person: like a mark in the margin of a plan. */
.office-tag[data-waits] {
  border: 1.5px solid var(--office-pencil);
  border-left-width: 5px;
  font-weight: 640;
}
.office-tag[data-waits][data-size='label'] {
  height: 30px;
  font-size: 14px;
}
.office-tag[data-waits]::before {
  left: calc(var(--office-tail, 13px) - 8.5px);
  bottom: -5.5px;
  border-color: var(--office-pencil);
  border-width: 0 1.5px 1.5px 0;
}
.office-tag[data-waits]::after {
  left: calc(var(--office-tail, 13px) - 5.5px);
  background: var(--office-pencil);
}
.office-tag[data-state='halted'] {
  --office-face: var(--office-ink);
  border-color: var(--office-ink);
  color: var(--office-card);
  --office-tone: var(--office-card);
}
.office-tag[data-state='halted'] .office-clock {
  fill: currentColor;
}
.office-tag[data-state='halted'] i {
  color: inherit;
  opacity: 0.8;
}
.office-tag[data-selected] {
  border-color: var(--office-mat);
  box-shadow: 0 0 0 1px var(--office-mat), 0 5px 14px rgb(8 18 14 / 0.2);
}
.office-tag[data-selected]::before {
  border-color: var(--office-mat);
}
.office-tag.office-name {
  display: block;
  height: auto;
  padding: 6px 10px 7px;
  --office-face: var(--office-mat);
  border-color: var(--office-mat);
  color: var(--office-on-mat);
  pointer-events: none;
}
.office-tag.office-name::before {
  border-color: var(--office-mat);
}
.office-tag.office-name i {
  display: block;
  margin-top: 5px;
  color: inherit;
  opacity: 0.86;
}
`
