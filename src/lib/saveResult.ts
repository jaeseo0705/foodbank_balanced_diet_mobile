// The request may have reached the server although no answer came back, so it must not be reported as a failure.
export class SaveResultUnknownError extends Error {}
