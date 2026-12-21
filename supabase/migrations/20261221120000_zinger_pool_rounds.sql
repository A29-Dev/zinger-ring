-- Bonus and final rounds put every player on one prompt, so a matchup can have more than two players.
alter table public.zinger_matchups
  add column if not exists kind text not null default 'main' check (kind in ('main', 'bonus', 'final')),
  add column if not exists players uuid[];

update public.zinger_matchups set players = array[player_a, player_b] where players is null;

alter table public.zinger_matchups
  alter column player_a drop not null,
  alter column player_b drop not null,
  alter column players set not null;

-- The final gives each voter 3 votes (up to 2 on one answer), so a voter can have several rows per matchup.
alter table public.zinger_votes add column if not exists slot smallint not null default 0;
alter table public.zinger_votes drop constraint if exists zinger_votes_game_id_matchup_key_voter_id_key;
alter table public.zinger_votes add constraint zinger_votes_one_per_slot unique (game_id, matchup_key, voter_id, slot);
