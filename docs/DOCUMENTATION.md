# BookARoom documentation

Custom Project documentation for the Framework Programming final project: project idea, features (user stories), database schema, API endpoints and design decisions. Installation and test instructions are in the [README](../README.md).

## 1. Project idea

BookARoom is a campus room booking website. Rooms used to be booked over chat and paper forms, which caused three problems:

1. It is hard to know which rooms are free.
2. Bookings can clash.
3. Borrowers do not know whether their request has been processed.

The solution:

- A **"rooms now" home page** showing which rooms are free right now, and a **room page** with a 7-day schedule.
- A **public calendar** showing which rooms are taken or blocked each day.
- A **room search** that lists free rooms that fit, best fit first.
- A **booking form** with a PDF letter attached, which rejects clashing schedules right away and suggests other rooms or times.
- An **admin approval flow** with an HTML email at every status change.
- A **booking history** for borrowers, with a status timeline and the reasons for rejection or cancellation.
- **Room blocks and deactivation** for the admin, which release affected bookings only after a second confirmation.

### User roles

| Role | How to get it | Access |
| --- | --- | --- |
| Guest | Not signed in | View the calendar, the room list and the room search |
| Borrower | Register at `/register` | Submit bookings, view and cancel their own requests |
| Admin | Created by the database seed (cannot self-register) | Everything a borrower can do, plus processing all requests, statistics and room management |

| Action | Guest | Borrower | Admin |
| --- | --- | --- | --- |
| View calendar and room list | ✓ | ✓ | ✓ |
| Submit a booking | 401 | ✓ | ✓ |
| View, open the letter of, and cancel own requests | 401 | ✓ | ✓ |
| View or cancel someone else's request | 401 | 403 | ✓ |
| View all requests and statistics | 401 | 403 | ✓ |
| Approve / reject | 401 | 403 | ✓ |
| Create / update / delete rooms | 401 | 403 | ✓ |
| Block, deactivate or activate a room | 401 | 403 | ✓ |

Besides the role, every user has a **category**: Mahasiswa (student, NRP), Dosen (lecturer, NIP/NPP) or Tendik (staff, NIP/NPP). The role decides what a user may do in the system. The category only matters for rooms that the admin has limited to some categories (US-12); admins are never limited.

## 2. Features (user stories)

There are 13 user stories: US-1 to US-7 from v1 (some extended in v2) and US-8 to US-13 added in v2. Every criterion below is covered by a test in `test/`.

### US-1. Registration and login (everyone)

As a user, I can register and sign in so that I can submit bookings.

- Email must be valid and unique (409 if taken, case-insensitive). Password must be at least 8 characters. Name is required (400).
- The user picks a category and fills in an ID number: Mahasiswa needs a 10-digit NRP; Dosen and Tendik need an 8 to 20-digit NIP/NPP (non-civil-servant staff have a different format from the 18-digit NIP). A wrong format or unknown category returns 400; an ID number that is already used returns 409.
- The organization is no longer asked at registration (v1 had it). It is filled in on each booking, because one person can book for different organizations.
- Passwords are hashed with bcrypt and never returned in a response.
- Login returns an access token (15 minutes) in the body and sets a refresh token (7 days) in an httpOnly cookie.
- `POST /auth/refresh` reads the cookie and issues a new access token. The refresh token is rotated on every use, so the old one stops working immediately.
- `POST /auth/logout` removes the refresh token from the database and the cookie.

### US-2. Manage rooms (admin)

As an admin, I can create, update and delete rooms and their photos.

- Room data: name, building, capacity, facilities, photo, active status.
- The photo is optional; if uploaded it must be JPG/PNG up to 2 MB. Other types return 400, larger files 413.
- A room with bookings (upcoming or past) cannot be deleted (409). The alternative is to deactivate it (US-9).
- Inactive rooms are hidden from the calendar and cannot be booked. `isActive` cannot be changed through `PATCH /rooms/:id` (400); it goes through `POST /rooms/:id/deactivate` and `/activate`, so the confirmation step cannot be skipped.

### US-3. View the calendar (everyone)

As anyone, I can see which rooms are taken on a given day.

