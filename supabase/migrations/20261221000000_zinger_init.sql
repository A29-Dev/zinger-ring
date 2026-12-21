-- Zinger Ring: saved games. Lives in the shared littledudesMVP project, so every
-- table is prefixed zinger_. Only the game server (service role) reads or writes:
-- RLS is on with no policies, and anon/authenticated have no grants.

create table public.zinger_games (
  id uuid primary key default gen_random_uuid(),
  room_code text not null,
  status text not null default 'active' check (status in ('active', 'finished', 'abandoned')),
  settings jsonb not null,
  seed bigint not null,
  phase text,
  round int not null default 0,
  -- Full engine + room state, rewritten after every phase, used to resume after a crash.
  snapshot jsonb,
  winner_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index zinger_games_status_updated on public.zinger_games (status, updated_at desc);

create table public.zinger_players (
  id uuid primary key,
  game_id uuid not null references public.zinger_games (id) on delete cascade,
  name text not null,
  avatar jsonb not null,
  role text not null check (role in ('player', 'audience')),
  is_bot boolean not null default false,
  -- sha256 of the phone's device token (the raw token never leaves the phone + server memory)
  device_hash text not null,
  final_score int,
  final_rank int,
  joined_at timestamptz not null default now()
);
create index zinger_players_game on public.zinger_players (game_id);
create index zinger_players_device on public.zinger_players (device_hash);

create table public.zinger_matchups (
  game_id uuid not null references public.zinger_games (id) on delete cascade,
  key text not null, -- e.g. r1m0
  round int not null,
  idx int not null,
  prompt text not null,
  player_a uuid not null,
  player_b uuid not null,
  created_at timestamptz not null default now(),
  primary key (game_id, key)
);

create table public.zinger_answers (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.zinger_games (id) on delete cascade,
  matchup_key text not null,
  player_id uuid not null,
  text text not null,
  is_safety boolean not null default false,
  created_at timestamptz not null default now(),
  unique (game_id, matchup_key, player_id)
);

create table public.zinger_votes (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.zinger_games (id) on delete cascade,
  matchup_key text not null,
  voter_id uuid not null,
  target_player_id uuid not null,
  is_audience boolean not null default false,
  created_at timestamptz not null default now(),
  unique (game_id, matchup_key, voter_id)
);

create table public.zinger_score_events (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.zinger_games (id) on delete cascade,
  player_id uuid not null,
  round int not null,
  matchup_key text,
  points int not null,
  reason text not null, -- matchup | sweep | event:* ...
  total_after int not null,
  created_at timestamptz not null default now()
);
create index zinger_score_events_game on public.zinger_score_events (game_id);

-- Random events and other notable moments (used from Phase 6 on).
create table public.zinger_events (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.zinger_games (id) on delete cascade,
  type text not null,
  round int,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index zinger_events_game on public.zinger_events (game_id);
create index zinger_answers_game on public.zinger_answers (game_id);
create index zinger_votes_game on public.zinger_votes (game_id);

do $$
declare t text;
begin
  foreach t in array array['zinger_games','zinger_players','zinger_matchups','zinger_answers','zinger_votes','zinger_score_events','zinger_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
