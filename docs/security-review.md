# Security review — 29 November 2026

This review covers repository authentication, note rendering, the image proxy, dependencies,
and read-only checks against syakir.dev and its configured Supabase project. It is not a
penetration test or a guarantee against compromise. No production records were changed.

## Local changes

- Signed-out `/notes` requests redirect directly to the email/password login. Requested note,
  folder and pinned context are preserved. The redundant sign-in options page is bypassed.
- Keeping **Set or change password** visible is appropriate: opening the link grants no access.
  Password updates require the authenticated owner and the admin check, reject cross-origin
  requests, and update the same Supabase user with its own token. They do not use the service
  role or create a second account. Passwords remain absent from URLs and local storage.
- Updated Next.js, React, Tiptap and vulnerable transitive production dependencies. The old
  framework version was affected by [the Next.js RSC advisory](https://github.com/vercel/next.js/security/advisories/GHSA-9qr9-h5gf-34mp).
- Sanitized legacy HTML at display time: scripts, event handlers, embedded active content,
  dangerous URLs and unsafe styles are removed. Saved note source is preserved.
- Added middleware response headers against framing and MIME sniffing, referrer restrictions,
  no-store for private routes, a limited CSP, and cross-site API write rejection. This CSP does
  not yet enforce a script nonce policy. Static asset headers are also configured separately:
  [Cloudflare `_headers` do not cover Functions](https://developers.cloudflare.com/pages/configuration/headers/).
- Restricted the public Drive image proxy to bounded raster responses; HTML and SVG are rejected.

## Live findings that still require production work

1. **Analytics privacy:** anonymous Supabase requests could read `public.visits` (671 rows at
   inspection). This exposes visit metadata. Apply `supabase/security-visits.sql` in the
   Supabase SQL editor, then repeat the anonymous access check. It changes permissions and
   policies only, preserving rows and the server-side service-role writer. Do not rerun
   `supabase/notes.sql`: its legacy migration can recreate folders previously removed by the owner.
   Management-console access was unavailable during this review, so this migration is **not applied**.
2. **Attachment privacy:** `notes-media` is public, with no bucket MIME/size restrictions configured.
   [Public bucket downloads bypass access controls](https://supabase.com/docs/guides/storage/buckets/fundamentals).
   Anyone who obtains an attachment URL can download it. Implement authenticated image delivery,
   update existing image references/resolution, and remove public read policies before making
   the bucket private; toggling the flag alone can break existing notes and leave policy gaps.
3. **Deployment:** local rendering, dependency and header fixes are **not deployed**. Live private
   pages lacked the added headers at inspection. Recheck production after deploying.
4. **Build tooling:** the deprecated `@cloudflare/next-on-pages` adapter restricts its Next peer
   range to an older vulnerable release. A narrowly scoped dependency override retains patched
   Next.js. The full development/build dependency tree still has known advisories; zero production
   advisories does not mean the entire tree is clean. Plan migration to Cloudflare's supported
   OpenNext/Workers adapter rather than downgrading Next.js.
5. **Sensitive content:** notes are not end-to-end encrypted. Recovery copies in browser storage
   are unencrypted and survive sign-out. This notebook should not be treated as a password vault.

## Verified boundaries

- Anonymous note/admin table requests returned zero rows, while a privileged count confirmed
  the table actually contains records. The unauthenticated notes admin API returned 401.
- Requests for `.env`, `.env.local` and `.git/config` on the public site returned 404. No secret
  key files are tracked by Git. These checks do not prove no historical disclosure occurred.
- 70 automated tests passed, including login redirects, owner controls, password setup, HTML
  sanitization, cross-origin rejection and image proxy restrictions. TypeScript checking passed.
- `npm audit --omit=dev` reported zero known advisories after installation. Build tooling is
  counted separately above.
- Production Next.js and Cloudflare Pages adapter builds passed. For the isolated build,
  the adapter's local output directory had to match `NEXT_BUILD_DIR`; otherwise it read
  old development trace files. The temporary local adapter setting was restored afterward.
- Scanned 44 built browser assets for the configured service-role key: zero matches.
- Local HTTP verification confirmed `/notes?tab=pinned` redirects to the credential form with
  its destination preserved; the login returns 200 and private responses include the new headers.
- No password was entered or changed during verification. No notes were edited or deleted.

## Login form regression correction

The initial `no-referrer` policy caused native password forms to submit `Origin: null`,
which the middleware correctly rejected. Private routes now use `same-origin`, preserving
the form origin while withholding note URLs from external sites. See the
[browser policy behavior](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy#effect_on_the_origin_header).
Null and foreign origins remain blocked; rejected native password forms return to a refreshed
login screen instead of displaying raw JSON. Local HTTP checks confirmed the updated header,
an accepted same-origin empty-field submission, and safe null-origin recovery. Authentication
success is covered by mocked-provider tests; a real password login was not performed.
