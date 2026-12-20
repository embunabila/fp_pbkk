import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { renderFile } from 'ejs';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { join } from 'path';
import type { BookingWithRelations } from '../bookings/booking.types';
import { formatDateId, fromDbDate } from '../common/time';

// Why a room stopped being available for a booking.
export type UnavailableCause = 'BLOCKED' | 'DEACTIVATED';

export type MailKind =
  | 'NEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED_BY_ADMIN'
  | 'CANCELLED_BY_USER'
  | UnavailableCause;

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

// What views/emails/booking.ejs needs. All of it is escaped by EJS (<%= %>).
interface MailContent {
  subject: string;
  badge: { label: string; bg: string; fg: string };
  title: string;
  intro: string;
  rows: [string, string][];
  reason: { label: string; text: string } | null;
  note: string | null;
  cta: { url: string; label: string };
}

// Same colors as the status badges on the web.
const BADGE = {
  PENDING: { label: 'Menunggu', bg: '#fff1c2', fg: '#8a6400' },
  APPROVED: { label: 'Disetujui', bg: '#dcf5e4', fg: '#1f7a3d' },
  REJECTED: { label: 'Ditolak', bg: '#fde2e1', fg: '#b42318' },
  CANCELLED: { label: 'Dibatalkan', bg: '#ececec', fg: '#4b5563' },
};

const USER_TYPE = {
  MAHASISWA: { label: 'Mahasiswa', id: 'NRP' },
  DOSEN: { label: 'Dosen', id: 'NIP/NPP' },
  TENDIK: { label: 'Tendik', id: 'NIP/NPP' },
};

