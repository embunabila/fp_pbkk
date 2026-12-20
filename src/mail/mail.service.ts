import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { BookingWithRelations } from '../bookings/booking.types';
import { fromDbDate } from '../common/time';

// Teks dari user (nama kegiatan, alasan) di-escape supaya tidak bisa menyisipkan HTML ke email.
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ID number label per user type, shown to the admin.
const USER_TYPE_LABEL: Record<string, string> = {
  MAHASISWA: 'Mahasiswa, NRP',
  DOSEN: 'Dosen, NIP/NPP',
  TENDIK: 'Tendik, NIP/NPP',
};

// Why a room stopped being available for a booking.
export type UnavailableCause = 'BLOCKED' | 'DEACTIVATED';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter | null;
  private readonly adminEmail: string;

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
    await this.send(
      this.adminEmail,
      `[BookARoom] Pengajuan baru: ${b.activity}`,
      `<p>Ada pengajuan baru dari <b>${esc(b.user.name)}</b> (${USER_TYPE_LABEL[b.user.userType]}, ${esc(b.user.idNumber)}) atas nama ${esc(b.organization)}.</p>${this.detail(b)}`,
    );
  }

  async sendApproved(b: BookingWithRelations) {
    await this.send(
      b.user.email,
      `[BookARoom] Pengajuan diterima: ${b.activity}`,
      `<p>Pengajuanmu <b>diterima</b>.</p>${this.detail(b)}`,
    );
  }

  async sendRejected(b: BookingWithRelations) {
    await this.send(
      b.user.email,
      `[BookARoom] Pengajuan ditolak: ${b.activity}`,
      `<p>Pengajuanmu <b>ditolak</b>.</p><p>Alasan: ${esc(b.rejectReason ?? '-')}</p>${this.detail(b)}`,
    );
  }

  // byAdmin = true: admin yang membatalkan, jadi peminjam diberi tahu. Sebaliknya admin yang diberi tahu.
  async sendCancelled(b: BookingWithRelations, byAdmin: boolean) {
    const to = byAdmin ? b.user.email : this.adminEmail;
    const who = byAdmin ? 'admin' : esc(b.user.name);
    await this.send(
      to,
      `[BookARoom] Pengajuan dibatalkan: ${b.activity}`,
      `<p>Pengajuan ini dibatalkan oleh ${who}.</p><p>Alasan: ${esc(b.cancelReason ?? '-')}</p>${this.detail(b)}`,
    );
  }

  // A room block or deactivation cancelled an approved booking or rejected a pending request.
  async sendRoomUnavailable(b: BookingWithRelations, cause: UnavailableCause) {
    const what = b.status === 'CANCELLED' ? 'Booking-mu <b>dibatalkan</b>' : 'Pengajuanmu <b>ditolak</b>';
    const why = cause === 'BLOCKED' ? 'ruangan diblokir' : 'ruangan dinonaktifkan';
    await this.send(
      b.user.email,
      `[BookARoom] Ruangan tidak tersedia: ${b.activity}`,
      `<p>${what} karena ${why} oleh admin.</p><p>${esc(b.cancelReason ?? b.rejectReason ?? '-')}</p>` +
        `<p>Silakan ajukan ulang di ruangan atau jam lain.</p>${this.detail(b)}`,
    );
  }

  private detail(b: BookingWithRelations) {
    return `<ul>
      <li>Kegiatan: ${esc(b.activity)}</li>
      <li>Ruangan: ${esc(b.room.name)} (${esc(b.room.building)})</li>
      <li>Tanggal: ${fromDbDate(b.date)}, ${b.startTime} sampai ${b.endTime}</li>
      <li>Peserta: ${b.participants} orang</li>
    </ul>`;
  }

  private async send(to: string, subject: string, html: string) {
    if (!this.transporter) {
      this.logger.warn(`SMTP belum diatur. Email "${subject}" ke ${to} tidak dikirim.`);
      return;
    }
    await this.transporter.sendMail({ from: '"BookARoom" <no-reply@bookaroom.test>', to, subject, html });
  }
}