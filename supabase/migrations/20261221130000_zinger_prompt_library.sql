-- Prompts players wrote (lobby and the write-your-own phase). Together they are the group's Custom pack.
create table if not exists public.zinger_prompts (
  id uuid primary key default gen_random_uuid(),
  text text not null check (char_length(text) between 3 and 100),
  author_name text,
  -- 'family' prompts are dealt in every game; 'adult' ones only in adult games.
  rating text not null default 'adult' check (rating in ('adult', 'family')),
  room_code text,
  game_id uuid references public.zinger_games (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists zinger_prompts_text_key on public.zinger_prompts (lower(text));

-- Only the game server (service role) reads or writes.
alter table public.zinger_prompts enable row level security;
revoke all on public.zinger_prompts from anon, authenticated;