- A 07:00–21:00 timeline per room, with a date picker.
- Only APPROVED bookings are shown: time, activity name, organization. The borrower's email and phone number are never sent.
- Room blocks are shown as grey striped blocks with their reason ("Tidak tersedia · Renovasi").
- Can be filtered by building and searched by room name or facility.
- Clicking an empty spot opens the booking form with the room, date and hour filled in.

### US-4. Submit a booking (borrower)

As a borrower, I fill in a form and attach a PDF letter.

- Form fields: activity, organization, number of participants, room, date, start time, end time, letter.
- The letter must be a PDF (checked by file content) up to 2 MB. Not a PDF returns 400, too large returns 413.
- Rejected with 400 if: the start time has passed (Jakarta time), end time ≤ start time, outside 07:00–21:00, or participants exceed the room capacity.
- Rejected with 404 if the room does not exist or is inactive.
- Rejected with 409 if it overlaps an APPROVED booking or a room block. For a block, the message includes the block reason.
- The 409 response carries suggestions: `{ message, reason: "BOOKED" | "BLOCKED", alternatives: { rooms, times } }`. `rooms` are up to 3 other free rooms that fit, same building first; `times` are up to 3 other start times in the same room with the same duration, closest to the requested time first. The form shows them as buttons that fill in the form.
- If another PENDING request overlaps, the booking is still accepted and the response includes a `warning`.
- On success: status PENDING (201) and the admin receives an email.

### US-5. Approve or reject (admin)

As an admin, I process requests and the borrower receives the result by email.

- The admin can view request details and open the PDF letter.
- Approval re-checks for overlaps and room blocks inside a transaction with a per-room lock (409 if it now clashes).
- Approving a request whose start time has passed is rejected (400).
- Rejection requires a reason (400 if empty or only spaces), and the reason is included in the rejection email.
- Only PENDING requests can be processed (400 otherwise).
- The detail of a PENDING request shows a `nowConflicting` flag when it now clashes with an approved booking.

### US-6. History, status timeline and cancellation (borrower)

As a borrower, I see the status of all my requests, how each one progressed, and can cancel those that have not started.

- The request list shows status and rejection reason, with a status filter and pagination.
- The detail shows a timeline, like a parcel tracker: Submitted → Approved / Rejected / Cancelled → Finished. Each step has its time, who did it and, if any, the reason. `GET /bookings/:id` returns the `events` in order.
- "Finished" is not stored; it is computed (APPROVED and the end time has passed, Jakarta time).
- PENDING or APPROVED requests whose start time has not passed can be cancelled. A reason is required (400 if empty or only spaces, max 500 characters); it is stored in `cancel_reason` and in the history.
- Cancelling or opening someone else's request returns 403.
- If the admin cancels, the borrower receives an email; if the borrower cancels, the admin receives an email. Both include the reason.

### US-7. Admin dashboard (admin)

As an admin, I search and filter all requests quickly.

- Summary counts: PENDING, APPROVED, REJECTED, CANCELLED.
- Search by activity name or organization. Filter by status, room and date range.
- Pagination with `?page=&limit=`; the response includes `total`.
- The detail panel shows the borrower's category and ID number, and the status timeline.

### US-8. Block a room (admin)

As an admin, I can mark a room as unavailable for a date range, for example for renovation or exams.

- Fields: date range (max 31 days, must not end in the past), whole day or a time range within 07:00–21:00, and a required reason (max 200 characters).
- A block may start in the past (for example a renovation that is already going on), but only bookings that have not started yet are affected. A booking that already took place is never cancelled and its borrower gets no email.
- **Step 1:** if PENDING or APPROVED bookings overlap the block, nothing is saved. The response is 409 with the list of affected bookings (`affected`).
- **Step 2:** the admin confirms by sending the same data with `confirm: true` and `expectedIds` (the ids shown in step 1). In one transaction the block is saved, APPROVED bookings become CANCELLED and PENDING requests become REJECTED, with the reason "Ruangan diblokir: …" and a history event. Each borrower gets an email after the transaction commits.
- If the affected list changed between the two steps (for example a new request came in), the server answers 409 again with the new list. The admin never cancels a booking they did not see.
- Blocks are listed per room (public) and can be deleted by the admin. Deleting a block does not restore cancelled bookings; the dialog says so.

