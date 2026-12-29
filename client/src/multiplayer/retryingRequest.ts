// Presentation metadata must not replace transport errors or alter durable recovery.
const retrying = new WeakSet<object>();
export function canRetryRequest(error: unknown): error is object {
  if (!error || typeof error !== 'object') return false;
  const status = (error as {status?: number}).status;
  return status === undefined || status >= 500 || [408,425,429].includes(status);
}
export function markRetryingRequest(error: unknown): void {
  if (canRetryRequest(error)) retrying.add(error);
}
export function isRetryingRequest(error: unknown): boolean {
  return !!error && typeof error === 'object' && retrying.has(error);
}
