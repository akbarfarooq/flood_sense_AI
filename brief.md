# FloodSense AI — MVP Product & Engineering Brief

**Project:** FloodSense AI  
**Context:** CodeStorm — Hack Day Karachi  
**Document type:** MVP product and engineering brief  
**Version:** 1.0  
**Status:** Hackathon MVP specification

---

## 1. Product overview

FloodSense AI is a community-driven road-waterlogging reporting and response platform for Karachi.

Citizens report waterlogged roads using a photo and GPS location. AI analyzes the submitted image, reports from nearby people are grouped into a shared incident, and a map displays the latest known situation. Government or municipal response teams can receive incidents, fix the problem, and submit an after-repair photo. The system checks that evidence before an incident is marked resolved.

**Core cycle:**

> Report → Corroborate → Assign → Fix → Submit proof → Verify → Resolve

FloodSense AI does not drain roads or perform municipal work itself. It helps people share location-specific evidence and helps response teams organize and document their work.

### Product principles

1. **A report is evidence; an incident is the real-world issue.** Several reports can belong to one incident.
2. **More independent reports increase confidence, but do not guarantee truth.**
3. **AI assists; it does not claim certainty.** Unclear images and disputed cases go to human review.
4. **Freshness matters.** An old report does not prove that a road is still flooded.
5. **Resolved is different from stale.** Stale means the current condition is unknown, not that the road is clear.
6. **Never label a road safe based only on the absence of reports.**

---

## 2. The problem

People in Karachi may encounter waterlogged roads without having reliable, current information about the exact affected location. Reports can be scattered across social media, messaging groups, and phone calls. Citizens may discover a flooded road only after reaching it, while response teams may lack one organized view of incoming reports and their status.

FloodSense AI aims to provide:

- A shared, map-based view of reported waterlogging.
- A way to combine multiple reports about the same incident.
- A transparent indication of how recently and how strongly an incident is supported by evidence.
- A workflow for response teams to document repair and submit proof.
- An administrative review process for uncertain or disputed cases.

---

## 3. Users and roles

### 3.1 Citizen

Can:
- Create an account or sign in.
- Capture a road photo using the in-app camera.
- Submit a report with GPS location.
- View active, stale, and resolved incidents on the map.
- See report count, community confirmation label, latest evidence time, and incident status.
- Submit another independent report or a later update if the condition changes.

Cannot:
- Assign government teams.
- Mark an incident officially resolved.
- Change another person's report or AI result.
- Access private reporter information.

### 3.2 Government / response team

An authorized team account can:
- View incidents assigned to its team.
- Review location, photos, report count, and evidence history.
- Accept or update an assignment.
- Set progress to `in_progress`.
- Submit an after-repair photo and location/time evidence.
- Add a short work note.
- Submit the incident for resolution verification.

A team must not directly set an incident to `resolved` merely by changing a status field.

### 3.3 Admin / platform moderator

Can:
- Review reports and incidents.
- Review uncertain AI results and disputed resolution submissions.
- Manage citizen, team, and admin accounts.
- Assign incidents to response teams.
- Approve or reject resolution evidence.
- Resolve or reopen incidents with a reason.
- Review audit history and suspicious activity.

### 3.4 AI service

AI is a system capability, not a user account. It can:
- Classify report images.
- Estimate visible waterlogging severity.
- Flag poor-quality or irrelevant images.
- Analyze after-repair images for visible waterlogging.
- Return confidence and a reason.
- Recommend human review when uncertain.

AI must not:
- Claim exact water depth from an ordinary photo.
- Guarantee a road is safe or passable.
- Independently prove that two reports are from different people.
- Make an uncertain resolution final without the configured verification process.

---

## 4. Main MVP features

### Feature 1 — Citizen authentication and roles

**Purpose:** Identify users and protect role-specific actions.

MVP requirements:
- Use Supabase Auth for sign-up, sign-in, and session management.
- Store application roles (`citizen`, `response_team`, or `admin`) in the application user profile, not in client-controlled data.
- Verify Supabase access tokens and enforce role-based authorization on the backend.
- Do not rely only on hiding buttons in the frontend.
- Seed or manually create response-team and admin accounts for the hackathon demo.

