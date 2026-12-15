# Mix Review app

Students paste a SoundCloud link and get a review page with a private edit link.
Comments, tracklist and waveform are read live from SoundCloud's API on every page load and are never stored.
Only what a student types (scores, overall note, their link) is saved, in Netlify Blobs.

## Try it locally (fake SoundCloud data, no accounts)
    npm install
    npm run dev        # http://localhost:8888
    npm run check      # lint + inline-script syntax check + tests

## Environment variables
| Name | Where | Purpose |
|---|---|---|
| `SC_CLIENT_ID`, `SC_CLIENT_SECRET` | Netlify (required) | SoundCloud API app credentials. Never commit or paste them anywhere public. |
| `INVITE_CODE` | Netlify (optional) | Class code. When set, needed to preview a link or create a page. |
| `SC_MOCK` | local only | Fake SoundCloud data. Ignored (and warned about) on the live site. |
| `PORT` | local only | Dev server port (default 8888). |

See `.env.example`. Node 20 or newer (pinned in `netlify.toml`).

## Go live
1. Register a SoundCloud app (Artist Pro): https://soundcloud.com/you/apps, then copy the client ID and secret.
2. Push this repo to GitHub, then Netlify > Add new project > Import from Git. Publish directory `public`, no build command.
3. Add the environment variables above in Netlify, then deploy. Use a site name without "soundcloud" in it.

## Checking it is healthy
- `GET /api/health` returns `{ ok, ... }` and says which settings are present (never their values). `ok: false` means credentials are missing.
- Logs are one JSON line per request (`level`, `msg`, `route`, `status`, `ms`, `requestId`). Errors from SoundCloud are logged; visitors only see a generic message. Find a visitor's problem by the `requestId` shown in the `x-request-id` response header.

## Safety notes
- Edit links keep the secret in the `#hash`, which browsers never send to the server.
- Rate limits are per server instance (a speed bump, not a hard cap). For a hard cap, add Netlify's platform rate limiting.
- Responses send anti-framing, no-referrer and no-index headers. Fonts are self-hosted (`public/fonts`, SIL Open Font License).
- Credit and a link back to the uploader and track are on every page; no ads or commercial use (SoundCloud API terms).
- To remove a page: use its private edit link > Delete, or contact the site owner. Ask reviewers before students paste their feedback.
