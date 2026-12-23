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

## Status (Dec 15)
Built and committed on branch `auth`:
- Sign in with SoundCloud, 12-hour sessions with quiet token renewal. The old paste-a-link page and edit links are gone.
- My mixes list, one entry per mix, owner scores in the tracklist rows (owner only), reviewer link (hashed, regenerable).
- Reviewer mode: timestamped comments and @handle replies posted to SoundCloud, private overall note with owner share switch.
- Privacy page, delete my data, "My Journals" button, test page removed.

## Status (Dec 19)
- Home page lets visitors in without an account: "Try it with any mix" opens /try?url=... (any public SoundCloud track in the journal layout, read live, nothing saved, nothing can be posted), and "See some journals" lists entries whose owners ticked "Show this journal on the home page" on their own page (max 6, cards read live, owner-only switch, removed on delete).
- To do (Michelle): tick the switch on one or two of her own journals so the home page has examples.

## Status (Dec 21)
- Journal page (view.html) rebuilt in the chosen design, "one comment at a time, journal skin" from the design canvas: paper and ink, serif titles, handwriting for labels only.
  - Comment dots above the waveform, score strip under it, one comment at a time under the waveform (comes into view as the playhead nears, notch points at its spot), pager "‹ 8 of 22 ›" and a "see all N comments" switch.
  - Overall feedback: first paragraph in handwriting, rest behind "read the rest of the note"; lines labelled **Tech Target:** / **Style Target:** move to a column on the right.
  - Tracklist on the right with an eye button that hides scores in the tracklist and on the waveform (remembered per browser). Owner score picker shows plain numbers 1-7.
  - Dark theme kept (same journal, dark paper). Fraunces and Caveat self-hosted in public/fonts (OFL).

## Left to do
- Done Dec 21: start page, My journals, privacy and the reviewer listening view (review.html) are in the journal skin.
- Add the Return-of-#n marker arrow.
- Official SoundCloud logo and "Connect with SoundCloud" button, used unmodified (Terms). Download from SoundCloud's brand assets; needs Michelle or a file in the project.
- Owner can set an optional Assignment (fixed list of names). Not started; answer pending.
- Comment drafts are kept in the browser when sign-in expires. Done in the comment box and note box.
- Copy pass 2 (footers, credit line, error messages); source is the copy Sheet, column E.
- Test that the SoundCloud refresh token keeps renewing after an hour (post a comment as a reviewer an hour after signing in).

## Launch (Michelle)
Do the first five in this order:
- [x] Buy mymixjournal.com and connect it to Netlify. Done: it loads over HTTPS (Dec 23), showing the old app until `auth` is merged.
- [ ] In Netlify, check that mymixjournal.com (not www) is the primary domain, and that PUBLIC_ORIGIN is not set.
- [ ] Finish testing on the branch deploy, then merge `auth` into `main` and push (each production deploy = 15 credits; Free plan = 300/month). netlify.toml then sends studentmixreview.netlify.app to mymixjournal.com.
- [ ] Right after that deploy, switch the SoundCloud Redirect URI to https://mymixjournal.com/api/auth/callback (the box takes one address, so sign-in on the branch deploy stops working).
- [ ] Test on mymixjournal.com: sign in, open a journal, make a reviewer link. Also check that the old address redirects.

Also before launch:
- [ ] Read the SoundCloud API Terms and Rate Limits before launch; consider asking API support about the "do not replicate SoundCloud" clause.
- [ ] Add a contact line to the privacy page.
- [ ] Netlify env vars SC_CLIENT_ID, SC_CLIENT_SECRET, SESSION_SECRET are set. PUBLIC_ORIGIN is not needed: sign-in uses the address the visitor is on.
- [ ] A second SoundCloud account or Jess for reviewer testing.
- [ ] Clean npm install on her Mac; delete pleasure_mix_helper/; review the mix-review-page skill proposal.