const VIEWS = join(process.cwd(), 'views', 'emails');

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter | null;
  private readonly adminEmail: string;
  private readonly appUrl: string;

  constructor(config: ConfigService) {
    const host = config.get<string>('SMTP_HOST');
    // Kalau SMTP belum diatur, email cukup dicatat di log (aplikasi tetap jalan).
    this.transporter = host
      ? nodemailer.createTransport({
          host,
          port: Number(config.get<string>('SMTP_PORT') ?? 2525),
          auth: { user: config.get<string>('SMTP_USER'), pass: config.get<string>('SMTP_PASS') },
        })
      : null;
    this.adminEmail = config.get<string>('ADMIN_EMAIL') ?? 'admin@bookaroom.test';
    this.appUrl = (config.get<string>('APP_URL') ?? 'http://localhost:3000').replace(/\/+$/, '');
  }

  // Semua pengiriman lewat sini: kalau email gagal, error dicatat dan proses utama tetap sukses.
  async safeSend(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      this.logger.error('Gagal mengirim email', e instanceof Error ? e.stack : String(e));
    }
  }

  async sendNewBooking(b: BookingWithRelations) {
    await this.deliver(await this.compose('NEW', b));
  }

  async sendApproved(b: BookingWithRelations) {
    await this.deliver(await this.compose('APPROVED', b));
  }

  async sendRejected(b: BookingWithRelations) {
    await this.deliver(await this.compose('REJECTED', b));
  }

  // byAdmin = true: admin yang membatalkan, jadi peminjam diberi tahu. Sebaliknya admin yang diberi tahu.
  async sendCancelled(b: BookingWithRelations, byAdmin: boolean) {
    await this.deliver(await this.compose(byAdmin ? 'CANCELLED_BY_ADMIN' : 'CANCELLED_BY_USER', b));
  }

  // A room block or deactivation cancelled an approved booking or rejected a pending request.
  async sendRoomUnavailable(b: BookingWithRelations, cause: UnavailableCause) {
    await this.deliver(await this.compose(cause, b));
  }

  // Builds the full message (HTML + plain text) without sending it. Public so tests can check it.
  async compose(kind: MailKind, b: BookingWithRelations): Promise<MailMessage> {
    const content = this.content(kind, b);
    const toAdmin = kind === 'NEW' || kind === 'CANCELLED_BY_USER';
    const body = await renderFile(join(VIEWS, 'booking.ejs'), content);
    const html = await renderFile(join(VIEWS, 'layout.ejs'), {
      subject: content.subject,
      preheader: content.intro,
      body,
    });
    return { to: toAdmin ? this.adminEmail : b.user.email, subject: content.subject, html, text: this.plainText(content) };
  }

  private content(kind: MailKind, b: BookingWithRelations): MailContent {
    const borrowerLink = { url: `${this.appUrl}/riwayat?id=${b.id}`, label: 'Lihat pengajuan' };
    const adminLink = { url: `${this.appUrl}/admin?id=${b.id}`, label: 'Buka di dashboard' };
    const base = { rows: this.detailRows(b), reason: null, note: null };

    switch (kind) {
      case 'NEW': {
        const type = USER_TYPE[b.user.userType];
        return {
          ...base,
          subject: `[BookARoom] Pengajuan baru · ${b.activity}`,
          badge: BADGE.PENDING,
          title: 'Pengajuan baru masuk',
          intro: `${b.user.name} mengajukan peminjaman atas nama ${b.organization} dan menunggu persetujuanmu.`,
          rows: [
            ['Pemohon', `${b.user.name} (${type.label})`],
            [type.id, b.user.idNumber],
            ['Email', b.user.email],
            ...(b.user.phone ? ([['No. HP', b.user.phone]] as [string, string][]) : []),
            ...base.rows,
          ],
          cta: { ...adminLink, label: 'Tinjau pengajuan' },
        };
      }
      case 'APPROVED':
        return {
          ...base,
          subject: `[BookARoom] Disetujui · ${b.activity}`,
          badge: BADGE.APPROVED,
          title: 'Pengajuanmu disetujui',
          intro: `Ruangan ${b.room.name} sudah dipesan untuk ${b.activity}. Sampai jumpa di hari kegiatan!`,
          cta: borrowerLink,
        };
      case 'REJECTED':
        return {
          ...base,
          subject: `[BookARoom] Ditolak · ${b.activity}`,
          badge: BADGE.REJECTED,
          title: 'Pengajuanmu ditolak',
          intro: `Maaf, pengajuan ${b.activity} tidak bisa disetujui.`,
          reason: { label: 'Alasan penolakan', text: b.rejectReason ?? '-' },
          note: 'Kamu bisa mengajukan ulang di ruangan atau jam lain.',
          cta: borrowerLink,
        };
      case 'CANCELLED_BY_ADMIN':
        return {
          ...base,
          subject: `[BookARoom] Dibatalkan · ${b.activity}`,
          badge: BADGE.CANCELLED,
          title: 'Booking-mu dibatalkan admin',
          intro: `Booking ${b.activity} di ${b.room.name} dibatalkan oleh admin.`,
          reason: { label: 'Alasan pembatalan', text: b.cancelReason ?? '-' },
          cta: borrowerLink,
        };
      case 'CANCELLED_BY_USER':
        return {
          ...base,
          subject: `[BookARoom] Dibatalkan · ${b.activity}`,
          badge: BADGE.CANCELLED,
          title: 'Pengajuan dibatalkan peminjam',
          intro: `${b.user.name} membatalkan pengajuan ${b.activity}. Slotnya sekarang kosong lagi.`,
          reason: { label: 'Alasan pembatalan', text: b.cancelReason ?? '-' },
          cta: adminLink,
        };
      case 'BLOCKED':
      case 'DEACTIVATED': {
        const cancelled = b.status === 'CANCELLED';
        const why = kind === 'BLOCKED' ? 'diblokir' : 'dinonaktifkan';
        return {
          ...base,
          subject: `[BookARoom] Ruangan tidak tersedia · ${b.activity}`,
          badge: cancelled ? BADGE.CANCELLED : BADGE.REJECTED,
          title: 'Ruangan tidak tersedia',
          intro: `${cancelled ? 'Booking' : 'Pengajuan'} ${b.activity} ${cancelled ? 'dibatalkan' : 'ditolak'} karena ruangan ${b.room.name} ${why} oleh admin.`,
          reason: { label: 'Keterangan', text: b.cancelReason ?? b.rejectReason ?? '-' },
          note: 'Silakan ajukan ulang di ruangan atau jam lain. Halaman "Cari ruangan" bisa membantu menemukan yang kosong.',
          cta: borrowerLink,
        };
      }
    }
  }

  private detailRows(b: BookingWithRelations): [string, string][] {
    return [
      ['Kegiatan', b.activity],
      ['Organisasi', b.organization],
      ['Ruangan', `${b.room.name} (${b.room.building})`],
      ['Tanggal', formatDateId(fromDbDate(b.date))],
      ['Jam', `${b.startTime.replace(':', '.')}–${b.endTime.replace(':', '.')} WIB`],
      ['Peserta', `${b.participants} orang`],
    ];
  }

  // Fallback for mail apps that do not show HTML.
  private plainText(c: MailContent) {
    return [
      c.title,
      '',
      c.intro,
      '',
      ...c.rows.map(([label, value]) => `${label}: ${value}`),
      ...(c.reason ? ['', `${c.reason.label}: ${c.reason.text}`] : []),
      ...(c.note ? ['', c.note] : []),
      '',
      `${c.cta.label}: ${c.cta.url}`,
      '',
      'Email ini dikirim otomatis oleh BookARoom. Jangan dibalas.',
    ].join('\n');
  }

  private async deliver(m: MailMessage) {
    if (!this.transporter) {
      this.logger.warn(`SMTP belum diatur. Email "${m.subject}" ke ${m.to} tidak dikirim.`);
      return;
    }
    await this.transporter.sendMail({ from: '"BookARoom" <no-reply@bookaroom.test>', ...m });
  }
}