### US-9. Deactivate a room (admin)

As an admin, I can take a room out of use, and every borrower with an upcoming booking in that room is told.

- A reason is required.
- Same two steps as US-8. Affected bookings are those in the room that have not started yet; one that is already running is left alone.
- On confirmation the room becomes inactive, APPROVED bookings are cancelled and PENDING requests rejected with "Ruangan dinonaktifkan: …", with history events and emails.
- Activating the room again needs no confirmation.

### US-10. Smart room search (borrower)

As a borrower, I say what I need and see which rooms are free, instead of guessing.

- `/cari` asks for date, time, number of participants, facilities and building.
- Only active rooms that fit, have every requested facility (case-insensitive) and are free (no APPROVED booking or block) are returned.
- Results are sorted by fewest spare seats, so a 10-person meeting gets a meeting room before a 150-seat hall.
- Each result has `spareSeats` and `pendingCount` (other requests waiting for the same time, shown as a warning).
- The same schedule rules as a booking apply (400 for a past time, end ≤ start, or outside 07:00–21:00).
- "Ajukan" on a result opens the booking form with everything filled in.

### US-11. Rooms now and room page (everyone)

As anyone, I open the website and see right away which rooms are free now, and I can look at one room in detail.

- The home page (`/`) shows a card per active room: photo, name, building, capacity and its status right now:
  - **Free** until the next approved booking or block, or until 21:00.
  - **In use** with the activity and organization, until it ends. Back-to-back bookings count as one, so "until" is when the room is really free again.
  - **Blocked** with the block reason.
  - **Closed** outside 07:00–21:00.
- PENDING requests do not make a room "in use". Inactive rooms are not listed. The page can be filtered by building or to free rooms only, and refreshes every minute.
- The calendar moved to `/kalender`.
- The room page (`/ruangan/:id`) shows the photo, facilities, status now and a schedule for the next 7 days (approved bookings and blocks). It has a button that opens the booking form with the room filled in. Room names in the search results link to it.
- Only the activity and organization of a booking are shown; the borrower's name, email and phone are never sent.

### US-12. Booking rules per category (admin, borrower)

As an admin, I can limit a room to some user categories, for example Ruang Rapat Dekanat only for Dosen and Tendik.

- In room management the admin ticks who may book the room. Nothing ticked means every category (the default, so existing rooms are unchanged). Unknown categories return 400.
- Submitting a booking for a room the user's category may not book returns **403** "Ruangan ini khusus Dosen dan Tendik". The category is read from the database, not from the token.
- Approval checks the rule again, because the admin may have changed it after the request was submitted: **409** "Pemohon (Mahasiswa) tidak termasuk kategori yang diizinkan: Dosen".
- Admins are never limited.
- Suggestions on a clash (US-4) only offer rooms the applicant may book. The room search (US-10) accepts `userType`; the page sends it for a signed-in borrower.
- Room cards, the room page, the search results and the booking form show a "Khusus Dosen, Tendik" label. The booking form disables rooms the user may not pick, and the room page hides the booking button for them.

### US-13. Live updates (everyone)

As anyone with a page open, I see changes as they happen, without reloading.

- The server pushes an event over **Server-Sent Events** (`GET /events`) after every change is saved: a request submitted, approved, rejected or cancelled, a block created or removed, a room created, changed, deactivated, activated or deleted.
- The event holds only `{ action, roomId, date, dateTo, schedule }`. The stream is public, so it carries no names, emails or activity titles; each page fetches what it is allowed to see through the normal API.
- `schedule: true` means the public schedule may have changed (approved bookings, blocks, rooms). A new or rejected request does not change it.
- What updates by itself:
  - Home page: room statuses.
  - Calendar: only when the change touches the day on screen.
  - Room page: only for that room.
  - Admin dashboard: list and counts, with a notice "Ada pengajuan baru masuk." for a new request.
  - Borrower history: statuses.
- Several events that arrive together cause one reload. The browser reconnects by itself if the connection drops, and a ping every 25 seconds keeps it open.
- The home page still refreshes every minute as well, because "free until 13.00" turns into "in use" by the clock alone, without any event.

