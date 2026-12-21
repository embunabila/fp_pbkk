import type { Role, UserType } from '@prisma/client';

// Booking rule per user category (e.g. a room only for lecturers and staff).
// Empty list = every category may book. Admins are never limited.

const LABEL: Record<UserType, string> = { MAHASISWA: 'Mahasiswa', DOSEN: 'Dosen', TENDIK: 'Tendik' };

export function canBook(allowed: UserType[], user: { role: Role; userType: UserType }) {
  return user.role === 'ADMIN' || allowed.length === 0 || allowed.includes(user.userType);
}

// ['DOSEN', 'TENDIK'] -> 'Dosen dan Tendik'
export function allowedLabel(allowed: UserType[]) {
  const names = allowed.map((t) => LABEL[t]);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} dan ${names[names.length - 1]}`;
}

export const userTypeLabel = (t: UserType) => LABEL[t];
