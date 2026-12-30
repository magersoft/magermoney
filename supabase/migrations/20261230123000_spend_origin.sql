-- Commit the new value before any constraint refers to it.
set local lock_timeout = '2s';

alter type public.balance_entry_origin add value 'spend';
