-- Dedicated portfolio project only. Never run this against any other database.

-- ---------- admin allow-list ----------
-- Rows are added only from the Supabase SQL editor. The API roles cannot write here.
create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create schema if not exists private;
grant usage on schema private to authenticated;

-- SECURITY INVOKER: a user can only ever see their own admins row.
create function private.is_admin() returns boolean
language sql stable security invoker set search_path = ''
as $$ select exists (select 1 from public.admins a where a.user_id = (select auth.uid())) $$;
revoke all on function private.is_admin() from public;
grant execute on function private.is_admin() to authenticated;

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = ''
as $$ begin new.updated_at = now(); return new; end $$;

-- ---------- content ----------
create table public.profile (
  id smallint primary key default 1 check (id = 1),
  name_en text not null default '' check (char_length(name_en) <= 120),
  name_ar text not null default '' check (char_length(name_ar) <= 120),
  title_en text not null default '' check (char_length(title_en) <= 160),
  title_ar text not null default '' check (char_length(title_ar) <= 160),
  intro_en text not null default '' check (char_length(intro_en) <= 600),
  intro_ar text not null default '' check (char_length(intro_ar) <= 600),
  location_en text not null default '' check (char_length(location_en) <= 120),
  location_ar text not null default '' check (char_length(location_ar) <= 120),
  about_lead_en text not null default '' check (char_length(about_lead_en) <= 600),
  about_lead_ar text not null default '' check (char_length(about_lead_ar) <= 600),
  about_body_en text not null default '' check (char_length(about_body_en) <= 4000),
  about_body_ar text not null default '' check (char_length(about_body_ar) <= 4000),
  photo_path text not null default '' check (photo_path ~ '^([a-z0-9-]+/[a-z0-9-]+\.(jpg|png|webp))?$'),
  updated_at timestamptz not null default now()
);

create table public.contact_info (
  id smallint primary key default 1 check (id = 1),
  email text not null default '' check (email = '' or (email ~ '^[^@\s?&]+@[^@\s?&]+\.[^@\s?&]+$' and char_length(email) <= 254)),
  phone text not null default '' check (phone ~ '^(\+?[0-9 ()-]{6,20})?$'),
  whatsapp text not null default '' check (whatsapp ~ '^(\+?[0-9 ()-]{6,20})?$'),
  updated_at timestamptz not null default now()
);

create table public.resume (
  id smallint primary key default 1 check (id = 1),
  file_path text not null default '' check (file_path ~ '^(cv/[a-z0-9-]+\.pdf)?$'),
  is_visible boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.settings (
  id smallint primary key default 1 check (id = 1),
  default_lang text not null default 'en' check (default_lang in ('en', 'ar')),
  eyebrow_en text not null default '' check (char_length(eyebrow_en) <= 120),
  eyebrow_ar text not null default '' check (char_length(eyebrow_ar) <= 120),
  motto_en text not null default '' check (char_length(motto_en) <= 240),
  motto_ar text not null default '' check (char_length(motto_ar) <= 240),
  updated_at timestamptz not null default now()
);

-- New sections are new rows; their items live in public.entries.
create table public.sections (
  key text primary key check (key ~ '^[a-z][a-z0-9-]{1,30}$'),
  title_en text not null default '' check (char_length(title_en) <= 120),
  title_ar text not null default '' check (char_length(title_ar) <= 120),
  sort_order integer not null default 100,
  is_visible boolean not null default true,
  is_builtin boolean not null default false
);

create table public.entries (
  id uuid primary key default gen_random_uuid(),
  section_key text not null references public.sections (key) on delete cascade,
  title_en text not null default '' check (char_length(title_en) <= 200),
  title_ar text not null default '' check (char_length(title_ar) <= 200),
  subtitle_en text not null default '' check (char_length(subtitle_en) <= 200),
  subtitle_ar text not null default '' check (char_length(subtitle_ar) <= 200),
  period_en text not null default '' check (char_length(period_en) <= 80),
  period_ar text not null default '' check (char_length(period_ar) <= 80),
  description_en text not null default '' check (char_length(description_en) <= 2000),
  description_ar text not null default '' check (char_length(description_ar) <= 2000),
  url text not null default '' check (url = '' or (url ~* '^https://[^\s]+$' and char_length(url) <= 500)),
  image_path text not null default '' check (image_path ~ '^([a-z0-9-]+/[a-z0-9-]+\.(jpg|png|webp))?$'),
  tags text[] not null default '{}' check (cardinality(tags) <= 20 and char_length(array_to_string(tags, ',')) <= 600),
  sort_order integer not null default 0,
  is_visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (title_en <> '' or title_ar <> '')
);
create index entries_section_idx on public.entries (section_key, sort_order);

create table public.social_links (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(label) between 1 and 60),
  url text not null check (url ~* '^https://[^\s]+$' and char_length(url) <= 500),
  sort_order integer not null default 0,
  is_visible boolean not null default true
);

create trigger touch before update on public.profile for each row execute function private.touch_updated_at();
create trigger touch before update on public.contact_info for each row execute function private.touch_updated_at();
create trigger touch before update on public.resume for each row execute function private.touch_updated_at();
create trigger touch before update on public.settings for each row execute function private.touch_updated_at();
create trigger touch before update on public.entries for each row execute function private.touch_updated_at();

