# Mohamed Anwar: Personal Portfolio

Bilingual (English / العربية, LTR and RTL) portfolio with a private admin dashboard.

- Site: https://dranwr1.github.io/mohammed-anwr-portfolio/
- Dashboard: https://dranwr1.github.io/mohammed-anwr-portfolio/admin.html
- Backend: a dedicated Supabase project (`sbyqfzozhptwsbhzogod`, Frankfurt)

## Layout

| Path | Purpose |
| --- | --- |
| `site/` | Everything that is published (plain HTML, CSS and ES modules; no build step) |
| `supabase/migrations/` | Database schema, Row Level Security and storage policies |
| `supabase/tests/rls_test.sql` | Permission tests; runs in a transaction and changes nothing |
| `tests/e2e.js` | Browser tests against an in-memory stand-in for Supabase (needs Playwright) |
| `.github/workflows/deploy.yml` | Publishes `site/` on every push to `main` |

## One-time admin setup

1. Supabase dashboard → **Authentication → Sign In / Providers**: turn **off** "Allow new users to sign up".
2. **Authentication → Users → Add user → Create new user**: your email, a long unique password, "Auto Confirm User" on.
3. **SQL Editor**, with your email filled in:

   ```sql
   insert into public.admins (user_id)
   select id from auth.users where email = 'YOUR_EMAIL';
   ```

4. Sign in at `admin.html`. The session lasts until the tab is closed.

Forgot the password? Delete the user in the Supabase dashboard and repeat steps 2 and 3.

## Security model

- Authorization is enforced by the database: only users listed in `public.admins` can write. The API cannot add to that table.
- Visitors can read only visible content. The CV is in a private bucket and is readable only while published.
- Images are public once uploaded. Uploads are re-encoded in the browser, which removes camera metadata.
- Hiding is not deleting: About text, image links and previously signed CV links can still be fetched. Remove anything that must be private.
- `site/js/config.js` holds the project URL and **publishable** key, which are public by design. No secrets or environment variables are needed. Never add a `service_role` or secret key.

## Development

```bash
python3 -m http.server -d site 8000   # preview
node tests/e2e.js                     # browser tests
```

Schema changes go in a new file in `supabase/migrations/`; then run the permission tests.

Free Supabase projects are paused after about a week without activity. If the site shows "content could not be loaded", resume the project in the Supabase dashboard.