Acceptance criteria:
- A citizen cannot call team assignment or resolution endpoints.
- A response team can only manage incidents assigned to its team, unless an admin grants broader access.
- Admin-only actions reject unauthorized users.

### Feature 2 — Camera-first citizen reporting

**Purpose:** Collect recent visual evidence from the reported location.

Flow:
1. Citizen taps **Report flooding**.
2. App requests camera permission.
3. Citizen captures a road photo.
4. App displays a preview with retake and submit actions.
5. Citizen submits the image and location.
6. Backend stores the report and returns its ID.

MVP requirements:
- Use the device camera; do not offer a gallery picker in the initial MVP.
- Validate file type and file size on the backend.
- Store the image in object storage and save its storage key/URL in the database.
- Show upload progress and a retry option.
- Keep the original evidence associated with the report.

Limitations:
- Camera-only capture discourages old gallery images but does not prove authenticity. A user could photograph another screen or a misleading scene.
- Do not publicly expose reporter identity.

Acceptance criteria:
- A citizen can capture, preview, retake, and submit a photo.
- A successful submission creates a report record.
- Upload failure is visible and retryable.
- Unsupported or oversized files are rejected.

### Feature 3 — GPS location and timestamps

**Purpose:** Associate evidence with a specific place and time.

MVP requirements:
- Request location only while the user is submitting a report.
- Store latitude, longitude, and reported GPS accuracy in metres.
- Generate an authoritative `submitted_at` timestamp on the server.
- Optionally store device capture time separately, marked as untrusted.
- Flag low-accuracy or missing location rather than silently treating it as precise.
- Do not continuously track citizens.

Suggested initial rule:
- A report with missing coordinates cannot enter normal map-based grouping.
- A report with poor GPS accuracy can be accepted into a review queue or shown with a location-accuracy warning, depending on the demo scope.

Acceptance criteria:
- Each normal report has coordinates, GPS accuracy, and server submission time.
- The UI can show when location accuracy is poor.
- Server time, not the phone clock, controls evidence freshness.

### Feature 4 — AI analysis of citizen photos

**Purpose:** Help filter irrelevant images and estimate visible waterlogging.

Use a multimodal image model such as Gemini, subject to the model and API availability at implementation time.

Analyze:
- Is this a road/street scene?
- Is visible waterlogging present?
- Is the result `yes`, `no`, or `unclear`?
- What is the visual severity: `low`, `moderate`, `severe`, or `unknown`?
- Is image quality sufficient?
- Should a human review it?

Example structured result:

```json
{
  "is_road_scene": true,
  "waterlogging_detected": "yes",
  "visual_severity": "moderate",
  "image_quality": "good",
  "confidence": 0.87,
  "reason": "Visible water accumulation on a road",
  "requires_human_review": false
}
```

The values above are illustrative, not a real model result.

Rules:
- Do not estimate exact water depth from a normal 2D image.
- Do not infer that a road is safe or unsafe from the image alone.
- If the image is unclear, return `unknown` and request human review.
- A report with an AI/API failure must remain saved with AI status `pending` or `failed`; do not lose the citizen's report.
- Run analysis asynchronously if possible: save report first, then process it in a background task.
- Store model result, confidence, reason, model identifier, and processing time.

Acceptance criteria:
- Relevant road-waterlogging images receive a structured result.
- Irrelevant images can be flagged or rejected according to admin-configured rules.
- Uncertain results are marked for review.
- AI outage does not delete a submitted report.

### Feature 5 — Incident creation and duplicate grouping

**Purpose:** Combine reports about one real-world road problem without losing individual evidence.

Definitions:
- **Report:** One submission from one citizen at one time.
- **Incident:** A shared record representing one road-waterlogging problem.
- **Evidence:** A photo or other supporting item attached to a report or resolution submission.

