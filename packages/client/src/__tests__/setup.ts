import '@testing-library/jest-dom/vitest'
import { vi } from 'vitest'

// jsdom does not implement modal dialogs. Playwright covers native focus.
Object.assign(HTMLDialogElement.prototype, {
  showModal(this: HTMLDialogElement) {
    this.open = true
  },
  close(this: HTMLDialogElement) {
    this.open = false
  },
})

// jsdom hides [popover] but does not implement the top-layer API.
Object.assign(HTMLElement.prototype, {
  showPopover(this: HTMLElement) {
    this.style.display = 'block'
  },
  hidePopover(this: HTMLElement) {
    this.style.display = 'none'
  },
})

Object.defineProperty(HTMLVideoElement.prototype, 'play', {
  configurable: true,
  value: vi.fn().mockResolvedValue(undefined),
})

Object.defineProperty(HTMLVideoElement.prototype, 'pause', {
  configurable: true,
  value: vi.fn(),
})

Object.defineProperty(HTMLVideoElement.prototype, 'currentTime', {
  configurable: true,
  value: 0,
  writable: true,
})

Object.defineProperty(HTMLVideoElement.prototype, 'duration', {
  configurable: true,
  value: 100,
  writable: true,
})

Object.defineProperty(HTMLVideoElement.prototype, 'paused', {
  configurable: true,
  value: true,
  writable: true,
})

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => ({
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    disconnect: vi.fn(),
    connected: true,
    id: 'mock-socket-id',
  })),
}))

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    promise: vi.fn(),
  }),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    loading: vi.fn(),
    promise: vi.fn(),
  },
}))
