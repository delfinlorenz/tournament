NORTH YARD PICKLEBALL — SUPABASE CLOUD EDITION

WHAT THIS VERSION DOES
- Uses Supabase Auth for real email/password sign-in (no demo passwords).
- Stores the tournament workspace in a shared Supabase Postgres JSONB row.
- Uses Supabase Realtime so signed-in devices receive changes without refreshing.
- Keeps IndexedDB/localStorage as a local cache.
- Preserves the existing North Yard UI, logo, scoring, brackets, and Excel export.

IMPORTANT
This is a static HTML/CSS/Vanilla JavaScript app hosted on Vercel. Browser JavaScript cannot directly read Vercel server environment variables. The /api/supabase-config.js Vercel Function returns only the public Project URL and publishable key. Never expose the Supabase secret/service-role key.

A. SET UP SUPABASE DATABASE
1. Open Supabase > SQL Editor > New query.
2. Copy all of supabase-setup.sql into the editor and Run it.
3. Open Authentication > Users > Add user. Create your first administrator email/password.
4. Copy that user's UUID from the Users list.
5. In SQL Editor, run this, replacing the UUID and name:
   insert into public.ny_user_profiles (user_id, full_name, role, active)
   values ('PASTE-AUTH-USER-UUID', 'North Yard Admin', 'Super Admin', true);
6. Add each staff/player through Authentication > Users, then add a matching profile row. Role must be 'Tournament Staff' or 'Player'.

B. VERCEL ENVIRONMENT VARIABLES
In Vercel Project > Settings > Environment Variables add:
- SUPABASE_URL = Supabase Project URL (https://....supabase.co)
- SUPABASE_PUBLISHABLE_KEY = Supabase publishable key (starts sb_publishable_)
Select Production (and Preview if desired). Do NOT add SUPABASE_SECRET_KEY to this app. The old NEXT_PUBLIC_* variables are not required.

C. DEPLOY
1. Upload/commit the entire contents of this package to the ROOT of your Vercel project.
   Root must contain index.html, app.js, styles.css, assets/, api/, vercel.json, and supabase-setup.sql.
2. Redeploy the Vercel project.
3. Open the Vercel URL and sign in with the Supabase Auth account you created.
4. First staff/admin login initializes the shared cloud workspace from this browser's local workspace if no cloud row exists. Later devices load the shared cloud workspace.
5. Open the site on another device and sign in with a provisioned account. Updates are delivered using Supabase Realtime.

LOGIN / ROLES
- Local demo accounts have been removed.
- Create accounts in Supabase Authentication > Users.
- Every account needs a matching ny_user_profiles row.
- Only Super Admin and Tournament Staff can change records; Player is read-only at the database policy layer.

DATA MODEL
The existing app state (tournaments, players, teams, courts, matches, brackets, scoreEvents, activities) is stored as one JSONB workspace row (id=1). This keeps the existing app behavior while enabling shared cloud sync.

OFFLINE / CONFLICT NOTE
IndexedDB remains a local cache, but changes made offline cannot reach other devices until internet is restored. The workspace is currently synchronized as one JSON document. Avoid simultaneous administrative edits from multiple devices because concurrent full-workspace saves can overwrite one another. A later normalized-table design can support finer-grained conflict handling.

TROUBLESHOOTING
- /api/supabase-config 404: ensure api/supabase-config.js is at the project root and redeploy.
- /api/supabase-config 503: check Vercel variable names/values and redeploy.
- Login says no active North Yard role: create ny_user_profiles row for that Supabase Auth UUID.
- Data access denied: rerun SQL setup and ensure the profile is active.
- Never expose SUPABASE_SECRET_KEY or service-role keys.
