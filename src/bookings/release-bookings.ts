import { ConflictException } from '@nestjs/common';
import type { Booking, Prisma } from '@prisma/client';
import { fromDbDate } from '../common/time';
import type { MailService, UnavailableCause } from '../mail/mail.service';
import type { PrismaService } from '../prisma/prisma.service';
import { BOOKING_INCLUDE } from './booking.types';

// Shared by room blocks and room deactivation: both take a room (partly) out of use
// and must release the bookings in that time, after a two-step confirmation.

// Body for step 1: what would be released, so the admin can confirm.
export function affectedConflict(message: string, affected: Booking[]) {
  return new ConflictException({
    message,
    affected: affected.map((b) => ({
      id: b.id,
      activity: b.activity,
      organization: b.organization,
      date: fromDbDate(b.date),
      startTime: b.startTime,
      endTime: b.endTime,
      status: b.status,
    })),
  });
}

// True only if the admin confirmed exactly the bookings that are affected now.
export function confirmedSame(ids: string[], confirm?: boolean, expectedIds?: string[]) {
  if (confirm !== true || !expectedIds) return false;
  const expected = new Set(expectedIds);
  return expected.size === ids.length && ids.every((id) => expected.has(id));
}

// Approved bookings are cancelled and pending requests rejected, each with a history event.
// Must run inside the caller's transaction.
export async function releaseBookings(tx: Prisma.TransactionClient, affected: Booking[], note: string, adminId: string) {
  for (const b of affected) {
    const wasApproved = b.status === 'APPROVED';
    await tx.booking.update({
      where: { id: b.id },
      data: wasApproved
        ? { status: 'CANCELLED', cancelReason: note }
        : { status: 'REJECTED', rejectReason: note, reviewedById: adminId, reviewedAt: new Date() },
    });
    await tx.bookingEvent.create({
      data: { bookingId: b.id, type: wasApproved ? 'CANCELLED' : 'REJECTED', actorId: adminId, note },
    });
  }
  return {
    cancelled: affected.filter((b) => b.status === 'APPROVED').length,
    rejected: affected.filter((b) => b.status === 'PENDING').length,
  };
}

// Call after the transaction has committed, so no email is sent for a rolled-back change.
export async function notifyReleased(prisma: PrismaService, mail: MailService, ids: string[], cause: UnavailableCause) {
  if (ids.length === 0) return;
  const bookings = await prisma.booking.findMany({ where: { id: { in: ids } }, include: BOOKING_INCLUDE });
  for (const b of bookings) await mail.safeSend(() => mail.sendRoomUnavailable(b, cause));
}
