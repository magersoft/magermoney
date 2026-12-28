import { createServer, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

/** What the service does with a report: takes it, refuses it, takes it and stays silent, or drops the line. */
export type Manner = 'takes' | 'refuses' | 'limits' | 'silent' | 'drops';

const answers = {
  takes: '200 OK',
  refuses: '500 Internal Server Error',
  limits: '429 Too Many Requests\r\nRetry-After: 60',
} as const;

/**
 * Stands in for the error service in tests. It keeps every byte it is sent, the
 * request line and the headers too: what must not leave the device may leave in
 * any of them, and a parser would show only what it knows of.
 */
export async function receiver(manner: Manner = 'takes') {
  /** What came over each connection: several send at once, and their bytes come mixed. */
  const received: Buffer[][] = [];
  /** The bodies that have come whole. */
  const bodies: string[] = [];
  const sockets = new Set<Socket>();
  let now = manner;
  let requests = 0;

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    const line: Buffer[] = [];
    received.push(line);
    let pending = Buffer.alloc(0);
    socket.on('data', (bytes) => {
      line.push(bytes);
      pending = Buffer.concat([pending, bytes]);
      for (;;) {
        const end = pending.indexOf('\r\n\r\n');
        if (end < 0) return;
        const head = pending.subarray(0, end).toString('latin1');
        const length = Number(/^content-length: *(\d+)/im.exec(head)?.[1] ?? 0);
        if (/^transfer-encoding:/im.test(head)) throw new Error('The receiver reads no chunks');
        if (pending.length < end + 4 + length) return;
        bodies.push(pending.subarray(end + 4, end + 4 + length).toString('utf8'));
        pending = pending.subarray(end + 4 + length);
        requests++;
        if (now === 'drops') return void socket.destroy();
        if (now === 'silent') continue;
        socket.write(
          `HTTP/1.1 ${answers[now]}\r\nAccess-Control-Allow-Origin: *\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}`,
        );
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  const text = () => Buffer.concat(received.flat()).toString('utf8');
  return {
    port,
    /** By name and not by address: the bytes are searched for addresses. */
    dsn: `http://publickey@localhost:${port}/42`,
    text,
    requests: () => requests,
    /** The reports themselves, as the service would read them. */
    events: () =>
      bodies.flatMap((body) =>
        [...body.matchAll(/^\{"type":"event"\}\n(.+)$/gm)].map(
          ([, event]) => JSON.parse(event!) as Record<string, unknown>,
        ),
      ),
    behave: (next: Manner) => void (now = next),
    forget: () => {
      for (const line of received) line.length = 0;
      bodies.length = 0;
      requests = 0;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