Grouping logic for MVP:
1. When a report arrives, search for recent, unresolved incidents within a configurable distance.
2. Compare location and, where available, road name/road segment and direction.
3. If a plausible match exists, attach the report to that incident.
4. Otherwise create a new incident.
5. Keep every report and photo; never delete a report merely because it is a duplicate.

Suggested starting configuration:
- Candidate radius: approximately 100 metres.
- Candidate time window: recent incidents, initially configurable to 6 hours.
- These are hackathon defaults to test, not universal geographic truths.

Important edge case:
- Two parallel roads can be close together. Distance alone is not enough. Use road/segment information where available; otherwise flag ambiguous matches for admin review rather than merging blindly.

Acceptance criteria:
- Multiple reports for one location can appear under one incident.
- Every individual report remains accessible.
- Nearby but clearly different roads can remain separate incidents.
- Admin can correct a mistaken merge or split.

### Feature 6 — Community corroboration / report-count verification

**Purpose:** Show whether an incident is supported by more than one independent citizen report.

This is the proposed improvement to the original MVP.

#### Recommended terminology

Do not call the incident fully “verified” just because two people reported it. Use **community-confirmed** or **corroborated** to communicate that multiple reports support it.

Suggested display labels:

| Qualifying independent reports | UI label |
|---:|---|
| 1 | Unverified — 1 report |
| 2 | Community-confirmed — 2 reports |
| 3 or more | Community-confirmed — 3+ reports |

The exact count should also be visible, for example: `Community-confirmed · 4 reports`.

#### What counts as an independent report?

For the MVP, count at most one qualifying report per citizen per incident during the same incident episode. A citizen can submit later evidence, but it should not increase the independent-person count repeatedly.

A qualifying report should:
- Be associated with the same incident after grouping.
- Come from a distinct user account.
- Have a usable location and server timestamp.
- Pass basic image/report validation.
- Not be rejected as spam, irrelevant, or fraudulent.
- Be within the incident's configured time window.

Do not count:
- Multiple submissions by the same user as multiple people.
- Reports rejected by moderation.
- Reports that are clearly unrelated to the incident.
- Reports outside the active episode/time window.

#### Confidence and abuse safeguards

Two accounts do not guarantee two genuine independent witnesses. For a stronger system:
- Rate-limit report submissions.
- Track repeated suspicious behavior.
- Flag many accounts reporting from identical device/network patterns for review, while avoiding automatic accusations.
- Keep an audit trail of report acceptance/rejection.
- Allow admins to remove a report from the qualifying count without deleting its audit record.
- Do not make the report count a substitute for AI review or human moderation.

#### Important UI distinction

Show separate fields:
- `Community support: 3 independent reports`
- `AI assessment: waterlogging likely / unclear`
- `Official status: active / assigned / awaiting verification / resolved`

This prevents users from confusing community corroboration with AI certainty or official confirmation.

Acceptance criteria:
- One accepted citizen report displays `Unverified — 1 report`.
- A second qualifying report from a different citizen updates the label to `Community-confirmed — 2 reports`.
- A third qualifying person updates the count to `3 reports`.
- Repeated reports from the same user do not inflate the independent-person count.
- Rejected reports do not count.
- Admin can inspect which reports contributed to the count.

### Feature 7 — Incident status and freshness lifecycle

**Purpose:** Communicate the current workflow state and avoid showing old reports as live conditions.

Recommended statuses:

| Status | Meaning | Active hazard map |
|---|---|---|
| `active` | Recent evidence indicates a reported hazard | Show |
| `assigned` | A response team has been assigned | Show |
| `in_progress` | Response team says work is underway | Show |
| `awaiting_verification` | Team submitted after-repair evidence | Keep visible with this label |
| `needs_confirmation` | Evidence is getting old and needs a fresh update | Show as needing confirmation |
| `stale` | No sufficiently recent evidence; current condition is unknown | Show as stale or in a separate filter |
| `resolved` | Resolution has passed the required verification process | Remove from active hazard layer; retain in history |
| `rejected` | Incident/report was found invalid or duplicate through review | Do not show as an active hazard |

