-- Staging SQL: review and test before applying to the production database.
begin;
create table if not exists public.auth_login_aliases (
  login text primary key check (login ~ '^[a-z][a-z0-9._-]{2,31}$'),
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.auth_login_aliases enable row level security;
revoke all on table public.auth_login_aliases from public, anon, authenticated;
grant select, insert, update, delete on table public.auth_login_aliases to service_role;
commit;
-- No automatic assignment of usernames, no password changes, no changes to existing users.
