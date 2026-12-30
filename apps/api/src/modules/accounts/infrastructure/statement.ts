// Correlated with account a. Rewind actual movements from the top of the
// journal. A manual entry inserted later into history can match the amount
// by chance, but cannot precede a spend that was already on the account.
export const journal = (withoutTop = false) => `
  with movements as (
    select e.id, e.xmin::text as version, e.recorded_at, e.created_at, e.amount, e.origin,
           e.spent, e.spend_id,
           case when e.origin='spend' then -e.spent
                when e.origin='inflow' then i.credited_amount
                when t.from_account_id=e.account_id then -t.amount_sent
                else coalesce(t.amount_received,0) end as moved
    from balance_entries e
    left join inflows i on i.user_id=e.user_id and i.id=e.inflow_id
    left join transfers t on t.user_id=e.user_id and t.id=e.transfer_id
    where ${withoutTop ? 'e.id<>b.id and' : ''} e.account_id=a.id and e.user_id=a.user_id
  ), trail as (
    select *, row_number() over newest as position,
      origin='manual' and amount=first_value(amount) over newest - sum(moved) over newest
        and created_at<=coalesce(min(created_at) filter(where origin='spend') over newest,'infinity') as is_stated
    from movements
    window newest as (order by recorded_at desc,created_at desc,id desc)
  )`;
