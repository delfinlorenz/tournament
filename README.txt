NORTH YARD PICKLEBALL TOURNAMENT SYSTEM

START
1. Extract the ZIP file.
2. Open index.html in a modern browser (Chrome or Edge recommended).
3. Sign in with one of the local demo roles below.

LOCAL DEMO ACCOUNTS
Super Admin: admin@northyard.local
Tournament Staff: staff@northyard.local
Player: player@northyard.local
Password for all accounts: northyard123

The workspace starts EMPTY: no sample tournaments, players, teams, courts, matches, or scores are preloaded.

DATA
- Records are stored in IndexedDB and survive refreshes and browser restarts on this device.
- Open tabs in the same browser can receive live updates.
- Use Settings to export a JSON backup, import a backup, download the Excel report, or clear all records.
- The app uses a new v2 local database namespace so the old sample workspace does not automatically reappear.

LOGOUT
Use the sign-out arrow beside your profile at the bottom of the sidebar. Logging out returns to the sign-in screen. Sign-in is local demo authentication only.

IMPORTANT LIMITATION
This is a frontend-only application. Demo credentials and browser storage are not secure production authentication and do not synchronize data between different devices. For real multi-device live scoring, connect a hosted backend such as Firebase or Supabase with proper user authentication.
