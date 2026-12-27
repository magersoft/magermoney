// Older NetworkFirst workers ignore this probe. Only the controlling worker
// can answer on the port the page sent it.
self.addEventListener('message', (event) => {
  if (event.data === 'private-reads') event.ports[0]?.postMessage('shell-only');
});
