import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** An install that WebKit left to the next launch (ADR 0021), said of a test that passed too. */
export const STRANDED_INSTALL = 'stranded-install';

type Hold = (file: { path: string; own: boolean }) => Promise<void> | undefined;

/**
 * The built PWA on an address of its own, so a test decides when the worker
 * gets a file (`own` marks what the worker asked for) and when the server is
 * gone. WebKit in Playwright cannot route a worker's requests or navigate in
 * its offline mode, but it does open a page from the worker without a server.
 */
export async function workerProxy(web: string, hold: Hold = () => undefined, workerPrefix = '') {
  const sent = { worker: 0 };
  let down = false;
  const server = createServer(async (request, response) => {
    if (down) return void request.socket.destroy();
    const path = request.url!;
    const own = !!request.headers.referer?.endsWith('/sw.js');
    await hold({ path, own });
    const answer = await fetch(web + path, {
      headers: { accept: request.headers.accept ?? '*/*' },
    });
    const body = Buffer.from(await answer.arrayBuffer());
    response.writeHead(answer.status, {
      'content-type': answer.headers.get('content-type') ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    if (path === '/sw.js' && workerPrefix) response.write(workerPrefix + '\n');
    response.end(body, () => {
      if (path === '/sw.js') sent.worker = Date.now();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** The connection is gone, except for the requests already being held. */
  const stop = () => {
    down = true;
  };
  const close = () => {
    server.close();
    server.closeAllConnections();
  };
  return { origin, sent, stop, close };
}
