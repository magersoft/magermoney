import { connect, type Socket } from 'node:net';
import { expect, it, vi } from 'vitest';
import { receiver } from './support/receiver.js';

const request = (event: unknown) => {
  const body = `{}\n{"type":"event"}\n${JSON.stringify(event)}`;
  return `POST /api/42/envelope/ HTTP/1.1\r\nContent-Length: ${body.length}\r\n\r\n${body}`;
};
const write = (line: Socket, text: string) =>
  new Promise<void>((resolve) => line.write(text, () => resolve()));

it('reads each report whole, when several come at once and in parts', async () => {
  const service = await receiver();
  const lines = [connect(service.port, '127.0.0.1'), connect(service.port, '127.0.0.1')] as const;
  const [one, two] = [request({ nth: 1 }), request({ nth: 2 })];
  const arrived = (bytes: number) => vi.waitFor(() => expect(service.text()).toHaveLength(bytes));

  await write(lines[0], one.slice(0, -4));
  await arrived(one.length - 4);
  expect(service.events()).toEqual([]);
  await write(lines[1], two.slice(0, -4));
  await arrived(one.length + two.length - 8);
  await write(lines[0], one.slice(-4));
  await vi.waitFor(() => expect(service.events()).toEqual([{ nth: 1 }]));
  await write(lines[1], two.slice(-4));
  await vi.waitFor(() => expect(service.events()).toEqual([{ nth: 1 }, { nth: 2 }]));
  // What is searched for secrets is every byte, those of one line together.
  expect(service.text()).toBe(one + two);
  for (const line of lines) line.destroy();
  await service.close();
});