### Technical requirements

| Requirement | Implementation |
| --- | --- |
| CRUD RESTful API | Rooms: `POST/GET/PATCH/DELETE /rooms`. Bookings: create, read, status updates (approve/reject/cancel). Room blocks: create, list, delete |
| Email | Nodemailer + Mailtrap, HTML templates rendered with EJS plus a plain-text version: new request, approved, rejected, cancelled, room unavailable (blocked or deactivated) |
| File upload | Room photos (JPG/PNG) and request letters (PDF), stored locally, up to 2 MB, checked by magic bytes |
| Authentication & authorization | JWT access + refresh token, `JwtAuthGuard` (401), `RolesGuard` (403), ownership check in the service (403), per-room category rule (403) |
| Search & filtering | `/rooms` (name, building, capacity, facility), `/rooms/available` (free rooms by time, participants, facilities, building), admin `/bookings` (activity/organization, status, room, dates), `/bookings/me` (status), lists paginated |
| Real-time | Server-Sent Events with NestJS `@Sse`: `GET /events` |
| E2E tests | 12 files in `test/`, Jest + Supertest + `@nestjs/testing`, coverage above 70% |

## 3. Architecture and database schema

### Architecture

BookARoom is one NestJS application that also renders the EJS pages. The browser loads its data from the JSON API, so every access check happens in the API. Every request passes the guards and validation first; all features ask one `AvailabilityService` whether a room is free; emails and live events are sent only after the database transaction has committed.

```mermaid
flowchart TB
    subgraph Browser["Browser: EJS pages + public/js"]
        UI["Pages and api.js<br/>access token in memory"]
        ES["EventSource on /events"]
    end
    subgraph Nest["NestJS application"]
        G["Guards and validation<br/>JwtAuthGuard 401, RolesGuard 403, ValidationPipe 400"]
        subgraph Modules["Feature modules"]
            AUTH["auth"]
            ROOMS["rooms"]
            BOOK["bookings"]
            BLOCKS["blocks"]
        end
        AV["AvailabilityService<br/>is the room free?"]
        CLOCK["ClockService<br/>Asia/Jakarta time"]
        EV["EventsService<br/>RxJS Subject"]
        MAIL["MailService<br/>EJS email templates"]
    end
    DB[("PostgreSQL<br/>5 tables")]
    MT["Mailtrap (SMTP)"]

    UI -- "HTTP + JSON, refresh token cookie" --> G
    G --> Modules
    Modules --> AV
    AV --> CLOCK
    Modules -- "Prisma: transactions + SELECT FOR UPDATE" --> DB
    AV --> DB
    Modules -- "after commit" --> EV
    Modules -- "after commit" --> MAIL
    EV -- "SSE change events" --> ES
    MAIL --> MT
```

### Database schema

PostgreSQL with Prisma. There are five tables. A user has many bookings, a room has many bookings, and the admin who processed a request is stored in `bookings.reviewed_by`. v2 added `booking_events` (status history) and `room_blocks`.

```mermaid
erDiagram
    users ||--o{ bookings : "submits (user_id)"
    users ||--o{ bookings : "reviews (reviewed_by)"
    rooms ||--o{ bookings : "is booked in (room_id)"
    bookings ||--o{ booking_events : "has history (booking_id)"
    users ||--o{ booking_events : "acts (actor_id)"
    rooms ||--o{ room_blocks : "is blocked (room_id)"
    users ||--o{ room_blocks : "creates (created_by)"

    users {
        uuid id PK
        string name
        string email UK
        string password_hash
        enum user_type "MAHASISWA | DOSEN | TENDIK"
        string id_number UK "NRP or NIP/NPP"
        string phone "nullable"
        enum role "PEMINJAM | ADMIN"
        string refresh_token_hash "nullable, SHA-256"
        timestamp created_at
    }

    rooms {
        uuid id PK
        string name
        string building
        int capacity
        string_array facilities
        enum_array allowed_user_types "empty = everyone"
        string photo_path "nullable"
        boolean is_active
        timestamp created_at
    }

    bookings {
        uuid id PK
        uuid user_id FK
        uuid room_id FK
        string activity
        string organization
        int participants
        date date
        varchar5 start_time "HH:mm"
        varchar5 end_time "HH:mm"
        string letter_path
        enum status "PENDING | APPROVED | REJECTED | CANCELLED"
        string reject_reason "nullable"
        string cancel_reason "nullable"
        uuid reviewed_by FK "nullable"
        timestamp reviewed_at "nullable"
        timestamp created_at
    }

    booking_events {
        uuid id PK
        uuid booking_id FK "cascade"
        enum type "SUBMITTED | APPROVED | REJECTED | CANCELLED"
        uuid actor_id FK "nullable"
        string note "nullable, the reason"
        timestamp created_at
    }

    room_blocks {
        uuid id PK
        uuid room_id FK
        date date_from
        date date_to
        varchar5 start_time "HH:mm"
        varchar5 end_time "HH:mm"
        string reason
        uuid created_by FK
        timestamp created_at
    }
```