Suggested freshness defaults for the prototype:
- After 30 minutes without fresh supporting evidence: `needs_confirmation`.
- After 60 minutes without fresh supporting evidence: `stale`.

These are configurable demo defaults, not scientifically validated expiry periods. Tune them after testing.

Rules:
- A new qualifying flood report can refresh an active incident.
- Stale does not mean resolved or safe.
- A team claim alone does not make an incident resolved.
- New evidence after resolution should trigger admin review or reopen the incident if it shows the hazard has returned.
- Preserve status history and who changed each status.

Acceptance criteria:
- A scheduled job or periodic backend task updates freshness.
- The UI clearly distinguishes stale from resolved.
- Resolved incidents disappear from the active hazard layer but remain available in history.
- Every status change is recorded.

### Feature 8 — Government / response-team workflow

**Purpose:** Connect public reports to an accountable response workflow.

Flow:
1. Admin reviews an incident and assigns it to a response team.
2. Team sees the assignment and incident evidence.
3. Team marks work `in_progress`.
4. Team visits and addresses the problem.
5. Team captures an after-repair photo at the location.
6. Team submits the photo, GPS, server timestamp, and work note.
7. Incident moves to `awaiting_verification`.
8. AI analyzes the after-photo and checks visible evidence.
9. If evidence is strong and location/time checks pass, the system can recommend resolution. Admin approval is the safer MVP default.
10. If evidence is unclear or inconsistent, admin reviews it and can request new evidence or reject the resolution claim.

Resolution evidence should include:
- After-repair image.
- GPS coordinates and accuracy.
- Server submission timestamp.
- Team/user identity.
- Incident ID.
- Optional short work note.

After-photo checks:
- Does the image show a road scene?
- Is visible waterlogging still present?
- Is image quality sufficient?
- Is the location plausibly the same as the incident location?
- Is the evidence recent?

Do not rely on AI image similarity alone for location proof. GPS and human review are useful safeguards.

Acceptance criteria:
- Only authorized team members can submit resolution evidence for assigned incidents.
- An after-photo is stored as evidence and linked to the incident.
- Submission changes status to `awaiting_verification`, not directly to `resolved`.
- Admin can approve or reject the resolution submission with a reason.
- Approved resolution changes the incident to `resolved` and records who approved it.

### Feature 9 — Interactive Karachi map

**Purpose:** Give citizens and response teams a geographic view of known reports.

Suggested stack:
- Leaflet for map rendering.
- OpenStreetMap tiles, following the tile provider's usage policy.
- GeoJSON API response for incident markers.
- PostgreSQL; PostGIS can be added if available, but a simple distance query can be used for a small prototype.

Map marker styling should represent incident status and visual severity, not guaranteed road safety.

Marker details:
- Incident ID.
- Location / road name if available.
- Latest citizen photo.
- Visual severity estimate.
- Community report count and label.
- Official workflow status.
- Last evidence time.
- AI assessment and review state.

Filters:
- Active / assigned / in progress.
- Needs confirmation / stale.
- Resolved history.
- Visual severity.
- Area or time.

Important map messages:
- “No recent reports” does not mean “road is clear.”
- Show the time of the latest evidence.
- Show stale incidents as stale, not as safe.
- Keep resolved incidents out of the active hazard layer, but accessible through history.

Acceptance criteria:
- Map displays incident markers from the backend.
- Clicking a marker opens incident details.
- Filters update the displayed incidents.
- Resolved incidents are removed from the active layer.
- Map includes a clear limitation notice about missing reports and changing conditions.

### Feature 10 — Admin review dashboard

**Purpose:** Give platform operators a way to monitor evidence, assignments, and disputes.

MVP dashboard sections:
- Total reports.
- Active incidents.
- Assigned / in-progress incidents.
- Awaiting verification.
- Stale incidents.
- Resolved incidents.
- Reports awaiting AI or human review.

