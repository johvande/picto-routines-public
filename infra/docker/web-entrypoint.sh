#!/bin/sh
# Writes the nginx site for the staging PWA. Basic auth is on unless
# STAGING_BASIC_AUTH is off, false, 0 or no. /health is left open so the
# compose health check does not need the password.
# The access log names the path only, never the query string: the step card searches the
# picker with the step label (`/v1/symbols/picker?q=…`), and labels never go in logs
# (CLAUDE.md 9). The error log keeps only crit and worse: from error down, nginx writes the
# whole request line (query string included) with each upstream failure. PICTO_NGINX_DIR lets the infra tests write the files elsewhere.
# Security headers (docs/security-review.md, H-2): picto-headers.conf holds the app's CSP and the
# rest; /v1 and /health get the API's own headers (no CSP, so stored PDFs open in the viewer).
# nginx drops the server's add_header lines in a location that has its own, so each such
# location includes picto-headers.conf again.
# Rate limits (SEC-4): per client address on /v1, a loose one for every request and a tighter
# one for changes (POST, PUT, PATCH, DELETE), where LLM, speech and PDF work starts. Over the
# limit nginx answers 429. The per-account and total quotas in the API apply behind them.
set -eu

nginx_dir=${PICTO_NGINX_DIR:-/etc/nginx}

auth_mode=$(printf '%s' "${STAGING_BASIC_AUTH:-on}" | tr '[:upper:]' '[:lower:]')
case "$auth_mode" in
  off | false | 0 | no)
    printf '# basic auth off\n' > "$nginx_dir/picto-auth.conf"
    ;;
  *)
    user=${STAGING_BASIC_AUTH_USER:?STAGING_BASIC_AUTH_USER is required}
    password=${STAGING_BASIC_AUTH_PASSWORD:?STAGING_BASIC_AUTH_PASSWORD is required}
    case "$user" in
      *[!A-Za-z0-9._-]*)
        echo 'picto-web: STAGING_BASIC_AUTH_USER may only use letters, digits, dot, underscore and hyphen' >&2
        exit 1
        ;;
    esac
    hash=$(printf '%s' "$password" | openssl passwd -apr1 -stdin)
    printf '%s:%s\n' "$user" "$hash" > "$nginx_dir/staging.htpasswd"
    # The worker runs as nginx and has to read the file. The hash is not the password.
    chown nginx:nginx "$nginx_dir/staging.htpasswd"
    chmod 640 "$nginx_dir/staging.htpasswd"
    cat > "$nginx_dir/picto-auth.conf" <<'EOF'
auth_basic "picto-staging";
auth_basic_user_file /etc/nginx/staging.htpasswd;
EOF
    ;;
esac

cat > "$nginx_dir/conf.d/default.conf" <<'EOF'
# Method, path without the query string ($uri) and protocol; never $request, $request_uri,
# $args or the referer, which carry the query string.
log_format picto_noquery '$remote_addr [$time_local] "$request_method $uri $server_protocol" '
                         '$status $body_bytes_sent $request_time $upstream_status '
                         '$upstream_response_time';

map $http_cf_visitor $picto_proto {
  default $scheme;
  "~*https" https;
}

# Cloudflare sends the visitor address. A direct loopback request has neither header.
map $http_cf_connecting_ip $picto_client_ip {
  "" $remote_addr;
  default $http_cf_connecting_ip;
}

# The web port binds to 127.0.0.1 and only the tunnel reaches it, so CF-Connecting-IP above
# comes from Cloudflare. Reads get an empty key for the change limit, and nginx skips those.
map $request_method $picto_change_key {
  GET "";
  HEAD "";
  OPTIONS "";
  default $picto_client_ip;
}

limit_req_zone $picto_client_ip zone=picto_api:10m rate=10r/s;
limit_req_zone $picto_change_key zone=picto_changes:10m rate=60r/m;

