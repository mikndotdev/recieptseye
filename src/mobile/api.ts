/** Calls the computer. The token is read each time, as scanning a new QR code changes it. */
export function callApi(path: string, init?: RequestInit) {
  // The QR code puts the token in the fragment, which is never sent on its own.
  const token = location.hash.slice(1);
  return fetch(path, {
    ...init,
    headers: { Authorization: `Bearer ${token}` },
  });
}
