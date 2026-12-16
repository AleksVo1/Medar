# Medar comments: local preview

This is a development-only, same-origin server for testing with fictional reviews.
It writes to a private SQLite file. It does not modify the storefront catalogue,
the prior browser stores or the Pages deployment.

## Run locally

Use Python 3.10+ (standard library only). In a private local copy of the
storefront, enable the comments script with `data-comments-enabled="true"` and
`data-comments-local-auth="true"` on the storefront and admin pages. Leave both
flags off in the static public build.

```sh
private_dir="$(mktemp -d)"
MEDAR_COMMENTS_ADMIN_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
export MEDAR_COMMENTS_ADMIN_TOKEN
python3 server/medar_comments.py \
  --webroot /absolute/path/to/local/storefront \
  --db "$private_dir/comments.sqlite3" \
  --port 4191
```

The storefront is at `http://127.0.0.1:4191/Medar/`, moderator at
`http://127.0.0.1:4191/Medar/admin.html`. Enter the local value of
`MEDAR_COMMENTS_ADMIN_TOKEN` in the local test login only. Do not put it in a
script, URL, git commit, public preview or repository secret. The server
accepts it only through the environment and an Authorization header; if unset,
all moderator requests fail closed. Do not use real buyer data. The database
path must be outside `--webroot`.

The preview recognizes the ten product IDs present in the current Medar
fixture. Additional test products must be registered explicitly with
`--product-ids /private/path/to/products.json`, a JSON array of allowed product
IDs. Products created only in a browser cannot become registered automatically.

## Contract

All responses for this API use JSON and `Cache-Control: no-store`.
Both `/api/…` and `/Medar/api/…` route to the same handlers.

| Method/path | Access | Receipt |
| --- | --- | --- |
| GET /api/products/{productId}/comments | Same origin | 200, `{comments:[...]}`, approved only |
| POST /api/products/{productId}/comments | Same origin | 201, `{comment:{...}}`, pending |
| GET /api/admin/comments?status=pending | Moderator Bearer | 200, `{comments:[...]}` |
| PATCH /api/admin/comments/{id} | Moderator Bearer | 200, `{comment:{...}}` |

POST accepts only `displayName` (optional, ≤80 characters) and `text`
(required, 1–2000 characters). The default display name is `Гість`. No email,
phone, address, session or approval fields are accepted. Obvious email, phone
and IPv4 strings are rejected in name/text, but the moderator must still
check public submissions for personal data. Render free-form comment text only
as text (not HTML). The guest receives their own pending submission only as
the immediate POST receipt; all subsequent public list reads are approved-only.

Common fields are `id`, `productId`, `displayName`, `text`, `createdAt`
(UTC ISO-8601), and `status`. Moderation PATCH accepts exactly
`{"status":"approved"}` or another allowed status:
`pending → approved/rejected`, `approved → hidden`, `hidden → approved`.
Repeating the current status is idempotent and rejected is terminal.

Lists return up to 50 (public) or 100 (moderator) items. Both list endpoints
accept `limit` up to the relevant cap and return `nextCursor` only when
there is another page. Continue with `cursor=<nextCursor>` in the same product
and moderation status. Missing or changed status of a cursor requires
starting at the first page again. An administrator can list each of
`pending`, `approved`, `rejected`, and `hidden`.

Failures use `{error:"CODE"}` with HTTP status. A rejected transition is 409,
invalid data is 400, unknown products/comments are 404, missing moderator auth
is 401, browser cross-origin requests are 403, and submission limits are 429
with `Retry-After`. The preview accepts only 8 otherwise-valid submissions per
transport peer and 100 total per 10 minutes per process. Its limiter uses
in-memory keyed hashes, ignores forwarded-IP headers and resets on restart.
The SQLite rows contain no client address or auth key.

## Verify

```sh
python3 -m unittest discover -s tests -v
```

## Production hold

GitHub Pages cannot execute this server or share SQLite between visitors.
Before enabling the feature publicly: pick a same-origin API host/proxy and a
durable private database, integrate real authenticated owner sessions and an
authoritative catalogue, apply service-level rate limiting and monitoring,
and agree on publication, privacy and retention/deletion rules. This preview
intentionally binds only to 127.0.0.1 and is not a production server.
