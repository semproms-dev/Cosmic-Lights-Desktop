import { fireEvent } from '@testing-library/react'

export function setSlider(element: HTMLElement, value: number) {
  const current = Number(element.getAttribute('aria-valuenow'))
  const step = element.getAttribute('aria-valuemax') === '100' ? 1 : 0.001
  const key = value > current ? 'ArrowRight' : 'ArrowLeft'
  for (let i = 0; i < Math.round(Math.abs(value - current) / step); i++) fireEvent.keyDown(element, { key })
}
