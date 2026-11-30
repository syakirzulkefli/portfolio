## Notes runtime

- Runtime reads notes only from Supabase table `public.notes`.
- Legacy hardcoded markdown notes were removed from runtime flow.
- Main runtime loader: `app/notes/store.ts`.

### Setup

1. Run SQL schema in Supabase SQL editor:
   - `supabase/notes.sql`
2. Ensure env is set:
   - `SITE_URL` (recommended in production, for example `https://syakir.dev`)
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
3. Optional env:
   - `NOTES_STORAGE_BUCKET` (default: `notes-media`)
   - `NOTES_OWNER_EMAIL` or `NOTES_OWNER_EMAILS` (comma-separated). If unset, the app falls back to `msyakirzulkefli@gmail.com`.
4. In Supabase Auth URL configuration, allow both local and production callbacks:
   - Site URL: `https://syakir.dev`
   - Redirect URLs:
     - `http://localhost:33333/**`
     - `http://localhost:3000/**`
     - `https://syakir.dev/auth/callback`

For local development, do not set `SITE_URL`/`NEXT_PUBLIC_SITE_URL` to
`https://syakir.dev`. The sign-in route derives the local callback from the
current request URL, for example `http://localhost:33333/auth/callback`.

### Ongoing workflow

- Build the notes tree with `domain -> section -> parent_id`.
- Use `kind = 'folder'` for branch nodes and `kind = 'note'` for leaf content.
- Add/update leaf note content directly in `public.notes.content` (Markdown text).
- Existing metadata stays in table columns (`title`, `summary`, `level`, `tags`, `sort_order`, etc).
- Keep `is_published = true` on items you want visible in the live UI.

### Admin-only CRUD

- Owner UI route: `/notes` (`/notes/admin` redirects there).
- Admin API routes: `/api/notes/admin/notes` and `/api/notes/admin/notes/:id`.
- Access control uses `public.admins` + RLS in `supabase/notes.sql`.

### Images (Supabase Storage)

1. Create public bucket `notes-media` in Supabase Storage.
2. Apply storage policies from `supabase/storage.sql`.
3. Optional env override: `NOTES_STORAGE_BUCKET`.
4. The existing upload API is retained for compatibility; the simplified UI does not expose uploads yet.

Bootstrap your admin account:

1. Sign in once so your user exists in Supabase Auth.
2. Copy your user UUID from Supabase Authentication -> Users.
3. Insert in SQL editor:
   - `insert into public.admins (user_id) values ('<your-user-uuid>');`

### Email and password sign-in

Signed-out visits to `/notes` go straight to `/login`, preserving the requested note and filters.
It uses a native POST form with username/current-password autocomplete so browser password
managers can recognise it. Google and GitHub remain available. The existing owner-email
allowlist and admin/RLS checks apply to both methods.

See `docs/security-review.md` for the latest security checks and remaining production work.

For an existing SSO account, choose Set or change password on the login page, or Set password
under the notebook's workspace options. A signed-out owner signs in once with their existing
provider before setting the password. `/api/auth/password/update` updates that same authenticated
Supabase user in place; it does not create another user, change email, or use a service-role key.
The user enters and submits their chosen password themselves. Supabase password policy and
reauthentication errors are shown in the form. Passwords are never put in URLs or local storage.

Run `node --test tests/auth.test.cjs tests/notebook.test.cjs` for native-form/JSON sign-in,
cookie flags, owner rejection, password setup, return URL validation, and autofill markup.

Public behavior:

- All note pages/search require the owner account.
- Draft notes remain invisible publicly and are only visible in admin CRUD.

## Current notes workspace

`/notes` is the only notes interface. `/notes/admin` redirects here, and old
`?view=classic&note=...` links open the same note in the current UI.
The original browser, admin drawer, admin client, and editor UI were removed.

The UI opens directly to All notes and is limited to All notes and Pinned, with Markdown writing/reading,
a bordered context-sensitive search field, autosave, an explicit Save button, direct note linking,
and Random note / Random pinned. Type `[[` or use Insert note link to open a searchable
picker. Links use stable record IDs and open in the current workspace without a reload.
Random selection excludes folders and deleted records and avoids the current note when
another eligible note exists. Pinned random selection stays within pinned notes.

Writing without a separate title uses the first nonempty line as the automatic title.
In the list, an opening line already represented by the title is omitted from the preview;
the preview starts with the following line. A single-line note therefore appears once.
Independent custom titles retain a normal body preview. This display rule never trims saved content.

While browsing, search filters the current All notes, Pinned, or folder scope. Inside a
note it becomes Find in this note, keeping the note and URL open while highlighting
rendered text, including code. Match counts, previous/next buttons, Enter/Shift+Enter,
and Escape are supported. Finding from Write shows the reading view with current edits
preserved; Write clears the temporary find query. Searches never edit or convert content.
The library search is restored when returning to the list.
Search highlight styles are emitted in a style element: Next 15's Turbopack CSS-module
parser rejects `::highlight()` even when the production CSS pipeline accepts it.
The reader is memoized and highlight refreshes preserve the selected match without
updating React state when the match count/position is unchanged, preventing observer loops.

Existing folders are available through the sidebar in All notes/Pinned. Notes
retain their original parent, domain, section, chapter metadata, content, and tags.
Previously archived notes remain visible in All notes; no old records are hidden by the
simplified navigation. No bulk conversion, database deletion, or migration is performed.
New notes use `motivation/other` internally for schema compatibility, `is_published=false`,
and a `notebook:markdown` tag to distinguish Markdown examples containing HTML.

