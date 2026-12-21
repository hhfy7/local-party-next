// Exception messages can contain clipboard text or an invitation credential.
export function clipboardFailure(method: string, error: unknown) {
  return {
    method,
    reason:
      method === 'unavailable'
        ? 'ClipboardUnavailable'
        : error instanceof Error || error instanceof DOMException
          ? error.name
          : 'UnknownError',
    secureContext: window.isSecureContext,
    focused: document.hasFocus(),
  }
}
