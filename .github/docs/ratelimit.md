### Rate limiting

The API routes rate-limit by client IP. `TRUST_CF_CONNECTING_IP` controls which request header that IP is read from. The first header present is used:

| `TRUST_CF_CONNECTING_IP` | Headers read, in order                             | Use when                                                               |
| ------------------------ | -------------------------------------------------- | ---------------------------------------------------------------------- |
| `true`                   | `CF-Connecting-IP`, `X-Forwarded-For`, `X-Real-IP` | Behind Cloudflare, or running locally with nothing in front of the app |
| `false` (or unset)       | `X-Forwarded-For`, `X-Real-IP`                     | Behind any other reverse proxy                                         |

With `false`, your reverse proxy has to set `X-Forwarded-For` or `X-Real-IP` (for nginx: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`). If neither header is present, the IP can't be determined and rate-limited API requests fail.

Don't use `true` behind a proxy other than Cloudflare. Clients can send `CF-Connecting-IP` themselves to get around the limit, and workerd fills it in with the proxy's address when it's missing, which puts every visitor under one IP.

Rate limiting is turned off when running with `npm run dev`.