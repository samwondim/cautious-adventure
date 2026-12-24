# Deploying Origin on a Linux server

This is the runbook for phase 9 (PORT_PLAN.md section 9 and 22.3). It assumes Ubuntu 24.04 with a public IP, a domain
name, and the stack from `docker-compose.yml`: PostgreSQL, the app and nginx, with HTTPS from Let's Encrypt.

Everything below runs on the server unless a step says otherwise. Replace `origin.example.com` with your domain.

## 1. One-time setup

1. DNS: an `A` record for the domain pointing at the server's IP (and `AAAA` if it has IPv6).
2. Firewall: open 22 (SSH), 80 and 443. Nothing else.
3. Install Docker with the Compose plugin:
   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo apt-get install -y rsync
   ```
4. Get the code (after the commits are on GitHub):
   ```bash
   sudo mkdir -p /srv && sudo chown "$USER" /srv
   git clone git@github.com:samwondim/cautious-adventure.git /srv/origin
   cd /srv/origin
   ```
5. Settings: copy the example, then fill in the domain and a database password (`openssl rand -hex 24` makes one).
   Leave the `DATABASE_URL` line as it is. The password takes effect when the database folder is first created.
   ```bash
   cp deploy/server.env.example .env && chmod 600 .env
   nano .env
   ```
6. Folders the containers write to. The app runs as uid 1000 (`node`), so `storage/` must belong to it. The
   database folder `postgres-data/` is created and owned by the postgres container itself.
   ```bash
   mkdir -p storage deploy/letsencrypt deploy/certbot-www
   sudo chown -R 1000:1000 storage
   ```

## 2. Certificate

nginx needs the certificate before it starts, so the first one is issued while nothing listens on port 80:

```bash
docker run --rm -p 80:80 -v "$PWD/deploy/letsencrypt:/etc/letsencrypt" certbot/certbot \
  certonly --standalone -d origin.example.com -m you@example.com --agree-tos --non-interactive
```

Renewals use the webroot that nginx serves, so they run while the site is up. Add to root's crontab (`sudo crontab -e`):

```
17 4 * * *  docker run --rm -v /srv/origin/deploy/letsencrypt:/etc/letsencrypt -v /srv/origin/deploy/certbot-www:/var/www/certbot certbot/certbot renew --webroot -w /var/www/certbot --quiet && docker compose -f /srv/origin/docker-compose.yml exec nginx nginx -s reload
```

## 3. Start the stack

```bash
docker compose up -d --build
docker compose ps            # postgres and app should become "healthy"
curl -sI https://origin.example.com/login | head -1   # expect HTTP/2 200
```

## 4. Data

Copy the snapshot and the receipt photos from the Mac to the server (run on the Mac; they are private, so use scp
and do not paste them anywhere):

```bash
ssh you@server mkdir -p /srv/origin/import
scp ~/Downloads/snapshot_manual_2026-12-18_110032.json you@server:/srv/origin/import/snapshot.json
scp -r ~/Downloads/private_receipts you@server:/srv/origin/import/receipts
```

Unzip `private_receipts.zip` on the Mac first, so that the folder holds the photos. The snapshot and the photos are
both sensitive: delete them from your Downloads folder once the import has been verified.

Then fill the database. The import refuses a database that already holds data, so run it before creating any
account. It checks everything before it commits, and keeps nothing if a check fails:

```bash
docker compose run --rm -v /srv/origin/import:/import app \
  npm run db:import -- /import/snapshot.json /import/receipts --storage /storage --fixtures /tmp/fixtures
docker compose run --rm -v /srv/origin/import:/import app \
  npm run db:verify -- /import/snapshot.json --receipts /storage/receipts   # all 15 checks should pass
