// Retrying a read is safe; an unconfirmed write must retain its idempotency key.
export async function workspaceFetch(path, options = {}, fetcher = fetch) {
  const read = String(options.method || 'GET').toUpperCase() === 'GET';
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetcher(path, options);
    } catch (error) {
      if (error.name === 'AbortError' || options.signal?.aborted) throw error;
      if (read && error instanceof TypeError && attempt === 0) continue;
      if (!(error instanceof TypeError)) throw error;
      throw new Error(read
        ? 'Could not connect to the service. Retry to load the latest records.'
        : 'The request could not be confirmed. Check the saved record or retry the same action.');
    }
  }
}