Schema notes:

- The `(room_id, date, status)` index serves the overlap check and the calendar.
- `date` is stored as `DATE` and times as `HH:mm` strings. This format compares correctly as plain strings (`"09:30" < "10:00"`), so the overlap query is simply `start_time < end AND end_time > start`.
- There is one `refresh_token_hash` per user, so signing in on a new device ends the old session. This is intentional, to keep it simple.
- Relations use the default `onDelete` (restrict). A room with bookings must not disappear; the service returns 409 before the database refuses.
- A block covers every day from `date_from` to `date_to`, with the same hours each day. A whole-day block is stored as 07:00–21:00, so the same overlap query works for bookings and blocks.
- `booking_events` is written in the same transaction as the status change, so the status and its history never disagree. Deleting a booking deletes its events (`onDelete: Cascade`).
- v1 had `users.organization`; v2 replaced it with `user_type` and `id_number`. The migration was applied to a freshly reset and seeded database, so there were no old bookings that needed a back-filled history.
- `PEMINJAM` is the Indonesian word for borrower.
- Full definition: [`prisma/schema.prisma`](../prisma/schema.prisma).

### Booking status flow

| From | To | By | Email |
| --- | --- | --- | --- |
| (new) | PENDING | Borrower | To admin: new request |
| PENDING | APPROVED | Admin | To borrower: approved |
| PENDING | REJECTED | Admin | To borrower: rejected + reason |
| PENDING / APPROVED | CANCELLED | Borrower | To admin: cancelled |
| PENDING / APPROVED | CANCELLED | Admin | To borrower: cancelled by admin |
| APPROVED | CANCELLED | Admin (room block or deactivation) | To borrower: room unavailable + reason |
| PENDING | REJECTED | Admin (room block or deactivation) | To borrower: room unavailable + reason |

REJECTED and CANCELLED are final. Cancellation is only allowed before the start time. Every change is also stored as a row in `booking_events`.

## 4. API endpoints

Every list accepts `?page=` (default 1) and `?limit=` (default 10, max 50) and returns `{ data, total, page, limit }`.

