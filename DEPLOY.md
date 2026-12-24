# Deploying Origin on a Linux server

This is the runbook for phase 9 (PORT_PLAN.md section 9 and 22.3). It assumes Ubuntu 24.04 with a public IP, a domain
name, and the stack from `docker-compose.yml`: the app and nginx, with HTTPS from Let's Encrypt.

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
5. Settings: copy the example and fill in the domain.
   ```bash
   cp deploy/server.env.example .env && chmod 600 .env
   nano .env
   ```
6. Folders the containers write to. The container runs as uid 1000 (`node`), so the folders must belong to it:
   ```bash
   mkdir -p data storage deploy/letsencrypt deploy/certbot-www
   sudo chown -R 1000:1000 data storage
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
docker compose ps            # app should become "healthy"
curl -sI https://origin.example.com/login | head -1   # expect HTTP/2 200
```

## 4. Data

Copy the snapshot and the receipt photos from the Mac to the server (run on the Mac; they are private, so use scp
and do not paste them anywhere):

```bash
scp ~/Downloads/snapshot_manual_2026-12-18_110032.json you@server:/srv/origin/import/snapshot.json
scp -r ~/Downloads/private_receipts you@server:/srv/origin/import/receipts
```

Unzip `private_receipts.zip` on the Mac first, so that the folder holds the photos. The snapshot and the photos are
both sensitive: delete them from your Downloads folder once the import has been verified.

Then build the database. It refuses to overwrite an existing one, and checks everything before writing:

```bash
docker compose run --rm --no-deps -v /srv/origin/import:/import app \
  npm run db:import -- /import/snapshot.json /import/receipts --out /data/origin.db --storage /storage
docker compose run --rm --no-deps -v /srv/origin/import:/import app \
  npm run db:verify -- /import/snapshot.json   # all 15 checks should pass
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

Check that a backup restores before the first service day: import the newest snapshot into a scratch path inside the
container (`db:import ... --out /tmp/test.db --storage /tmp/test-storage`) and run `db:verify` on it. Snapshot retention is still to be decided (each is about 43 MB).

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

The database is kept in `data/`, and the photos in `storage/`. Neither is touched by a rebuild.

## Notes

- Only one app container: the live updates are fine on one process, and a second one would hold its own streams.
- Logs: `docker compose logs -f app nginx`.
