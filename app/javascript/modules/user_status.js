// Repeated mentions share only an outstanding request. Later renders still
// check current status, and failed requests are never retained.
const documents = new WeakMap();

export function userStatus(username, document) {
  let requests = documents.get(document);
  if (!requests) {
    requests = new Map();
    documents.set(document, requests);
    // Turbo retains the document across identity changes and navigation.
    document.addEventListener('turbo:before-render', () => requests.clear());
  }
  if (!requests.has(username)) {
    const request = fetch(`/api/users/${encodeURIComponent(username)}.json`)
      .then((response) => {
        if (!response.ok) throw new Error('User status unavailable');
        return response.json();
      })
      .finally(() => {
        if (requests.get(username) === request) requests.delete(username);
      });
    requests.set(username, request);
  }
  return requests.get(username);
}
