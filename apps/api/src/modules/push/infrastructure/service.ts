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
    return status;
  }
  return {
    async state(d: Device) {
      const [current] =
        await sql`select revision, preferences from push_subscriptions where user_id=${d.owner} and id=${d.id} and revoke_hash=${hash(d.revoke)}`;
      const [health] = await sql`select exists(select 1 from push_schedule
        where completed_at between now() - interval '45 minutes' and now()) as scheduled`;
      return {
        publicKey: config.publicKey,
        current: current ?? null,
        scheduled: health!.scheduled as boolean,
      };
    },
    async save(d: Registration) {
      const preferences = sql.json(d.preferences);
      if (d.revision) {
        const [row] =
          await sql`update push_subscriptions set endpoint=${d.endpoint},auth=${d.keys.auth},p256dh=${d.keys.p256dh},preferences=${preferences},revision=gen_random_uuid()
 where user_id=${d.owner} and id=${d.id} and revision=${d.revision} and revoke_hash=${hash(d.revoke)} returning revision,preferences`;
        return row;
      }
      return sql.begin(async (tx) => {
        // Serialize registrations per owner so concurrent devices cannot both take slot ten.
        await tx`select id from profiles where id=${d.owner} for update`;
        const [row] =
          await tx`insert into push_subscriptions(id,user_id,endpoint,auth,p256dh,revoke_hash,preferences,last_day,last_balances)
 values(${d.id},${d.owner},${d.endpoint},${d.keys.auth},${d.keys.p256dh},${hash(d.revoke)},${preferences},${d.previous?.day ?? null},${d.previous?.balances ?? null})
 on conflict do nothing returning revision,preferences`;
        if (row)
          await tx`delete from push_subscriptions where user_id=${d.owner} and id in (
          select id from push_subscriptions where user_id=${d.owner}
          order by registered_at desc,id desc offset 10)`;
        return row;
      });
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
      const status = await send(
        row,
        '/settings/notifications',
        row.preferences.locale === 'ru' ? 'Уведомления работают' : 'Notifications are working',
      );
      return status >= 200 && status < 300;
    },
    async run(deps: AppDeps) {
      const rows = await sql<
        Stored[]
      >`select *,last_day::text as last_day,last_balances::text as last_balances from push_subscriptions order by row_number() over(partition by user_id order by id),user_id`;
      let failed = 0,
        sent = 0;
      const now = deps.clock.now();
      async function visit(row: Stored) {
        try {
          const p = PushPreferences.parse(row.preferences);
          const { day, hour } = localTime(now, p.zone);
          if (hour < p.hour || hour >= p.hour + 3 || (row.lastDay && row.lastDay >= day)) return;
          const message = await reminder(deps, row.userId, p, day, row.lastBalances);
          if (!message) return;
          // Reserve before I/O. A timeout may already have delivered a notification.
          const [claim] = await sql`update push_subscriptions set
            last_day=${day},last_balances=case when ${message.balances} then ${day}::date else last_balances end,
            attempts=case when attempt_day=${day} then attempts+1 else 1 end,
            attempt_day=${day},last_attempt_at=${now}
            where id=${row.id} and user_id=${row.userId} and revision=${row.revision}
              and (last_day is null or last_day<${day})
              and (attempt_day is distinct from ${day}::date or
                  (attempts<3 and last_attempt_at<=${now}::timestamptz-interval '10 minutes'))
            returning id`;
          if (!claim) return;
          const status = await send(row, message.path, message.body);
          if (status >= 200 && status < 300) {
            sent++;
            return;
          }
          // Only an explicit temporary refusal releases both reservations. A thrown
          // timeout is ambiguous. Never undo another day's or a new device's claim.
          if (status === 429 || (status >= 500 && status < 600)) {
            await sql`update push_subscriptions set last_day=${row.lastDay},last_balances=${row.lastBalances}
              where id=${row.id} and user_id=${row.userId} and last_day=${day}
                and last_attempt_at=${now}`;
          }
          failed++;
        } catch {
          failed++;
        }
      }
      for (let i = 0; i < rows.length; i += 4) await Promise.all(rows.slice(i, i + 4).map(visit));
      if (failed)
        deps.reportError?.(
          Promise.resolve({
            route: '/jobs/push',
            code: 'PROVIDER_FAILED',
            at: now.getTime(),
            error: null,
          }),
        );
      // Quiet days count. A run in which every attempted delivery failed does not.
      if (!failed || sent)
        await sql`insert into push_schedule(completed_at) values(clock_timestamp())
        on conflict(singleton) do update set completed_at=excluded.completed_at`;
      return { failed, sent };
    },
  };
}