| Method | Path | Access | Main status codes |
| --- | --- | --- | --- |
| POST | `/auth/register` | Public | 201, 400, 409 |
| POST | `/auth/login` | Public | 200, 401 |
| POST | `/auth/refresh` | Refresh cookie | 200, 401 |
| POST | `/auth/logout` | Signed in | 200, 401 |
| GET | `/auth/me` | Signed in | 200, 401 |
| GET | `/rooms?search=&building=&minCapacity=&facility=&includeInactive=&page=&limit=` | Public | 200, 400 |
| GET | `/rooms/available?date=&startTime=&endTime=&participants=&facilities=&building=&userType=` | Public | 200, 400 |
| GET | `/rooms/status-now?building=` | Public | 200 |
| GET | `/rooms/:id` | Public | 200, 400, 404 |
| GET | `/rooms/:id/schedule?days=` (1–14, default 7) | Public | 200, 400, 404 |
| POST | `/rooms` (multipart, field `photo`, `allowedUserTypes` e.g. `DOSEN,TENDIK`) | Admin | 201, 400, 401, 403, 413 |
| PATCH | `/rooms/:id` (multipart, `photo` optional, `allowedUserTypes` `""` = everyone) | Admin | 200, 400, 403, 404, 413 |
| DELETE | `/rooms/:id` | Admin | 200, 403, 404, 409 |
| POST | `/rooms/:id/deactivate` (body `reason`, `confirm`, `expectedIds`) | Admin | 200, 400, 401, 403, 404, 409 (+ `affected`) |
| POST | `/rooms/:id/activate` | Admin | 200, 403, 404 |
| POST | `/rooms/:id/blocks` (body `dateFrom`, `dateTo`, `allDay` or `startTime`/`endTime`, `reason`, `confirm`, `expectedIds`) | Admin | 201, 400, 401, 403, 404, 409 (+ `affected`) |
| GET | `/rooms/:id/blocks?from=&to=` | Public | 200, 404 |
| DELETE | `/room-blocks/:id` | Admin | 200, 403, 404 |
| GET | `/uploads/rooms/:file` | Public | 200, 404 |
| GET | `/calendar?date=&building=` | Public (APPROVED bookings and blocks) | 200, 400 |
| POST | `/bookings` (multipart, field `letter`) | Signed in | 201, 400, 401, 403 (category rule), 404, 409 (+ `alternatives`), 413 |
| GET | `/bookings/me?status=&page=&limit=` | Signed in | 200, 400 |
| GET | `/bookings?search=&status=&roomId=&from=&to=&page=&limit=` | Admin | 200, 403 |
| GET | `/bookings/:id` (includes `events`) | Owner / admin | 200, 403, 404 |
| GET | `/bookings/:id/letter` | Owner / admin | 200, 403, 404 |
| PATCH | `/bookings/:id/approve` | Admin | 200, 400, 403, 404, 409 (clash or category rule) |
| PATCH | `/bookings/:id/reject` (body `reason`) | Admin | 200, 400, 403, 404 |
| PATCH | `/bookings/:id/cancel` (body `reason`) | Owner / admin | 200, 400, 403, 404 |
| GET | `/admin/stats` | Admin | 200, 403 |
| GET | `/events` (Server-Sent Events, `text/event-stream`) | Public | 200 |

`/rooms/available` and `/rooms/status-now` are declared before `/rooms/:id` in the controller; otherwise NestJS would treat them as an id and `ParseUUIDPipe` would answer 400.

Web pages (EJS) are served at `/` (rooms now), `/kalender` (calendar), `/ruangan/:id` (room page), `/cari` (room search), `/login`, `/register`, `/pengajuan/baru` (new booking), `/riwayat` (history), `/admin` and `/admin/ruangan` (rooms). Pages are only shells; data is loaded in the browser through the API above, so access control stays in the API guards.

## 5. Security

| Threat / requirement | Handling |
| --- | --- |
| Leaked passwords | bcrypt hash (cost 10), never sent in a response |
| Token theft through XSS | Access token only in JavaScript memory; refresh token in an `httpOnly`, `sameSite=lax`, `path=/auth` cookie |
| Reused old tokens | Refresh tokens are rotated and stored as SHA-256 hashes; logout removes them |
| Injecting an admin role at registration | `ValidationPipe` with `whitelist` + `forbidNonWhitelisted` rejects fields not in the DTO (400) |
| SQL injection | All queries go through Prisma; raw queries (room lock, facility filter) use tagged templates that send values as parameters |
| XSS | User text is escaped in EJS pages and email templates (`<%= %>`) and in frontend JavaScript (`UI.esc`). A test renders an email with `<script>` in the activity name and checks that it is escaped |
| Releasing bookings the admin did not see | Room blocks and deactivation only proceed when `expectedIds` matches the bookings affected right now |
| Malicious uploads | 2 MB limit (413), MIME type check (400), magic-byte content check (400), file renamed to a UUID (safe from path traversal) |
| Letters contain personal data | PDF letters are not served as static files; they are only available through `/bookings/:id/letter`, behind the guards |
| CORS | Enabled only for the origin in `FRONTEND_URL`, with `credentials: true` |

## 6. Design decisions

