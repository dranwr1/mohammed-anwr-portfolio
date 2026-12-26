-- Permission tests. Runs in a transaction and rolls back, so it is safe on the real project.
begin;
insert into auth.users (id) values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
insert into public.admins (user_id) values ('00000000-0000-0000-0000-00000000000a');
insert into public.entries (section_key, title_en, is_visible) values ('projects', 't-hidden', false);
insert into public.entries (section_key, title_en) values ('values', 't-in-hidden-section');
update public.resume set file_path = 'cv/t-live.pdf';
insert into storage.objects (bucket_id, name) values ('cv', 'cv/t-live.pdf'), ('cv', 'cv/t-old.pdf');

create temp table results (test text, ok boolean);
grant all on results to anon, authenticated;

create function pg_temp.blocked(q text) returns boolean language plpgsql as $$
declare n bigint;
begin
  execute q; get diagnostics n = row_count;
  return n = 0;
exception
  when insufficient_privilege then return true;
  -- Hosted Supabase also forbids direct SQL deletes on storage tables.
  when others then if sqlerrm like '%Storage API%' then return true; end if; raise;
end $$;

create function pg_temp.writes(who text) returns void language plpgsql as $$
declare q text;
begin
  foreach q in array array[
    'insert into public.admins (user_id) values (''00000000-0000-0000-0000-00000000000b'')',
    'update public.admins set user_id = ''00000000-0000-0000-0000-00000000000b''',
    'delete from public.admins',
    'update public.profile set name_en = ''x''',
    'update public.contact_info set email = ''a@b.co''',
    'update public.resume set file_path = ''''',
    'update public.settings set default_lang = ''ar''',
    'insert into public.sections (key) values (''zz'')',
    'update public.sections set is_visible = true',
    'delete from public.sections',
    'insert into public.entries (section_key, title_en) values (''projects'', ''x'')',
    'update public.entries set title_en = ''x''',
    'delete from public.entries',
    'insert into public.social_links (label, url) values (''x'', ''https://x.test'')',
    'insert into storage.objects (bucket_id, name) values (''media'', ''x/x.jpg'')',
    'update storage.objects set name = ''cv/pwn.pdf''',
    'delete from storage.objects'
  ] loop
    insert into results values (who || ' blocked: ' || q, pg_temp.blocked(q));
  end loop;
end $$;

set local role anon;
insert into results select 'anon cannot see hidden entries', count(*) = 0 from public.entries where title_en like 't-%';
insert into results select 'anon sees published entry', count(*) = 1 from public.entries where section_key = 'education';
insert into results select 'anon sees only the live CV file', count(*) = 1 and min(name) = 'cv/t-live.pdf' from storage.objects;
insert into results values ('anon cannot read admins', pg_temp.blocked('select * from public.admins'));
select pg_temp.writes('anon');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
insert into results select 'stranger cannot see hidden entries', count(*) = 0 from public.entries where title_en like 't-%';
insert into results select 'stranger sees no admin rows', count(*) = 0 from public.admins;
select pg_temp.writes('stranger');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
insert into results select 'admin sees hidden entries', count(*) = 2 from public.entries where title_en like 't-%';
insert into results select 'admin sees all CV files', count(*) = 2 from storage.objects;
insert into results values ('admin can update profile', not pg_temp.blocked('update public.profile set name_en = name_en'));
insert into results values ('admin can insert entry', not pg_temp.blocked('insert into public.entries (section_key, title_en) values (''projects'', ''ok'')'));
insert into results values ('admin can delete entry', not pg_temp.blocked('delete from public.entries where title_en = ''ok'''));
insert into results values ('admin can upload', not pg_temp.blocked('insert into storage.objects (bucket_id, name) values (''media'', ''p/a.jpg'')'));
insert into results values ('admin cannot delete builtin section', pg_temp.blocked('delete from public.sections where key = ''about'''));
insert into results values ('admin cannot grant admin', pg_temp.blocked('insert into public.admins (user_id) values (''00000000-0000-0000-0000-00000000000b'')'));
do $$ begin
  begin update public.entries set url = 'javascript:alert(1)'; insert into results values ('javascript: URL rejected', false);
  exception when check_violation then insert into results values ('javascript: URL rejected', true); end;
end $$;
update public.resume set is_visible = false;
reset role;
set local role anon;
insert into results select 'hidden CV is not downloadable', count(*) = 0 from storage.objects where bucket_id = 'cv';
reset role;

-- Report through an error: it shows the result in any SQL client and aborts the transaction.
do $$ declare t int; p int; f text; begin
  select count(*), count(*) filter (where ok), coalesce(string_agg(test, ' | ') filter (where ok is not true), '')
    into t, p, f from results;
  raise exception 'RLS TEST RESULT total=% passed=% failed=[%]', t, p, f;
end $$;
rollback;
