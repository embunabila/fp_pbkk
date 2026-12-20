# BookARoom documentation

Custom Project documentation for the Framework Programming final project: project idea, features (user stories), database schema, API endpoints and design decisions. Installation and test instructions are in the [README](../README.md).

## 1. Project idea

BookARoom is a campus room booking website. Rooms used to be booked over chat and paper forms, which caused three problems:

1. It is hard to know which rooms are free.
2. Bookings can clash.
3. Borrowers do not know whether their request has been processed.

The solution:

- A **public calendar** showing which rooms are taken each day.
- A **booking form** with a PDF letter attached, which rejects clashing schedules right away.
- An **admin approval flow** with an automatic email at every status change.
- A **booking history** for borrowers, with status and rejection reasons.

### User roles

| Role | How to get it | Access |
| --- | --- | --- |
| Guest | Not signed in | View the calendar and the room list |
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

## 2. Features (user stories)

There are 7 user stories. Every criterion below is covered by an E2E test in `test/`.

### US-1. Registration and login (everyone)

As a user, I can register and sign in so that I can submit bookings.

- Email must be valid and unique (409 if taken, case-insensitive). Password must be at least 8 characters. Name and organization are required (400).
- Passwords are hashed with bcrypt and never returned in a response.
- Login returns an access token (15 minutes) in the body and sets a refresh token (7 days) in an httpOnly cookie.
- `POST /auth/refresh` reads the cookie and issues a new access token. The refresh token is rotated on every use, so the old one stops working immediately.
- `POST /auth/logout` removes the refresh token from the database and the cookie.

### US-2. Manage rooms (admin)

As an admin, I can create, update and delete rooms and their photos.

- Room data: name, building, capacity, facilities, photo, active status.
- The photo is optional; if uploaded it must be JPG/PNG up to 2 MB. Other types return 400, larger files 413.
- A room with bookings (upcoming or past) cannot be deleted (409). The alternative is to deactivate it.
- Inactive rooms are hidden from the calendar and cannot be booked.

### US-3. View the calendar (everyone)

As anyone, I can see which rooms are taken on a given day.

- A 07:00–21:00 timeline per room, with a date picker.
- Only APPROVED bookings are shown: time, activity name, organization. The borrower's email and phone number are never sent.
- Can be filtered by building and searched by room name or facility.
- Clicking an empty spot opens the booking form with the room, date and hour filled in.

### US-4. Submit a booking (borrower)

As a borrower, I fill in a form and attach a PDF letter.

- Form fields: activity, organization, number of participants, room, date, start time, end time, letter.
- The letter must be a PDF (checked by file content) up to 2 MB. Not a PDF returns 400, too large returns 413.
- Rejected with 400 if: the start time has passed (Jakarta time), end time ≤ start time, outside 07:00–21:00, or participants exceed the room capacity.
- Rejected with 404 if the room does not exist or is inactive.
- Rejected with 409 if it overlaps an APPROVED booking.
- If another PENDING request overlaps, the booking is still accepted and the response includes a `warning`.
- On success: status PENDING (201) and the admin receives an email.

### US-5. Approve or reject (admin)

As an admin, I process requests and the borrower receives the result by email.

- The admin can view request details and open the PDF letter.
- Approval re-checks for overlaps inside a transaction with a per-room lock (409 if it now clashes).
- Approving a request whose start time has passed is rejected (400).
- Rejection requires a reason (400 if empty or only spaces), and the reason is included in the rejection email.
- Only PENDING requests can be processed (400 otherwise).
- The detail of a PENDING request shows a `nowConflicting` flag when it now clashes with an approved booking.

### US-6. History and cancellation (borrower)

As a borrower, I see the status of all my requests and can cancel those that have not started.

- The request list shows status and rejection reason, with a status filter and pagination.
- PENDING or APPROVED requests whose start time has not passed can be cancelled.
- Cancelling or opening someone else's request returns 403.
- If the admin cancels, the borrower receives an email; if the borrower cancels, the admin receives an email.

### US-7. Admin dashboard (admin)

As an admin, I search and filter all requests quickly.

- Summary counts: PENDING, APPROVED, REJECTED, CANCELLED.
- Search by activity name or organization. Filter by status, room and date range.
- Pagination with `?page=&limit=`; the response includes `total`.

### Technical requirements

| Requirement | Implementation |
| --- | --- |
| CRUD RESTful API | Rooms: `POST/GET/PATCH/DELETE /rooms`. Bookings: create, read, status updates (approve/reject/cancel) |
| Email | Nodemailer + Mailtrap: new request, approved, rejected, cancelled |
| File upload | Room photos (JPG/PNG) and request letters (PDF), stored locally, up to 2 MB, checked by magic bytes |
| Authentication & authorization | JWT access + refresh token, `JwtAuthGuard` (401), `RolesGuard` (403), ownership check in the service (403) |
| Search & filtering | `/rooms` (name, building, capacity, facility), admin `/bookings` (activity/organization, status, room, dates), `/bookings/me` (status), all paginated |
| E2E tests | 6 files in `test/`, Jest + Supertest + `@nestjs/testing`, coverage above 70% |

## 3. Database schema

