import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

// Estimated data: replace building, capacity and facilities once the real data is known.
const rooms = [
  { name: 'Ruang Sidang 1.2.1', building: 'Gedung A', capacity: 30, facilities: ['Proyektor', 'AC'] },
  { name: 'Ruang Sidang 2.1.1', building: 'Gedung A', capacity: 30, facilities: ['Proyektor', 'AC'] },
  { name: 'Ruang Seminar S2 1', building: 'Gedung B', capacity: 40, facilities: ['Proyektor', 'AC', 'Sound'] },
  { name: 'Ruang Seminar S2 2', building: 'Gedung B', capacity: 40, facilities: ['Proyektor', 'AC', 'Sound'] },
  { name: 'Ruang Seminar S2 3', building: 'Gedung B', capacity: 40, facilities: ['Proyektor', 'AC', 'Sound'] },
  { name: 'Aula Estein', building: 'Gedung A', capacity: 150, facilities: ['Proyektor', 'AC', 'Sound'] },
  { name: 'Aula Tesla', building: 'Gedung B', capacity: 150, facilities: ['Proyektor', 'AC', 'Sound'] },
  { name: 'Ruang Rapat Dekanat', building: 'Gedung A', capacity: 20, facilities: ['Proyektor', 'AC'] },
];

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
  for (const room of rooms) {
    const exists = await prisma.room.findFirst({ where: { name: room.name } });
    if (!exists) {
      await prisma.room.create({ data: room });
    }
  }

  console.log(`Seed selesai: 1 admin, 1 peminjam, ${rooms.length} ruangan.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());