Admin actions:
- Open incident and inspect all linked reports.
- Inspect original photos, GPS accuracy, timestamps, and AI results.
- Accept or reject a report for moderation.
- Correct an incorrect incident grouping.
- Assign or reassign a response team.
- Approve or reject resolution evidence.
- Resolve or reopen with a reason.
- View status and action history.

Security:
- Enforce authorization in backend endpoints.
- Record actor, action, target, timestamp, and reason in an audit log.
- Do not expose private citizen details on the public map.

Acceptance criteria:
- Admin can review an incident end-to-end.
- Admin actions persist and appear in audit history.
- Non-admin users cannot invoke admin endpoints.

---

## 5. End-to-end user journeys

### Citizen journey

1. Sign in.
2. Open the map or tap **Report flooding**.
3. Capture a photo.
4. Grant location access and submit.
5. See confirmation that the report was received.
6. See the incident's current label and report count.
7. Other citizens can independently report the same incident, increasing the community report count.

### Response-team journey

1. Sign in to the response-team dashboard.
2. Open assigned incidents.
3. Review location and evidence.
4. Mark work in progress.
5. Fix the issue.
6. Capture and submit an after-repair photo with location.
7. Wait for verification or admin review.

### Admin journey

1. Sign in.
2. Review new and uncertain reports.
3. Check incident grouping and community support.
4. Assign an incident to a response team.
5. Review resolution evidence.
6. Approve, reject, or request more evidence.
7. Keep a record of the decision.

---

## 6. Suggested technical architecture

```text
Citizen Web App
  ├── Camera capture
  ├── GPS capture
  └── Incident map
          |
          v
Backend API (FastAPI)
  ├── Supabase token verification and role authorization
  ├── Report validation and upload
  ├── Incident grouping
  ├── Community corroboration counter
  ├── Assignment and status workflow
  └── Admin review APIs
          |
          +------ Supabase (PostgreSQL)
          |         ├── Users and teams
          |         ├── Reports and evidence
          |         ├── Incidents
          |         └── Status/audit history
          |
          +------ Object storage
          |         └── Citizen and after-repair photos
          |
          +------ Background tasks
                    ├── AI report-image analysis
                    ├── AI resolution-image analysis
                    └── Incident freshness updates

Response-Team Dashboard
Admin Dashboard
```

### Suggested hackathon stack

| Layer | Technology |
|---|---|
| Frontend | Next.js + TypeScript |
| Styling | Tailwind CSS + shadcn/ui |
| Backend | FastAPI |
| Database | Supabase (PostgreSQL) |
| Authentication | Supabase Auth |
| Geospatial support | PostGIS if time permits |
| AI image analysis | Gemini API or another available multimodal model |
| Map | Leaflet + OpenStreetMap |
| Image storage | Supabase Storage or Cloudinary |
| Background tasks | FastAPI background task for demo; queue/worker for production |

Choose tools the team can integrate quickly. A reliable end-to-end flow is more important than adding many technologies.

---

## 7. Suggested database model

This is a practical starting schema. Adjust types and constraints to the selected implementation.

### `users`
- `id` — UUID primary key matching the Supabase Auth user ID
- `name`
- `email` — profile/display copy; Supabase Auth is the source of truth
- `role` — `citizen`, `response_team`, `admin`
- `team_id` — nullable, for response-team members
- `created_at`

### `teams`
- `id` — UUID primary key
- `name`
- `service_area` — optional text/GeoJSON
- `created_at`

### `incidents`
- `id` — UUID primary key
- `latitude`
- `longitude`
- `road_name` — nullable
- `road_segment_id` — nullable
- `status`
- `visual_severity`
- `last_evidence_at`
- `community_reporter_count` — can be calculated instead of stored
- `assigned_team_id` — nullable
- `created_at`
- `updated_at`
- `resolved_at` — nullable
- `resolution_approved_by` — nullable user ID

### `reports`
- `id` — UUID primary key
- `incident_id` — foreign key
- `user_id` — foreign key
- `latitude`
- `longitude`
- `gps_accuracy_m`
- `client_capture_time` — nullable and untrusted
- `submitted_at` — server timestamp
- `moderation_status` — `pending`, `accepted`, `rejected`
- `ai_status` — `pending`, `completed`, `failed`
- `ai_result` — JSON/JSONB
- `ai_confidence` — nullable
- `created_at`

