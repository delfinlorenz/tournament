NORTH YARD PICKLEBALL — TOURNAMENT MANAGEMENT SYSTEM
Supabase Cloud + Cross-Device Live Updates

WHAT IS INCLUDED
- Exactly three assignable courts: Court 1, Court 2, and Court 3. Match scheduling and editing use this fixed list; legacy invalid court labels are normalized to Court 1.
- Tournament, player, team, court, match, bracket, and results management.
- Court-side score entry, pickleball serve state, point history, and live scoreboard.
- Supabase email/password authentication and role-based access.
- Shared cloud workspace stored in Supabase Postgres.
- Supabase Realtime updates for signed-in devices.
- IndexedDB/localStorage cache for local persistence and same-browser tab updates.
- Optimistic cloud revision checks: stale full-workspace saves are rejected instead of silently overwriting newer cloud data.

IMPORTANT LIMITATION
This app currently stores the tournament workspace as one JSONB document. It is suitable for a small tournament team, but it is not a normalized event-by-event scoring database. If two staff members edit unrelated records at exactly the same time, one save may be rejected and the latest cloud workspace will reload. Reapply the rejected change after reload. Do not use offline scoring when other devices must see the score immediately.

A. SUPABASE DATABASE SETUP
1. Open Supabase Dashboard > SQL Editor > New query.
2. Run the complete supabase-setup.sql file from this package.
   The script is designed to be re-runnable and creates the tables, RLS policies,
   secure save function, and Realtime publication configuration.
3. Open Authentication > Users > Add user. Create the first administrator.
4. Copy the Auth user's UUID.
5. In SQL Editor, run this statement, replacing the UUID and display name:

   insert into public.ny_user_profiles (user_id, full_name, role, active)
   values ('AUTH-USER-UUID-HERE', 'North Yard Admin', 'Super Admin', true)
   on conflict (user_id) do update
   set full_name = excluded.full_name,
       role = excluded.role,
       active = excluded.active;

6. Create additional accounts under Authentication > Users.
   Add a profile row for every account. Use only these role values:
   - Super Admin
   - Tournament Staff
   - Player

   Example staff profile:
   insert into public.ny_user_profiles (user_id, full_name, role, active)
   values ('STAFF-AUTH-UUID-HERE', 'Court Staff', 'Tournament Staff', true);

   Example player profile:
   insert into public.ny_user_profiles (user_id, full_name, role, active)
   values ('PLAYER-AUTH-UUID-HERE', 'Player Name', 'Player', true);

7. Confirm Realtime is enabled for public.ny_workspace:
   Supabase > Database > Publications > supabase_realtime.
   The SQL script adds the table to this publication if it is not already present.

B. VERCEL ENVIRONMENT VARIABLES
In Vercel Project > Settings > Environment Variables add:
- SUPABASE_URL = your Supabase Project URL (https://....supabase.co)
- SUPABASE_PUBLISHABLE_KEY = your Supabase publishable key (starts sb_publishable_)

Select Production (and Preview if required), then redeploy.
Never put the Supabase secret/service-role key in browser code or Vercel variables
used by this public configuration endpoint.

C. DEPLOY
1. Upload/commit the contents of this folder to the ROOT of your Vercel project.
   The root must contain index.html, app.js, styles.css, assets/, api/,
   supabase-setup.sql, and vercel.json.
2. Confirm api/supabase-config.js is deployed as the /api/supabase-config function.
3. Redeploy after setting environment variables.
4. Open the Vercel URL and sign in using a provisioned Supabase Auth account.
5. The first Super Admin or Tournament Staff login initializes the cloud workspace
   from that browser's saved local workspace if the cloud row does not exist.
6. Sign in on the second device with another provisioned account.
   Keep both devices online and leave the tournament page open.

D. COURT ASSIGNMENT
- Every manually scheduled match must be assigned to Court 1, Court 2, or Court 3.
- Bracket-generated matches default to Court 1 and can be reassigned by staff.
- The match list filter offers All courts, Court 1, Court 2, and Court 3 only.
- Existing records with an unsupported court label are normalized to Court 1. Review and reassign those fixtures if needed.

E. LIVE SCORING ON ANOTHER DEVICE
- Both devices must use the same deployed Vercel URL.
- Both users must sign in to accounts with active ny_user_profiles records.
- The scoring device must have internet access.
- The viewer device must remain online with the app open.
- Score changes are saved to ny_workspace and delivered through Supabase Realtime.
- If the viewer device was offline or asleep, it refreshes the cloud workspace when
  the page becomes visible or the network reconnects.
- Only Super Admin and Tournament Staff can change scores or tournament data.
  Player accounts are read-only.

F. TROUBLESHOOTING
- /api/supabase-config returns 404:
  Check that api/supabase-config.js is at the deployed project root.
- /api/supabase-config returns 503:
  Check SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in Vercel, then redeploy.
- "No active North Yard role":
  Add or activate a ny_user_profiles row using the exact Supabase Auth UUID.
- "Permission denied":
  Check the user's role and active=true. Only Super Admin and Tournament Staff
  can save tournament workspace changes.
- Cloud save fails:
  Open browser DevTools Console and check the Supabase error. Confirm the SQL
  script completed successfully and that the signed-in user has a profile.
- Cloud conflict:
  Another device saved first. The app reloads the newest cloud workspace.
  Reapply your last action after confirming the latest data.
- Live updates do not appear:
  Confirm both devices are online, signed in, using the same project URL, and
  that public.ny_workspace is included in supabase_realtime.
- Existing records are missing:
  Do not clear browser storage. Check whether the records were only stored in
  the old browser's local IndexedDB. Export a backup from that browser and
  import it only after confirming the shared cloud workspace is initialized.

SECURITY
Never expose the Supabase secret/service-role key. Do not give Player accounts
staff roles. Profile role changes should be made by a trusted administrator
through the Supabase dashboard or SQL editor.
