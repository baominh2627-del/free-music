-- Pink Tune optional Supabase schema for storing per-track Hook & Most-Replayed markers.
-- The frontend loads track-hooks.json by default (zero-config, offline PWA ready) and
-- automatically prefers hook_data from public.pink_tune_tracks when this column exists.

alter table public.pink_tune_tracks
  add column if not exists hook_data jsonb;

-- Keep JSON payloads bounded and structurally valid (object with markers array when set).
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'pink_tune_tracks_hook_data_valid'
      and conrelid = 'public.pink_tune_tracks'::regclass
  ) then
    alter table public.pink_tune_tracks
      add constraint pink_tune_tracks_hook_data_valid
      check (
        hook_data is null
        or (
          jsonb_typeof(hook_data) = 'object'
          and jsonb_typeof(hook_data -> 'm') = 'array'
          and jsonb_array_length(hook_data -> 'm') between 1 and 12
          and octet_length(hook_data::text) <= 8192
        )
      );
  end if;
end
$$;

-- Existing RLS policies on public.pink_tune_tracks already allow:
--   - anon / authenticated: SELECT where is_published = true
--   - admins (public.is_pink_tune_admin()): UPDATE / DELETE
--   - signed-in uploaders: INSERT with uploader_id = (select auth.uid())
-- Refresh PostgREST schema cache after running this migration:
notify pgrst, 'reload schema';