Existing HTML notes are read in the same workspace and edited inline through a small,
lazily loaded compatibility editor using the original Tiptap schema. Opening a note
never converts its content or emits a save. Existing images, links, and highlights
remain supported. There is no separate rich-text editor destination.

Write exposes a compact toolbar for bullets, numbered lists and code blocks in either
source format, with a collapsible formatting guide. Existing HTML notes also expose
Remove highlight: it removes the selected highlight, or the highlighted range under an
empty caret, without changing words, other marks or images. Markdown list markers continue
on Enter and an empty item ends the list; this behaviour is disabled inside fenced code.
The code button wraps selected Markdown verbatim, choosing a longer fence when needed.

Scheduled reviews, revisit dates, templates, tag management, archive controls, word counts,
and decorative coaching text have been removed from the UI. Existing metadata is kept.
Trash/restore, backup export, appearance, and sign-out remain under workspace options.
Backup export includes all nondeleted notes and folders. Markdown notes export as `.md`;
existing HTML notes export as `.html`. Backup import and automatic Drive backup are not included.

### Loading and persistence

The old UI is no longer imported by the notes route. The note reader is bundled with the workspace so opening a note does not require
a separate reader chunk. HTML editing and trash load on demand, with recovery messages
if their optional chunks cannot be fetched. Long lists render 100 notes at a time with Show more; search
and random selection still use the whole loaded library. The list API reads 500-row pages
to avoid the default Supabase result cap. Existing owner checks and RLS are unchanged.

Autosave uses serialized writes, recovery on reconnect, and `expected_updated_at` on PATCH.
Note bodies are saved verbatim, including leading blank lines, indentation and trailing spaces;
create/update validation trims metadata only, so autosave cannot collapse document spacing.
Stale saves return HTTP 409. Navigation flushes pending changes before switching notes.
One draft and up to 20 previous content versions across the notebook are stored locally,
scoped by user UUID. On reload, meaningful unsaved writing appears as a separate
Recovered note and preserves the source format. Empty or already-saved drafts are ignored.
Recovery never blocks opening another note or creating one.
These device-local copies are unencrypted and persist after sign-out; they are not a
full offline application or a password vault. Storage failures are surfaced in the UI.

### Verification

Run `node --test tests/notebook.test.cjs` for search, pinned random selection, nested folders,
stable note links, legacy content preservation, conditional saves, offline retry,
in-flight edits, recovery, and large-library pagination. Tests use fake HTTP/storage
boundaries and do not write production data. Run `npm run build` for production validation.

### Navigation, layout and error handling

Opening a note pushes a browseable history entry. Browser Back/Forward restores the
note/list, pinned scope, search, folder filter and list scroll position. A fresh direct
note link gets a browse-list entry behind it, so its first Back stays inside Notes.
New blank drafts also have an in-session history entry. Pending saves are flushed before
selection changes; a failed save rolls browser history back to the current note. Existing
notes are never rewritten by browsing or theme changes. Search updates the current list
entry rather than adding an entry for each keystroke. Missing/trashed links show a message.

The notes content owns its scrolling inside a viewport-height shell. The sidebar and
header stay visible and do not inherit the portfolio document's sticky scrolling.
There is one New note action. Theme variables explicitly cover legacy HTML body text,
headings, links, code, syntax and quotations. Optional analytics failures are caught.

For production verification alongside a running dev server, use
`NEXT_BUILD_DIR=.next-build-check npm run build`. The isolated output is ignored by Git
and cannot overwrite the dev server's `.next` assets.

The note reader uses an eager import to avoid the former `NoteReader` async-chunk failure.
Regression tests inject rejected editor/Trash imports and verify that a recovery message
renders instead of an uncaught chunk-loading error. Runtime verification in Brave covered
opening existing HTML and Markdown notes, editor and link-picker loading, search,
Back/Forward with search preserved, Random pinned, and Trash (without changing records).

## Folders

The sidebar lists folders in a collapsible tree, with recursive note counts. Legacy subject
groups such as MySQL appear once, with their original folders underneath. On mobile use
Folders above the note list. The plus button creates a folder; the open folder's options
menu provides nested folder creation, Rename, Move and Remove. Removal uses recoverable deletion
and lifts children to the parent (or All notes), keeping note contents intact.

Use Select notes to reveal row checkboxes, then Move to folder, or Move to folder in an open note.
Up to 200 records can move in one partial update. New notes inherit the open folder.
Search and Random note/Random pinned stay scoped to the selected folder, including nested
folders. URLs and browser history retain the folder selection.

`POST /api/notes/chapters` provides create, rename and move actions under existing owner
checks/RLS. These partial writes preserve note content and original subject metadata.
Folder parents are independent of legacy domain/section classification; cycles, deleted
parents and missing records are rejected. No schema migration or bulk rewrite is needed.
The Java folder was created and opened through Brave as a live persistence check; existing
note assignments were left unchanged. Tests cover create/rename, bulk moves, cycle and
permission failures, inherited folder defaults and safe removal of a populated folder.

Light is the default appearance; an explicitly saved dark preference is retained. The
workspace uses a soft gray background, white note surfaces with subtle borders, dark slate
text and indigo actions. The note list and editor share the same content column and bordered
surface width, avoiding a layout shift when opening a note. The sidebar uses
the Syakir name without the former placeholder initial mark.
