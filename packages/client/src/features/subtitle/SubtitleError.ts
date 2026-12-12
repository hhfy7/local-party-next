// Only these validation messages are safe to show as-is. Browser and Socket
// exceptions may carry implementation details and get the generic error.
export class SubtitleError extends Error {}
