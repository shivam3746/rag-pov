export async function api(path, options = {}) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof data?.detail === 'string'
      ? data.detail
      : `Request failed (HTTP ${response.status}).`;
    throw new Error(detail);
  }
  if (data === null) throw new Error('The server returned an invalid response.');
  return data;
}

export function post(path, body, signal) {
  return api(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
}
