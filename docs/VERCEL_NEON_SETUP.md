# Deploy on Vercel with a Neon database

## How storage works
- If `DATABASE_URL` is set, the portal state is stored in Neon (table `app_state`, one JSONB row) and login sessions in table `user_sessions`. Both tables are created automatically on the first request.
- If `DATABASE_URL` is empty, the app uses `data/db.json` and in-memory sessions (local development and Docker, as before).
- Write requests lock the state row inside a transaction, so simultaneous saves (e.g. many students submitting preferences) are queued, not lost.

## 1. Create the Neon database
1. Sign up at https://neon.tech, create a project (pick the region closest to your Vercel region).
2. Open **Connect** and copy the **pooled** connection string (host contains `-pooler`). It ends with `?sslmode=require`.

## 2. Deploy on Vercel
1. Push this code to GitHub.
2. https://vercel.com → **Add New → Project** → import the repo. Leave Framework as **Other**; `vercel.json` handles the rest.
3. Add Environment Variables (Production):
   | Name | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `SESSION_SECRET` | random 32+ characters |
   | `DATABASE_URL` | Neon pooled connection string |
   | `DB_POOL_MAX` | `5` |
   | `INITIAL_ADMIN_USERNAME` | your admin username |
   | `INITIAL_ADMIN_PASSWORD` | 12-72 characters |
   | `INITIAL_ADMIN_NAME` | display name |
4. Deploy, then open `https://<project>.vercel.app/admin/login`.
5. After the first admin login works, delete `INITIAL_ADMIN_PASSWORD` from Vercel and redeploy.

## Limits to know
- Vercel request bodies are limited to about 4.5 MB, so keep roster uploads small (split big Excel files).
- Neon's free tier suspends the database when idle; the first request after a pause can take a second or two.
- This stores all data as one document, which is fine for one college's electives, but is not a full relational design (the SQL files in `db/migrations` are still unused by the app).
- Back up regularly (Neon dashboard branches/backups, or `pg_dump`). The data contains student information.