| Decision | Reason |
| --- | --- |
| NestJS backend, EJS frontend rendered by NestJS | One app on one server; E2E tests use `@nestjs/testing` |
| Approval wrapped in a transaction with `SELECT ... FOR UPDATE` on the room row | Without a lock, two simultaneous approvals for overlapping times could both pass the check, because each reads the data before the other saves. A test runs two approvals with `Promise.all` and expects one 200 and one 409 |
| Reject and cancel use `updateMany ... where status = PENDING` | Atomic status change, so a request cannot be processed twice |
| File size limit in the multer options (`limits.fileSize`), not `ParseFilePipe` | Multer produces 413, matching the example tests in the assignment; `MaxFileSizeValidator` produces 400 |
| Files checked by magic bytes | The MIME type is sent by the client and can be faked |
| All time rules use Asia/Jakarta | Servers often run in UTC, so a "has it started" check could be off by 7 hours. Jakarta has no daylight saving time, so UTC + 7 hours is enough (`src/common/time.ts`) |
| Refresh tokens hashed with SHA-256, not bcrypt | bcrypt only reads the first 72 bytes, and the first 72 bytes of a JWT are always the same for a given user, so an old token would still pass |
| Emails sent through `safeSend`, outside the transaction | A failed email is logged without undoing the main action |
| Room photos served by our own endpoint | The file name is validated (UUID + `.png`/`.jpg`) before it is read from disk |
| Emails and text input normalized in the DTOs | Emails are stored in lower case so `Budi@x.com` and `budi@x.com` are the same account; text containing only spaces is rejected |
| Prisma 6 | Prisma 7 and later require `prisma.config.ts` and a driver adapter |
| One `AvailabilityService` answers "is room X free on date Y from A to B?" | Bookings, approval, room blocks, search and suggestions all need the same answer, which must count both APPROVED bookings and blocks. Keeping the rule in one place means it cannot drift between features |
| `busySlots` loads all busy slots for many rooms in 2 queries | Searching 8 rooms costs 2 queries instead of 16 (no N+1 problem) |
| `ClockService` provides "now" | Time is injected through NestJS dependency injection, so a test can replace it with a fixed time. `test/room-status.e2e-spec.ts` uses a `FakeClock` so "free until 13:00" or "closed" does not depend on when the tests run |
| Room status computed, not stored | The status is derived from approved bookings and blocks at request time, so it can never be out of date. All rooms cost 3 queries in total |
| Server-Sent Events instead of WebSockets | Updates only go from the server to the browser, which is exactly what SSE does. It is plain HTTP, NestJS supports it with `@Sse`, the browser's `EventSource` reconnects by itself, and no extra library is needed |
| One RxJS `Subject` in `EventsService`, events emitted after the transaction commits | Every open connection subscribes to the same stream. Emitting after commit (like the emails) means a page never reloads for a change that was rolled back |
| Events carry ids and dates only | `/events` is public. A page that receives an event reloads its data through the normal API, where the guards decide what it may see |
| Category rule stored on the room as a list, empty = everyone | Adding the column changes nothing for existing rooms. The check reads the user's category from the database, so a token issued before a change cannot be used to get around it. Approval checks again because the rule may change while a request is waiting |
| Room photos copied by the seed | The photos go through the same folder and UUID file names as an admin upload, so they are served by the same endpoint and can be replaced from the room management page |
| Status history written in the same transaction as the status change | The status and its history can never disagree |
| Two-step confirmation with `expectedIds` for blocks and deactivation | Safe from a wrong click, but the admin does not have to cancel bookings one by one. The second step is checked against the current data, so a request that arrived in between is never released silently |
| `release-bookings.ts` shared by blocks and deactivation | Same rules, written once |
| Category validation in one custom `ValidateBy` decorator | With class-validator, when one `@ValidateIf` on a property is false, all validators on that property are skipped, so two `@ValidateIf` + `@Matches` pairs (one per category) would not work |
| `isActive` removed from `PATCH /rooms/:id` | Deactivating must go through the confirmation; otherwise there would be a way around it |
| Emails as EJS templates with tables and inline CSS | The same template engine as the pages, with automatic escaping. Gmail and Outlook ignore `<style>`, flexbox and grid, so the layout is a table with inline styles, max 560 px wide, plus a plain-text version |

## 7. Features not implemented

