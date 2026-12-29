import { createHash } from 'node:crypto';
import { generateRequestDetails } from 'web-push';
import {
  PushEndpoint,
  PushPreferences,
  type Preferences,
  type Registration,
} from '@magermoney/contracts/push';
import type { AppDeps } from '../../../app.js';
import type { Sql } from '../../../shared/db/client.js';
import { localTime, reminder } from '../application/reminder.js';

type Device = Pick<Registration, 'owner' | 'id' | 'revoke'>;
type Stored = {
  id: string;
  userId: string;
  endpoint: string;
  auth: string;
  p256dh: string;
  revision: string;
  preferences: Preferences;
  lastDay: string | null;
  lastBalances: string | null;
};
type Config = { publicKey: string; privateKey: string; subject: string; origin: string };
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const post = async (endpoint: string, request: RequestInit) => {
  const result = await fetch(endpoint, request);
  await result.body?.cancel();
  return result.status;
};

export function pushService(sql: Sql, config: Config, transport = post) {
  const { origin, ...vapidDetails } = config;
  async function send(row: Stored, path: string, body: string) {
    const endpoint = PushEndpoint.parse(row.endpoint);
    const notification = { title: 'Magermoney', body, navigate: new URL(path, origin).href };
    const request = generateRequestDetails(
      { endpoint, keys: { auth: row.auth, p256dh: row.p256dh } },
      JSON.stringify({ web_push: 8030, notification }),
      { vapidDetails, TTL: 900, contentEncoding: 'aes128gcm' },
    );
    const status = await transport(endpoint, {
      method: 'POST',
      headers: request.headers,
      body: new Uint8Array(request.body!),
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    // A refused old endpoint says nothing about a replacement registered in flight.
    if (status === 410 || status === 404)
      await sql`delete from push_subscriptions where id=${row.id} and user_id=${row.userId} and revision=${row.revision}`;
    return status >= 200 && status < 300;
  }
  return {
    async state(d: Device) {
      const [current] =
        await sql`select revision, preferences from push_subscriptions where user_id=${d.owner} and id=${d.id} and revoke_hash=${hash(d.revoke)}`;
      return { publicKey: config.publicKey, current: current ?? null };
    },
    async save(d: Registration) {
      const preferences = sql.json(d.preferences);
      const [row] = d.revision
        ? await sql`update push_subscriptions set endpoint=${d.endpoint},auth=${d.keys.auth},p256dh=${d.keys.p256dh},preferences=${preferences},revision=gen_random_uuid()
 where user_id=${d.owner} and id=${d.id} and revision=${d.revision} and revoke_hash=${hash(d.revoke)} returning revision,preferences`
        : await sql`insert into push_subscriptions(id,user_id,endpoint,auth,p256dh,revoke_hash,preferences,last_day,last_balances)
 values(${d.id},${d.owner},${d.endpoint},${d.keys.auth},${d.keys.p256dh},${hash(d.revoke)},${preferences},${d.previous?.day ?? null},${d.previous?.balances ?? null})
 on conflict do nothing returning revision,preferences`;
      return row;
    },
    async revoke(d: Device) {
      const [previous] =
        await sql`delete from push_subscriptions where id=${d.id} and user_id=${d.owner} and revoke_hash=${hash(d.revoke)} returning last_day::text as day,last_balances::text as balances`;
      return previous ?? null;
    },
    async test(d: Device) {
      const [row] = await sql<
        Stored[]
      >`update push_subscriptions set tested_at=now() where id=${d.id} and user_id=${d.owner} and revoke_hash=${hash(d.revoke)} and (tested_at is null or tested_at<now()-interval '30 seconds') returning *`;
      if (!row) return null;
      return send(
        row,
        '/settings/notifications',
        row.preferences.locale === 'ru' ? 'Уведомления работают' : 'Notifications are working',
      );
    },
    async run(deps: AppDeps) {
      const rows = await sql<
        Stored[]
      >`select *,last_day::text as last_day,last_balances::text as last_balances from push_subscriptions order by id`;
      let failed = 0,
        sent = 0;
      const now = deps.clock.now();
      async function visit(row: Stored) {
        try {
          const p = PushPreferences.parse(row.preferences);
          const { day, hour } = localTime(now, p.zone);
          if (hour < p.hour || (row.lastDay && row.lastDay >= day)) return;
          const message = await reminder(deps, row.userId, p, day, row.lastBalances);
          if (!message) return;
          // Reserve before I/O. A timeout may already have delivered a notification.
          const claim =
            await sql`update push_subscriptions set last_day=${day},last_balances=case when ${message.balances} then ${day}::date else last_balances end
 where id=${row.id} and user_id=${row.userId} and revision=${row.revision} and (last_day is null or last_day<${day}) returning id`;
          if (!claim.length) return;
          if (await send(row, message.path, message.body)) sent++;
          else failed++;
        } catch {
          failed++;
        }
      }
      for (let i = 0; i < rows.length; i += 4) await Promise.all(rows.slice(i, i + 4).map(visit));
      return { failed, sent };
    },
  };
}