### `report_evidence`
- `id` — UUID primary key
- `report_id` — foreign key
- `storage_key` or `image_url`
- `created_at`

### `resolution_submissions`
- `id` — UUID primary key
- `incident_id` — foreign key
- `submitted_by` — response-team user ID
- `latitude`
- `longitude`
- `gps_accuracy_m`
- `submitted_at` — server timestamp
- `image_storage_key`
- `ai_status`
- `ai_result` — JSON/JSONB
- `review_status` — `pending`, `approved`, `rejected`
- `reviewed_by` — nullable admin user ID
- `reviewed_at` — nullable
- `review_note` — nullable

### `incident_status_history`
- `id` — UUID primary key
- `incident_id` — foreign key
- `previous_status`
- `new_status`
- `changed_by` — nullable for automated system actions
- `reason` — nullable
- `changed_at`

### `audit_logs`
- `id` — UUID primary key
- `actor_user_id`
- `action`
- `target_type`
- `target_id`
- `metadata` — JSON/JSONB
- `created_at`

### Important uniqueness rule for community count

To count independent citizens rather than submissions, calculate the number of distinct accepted users:

```sql
SELECT COUNT(DISTINCT user_id)
FROM reports
WHERE incident_id = :incident_id
  AND moderation_status = 'accepted';
```

For a production-ready episode-based count, add an incident episode identifier or a time-window rule so old reports do not inflate the current event's count. Do not count the same user's repeated reports as additional independent people.

Suggested relationships:
- One team has many team members.
- One incident has many reports.
- One user can submit many reports.
- One report can have multiple evidence records.
- One incident can have multiple resolution submissions.
- One incident has many status-history entries.

---

## 8. Suggested API endpoints

These are example contracts, not implemented endpoints.

### Authentication
- Sign-up, sign-in, and session management use the Supabase Auth client SDK.
- Protected backend endpoints verify the Supabase access token and authorize the user's application role.
- `GET /api/auth/me` — optional endpoint for the current user's application profile.

### Citizen reports
- `POST /api/reports` — submit photo and GPS metadata.
- `GET /api/reports/{report_id}` — view own report or authorized detail.
- `GET /api/incidents` — list incidents with filters.
- `GET /api/incidents/{incident_id}` — incident detail and evidence summary.

### Response team
- `GET /api/team/incidents` — assigned incidents.
- `PATCH /api/team/incidents/{incident_id}/status` — update progress.
- `POST /api/incidents/{incident_id}/resolution-submissions` — submit after-photo and location.

### Admin
- `GET /api/admin/reports?status=pending`
- `PATCH /api/admin/reports/{report_id}/moderation`
- `POST /api/admin/incidents/{incident_id}/assign`
- `GET /api/admin/incidents/{incident_id}/history`
- `PATCH /api/admin/resolution-submissions/{submission_id}/review`
- `PATCH /api/admin/incidents/{incident_id}/reopen`

### Example incident response

```json
{
  "id": "incident-uuid",
  "status": "active",
  "visual_severity": "moderate",
  "community_confirmation": {
    "independent_report_count": 3,
    "label": "community_confirmed"
  },
  "last_evidence_at": "2026-12-25T01:30:00+05:00",
  "resolution": {
    "status": "not_submitted"
  }
}
```

---

## 9. Key business rules

1. A report is saved before AI processing begins.
2. A report must be associated with an incident or placed in a review queue if grouping is ambiguous.
3. One citizen contributes at most one independent-person count to an incident episode.
4. Only accepted reports contribute to the community count.
5. Community confirmation is not the same as official verification.
6. AI results can be `yes`, `no`, or `unclear`; do not force uncertain images into a positive/negative result.
7. An old incident becomes stale according to configurable freshness rules.
8. Stale does not mean resolved.
9. Only an authorized response team can submit resolution evidence for an assigned incident.
10. A resolution submission moves the incident to `awaiting_verification`.
11. The MVP's safe default is admin approval before `resolved`.
12. Resolved incidents leave the active hazard layer but remain in historical records.
13. Every important moderation, assignment, and resolution action is audited.
14. A lack of reports must never be presented as proof that a road is clear.

