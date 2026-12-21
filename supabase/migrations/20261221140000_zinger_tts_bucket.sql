-- Cache of the MC's generated audio, keyed by a hash of the TTS request (<hash>.mp3).
-- Private: no storage policies, so only the game server's service role can read or write it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('zinger-tts', 'zinger-tts', false, 5242880, array['audio/mpeg'])
on conflict (id) do nothing;
