# BookARoom

A campus room booking website, built as the Framework Programming (PBKK) final project (Custom Project).

BookARoom replaces room booking over chat and paper forms. Anyone can see which rooms are free right now, check a calendar, or search for a free room that fits. Borrowers sign in, fill in a form and attach a PDF request letter. The admin is notified by email, approves or rejects the request, and the borrower receives the result by email. Every request keeps a status history, like a parcel tracker.

- Full documentation (idea, 13 user stories, architecture, database schema, endpoints, design decisions, room data): [docs/DOCUMENTATION.md](docs/DOCUMENTATION.md)
- Demo video: https://youtu.be/Lbu6DiHmg_A (also in [`youtube.link`](youtube.link))

## Features

| Role | What they can do |
| --- | --- |
| Guest | See every room's status right now, open a room page with its 7-day schedule, view the calendar (approved bookings and room blocks), search for free rooms, register as Mahasiswa / Dosen / Tendik, sign in |
| Borrower | Search for a free room, submit a booking with a PDF letter (with suggestions when the slot is taken), view their history and status timeline, cancel with a reason |
| Admin | Dashboard with statistics, search and filter requests, open letters, approve, reject or cancel with a reason, manage rooms and photos, block a room for a date range, deactivate a room |

What is new in v2:

- **User categories.** Registration asks for a category (Mahasiswa, Dosen or Tendik) and an ID number (NRP or NIP/NPP) instead of an organization. The organization is filled in per booking.
- **Status history.** Every status change is stored as an event and shown as a timeline (submitted → approved → finished).
- **Cancel with a reason.** The reason is required, stored, and included in the email.
- **Room blocks.** The admin can block a room for a date range (for example "Renovasi"). Affected bookings are listed first and only released after a second confirmation.
- **Deactivating a room** uses the same two-step confirmation and emails every affected borrower.
- **Smart room search** (`/cari`): free rooms that fit the number of participants and facilities, best fit first.
- **Suggestions on a clash.** When a slot is taken, the 409 response suggests other rooms at the same time and other times in the same room.
- **HTML emails** with a status badge, a detail table, a reason box and a button that opens the request.
- **"Rooms now" home page.** Room cards with a photo and a live status: free until 13.00, in use until 11.30, blocked, or closed. Refreshes every minute.
- **Room page** (`/ruangan/:id`) with photo, facilities, status now and the schedule for the next 7 days.
- **Booking rules per category.** A room can be limited to some categories, e.g. Ruang Rapat Dekanat only for Dosen and Tendik. Others get 403, and search and suggestions hide rooms they may not book.
- **Live updates (Server-Sent Events).** The home page, calendar, room page, admin dashboard and history update by themselves when something changes, without reloading the page.
- **Real room data**: real maximum capacities and photos of the real rooms, added by the seed (Ruang Rapat Dekanat still uses a credited placeholder photo).

Key rules:

- A schedule that overlaps an **APPROVED** booking or a **room block** is rejected (409), with suggestions. Overlapping a **PENDING** request is still accepted, with a warning.
- Approval, room blocks and room deactivation all take the same per-room lock inside a transaction, so they cannot race each other.
- All time rules use the Asia/Jakarta time zone, whatever the server's time zone is.
- Uploads are checked in three layers: size (413), MIME type (400) and file content / magic bytes (400).
- Emails are case-insensitive, and text fields containing only spaces are rejected.

## Tech stack

| Part | Choice |
| --- | --- |
| Backend | NestJS 12 (Express) |
| Database | PostgreSQL + Prisma 6 |
| Frontend | EJS rendered by NestJS, Pico CSS, plain JavaScript |
| Auth | JWT: 15-minute access token (kept in browser memory), 7-day refresh token (httpOnly cookie, rotated) |
| Upload | Multer, stored locally in `uploads/` |
| Email | Nodemailer + Mailtrap Sandbox, HTML templates in EJS |
| Tests | Jest + Supertest + `@nestjs/testing` (E2E) |
| Package manager | pnpm |

## Requirements

