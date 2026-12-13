# Mix Review app

Students paste a SoundCloud link, add scores / an overall note / replies, and get a page at `/p/<id>` plus a private edit link.
Comments, tracklist and waveform are read live from SoundCloud's API and never stored. Only what the student types is saved (Netlify Blobs).

## Try it now (fake SoundCloud data, no accounts needed)
    npm install
    npm run dev        # http://localhost:8888
    npm test

## Go live
1. Register a SoundCloud app (needs Artist Pro): https://soundcloud.com/you/apps — you get a Client ID and Client Secret.
2. `npm i -g netlify-cli`, then in this folder: `netlify login`, `netlify init` (pick a site name WITHOUT "soundcloud" in it).
3. Set secrets (never paste them anywhere else):
       netlify env:set SC_CLIENT_ID "..."
       netlify env:set SC_CLIENT_SECRET "..."
       netlify env:set INVITE_CODE "pick-a-class-code"     # optional: stops strangers creating pages
4. `netlify deploy --prod`

## First-run checks with a real track (these were unverifiable before credentials)
- Do your replies/comments load? Open a page and compare with SoundCloud.
- Does the waveform draw? If not you'll see a gentle placeholder wave; tell Claude and it will fix the URL pattern.
- Auth header: code tries `OAuth` then falls back to `Bearer`.

## Terms / privacy notes
- Credit and link back to the uploader and track are on every page. No ads, no commercial use.
- Don't cache SoundCloud content; `.data/` and Blobs hold only student-typed fields.
- Add a short privacy note and a way to request deletion (the private edit link, or email you).
- Ask reviewers before students paste their feedback into the note.