---

## 10. Edge cases and failure handling

| Scenario | Expected behavior |
|---|---|
| GPS permission denied | Explain that location is required for a normal report; allow retry. |
| Poor GPS accuracy | Flag the report for review or show an accuracy warning. |
| Camera permission denied | Explain how to enable permission; do not silently switch to gallery. |
| Upload fails | Keep the submission retryable; avoid duplicate report creation on retry. |
| AI service unavailable | Keep report saved with AI pending/failed; retry later. |
| Unrelated photo | Flag for review or reject with a clear reason. |
| Blurry/night photo | Mark unclear and request a better photo or human review. |
| Same user reports repeatedly | Keep evidence history but count that user only once for community corroboration. |
| Several citizens report same road | Group reports and increase distinct accepted reporter count. |
| Nearby parallel roads | Do not merge on distance alone; use road context or admin review. |
| Conflicting clear/flood reports | Preserve both; show conflict and request review. |
| No recent reports | Show “No recent reports available,” not “Road is clear.” |
| Team uploads wrong location photo | Flag location mismatch and require review/new evidence. |
| Team claims repair but water remains | Do not resolve; reject evidence or request another submission. |
| New flooding after resolution | Reopen or create a new incident episode; preserve previous resolution history. |
| Spam or fake reports | Rate-limit, flag, moderate, and audit. |
| Stale incident | Mark stale; never silently mark resolved. |

---

## 11. Privacy, safety, and trust

- Do not collect continuous location.
- Collect GPS only during reporting and resolution submission.
- Do not publicly show citizen names, phone numbers, or account details.
- Consider blurring faces and vehicle number plates before public display.
- Use secure access controls for original evidence.
- Keep an audit trail for admin and response-team actions.
- Rate-limit submissions and validate file uploads.
- Explain that severity is a visual estimate, not measured water depth.
- Never promise that a route or road is safe.
- Show timestamps and freshness labels prominently.
- Establish an image-retention policy before a real public launch.

---

## 12. MVP scope: build now vs later

### Must build for the hackathon demo

- Citizen sign-in and role handling.
- Camera-first report capture.
- GPS metadata and server timestamp.
- Image upload and persistence.
- AI image analysis with structured output.
- Incident grouping.
- Distinct-citizen community report count and labels.
- Incident freshness/status handling.
- Karachi map with incident details.
- Basic admin review and team assignment.
- Response-team dashboard or role-based response view.
- After-repair photo submission.
- Admin approval of resolution evidence.
- End-to-end demo with at least one incident.

### Defer if time is limited

- Full government department integration.
- SMS/WhatsApp notifications.
- Automated road-network routing.
- Advanced fraud/device fingerprint detection.
- Complex PostGIS road-segment matching.
- Multi-department escalation and service-level agreements.
- Public analytics and historical heatmaps.
- Automated face/number-plate blurring if no reliable implementation is available.
- Native mobile app; a responsive web app is sufficient for the demo.

---

## 13. Suggested 12-hour build plan

| Time | Priority |
|---|---|
| Hour 1 | Repo setup, database, auth, roles |
| Hours 2–3 | Camera report flow, upload, GPS |
| Hours 4–5 | AI classification and asynchronous result storage |
| Hour 6 | Incident grouping and distinct-user corroboration |
| Hour 7 | Incident status and freshness logic |
| Hours 8–9 | Map and incident detail panel |
| Hour 10 | Admin assignment and response-team resolution submission |
| Hour 11 | Resolution review and end-to-end testing |
| Hour 12 | UI polish, seed demo data, presentation |

If behind schedule, prioritize one complete working journey over multiple unfinished dashboards:
1. Citizen submits a report.
2. Second citizen reports the same incident.
3. Community count updates.
4. Incident appears on the map.
5. Admin assigns it.
6. Team submits after-photo.
7. Admin approves it.
8. Incident becomes resolved and leaves the active map.

