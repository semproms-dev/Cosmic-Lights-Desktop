import { act, fireEvent } from '@testing-library/react'
import { vi } from 'vitest'

/** Move a horizontal Mantine slider in one gesture, independent of its step. */
export async function setSlider(element: HTMLElement, value: number) {
  const track = element.closest<HTMLElement>('.mantine-Slider-trackContainer')
  if (!track) throw new Error('Slider track not found')
  const min = Number(element.getAttribute('aria-valuemin'))
  const max = Number(element.getAttribute('aria-valuemax'))
  // jsdom has no layout. Give this track a measurable width for useMove.
  const rect = vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 10,
    width: 1000, height: 10, toJSON: () => ({}),
  })
  try {
    fireEvent.mouseDown(track, { clientX: 1000 * (value - min) / (max - min), clientY: 5 })
    // Mantine processes the gesture in requestAnimationFrame.
    await act(async () => {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    })
  } finally {
    fireEvent.mouseUp(document)
    rect.mockRestore()
  }
}
