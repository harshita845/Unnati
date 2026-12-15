#!/bin/bash
# Runs ON THE SERVER: builds the backend and website in /root/unnati and puts them live.
# Usually started by deploy/deploy.sh from your computer.
set -euo pipefail
APP=/root/unnati
WEB=/var/www/unnati

echo "==> Backend: install and build"
cd "$APP/backend"
npm ci --no-audit --no-fund --loglevel=error
npm run build

echo "==> Website: install and build"
cd "$APP/frontend"
npm ci --no-audit --no-fund --loglevel=error
npm run build

echo "==> Website: publish"
mkdir -p "$WEB"
# Keep page files (assets/) from earlier deploys for 7 days: tabs opened before this deploy still load them
rsync -a --delete --exclude 'assets/' dist/ "$WEB/"
rsync -a dist/assets/ "$WEB/assets/"
find "$WEB/assets" -type f -mtime +7 -delete

echo "==> Uploads folder"
mkdir -p /var/www/uploads
chown -R www-data:www-data /var/www/uploads
chmod 755 /var/www/uploads
# The API (root) writes uploads; Nginx (www-data) only reads them
chmod -R a+rX /var/www/uploads

echo "==> Daily copy of Cloudinary files to the server (03:30)"
mkdir -p /var/backups/cloudinary-private && chmod 700 /var/backups/cloudinary-private
cat > /etc/cron.d/unnati-cloudinary-mirror <<'CRON'
30 3 * * * root cd /root/unnati/backend && /usr/bin/node dist/scripts/mirrorCloudinaryToUploads.js >> /var/log/unnati-cloudinary-mirror.log 2>&1
CRON
chmod 644 /etc/cron.d/unnati-cloudinary-mirror

echo "==> Nginx"
# Once certbot has added HTTPS to the live config, leave it alone (copying would remove HTTPS).
# To change Nginx after that, edit /etc/nginx/sites-available/unnati.conf on the server.
if ! grep -q "managed by Certbot" /etc/nginx/sites-available/unnati.conf 2>/dev/null; then
  cp "$APP/deploy/nginx-unnati.conf" /etc/nginx/sites-available/unnati.conf
fi
ln -sf /etc/nginx/sites-available/unnati.conf /etc/nginx/sites-enabled/unnati.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

echo "==> API (PM2)"
cd "$APP/backend"
if pm2 describe unnati-api > /dev/null 2>&1; then
  pm2 reload unnati-api --update-env
else
  pm2 start dist/server.js --name unnati-api --time --max-memory-restart 1500M
fi
pm2 save > /dev/null

echo "==> Health check"
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:5000/api/v1/health > /dev/null; then echo "API is up"; exit 0; fi
  sleep 3
done
echo "API did not answer the health check. Logs: pm2 logs unnati-api --lines 100"
exit 1
