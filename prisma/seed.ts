import { PrismaClient, type UserType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { promises as fs } from 'fs';
import * as path from 'path';
import { matches, saveFile, uploadDir } from '../src/common/upload';

const prisma = new PrismaClient();

// Capacity = the room's real maximum. Building and facilities are still estimates.
// photo = file in prisma/seed-photos: real photos of the rooms, except Ruang Rapat Dekanat
// (a placeholder under the Unsplash License, credited in docs/DOCUMENTATION.md).
// allowedUserTypes = who may book it; left out = everyone.
const rooms: {
  name: string;
  building: string;
  capacity: number;
  facilities: string[];
  photo: string;
  allowedUserTypes?: UserType[];
}[] = [
  { name: 'Ruang Sidang 1.2.1', building: 'Gedung A', capacity: 24, facilities: ['Proyektor', 'AC'], photo: 'sidang-121.jpeg' },
  // Ruang Sidang 2.1.1: max 25, comfortable 20
  { name: 'Ruang Sidang 2.1.1', building: 'Gedung A', capacity: 25, facilities: ['Proyektor', 'AC'], photo: 'sidang-211.jpeg' },
  // Ruang Seminar S2 1 = Lab advance, 2nd floor
  { name: 'Ruang Seminar S2 1', building: 'Gedung B', capacity: 20, facilities: ['Proyektor', 'AC', 'Sound'], photo: 'seminar-1.jpeg' },
  { name: 'Ruang Seminar S2 2', building: 'Gedung B', capacity: 10, facilities: ['Proyektor', 'AC', 'Sound'], photo: 'seminar-2.jpeg' },
  { name: 'Ruang Seminar S2 3', building: 'Gedung B', capacity: 10, facilities: ['Proyektor', 'AC', 'Sound'], photo: 'seminar-3.jpeg' },
  // Aula Einstein: max 100, comfortable 80. Aula Tesla: max 200, comfortable 150.
  { name: 'Aula Einstein', building: 'Gedung A', capacity: 100, facilities: ['Proyektor', 'AC', 'Sound'], photo: 'aula-einstein.jpeg' },
  { name: 'Aula Tesla', building: 'Gedung B', capacity: 200, facilities: ['Proyektor', 'AC', 'Sound'], photo: 'aula-tesla.jpeg' },
  {
    name: 'Ruang Rapat Dekanat', building: 'Gedung A', capacity: 20, facilities: ['Proyektor', 'AC'],
    photo: 'rapat-dekanat.jpg', allowedUserTypes: ['DOSEN', 'TENDIK'],
  },
];

// Copies a placeholder photo into the upload folder, the same way an admin upload is saved.
// Returns null when the file is missing or not a JPG/PNG, so the seed still finishes.
async function seedPhoto(file: string) {
  let buf: Buffer;
  try {
    buf = await fs.readFile(path.join(__dirname, 'seed-photos', file));
  } catch {
    console.warn(`Foto ${file} tidak ada di prisma/seed-photos, dilewati.`);
    return null;
  }
  const isPng = matches(buf, 'png');
  if (!isPng && !matches(buf, 'jpg')) {
    console.warn(`Foto ${file} bukan JPG/PNG, dilewati.`);
    return null;
  }
  const name = await saveFile(buf, uploadDir('rooms'), isPng ? 'png' : 'jpg');
  return `/uploads/rooms/${name}`;
}

async function main() {
  // Lower case, matching how the app stores emails.
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword) {
    throw new Error('ADMIN_EMAIL dan ADMIN_PASSWORD wajib diisi di .env');
  }

  // Upsert so the seed can run again without duplicate-email errors.
  await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      name: 'Admin BookARoom',
      email: adminEmail,
      passwordHash: await bcrypt.hash(adminPassword, 10),
      userType: 'TENDIK',
      idNumber: '198001012010011001',
      role: 'ADMIN',
    },
  });

  // Sample borrower for the demo.
  await prisma.user.upsert({
    where: { email: 'peminjam@bookaroom.test' },
    update: {},
    create: {
      name: 'Peminjam Contoh',
      email: 'peminjam@bookaroom.test',
      passwordHash: await bcrypt.hash('peminjam123', 10),
      userType: 'MAHASISWA',
      idNumber: '5025221001',
      role: 'PEMINJAM',
    },
  });

  // Rooms are created only if their name does not exist yet.
  // A photo is added only to a room without one, so a photo uploaded by the admin is kept.
  let photos = 0;
  for (const { photo, ...room } of rooms) {
    const existing = await prisma.room.findFirst({ where: { name: room.name } });
    if (existing?.photoPath) continue;

    const photoPath = await seedPhoto(photo);
    if (photoPath) photos += 1;
    if (existing) {
      if (photoPath) await prisma.room.update({ where: { id: existing.id }, data: { photoPath } });
    } else {
      await prisma.room.create({ data: { ...room, photoPath } });
    }
  }

  console.log(`Seed selesai: 1 admin, 1 peminjam, ${rooms.length} ruangan, ${photos} foto baru.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());