-- ---------- privileges (first gate) ----------
revoke all on public.admins, public.profile, public.contact_info, public.resume, public.settings,
  public.sections, public.entries, public.social_links from anon, authenticated;

grant select on public.profile, public.contact_info, public.resume, public.settings,
  public.sections, public.entries, public.social_links to anon, authenticated;
grant select on public.admins to authenticated;
grant update on public.profile, public.contact_info, public.resume, public.settings to authenticated;
grant insert, update, delete on public.sections, public.entries, public.social_links to authenticated;

-- ---------- row level security (second gate) ----------
alter table public.admins enable row level security;
alter table public.profile enable row level security;
alter table public.contact_info enable row level security;
alter table public.resume enable row level security;
alter table public.settings enable row level security;
alter table public.sections enable row level security;
alter table public.entries enable row level security;
alter table public.social_links enable row level security;

create policy "own row" on public.admins for select to authenticated using (user_id = (select auth.uid()));

create policy "public read" on public.profile for select to anon, authenticated using (true);
create policy "public read" on public.settings for select to anon, authenticated using (true);
create policy "public read" on public.sections for select to anon, authenticated using (is_visible);
create policy "public read" on public.entries for select to anon, authenticated
  using (is_visible and exists (select 1 from public.sections s where s.key = section_key and s.is_visible));
create policy "public read" on public.contact_info for select to anon, authenticated
  using (exists (select 1 from public.sections s where s.key = 'contact' and s.is_visible));
create policy "public read" on public.social_links for select to anon, authenticated
  using (is_visible and exists (select 1 from public.sections s where s.key = 'contact' and s.is_visible));
create policy "public read" on public.resume for select to anon, authenticated
  using (is_visible and exists (select 1 from public.sections s where s.key = 'contact' and s.is_visible));

create policy "admin read" on public.sections for select to authenticated using ((select private.is_admin()));
create policy "admin read" on public.entries for select to authenticated using ((select private.is_admin()));
create policy "admin read" on public.contact_info for select to authenticated using ((select private.is_admin()));
create policy "admin read" on public.social_links for select to authenticated using ((select private.is_admin()));
create policy "admin read" on public.resume for select to authenticated using ((select private.is_admin()));

create policy "admin update" on public.profile for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin update" on public.contact_info for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin update" on public.resume for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin update" on public.settings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "admin insert" on public.sections for insert to authenticated with check ((select private.is_admin()) and not is_builtin);
create policy "admin update" on public.sections for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin delete" on public.sections for delete to authenticated using ((select private.is_admin()) and not is_builtin);

create policy "admin insert" on public.entries for insert to authenticated with check ((select private.is_admin()));
create policy "admin update" on public.entries for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin delete" on public.entries for delete to authenticated using ((select private.is_admin()));

create policy "admin insert" on public.social_links for insert to authenticated with check ((select private.is_admin()));
create policy "admin update" on public.social_links for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin delete" on public.social_links for delete to authenticated using ((select private.is_admin()));

-- ---------- storage ----------
-- media: public images. cv: private; readable only while it is the published, visible CV.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('media', 'media', true, 3145728, array['image/jpeg', 'image/png', 'image/webp']),
  ('cv', 'cv', false, 5242880, array['application/pdf']);

create policy "portfolio admin read" on storage.objects for select to authenticated
  using (bucket_id in ('media', 'cv') and (select private.is_admin()));
create policy "portfolio admin insert" on storage.objects for insert to authenticated
  with check (bucket_id in ('media', 'cv') and (select private.is_admin()));
create policy "portfolio admin update" on storage.objects for update to authenticated
  using (bucket_id in ('media', 'cv') and (select private.is_admin()))
  with check (bucket_id in ('media', 'cv') and (select private.is_admin()));
create policy "portfolio admin delete" on storage.objects for delete to authenticated
  using (bucket_id in ('media', 'cv') and (select private.is_admin()));
-- The subquery runs under the caller's RLS on public.resume, so hiding the CV stops new downloads.
-- A signed URL created earlier keeps working until the file is replaced or removed.
create policy "published cv read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'cv' and exists (select 1 from public.resume r where r.file_path = storage.objects.name and r.is_visible));

-- ---------- seed: only information the owner confirmed for publication ----------
insert into public.profile (name_en, name_ar) values ('Mohamed Anwar', 'محمد أنور');
insert into public.contact_info default values;
insert into public.resume default values;
insert into public.settings default values;
insert into public.sections (key, title_en, title_ar, sort_order, is_visible, is_builtin) values
  ('about', 'About', 'نبذة', 10, true, true),
  ('values', 'Values', 'القيم', 15, false, true),
  ('education', 'Education', 'التعليم', 20, true, true),
  ('experience', 'Experience', 'الخبرات', 30, true, true),
  ('projects', 'Projects', 'المشروعات', 40, true, true),
  ('skills', 'Skills', 'المهارات', 50, true, true),
  ('contact', 'Contact', 'التواصل', 90, true, true);
insert into public.entries (section_key, title_en, title_ar) values
  ('education', 'Faculty of Medicine, Boys'' Cairo', 'كلية الطب (بنين) بالقاهرة');
