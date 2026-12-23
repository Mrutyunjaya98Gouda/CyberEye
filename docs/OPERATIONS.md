# Operating CyberEye

## Set up a hosted installation

You need a [Supabase](https://supabase.com) project, a place that runs a container with HTTPS in front, and this repository, or both archives of a release. Allow about 30 minutes. These steps follow Supabase's documentation. They have been tested against a local Supabase and **not** against a hosted project.

1. Create a project in the Supabase dashboard and save its database password in a password manager.
2. Install the tools and connect the repository. The project ID is the part before `.supabase.co` in the project's address.

   ```bash
   npm ci --prefix tools
   export PATH="$PWD/tools/node_modules/.bin:$PATH"
   supabase login
   supabase link --project-ref YOUR_PROJECT_ID
   ```

3. Create the tables and the schedule, and deploy the functions.

   ```bash
   supabase db push --remote
   supabase functions deploy
   ```

4. Create a secret for the scheduler, and give it to the functions.

   ```bash
   SECRET=$(openssl rand -hex 32); echo "$SECRET"
   supabase secrets set WORKER_SECRET="$SECRET"
   ```

5. In the dashboard, open **SQL Editor** and run this with your project ID and the secret. Without it, only users who have the page open can start the worker.

   ```sql
   SELECT vault.create_secret('https://YOUR_PROJECT_ID.supabase.co/functions/v1/scan-worker', 'cybereye_worker_url');
   SELECT vault.create_secret('THE_SECRET', 'cybereye_worker_secret');
   ```

6. In the dashboard, under **Authentication**: set the Site URL to the address of your website, keep "Confirm email" on, set the shortest password to 12 characters, turn on "Require current password when changing password", "Require reauthentication when changing password" and the confirmation of a new address through both addresses, and connect a mail server, because Supabase's own one sends only a few mails an hour. If the installation is not meant for everybody, turn sign-ups off and invite people.
7. Start the website. Both values are on the project's **API Keys** page. Use the publishable key, never the secret one. The container refuses to start with a secret key.

   ```bash
   printf 'SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co\nSUPABASE_PUBLISHABLE_KEY=sb_publishable_...\n' > .env
   docker compose up --build -d
   ```

   It listens on `127.0.0.1:3000` only. Put a proxy with HTTPS in front of it.

8. Open `/status` on the website after two minutes. It must say "Everything works". Sign up, verify a domain that you own, and scan it.

## Settings

Website container:

| Variable                   | Needed | Meaning                                   |
| -------------------------- | ------ | ----------------------------------------- |
| `SUPABASE_URL`             | yes    | Address of the project, without a path    |
| `SUPABASE_PUBLISHABLE_KEY` | yes    | The public key. Every visitor can read it |

Functions (`supabase secrets set NAME=value`):

| Variable             | Default       | Meaning                                                                                                                                                      |
| -------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WORKER_SECRET`      | none          | Lets the scheduler start the worker. The same value is in the vault                                                                                          |
| `SCAN_TIME_LIMIT_MS` | `110000`      | A scan that takes longer is saved as incomplete                                                                                                              |
| `WORKER_LIFETIME_MS` | `145000`      | How long the platform lets a worker run. Supabase allows 150 seconds on the free plan and 400 on paid ones. Keep it at least 20 seconds above the scan limit |
| `OPENAI_API_KEY`     | none          | Turns the AI suggestions on. Names of your subdomains are then sent to that service                                                                          |
| `AI_API_URL`         | OpenAI        | Another service with the same interface                                                                                                                      |
| `AI_MODEL`           | `gpt-4o-mini` | Model name                                                                                                                                                   |

Development uses `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`, which `npm run local` writes.

Fixed limits, all in the migration `20261223120000_ownership_queue_retention.sql`: 3 waiting scans and 1 running scan for each user, 5 running scans in total, 10 scans an hour for each user and each domain, 50 domains for each user, 3 tries for each scan.

## Health and logs

- `GET /healthz` on the website: `200` if the web server answers.
- `GET /functions/v1/health` on the Supabase address: `200` with `ok` or `degraded`, and `503` with `down` if the database does not answer. It shows counts and no names, so a monitor can read it without a key.
- `degraded` with `queue`: a scan has waited for more than 10 minutes. With `maintenance`: the schedule in the database has not run for 10 minutes.
- Functions write one line of JSON for each event, without domain names, addresses or tokens. Read them under **Edge Functions > Logs**.

## Backup and restore

Paid Supabase plans make daily backups. To make your own:

```bash
supabase db dump --remote -f roles.sql --role-only
supabase db dump --remote -f schema.sql
supabase db dump --remote -f data.sql --data-only --use-copy
```

The files contain password hashes and the proof tokens. Encrypt them, and delete them when you no longer need them. Restore them in that order with `psql` into a new project, then repeat steps 3 to 7 above, because functions, secrets and the vault are not part of the files.

CI restores a full dump of the database into an empty one and runs all access tests again on the copy. The commands above, against a hosted project, are not tested.

## Upgrade

1. Read [CHANGELOG.md](../CHANGELOG.md) and make a backup. Going back needs it.
2. `supabase db push --remote`
3. Set new secrets. From 2.x, do steps 4 and 5 above.
4. `supabase functions deploy`, and from 2.x `supabase functions delete subdomain-scan`
5. `docker compose up --build -d`

Do steps 2 to 5 without a pause, because the old website cannot start scans on the new database. Scans that are running during the upgrade are marked as failed.

## Rollback

Migrations only go forward. To go back to 2.x, restore the backup from before the upgrade, deploy the old functions and start the old website. Scans and accounts from after the upgrade are lost. CI checks that the old backup restores with its data. If only the website or a function is at fault, go back with that part alone while the database stays.

## Troubleshooting

| What you see                                    | Reason and remedy                                                                                                                                                                                                    |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "CyberEye is not set up yet"                    | The website got no address or key. Check the variables of the container, or `.env.local`                                                                                                                             |
| The container stops at once                     | `docker compose logs web` names the wrong variable                                                                                                                                                                   |
| "No matching TXT record"                        | The record is missing or not spread yet. Check it with `dig TXT _cybereye-challenge.example.com`. Some providers add the domain to the name by themselves, which gives `_cybereye-challenge.example.com.example.com` |
| "No clear answer" from DNS                      | The two DNS services do not agree yet. Wait for the lifetime of the old record                                                                                                                                       |
| "Other people register names under this domain" | The domain is on the Public Suffix List, for example `github.io`. Nobody can prove control of it                                                                                                                     |
| A scan waits and nothing happens                | Close the page and look at `/status`. If it says `queue`, check that the vault and `WORKER_SECRET` hold the same value                                                                                               |
| A scan is "incomplete"                          | The time limit was reached, the domain was too much work for one worker, or a source failed. The note at the scan says which. On a paid plan, raise both time settings                                               |
| No certificate names                            | crt.sh and Cert Spotter both failed. Try again later                                                                                                                                                                 |
| Nothing after signing up                        | The confirmation mail. Locally it is at <http://127.0.0.1:54324>                                                                                                                                                     |
