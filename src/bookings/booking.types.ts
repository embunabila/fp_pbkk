import { Prisma } from '@prisma/client';

// Data relasi yang ikut diambil bersama booking.
// User hanya diambil kolom aman: hash password dan hash token tidak pernah ikut.
export const BOOKING_INCLUDE = {
  user: { select: { id: true, name: true, email: true, userType: true, idNumber: true, phone: true } },
  room: { select: { id: true, name: true, building: true, capacity: true } },
} satisfies Prisma.BookingInclude;

export type BookingWithRelations = Prisma.BookingGetPayload<{ include: typeof BOOKING_INCLUDE }>;