import type { Sql } from '../../../shared/db/client.js';

// Call after locking the account. A transaction can wait for a later writer.
// Include edits without movements, including budget detachment.
export const accountInstant = (sql: Sql, user: string, account: string) => sql`
  greatest(clock_timestamp(),
    (select max(greatest(e.created_at,e.recorded_at)) + interval '1 microsecond'
       from balance_entries e where e.user_id=${user} and e.account_id=${account}),
    (select max(greatest(s.created_at,s.updated_at)) + interval '1 microsecond'
       from spends s where s.user_id=${user} and s.account_id=${account}))`;