```

Then remove the copies, which contain the PIN hashes and the scan key:

```bash
rm -rf /srv/origin/import
```

## 5. Accounts and secrets

1. The first admin (you type the PIN at a hidden prompt):
   ```bash
   docker compose exec -it app npm run staff:bootstrap -- --name YourName
   ```
   Then create the other staff from the staff page.
2. Master reset PIN, which the reset page asks for:
   ```bash
   docker compose exec -it app npm run reset:set-pin
   ```
3. Rotate the scan key, because the one in the snapshot has been copied around. Sign in as admin, open the QR page, and
   use **Rotate**. The old printed QR codes stop working.
4. Print the new QR codes from that page after step 3 and after `APP_ORIGIN` is right (it is set from `DOMAIN`).

## 6. Backups

Run once by hand, then from cron. `BACKUP_DEST` is a folder on the second disk:

```bash
cd /srv/origin && BACKUP_DEST=/mnt/backup-disk/origin deploy/backup.sh
```

Cron (`crontab -e` as the same user that runs Docker):

```
0 3 * * *  cd /srv/origin && BACKUP_DEST=/mnt/backup-disk/origin deploy/backup.sh >> /var/log/origin-backup.log 2>&1
```

Each snapshot is two files in `storage/backups/`: the legacy JSON, and `.db`, a `pg_dump` of the whole database in
PostgreSQL's custom format (accounts, PIN hashes and secret settings included, so keep the second disk private).
Snapshot retention is still to be decided (the JSON is about 35 MB, the `.db` about 1 MB).

Check that a backup restores before the first service day, into a scratch database beside the real one. Replace the
file name with the newest snapshot:

```bash
docker compose exec postgres createdb -U origin restore_test
sudo cat storage/backups/snapshot_scheduled_YYYY-MM-DD_HHMMSS.db \
  | docker compose exec -T postgres pg_restore -U origin -d restore_test --no-owner --exit-on-error
docker compose exec postgres psql -U origin -d restore_test -c 'select count(*) from orders'
docker compose exec postgres dropdb -U origin restore_test
```

To restore for real, after the data was lost or damaged, replace the database with the copy while the app is stopped:

```bash
docker compose stop app
docker compose exec postgres dropdb -U origin origin
docker compose exec postgres createdb -U origin origin
sudo cat storage/backups/snapshot_scheduled_YYYY-MM-DD_HHMMSS.db \
  | docker compose exec -T postgres pg_restore -U origin -d origin --no-owner --exit-on-error
docker compose start app
```

## 7. Before the first service day

- [ ] `https://origin.example.com` shows a valid certificate and the menu
- [ ] Cashier, waitress and kitchen sign in on their own devices; no screen shows the reconnecting banner
- [ ] An order placed on a phone reaches the kitchen screen within a second
- [ ] Leaving a phone on Wi-Fi drops it: it is signed out after 5 minutes (the ping, PORT_PLAN 23.7)
- [ ] Camera works on the phone (it needs HTTPS, which it now has)
- [ ] The backup cron ran and the copy exists on the second disk

## 8. Updating

```bash
cd /srv/origin && git pull && docker compose up -d --build
```

The database is kept in `postgres-data/`, and the photos in `storage/`. Neither is touched by a rebuild.

Do not change the `postgres:14` image tag on its own: a newer major version cannot open the data folder, and the app
image's `pg_dump` (Dockerfile) has to match it.

## 9. Moving a server that already runs the SQLite version

The new version does not read `data/origin.db`. If that database holds anything you want to keep, move it through a
backup download. Do this outside service hours.

1. Before updating, sign in as admin, open the Backups page and download a backup. Then stop the stack:
   `docker compose down`. Keep `data/` as it is until everything below is confirmed.
2. `git pull`, add `POSTGRES_PASSWORD` and `DATABASE_URL` to `.env` (section 1, step 5).
3. The import needs the receipt photos in a folder of their own and no `storage/receipts`:
   ```bash
   mkdir -p import
   mv ~/downloaded-backup.json import/snapshot.json   # copy it to the server with scp first
   sudo mv storage/receipts import/receipts
   docker compose up -d --build
   docker compose run --rm -v /srv/origin/import:/import app \
     npm run db:import -- /import/snapshot.json /import/receipts --storage /storage --fixtures /tmp/fixtures --allow-renamed-staff
   ```
4. Once it reports success, `sudo rm -rf import`.

A backup download carries orders, receipts, the kitchen log, the menu and the ordinary settings. It does **not** carry:

- accounts, PINs or roles: staff are rebuilt from the names on orders, all inactive, as waitress or cashier only;
- menu photos (the import clears them), and changes to menu categories (they are rebuilt with the default order and
  kitchen flags);
- the login log, removed-item history, and when a rejected order was rejected;
- the master reset PIN and the scan key.

So afterwards repeat section 5 (create the admin, set PINs and roles and activate the others, set the master reset PIN,
rotate the scan key and print the QR codes again), check the menu categories, and upload the menu photos again. If any
of the lost items matter, stop before step 3: they need a converter that reads `data/origin.db` directly, which does
not exist yet.

## Notes

- Only one app container: the live updates are fine on one process, and a second one would hold its own streams.
- Logs: `docker compose logs -f app nginx`.