| Feature | Reason |
| --- | --- |
| Signing in on several devices at once | One refresh token per user keeps it simple; signing in on a new device ends the old session |
| Real building and facility data | Room capacities and photos are real; buildings and facilities are still estimates. The admin can change them on the room management page |
| Verifying NRP / NIP against official campus data | Only the format is checked. Real verification needs the campus SSO, which is not available to this project |

## 8. Room data and photo credits

Capacities are the rooms' real maximums. Where a room has a smaller comfortable size, that is noted below; the system uses the maximum as the limit for participants.

| Room | Capacity (max) | Comfortable | Photo |
| --- | --- | --- | --- |
| Ruang Sidang 1.2.1 | 24 | 24 | Real photo |
| Ruang Sidang 2.1.1 | 25 | 20 | Real photo |
| Ruang Seminar S2 1 (Lab advance, 2nd floor) | 20 | 20 | Real photo |
| Ruang Seminar S2 2 | 10 | 10 | Real photo |
| Ruang Seminar S2 3 | 10 | 10 | Real photo |
| Aula Einstein | 100 | 80 | Real photo |
| Aula Tesla | 200 | 150 | Real photo |
| Ruang Rapat Dekanat | 20 (estimate) | – | Placeholder |

The placeholder for Ruang Rapat Dekanat is [a boardroom photo](https://unsplash.com/photos/photo-of-dining-table-and-chairs-inside-room-eHD8Y1Znfpk) by Nastuh Abootalebi on [Unsplash](https://unsplash.com), free to use under the [Unsplash License](https://unsplash.com/license); credit is not required but is given here.

## 9. Tests

| File | Coverage |
| --- | --- |
| `test/auth.e2e-spec.ts` | Register (categories, ID number format, duplicate ID number), login, refresh (rotation), logout, me |
| `test/rooms.e2e-spec.ts` | Room CRUD, RBAC, photo upload (PNG, non-image, fake PNG, > 2 MB), search, filters, pagination, deactivate with two-step confirmation, activate |
| `test/bookings.e2e-spec.ts` | Submitting, letter upload, schedule validation, overlaps and exact boundaries, suggestions on a clash, history, detail, letter, calendar |
| `test/booking-flow.e2e-spec.ts` | Approval (including two simultaneous approvals), rejection, cancellation with a reason, status history, admin list, statistics, and the full flow register → login → submit + PDF → approve → shown on the calendar |
| `test/blocks.e2e-spec.ts` | Room blocks: two-step confirmation, stale `expectedIds`, effect on submitting and approving, calendar, RBAC, validation, list and delete |
| `test/availability.e2e-spec.ts` | Free-room search: capacity, facilities, building, approved bookings, blocks, sort order, `pendingCount`, validation |
| `test/events.e2e-spec.ts` | Live updates: one event per change (submit, approve, reject, cancel, block, unblock, room changes) with the right `schedule` flag, no event for a failed request, no personal data, and a real HTTP connection to `GET /events` that receives the event as `text/event-stream` |
| `test/room-access.e2e-spec.ts` | Category rules: 403 for a category that is not allowed, allowed category, admin and open rooms, approval after the rule changed (409), suggestions and search filtered by category, admin sets and clears the rule, 400 for an unknown category |
| `test/room-status.e2e-spec.ts` | Room status now (free until, in use with back-to-back bookings, blocked, pending ignored, closed, inactive hidden, building filter) and the 7-day room schedule (no personal data, `days`, 400, 404), with a fixed clock |
| `test/mail.e2e-spec.ts` | Rendered emails (recipient, subject, Indonesian date, link, reason, plain text), HTML escaping, sending without SMTP |
| `test/pages.e2e-spec.ts` | All EJS pages (including `/kalender` and `/ruangan/:id`) and static files |
| `test/input-normalization.e2e-spec.ts` | Case-insensitive email, whitespace-only rejection reason, facility filter |

Each test file follows the lifecycle from the assignment: `beforeAll` creates the test app with the same setup as `main.ts`, `beforeEach` empties the database and creates users and tokens, and `afterAll` cleans the database and closes the app. `MailService` is replaced by a mock so tests can check which emails were sent without sending any; `test/mail.e2e-spec.ts` is the exception and checks the real templates.