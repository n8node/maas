#!/bin/bash
set -euo pipefail

# Named volume wp_uploads may be created as root; Apache runs as www-data.
UPLOADS=/var/www/html/wp-content/uploads
UPGRADE=/var/www/html/wp-content/upgrade

mkdir -p "$UPLOADS" "$UPGRADE"
chown -R www-data:www-data "$UPLOADS" "$UPGRADE"
chmod -R 775 "$UPLOADS" "$UPGRADE"

exec /usr/local/bin/docker-entrypoint.sh "$@"