- Node.js 24 (tested with 24.22)
- pnpm 10
- PostgreSQL 16 or newer (tested with 18)
- A [Mailtrap](https://mailtrap.io) account (optional; without SMTP, emails are only logged)

## Installation

```bash
git clone https://github.com/embunabila/fp_pbkk.git
cd fp_pbkk
pnpm install
```

Create two databases, one for the app and one for tests only:

```bash
psql -U postgres -c "CREATE DATABASE bookaroom;" -c "CREATE DATABASE bookaroom_test;"
```

Copy the example environment files, then fill in the values:

```bash
cp .env.example .env
cp .env.test.example .env.test
```

On Windows PowerShell, use `copy .env.example .env` and `copy .env.test.example .env.test`.

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection. In `.env.test` it must point to a database whose name ends with `_test` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Two different random strings, e.g. from `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Admin account created by the seed |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | SMTP credentials from Mailtrap: Sandboxes → your sandbox → Integration → SMTP |
| `APP_URL` | Base URL for the buttons in emails. Defaults to `http://localhost:3000` |
| `UPLOAD_DIR` | Upload folder. Defaults to `uploads` |
| `TZ` | `Asia/Jakarta` |

## Database: migrate and seed

```bash
pnpm prisma migrate deploy
pnpm prisma generate
pnpm prisma db seed
```

The seed creates:

- 1 admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` (category Tendik, NIP `198001012010011001`)
- 1 sample borrower: `peminjam@bookaroom.test` / `peminjam123` (category Mahasiswa, NRP `5025221001`)
- 8 rooms (Ruang Sidang 1.2.1, Ruang Sidang 2.1.1, Ruang Seminar S2 1–3, Aula Einstein, Aula Tesla, Ruang Rapat Dekanat) with their real maximum capacity, each with a photo from `prisma/seed-photos/` copied into the upload folder. The photos are of the real rooms, except Ruang Rapat Dekanat (a placeholder). Ruang Rapat Dekanat is limited to Dosen and Tendik

The seed is safe to run more than once; existing data is not duplicated. A photo is only added to a room that has none, so a photo uploaded by the admin is kept.

## Running the app

```bash
pnpm start:dev
```

Open http://localhost:3000.

| Page | Access |
| --- | --- |
| `/` | Rooms now: every room with its status right now (public) |
| `/kalender` | Room calendar per day (public) |
| `/ruangan/:id` | Room page: photo, facilities, status, 7-day schedule (public) |
| `/cari` | Search for a free room (public) |
| `/login`, `/register` | Sign in and register |
| `/pengajuan/baru` | Booking form (signed in) |
| `/riwayat` | Own booking history with status timeline (signed in). `?id=` opens one request |
| `/admin` | Admin dashboard. `?id=` opens one request |
| `/admin/ruangan` | Room management, blocks and deactivation (admin) |

The UI loads Pico CSS from a CDN, so the browser needs an internet connection. The interface text is in Indonesian.

## Running the tests

All tests are E2E tests in `test/`, using the database from `.env.test`.

```bash
pnpm test:cov
```

This prepares the tables in the test database (`prisma migrate deploy`), runs every test file one at a time, then prints backend coverage. The HTML report is in `coverage/lcov-report/index.html`.

| Command | What it runs |
| --- | --- |
| `pnpm test:cov` | All tests + coverage report (main command) |
| `pnpm test` or `pnpm test:e2e` | The same tests, without the coverage report |

The project has no separate unit tests (`*.spec.ts`); all testing is done through E2E tests (`*.e2e-spec.ts`) that call real HTTP endpoints.

Latest result: all tests pass with statement coverage above 95% (requirement: 70%).

Technical notes:

- Jest runs with `node --experimental-vm-modules` because `@nestjs/testing` 12 is an ES module. The flag is already in the scripts.
- `MailService` is mocked in the HTTP tests, so no email is sent. `test/mail.e2e-spec.ts` uses the real `MailService` without SMTP to check the rendered emails.
- The tests wipe the whole database on every run, and refuse to run if `DATABASE_URL` is not a `_test` database.

## Folder structure

```text
src/
  auth/        register, login, refresh, logout, JWT and role guards
  rooms/         room CRUD, photos, free-room search, deactivate / activate
  bookings/      requests, approve/reject/cancel, status history, calendar, admin stats,
                 release-bookings.ts (shared by room blocks and deactivation)
  availability/  AvailabilityService: "is this room free?", free gaps, suggestions
  blocks/        room blocks with two-step confirmation
  events/        EventsService + GET /events (Server-Sent Events for live updates)
  mail/          MailService (Nodemailer + EJS email templates)
  pages/         EJS page controller
  prisma/        PrismaService
  common/        ClockService, time, upload, pagination and transform helpers
views/           EJS templates (partials, pages, emails)
public/        frontend CSS and JavaScript
prisma/        schema.prisma, migrations, seed.ts, seed-photos/ (room photos)
test/          E2E tests and helpers
docs/          Custom Project documentation
```