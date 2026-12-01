import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserverStub implements ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

if (typeof globalThis.PointerEvent === 'undefined' && typeof MouseEvent !== 'undefined') {
  class PointerEventStub extends MouseEvent {
    readonly pointerId: number
    readonly pointerType: string

    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 0
      this.pointerType = init.pointerType ?? ''
    }
  }
  globalThis.PointerEvent = PointerEventStub as typeof PointerEvent
}

if (typeof Element !== 'undefined') {
  const elementPrototype = Element.prototype
  if (!elementPrototype.scrollIntoView) {
    elementPrototype.scrollIntoView = () => undefined
  }
  if (!elementPrototype.hasPointerCapture) {
    elementPrototype.hasPointerCapture = () => false
  }
  if (!elementPrototype.setPointerCapture) {
    elementPrototype.setPointerCapture = () => undefined
  }
  if (!elementPrototype.releasePointerCapture) {
    elementPrototype.releasePointerCapture = () => undefined
  }
}

// jsdom 26 does not expose the File.arrayBuffer() method used by the browser
// upload/import paths. Keep the test environment aligned with modern browsers.
if (typeof File !== 'undefined' && !File.prototype.arrayBuffer) {
  Object.defineProperty(File.prototype, 'arrayBuffer', {
    configurable: true,
    value(this: File) {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as ArrayBuffer)
        reader.onerror = () => reject(reader.error)
        reader.readAsArrayBuffer(this)
      })
    },
  })
}

afterEach(() => {
  cleanup()
})