server {
  listen 8080;
  server_name _;
  root /usr/share/nginx/html;
  access_log /dev/stdout picto_noquery;
  error_log /dev/stderr crit;
  server_tokens off;
  absolute_redirect off;
  client_max_body_size 25m;
  include /etc/nginx/picto-headers.conf;

  gzip on;
  gzip_types text/css application/javascript application/json image/svg+xml;

  location = /health {
    proxy_pass http://api:3000/health;
    include /etc/nginx/picto-proxy.conf;
    include /etc/nginx/picto-api-headers.conf;
  }

  location = /health/dependencies {
    proxy_pass http://api:3000/health/dependencies;
    include /etc/nginx/picto-proxy.conf;
    include /etc/nginx/picto-api-headers.conf;
  }

  # Same origin as the page. Basic auth stays off this path: Chrome does not resend
  # the password it asked for on the document when the page calls fetch(), and a 401
  # from this gate opens the dialog again after every magic-link step. The API's own
  # session cookie protects the routes. The shell, manifest and service worker stay gated.
  location /v1/ {
    auth_basic off;
    limit_req zone=picto_api burst=50 nodelay;
    limit_req zone=picto_changes burst=30 nodelay;
    limit_req_status 429;
    proxy_pass http://api:3000;
    include /etc/nginx/picto-proxy.conf;
    include /etc/nginx/picto-api-headers.conf;
    proxy_read_timeout 180s;
  }

  location = /sw.js {
    include /etc/nginx/picto-auth.conf;
    add_header Cache-Control "no-cache" always;
    add_header Service-Worker-Allowed "/" always;
    include /etc/nginx/picto-headers.conf;
    try_files /sw.js =404;
  }

  location = /manifest.webmanifest {
    include /etc/nginx/picto-auth.conf;
    # Drop inherited mime types so this file is a manifest, not octet-stream or text/plain.
    types {}
    default_type application/manifest+json;
    add_header Cache-Control "no-cache" always;
    include /etc/nginx/picto-headers.conf;
  }

  location = /index.html {
    include /etc/nginx/picto-auth.conf;
    add_header Cache-Control "no-cache" always;
    include /etc/nginx/picto-headers.conf;
  }

  location /assets/ {
    include /etc/nginx/picto-auth.conf;
    add_header Cache-Control "public, max-age=31536000, immutable" always;
    include /etc/nginx/picto-headers.conf;
    try_files $uri =404;
  }

  # The app is a single-page path router (/login, /children, ...).
  location / {
    include /etc/nginx/picto-auth.conf;
    try_files $uri $uri/ /index.html;
  }
}
EOF

cat > "$nginx_dir/picto-proxy.conf" <<'EOF'
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Host $host;
proxy_set_header X-Forwarded-Proto $picto_proto;
proxy_set_header X-Forwarded-For $picto_client_ip;
proxy_set_header Connection "";
# A 401 from the API must not carry a basic-auth challenge. Chrome would treat it as
# a rejected staging password and show the dialog again.
proxy_hide_header WWW-Authenticate;
EOF

# The app's pages and files. The CSP allows this origin only: the build has no inline script;
# 'unsafe-inline' styles are for the style tags Radix (shadcn/ui) adds at run time; data: and
# blob: images are the PDF preview pages and photo crops. HSTS has no includeSubDomains (no
# domain yet, S19-10), and browsers ignore it over plain http on localhost.
cat > "$nginx_dir/picto-headers.conf" <<'EOF'
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" always;
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Permissions-Policy "camera=(), geolocation=(), microphone=(self), payment=(), usb=()" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "no-referrer" always;
include /etc/nginx/picto-api-headers.conf;
EOF

# What /v1 and /health answers get on top of the API's own nosniff, frame and referrer headers
# (apps/api/src/app.ts), which nginx passes through; adding them here would send them twice.
cat > "$nginx_dir/picto-api-headers.conf" <<'EOF'
add_header Strict-Transport-Security "max-age=31536000" always;
EOF

exec "$@"