PostgreSQL with Prisma. There are three tables. A user has many bookings, a room has many bookings, and the admin who processed a request is stored in `bookings.reviewed_by`.

```mermaid
erDiagram
    users ||--o{ bookings : "submits (user_id)"
    users ||--o{ bookings : "reviews (reviewed_by)"
    rooms ||--o{ bookings : "is booked in (room_id)"

    users {
        uuid id PK
        string name
        string email UK
        string password_hash
        string organization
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
        uuid reviewed_by FK "nullable"
        timestamp reviewed_at "nullable"
        timestamp created_at
    }
```

Schema notes:

- The `(room_id, date, status)` index serves the overlap check and the calendar.
- `date` is stored as `DATE` and times as `HH:mm` strings. This format compares correctly as plain strings (`"09:30" < "10:00"`), so the overlap query is simply `start_time < end AND end_time > start`.
- There is one `refresh_token_hash` per user, so signing in on a new device ends the old session. This is intentional, to keep it simple.
- Relations use the default `onDelete` (restrict). A room with bookings must not disappear; the service returns 409 before the database refuses.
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

REJECTED and CANCELLED are final. Cancellation is only allowed before the start time.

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
| GET | `/rooms/:id` | Public | 200, 400, 404 |
| POST | `/rooms` (multipart, field `photo`) | Admin | 201, 400, 401, 403, 413 |
| PATCH | `/rooms/:id` (multipart, `photo` optional) | Admin | 200, 400, 403, 404, 413 |
| DELETE | `/rooms/:id` | Admin | 200, 403, 404, 409 |
| GET | `/uploads/rooms/:file` | Public | 200, 404 |
| GET | `/calendar?date=&building=` | Public (APPROVED only) | 200, 400 |
| POST | `/bookings` (multipart, field `letter`) | Signed in | 201, 400, 401, 404, 409, 413 |
| GET | `/bookings/me?status=&page=&limit=` | Signed in | 200, 400 |
| GET | `/bookings?search=&status=&roomId=&from=&to=&page=&limit=` | Admin | 200, 403 |
| GET | `/bookings/:id` | Owner / admin | 200, 403, 404 |
| GET | `/bookings/:id/letter` | Owner / admin | 200, 403, 404 |
| PATCH | `/bookings/:id/approve` | Admin | 200, 400, 403, 404, 409 |
| PATCH | `/bookings/:id/reject` (body `reason`) | Admin | 200, 400, 403, 404 |
| PATCH | `/bookings/:id/cancel` | Owner / admin | 200, 400, 403, 404 |
| GET | `/admin/stats` | Admin | 200, 403 |

Web pages (EJS) are served at `/`, `/login`, `/register`, `/pengajuan/baru` (new booking), `/riwayat` (history), `/admin` and `/admin/ruangan` (rooms). Pages are only shells; data is loaded in the browser through the API above, so access control stays in the API guards.

## 5. Security

| Threat / requirement | Handling |
| --- | --- |
| Leaked passwords | bcrypt hash (cost 10), never sent in a response |
| Token theft through XSS | Access token only in JavaScript memory; refresh token in an `httpOnly`, `sameSite=lax`, `path=/auth` cookie |
| Reused old tokens | Refresh tokens are rotated and stored as SHA-256 hashes; logout removes them |
| Injecting an admin role at registration | `ValidationPipe` with `whitelist` + `forbidNonWhitelisted` rejects fields not in the DTO (400) |
| SQL injection | All queries go through Prisma; raw queries (approval lock, facility filter) use tagged templates that send values as parameters |
| XSS | User text is escaped in EJS (`<%= %>`), in frontend JavaScript (`UI.esc`) and in emails |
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

## 7. Features not implemented

| Feature | Reason |
| --- | --- |
| Reminder email one day before (cron) | Limited time; emails at every status change already cover the main notifications |
| Signing in on several devices at once | One refresh token per user keeps it simple; signing in on a new device ends the old session |
| Real building, capacity and facility data | The seed uses estimates; the admin can change them on the room management page |

## 8. Tests

| File | Coverage |
| --- | --- |
| `test/auth.e2e-spec.ts` | Register, login, refresh (rotation), logout, me |
| `test/rooms.e2e-spec.ts` | Room CRUD, RBAC, photo upload (PNG, non-image, fake PNG, > 2 MB), search, filters, pagination |
| `test/bookings.e2e-spec.ts` | Submitting, letter upload, schedule validation, overlaps and exact boundaries, history, detail, letter, calendar |
| `test/booking-flow.e2e-spec.ts` | Approval (including two simultaneous approvals), rejection, cancellation, admin list, statistics, and the full flow register → login → submit + PDF → approve → shown on the calendar |
| `test/pages.e2e-spec.ts` | All EJS pages and static files |
| `test/input-normalization.e2e-spec.ts` | Case-insensitive email, whitespace-only rejection reason, facility filter |

Each test file follows the lifecycle from the assignment: `beforeAll` creates the test app with the same setup as `main.ts`, `beforeEach` empties the database and creates users and tokens, and `afterAll` cleans the database and closes the app. `MailService` is replaced by a mock so tests can check which emails were sent without sending any.