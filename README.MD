# FloodSense AI

FloodSense AI maps reported road waterlogging in Karachi. Citizens submit camera and GPS evidence. Admins moderate reports, assign incidents and check after-repair evidence submitted by response teams.

The frontend uses Next.js App Router and React. Next.js serves `/`, `/reports` and `/workspace`. The same server runs the existing Express API at `/api`.

## Run locally

Use Node.js 22 or newer.

```sh
npm ci
npm run demo
```

Open **http://localhost:3000**. Select **Sign in** to use one of three citizen accounts, a response team or the demo administrator. The local demo stores its database and evidence under `.data/`. Its initial incidents and assessments are illustrative. Freshness rules also apply to the sample incidents as the demo runs.

### Walk through an incident

1. Sign in as Ayesha, choose **Report flooding**, capture a photo, and grant location access. Enter a recognisable road name for grouping. Use **My reports** to check its progress.
2. Switch to the demo administrator and accept the report from **Report review**, after viewing the original photo. An unconfigured Gemini service leaves new uploads available for manual review.
3. Repeat from the same road and direction as Hassan, then accept his report. The map displays **Community-confirmed · 2 reports**. A third distinct citizen can raise the count again. Additional photos from Ayesha are stored as evidence.
4. In **Incidents**, open the report's incident and assign **Karachi Central Response**. Sign in as that team, accept the assignment and select **Start work**.
5. Use **Submit after-repair photo** at the incident location. Sign in as the administrator and review the evidence. Choose **Approve resolution** when the photo and GPS support the decision. The incident moves to the **Resolved** map layer and retains its audit history.

Use a browser with camera and location permissions. Device capture works on localhost and on HTTPS origins. Demo sign-in and demo data are limited to a server bound to a loopback address.

## Connect Supabase and Gemini

1. Copy [.env.example](.env.example) to `.env`. Set `DATABASE_URL` to your Supabase PostgreSQL connection string. Use the direct connection or the session pooler with your project's TLS configuration. The server initializes the `floodsense` schema on startup. [Supabase database connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`. Use the secret key on the server only. Enable email/password authentication, and set Supabase's Site URL and allowed redirect URL to `PUBLIC_ORIGIN`. [Supabase Auth](https://supabase.com/docs/guides/auth)
3. Create a private bucket named `floodsense-evidence`, or set `SUPABASE_STORAGE_BUCKET` to your bucket name. Allow JPEG, PNG and WebP files up to 8 MB. [Supabase bucket setup](https://supabase.com/docs/guides/storage/buckets/fundamentals)
4. Set `GEMINI_API_KEY` to enable citizen and after-repair photo assessment. The default model is `gemini-3.5-flash-lite`. The app sends a resized, metadata-stripped copy to Gemini and saves the structured assessment on the evidence record. [Gemini model](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite) · [Structured output](https://aistudio.google.com/docs/structured-output)
5. Run `npm run build` and `npm start`. Use `npm run dev` for live-backed frontend development. Sign in once with each account you want to provision, then run the matching commands on the server. Further role changes are available in the admin workspace.

```sh
npm run setup:account -- admin@example.com admin
npm run setup:account -- response@example.com response_team "Karachi Central Response"
```

### Rules and data

- The default grouping radius is 100 m, and the evidence window is six hours. A matching road and direction support automatic grouping. Ambiguous road matches and GPS accuracy worse than 75 m go to the review queue.
- A second distinct accepted citizen adds community corroboration. Provisional, rejected and poorly located reports stay out of the count. Reports are preserved through moderation, moving and merging.
- Evidence needs confirmation after 30 minutes and becomes stale after 60 minutes. An incident awaiting verification stays visible with its workflow status. Resolved incidents remain in map history.
- Original photos are accessible to their owners, assigned responders and admins as applicable. The public map uses a resized preview of the latest qualifying citizen photo. The MVP asks contributors to keep faces and plates out of the image. Automated redaction is deferred.
- The interactive map uses Leaflet and OpenStreetMap raster tiles. The bundled Karachi context provides a regional view if tiles are unavailable. Its road, river and coastline geometry is derived from OpenStreetMap data from December 24, 2026 under ODbL. The neighborhood labels are approximate. [OpenStreetMap attribution and license](https://www.openstreetmap.org/copyright) · [Tile usage policy](https://operations.osmfoundation.org/policies/tiles/)

## Verify

```sh
npm run build
npm test
```

The build checks the Next.js routes. The integration tests use a local PostgreSQL database, synthetic image bytes and a deterministic assessment function. They exercise uploads, grouping, distinct users, permissions, freshness, resolution and history. Hosted Supabase and live Gemini require project credentials. See the [implementation record](brief.md#16-implementation-record) for demo coverage.
