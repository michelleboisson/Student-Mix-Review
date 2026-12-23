# Mix Journal

Live site: https://mymixjournal.com

DJ students sign in with SoundCloud, see their public mixes, and open one into a journal page with the tracklist, timestamped comments and waveform.
The owner scores each song (1-7) and makes a reviewer link. A reviewer signs in with SoundCloud to post timestamped comments under their own name, and can leave a private overall note that the owner may choose to show.
Reading a page needs no login.

Comments, tracklist and waveform are read live from SoundCloud's API on every page load and are never stored.
Netlify Blobs holds the mix's link and track ID, the owner's SoundCloud user ID, scores, reviewer notes (with the reviewer's user ID and display name), page settings, and a scrambled copy of the reviewer link.

See `PLAN.md` for status and what is left to do.

## Try it locally (fake SoundCloud data, no accounts)
    npm install
    npm run dev        # http://localhost:8888
    npm run check      # lint + inline-script syntax check + tests

## Addresses
| Address | Page |
|---|---|
| `/` | Home |
| `/mixes.html` | My journals (signed in) |
| `/p/<id>` | Journal page, public link |
| `/r/<id>#review=...` | Reviewer link |
| `/try?url=...` | Any public mix in the journal layout; nothing is saved |
| `/privacy.html` | Privacy |

## Environment variables
| Name | Where | Purpose |
|---|---|---|
| `SC_CLIENT_ID`, `SC_CLIENT_SECRET` | Netlify (required) | SoundCloud API app credentials. Never commit or paste them anywhere public. |
| `SESSION_SECRET` | Netlify (required) | Encrypts the sign-in cookie. At least 16 characters. Changing it signs everyone out. |
| `PUBLIC_ORIGIN` | Netlify (optional, normally unset) | Forces the address used for sign-in. Leave it unset: the app uses the address the visitor is on, which also keeps branch deploys working. |
| `SC_MOCK` | local only | Fake SoundCloud data. Ignored (and warned about) on the live site. |
| `PORT` | local only | Dev server port (default 8888). |

Node 20 or newer (pinned in `netlify.toml`).

## Deploys and the domain
- `main` is production: https://mymixjournal.com. Each production deploy costs credits, so merge rarely.
- `auth` is for testing: https://auth--studentmixreview.netlify.app
- `netlify.toml` redirects the old production address, studentmixreview.netlify.app, to mymixjournal.com.
- In Netlify, mymixjournal.com (without www) is meant to be the primary domain.
- The SoundCloud app's Redirect URI must exactly match the site where people sign in: `https://mymixjournal.com/api/auth/callback`. It takes one address, so sign-in works on production or on the test branch, not both.

## Checking it is healthy
- `GET /api/health` returns `{ ok, ... }` and says which settings are present (never their values). `ok: false` means a required setting is missing or storage is unavailable.
- Logs are one JSON line per request (`level`, `msg`, `route`, `status`, `ms`, `requestId`). Errors from SoundCloud are logged; visitors only see a generic message. Find a visitor's problem by the `requestId` shown in the `x-request-id` response header.

## Safety notes
- SoundCloud tokens live only in an encrypted cookie in the person's own browser, for up to 12 hours.
- Reviewer links keep the secret in the `#hash`, which browsers don't send when they load the page. Only a hash of it is stored, and the owner can make a new link.
- Comments are posted to SoundCloud only when someone presses the button for them.
- Rate limits are per server instance (a speed bump, not a hard cap). For a hard cap, add Netlify's platform rate limiting.
- Responses send anti-framing, no-referrer and no-index headers. Fonts are self-hosted (`public/fonts`, SIL Open Font License).
- Credit the uploader and link back to the track on every journal page; no ads or commercial use (SoundCloud API terms).
- To remove your data: sign in and press "Delete my data" on the My journals page. Ask reviewers before publishing their feedback.
