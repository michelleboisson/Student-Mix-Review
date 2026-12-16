# Mix Journal: build plan (v1)

Domain: mymixjournal.com. Stack: Netlify Functions + Blobs, static pages, SoundCloud API.

## What v1 does
- Everyone signs in with SoundCloud. Reading a page needs no login.
- Each entry has two links: a public link (read and share) and a reviewer link (private, for the teacher).
- Reviewer link: after signing in, the reviewer can post timestamped comments (filled from the playhead) and reply. They post to SoundCloud under her own name.
- Reviewer also writes an overall note in the app. It is private to the mix owner, who chooses whether to make it public.
- Student (owner): scores, own notes, replies, optional Assignment (fixed list), regenerate reviewer link, delete my data.
- Not in v1: editing or deleting comments (do that in SoundCloud).

## Rules we keep
- Never store SoundCloud User Content (comments, tracklist, waveform): read live, send no-store cache headers.
- Client ID/secret and SESSION_SECRET only as Netlify env vars, never in chat or files.
- Hold user tokens in the session only; store the SoundCloud user ID as owner, nothing else from SoundCloud.
- Comments are posted only when the person deliberately clicks post.
- Credit uploader and SoundCloud, link to the track permalink, use official SoundCloud logo/button assets unmodified.
- No "soundcloud" in the domain or site name. Do not imply SoundCloud endorsement.
- Keep scope narrow: no discovery, search, likes, follows, uploads or feeds (Terms: do not replicate SoundCloud).
- Ask reviewers before publishing their feedback (reviewer-written notes are consent by design).

## Build order
1. Spike: sign in with SoundCloud, then post a test timestamped comment and a reply. Confirms comments, replies and attribution work.
2. Auth: login, callback, logout, sealed session cookie, owner check (replaces edit-link hash).
   - Done in spike: sign-in lasts up to 12 hours; the ~1 hour SoundCloud token renews quietly from the refresh token (single-use, written back to the cookie). Reviews can run past an hour.
   - To do: keep typed comment drafts in the browser if sign-in has to be redone; confirm how long SoundCloud keeps refresh tokens valid (test with a real session after an hour).
3. Two links: public link plus reviewer link (store hash only), regenerate.
4. Reviewer mode: comment box at the playhead, replies, then the private overall note with owner publish toggle.
5. Privacy page, "delete my data" (calls /disconnect, deletes our records within 7 days), footer line updated for stored reviewer notes.
6. Port the scrapbook design into view.html, then the start page and save-links modal, then a dark theme.
7. Deploy plan: batch changes, test on branch deploy previews, merge to main rarely (each production deploy = 15 credits; Free plan = 300/month).

## Needed from Michelle
- [ ] Buy mymixjournal.com; add as custom domain in Netlify (HTTPS is included).
- [ ] Add SoundCloud redirect URIs: https://mymixjournal.com/api/auth/callback and the current Netlify address (same path).
- [ ] Netlify env var SESSION_SECRET (run: openssl rand -hex 32).
- [ ] A second SoundCloud account or Jess for reviewer testing, plus one public test track.
- [ ] git push the three Mix Journal copy commits (512c9e7, 2a1a5aa, e285d80).
- [ ] Read the SoundCloud API Terms and Rate Limits before launch; consider asking API support about the "do not replicate SoundCloud" clause.
- [ ] Decide: Assignment as fixed list of names (recommended) or free text.
- [ ] Check Netlify Usage and billing: credit-based or legacy plan.

## Still on the list from earlier
- Copy pass 2 (footers, credit line, edit-link warning, error messages); source is the copy Sheet, column E.
- Design: scrapbook corkboard chosen. Decide whether a sticky click should move the playhead. Dark theme. Return-of-#n marker arrow when porting.
- Clean npm install on her Mac; delete pleasure_mix_helper/; mix-review-page skill proposal awaiting her review.