---

## 14. Demo acceptance checklist

Checked against the local demo with simulated camera, GPS, and AI responses. See the implementation record for hosted verification.

- [x] Citizen can sign in.
- [x] Citizen can capture and submit a road photo.
- [x] Report stores GPS, accuracy, and server timestamp.
- [x] AI result is stored and uncertainty is handled.
- [x] First accepted reporter sees `Unverified — 1 report`.
- [x] A second distinct accepted reporter changes the label to `Community-confirmed — 2 reports`.
- [x] A third distinct accepted reporter updates the count to `3 reports`.
- [x] Repeated submissions by one person do not inflate the distinct-person count.
- [x] Reports for the same incident are grouped without deleting evidence.
- [x] Separate nearby roads are not blindly merged.
- [x] Incident appears on the map with status and freshness.
- [x] Admin can assign the incident to a response team.
- [x] Team can mark work in progress.
- [x] Team can submit an after-repair photo with location.
- [x] AI checks the after-photo and uncertain cases go to review.
- [x] Admin can approve or reject resolution evidence.
- [x] Approved incident becomes resolved and disappears from the active hazard layer.
- [x] Resolved incident remains available in history.
- [x] Stale is never presented as resolved or safe.
- [x] Unauthorized users cannot access admin/team actions.
- [x] Important actions appear in audit history.

---

## 15. Product success criteria for the demo

The MVP demonstrates value if a judge can observe this complete sequence:

1. A citizen reports a waterlogged road.
2. The system creates an incident and shows it as unverified.
3. A second independent citizen reports the same incident.
4. The incident now shows community confirmation and the distinct report count.
5. An admin assigns it to a response team.
6. The team submits an after-repair photo.
7. The evidence is reviewed.
8. The incident is marked resolved and removed from the active hazard map.
9. The full report and resolution history remains available.

**Final product definition:** FloodSense AI is not only a flood-reporting map. It is a community-evidence and response-tracking workflow that makes reported road hazards easier to discover, organize, respond to, and verify.

---

## 16. Implementation record

The MVP uses Next.js App Router and React for the responsive frontend, Leaflet for the interactive map, and an Express API with PostgreSQL. The hosted configuration uses Supabase Auth, PostgreSQL, and private Storage. The local demo uses embedded PostgreSQL and local photo storage, with illustrative map incidents and separate citizen, response-team, and admin accounts.

| Brief area | Implemented behavior |
|---|---|
| Citizen reporting | Camera capture, preview and retake, submission-time GPS, file validation, progress and idempotent retry, and a personal report view. |
| Image assessment | Background Gemini assessment with persisted structured results, retry, and moderation when an image is uncertain or an assessment fails. |
| Grouping and corroboration | Road and direction-aware proximity grouping, ambiguous-location review, report moves and incident merges, and a distinct accepted reporter count for the incident episode. |
| Map and freshness | Karachi map, GeoJSON incidents, search and filters, image and evidence details, periodic freshness updates, and separate stale and resolved views. |
| Response workflow | Team-scoped incident access, assignment acceptance, work progress, and after-repair photo, GPS and note submission. |
| Admin review | Report moderation, grouping correction, account roles, team assignment, proof approval and rejection, incident reopening and status and audit history. |

### Verification

- The local API integration test covers distinct reporter counts, upload validation and retry, nearby parallel roads, ambiguous or imprecise GPS, preserved reports during an assessment outage, unauthorized access, freshness, after-photo review, resolution history, and a new episode after reopening.
- The Next.js production build and its three App Router pages were verified. A Chrome walkthrough against that build used simulated camera and GPS for capture and retake, submission, report moderation, assignment, after-repair capture, admin approval, and the resolved map layer. Desktop and mobile map layouts were checked.
- The live Supabase and Gemini integrations require project credentials for verification.
- See [setup and demo instructions](README.MD) for account provisioning and the complete local walkthrough.
