# BookARoom

A campus room booking website, built as the Framework Programming (PBKK) final project (Custom Project).

BookARoom replaces room booking over chat and paper forms. Anyone can see which rooms are taken on a calendar. Borrowers sign in, fill in a form and attach a PDF request letter. The admin is notified by email, approves or rejects the request, and the borrower receives the result by email.

- Full documentation (idea, 7 user stories, database schema, endpoints, design decisions): [docs/DOCUMENTATION.md](docs/DOCUMENTATION.md)
- Demo video: see [`youtube.link`](youtube.link)

## Features

| Role | What they can do |
| --- | --- |
| Guest | View the room calendar (approved bookings only), register, sign in |
| Borrower | Submit a booking with a PDF letter, view their history and status, cancel requests that have not started |
| Admin | Dashboard with statistics, search and filter requests, open letters, approve, reject with a reason, cancel, manage rooms and their photos |

Key rules:

- A schedule that overlaps an **APPROVED** booking is rejected (409). Overlapping a **PENDING** request is still accepted, with a warning.
- Approval runs inside a transaction with a per-room lock, so two simultaneous approvals for overlapping times cannot both succeed.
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
| Email | Nodemailer + Mailtrap Sandbox |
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
| `UPLOAD_DIR` | Upload folder. Defaults to `uploads` |
| `TZ` | `Asia/Jakarta` |

## Database: migrate and seed

```bash
pnpm prisma migrate deploy
pnpm prisma generate
pnpm prisma db seed
```

The seed creates:

- 1 admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD`
- 1 sample borrower: `peminjam@bookaroom.test` / `peminjam123`
- 8 rooms (Ruang Sidang 1.2.1, Ruang Sidang 2.1.1, Ruang Seminar S2 1–3, Aula Estein, Aula Tesla, Ruang Rapat Dekanat)

The seed is safe to run more than once; existing data is not duplicated.

## Running the app

```bash
pnpm start:dev
```

Open http://localhost:3000.

| Page | Access |
| --- | --- |
| `/` | Room calendar (public) |
| `/login`, `/register` | Sign in and register |
| `/pengajuan/baru` | Booking form (signed in) |
| `/riwayat` | Own booking history (signed in) |
| `/admin` | Admin dashboard |
| `/admin/ruangan` | Room management (admin) |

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
- `MailService` is mocked in tests, so no email is sent.
- The tests wipe the whole database on every run, and refuse to run if `DATABASE_URL` is not a `_test` database.

## Folder structure

```text
src/
  auth/        register, login, refresh, logout, JWT and role guards
  rooms/       room CRUD and photos
  bookings/    requests, overlap check, approve/reject/cancel, calendar, admin stats
  mail/        MailService (Nodemailer)
  pages/       EJS page controller
  prisma/      PrismaService
  common/      time, upload, pagination and transform helpers
views/         EJS templates (partials + pages)
public/        frontend CSS and JavaScript
prisma/        schema.prisma, migrations, seed.ts
test/          E2E tests and helpers
docs/          Custom Project documentation
```