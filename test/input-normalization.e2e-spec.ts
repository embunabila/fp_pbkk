import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDaysJakarta, toDbDate } from '../src/common/time';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, createUser, loginAs, resetDb } from './utils';

// Inputs that differ only in letter case or surrounding spaces.
describe('Input normalization (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  afterAll(async () => {
    await resetDb(prisma);
    await app.close();
  });

  describe('email is case-insensitive', () => {
    const body = { name: 'Budi', password: 'rahasia123', userType: 'MAHASISWA' };

    it('register with capitals is stored in lower case', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...body, email: '  Budi@Test.ID ', idNumber: '5025221001' })
        .expect(201);
      expect(res.body.email).toBe('budi@test.id');
    });

    it('same email with different case: 409', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...body, email: 'budi@test.id', idNumber: '5025221001' })
        .expect(201);
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...body, email: 'BUDI@test.id', idNumber: '5025221002' })
        .expect(409);
    });

    it('login with capitals: 200', async () => {
      await createUser(prisma, { email: 'budi@test.id' });
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'Budi@Test.id', password: 'rahasia123' })
        .expect(200);
    });

    it('name or ID number of only spaces: 400', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...body, email: 'siti@test.id', idNumber: '5025221003', name: '   ' })
        .expect(400);
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ ...body, email: 'siti@test.id', idNumber: '   ' })
        .expect(400);
    });
  });

  describe('reject reason', () => {
    it('reason of only spaces: 400 and booking stays PENDING', async () => {
      // Arrange
      await createUser(prisma, { email: 'admin@test.id', role: 'ADMIN' });
      const budi = await createUser(prisma, { email: 'budi@test.id' });
      const { accessToken } = await loginAs(app, 'admin@test.id');
      const room = await prisma.room.create({ data: { name: 'R101', building: 'Gedung A', capacity: 40 } });
      const booking = await prisma.booking.create({
        data: {
          userId: budi.id, roomId: room.id, activity: 'Rapat', organization: 'HMTC', participants: 10,
          date: toDbDate(addDaysJakarta(1)), startTime: '10:00', endTime: '12:00', letterPath: 'x.pdf',
        },
      });

      // Act
      await request(app.getHttpServer())
        .patch(`/bookings/${booking.id}/reject`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ reason: '   ' })
        .expect(400);

      // Assert
      const fresh = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
      expect(fresh.status).toBe('PENDING');
    });
  });

  describe('facility filter', () => {
    it('matches regardless of letter case', async () => {
      await prisma.room.create({
        data: { name: 'Aula Tesla', building: 'Gedung B', capacity: 150, facilities: ['Proyektor', 'Sound'] },
      });
      await prisma.room.create({ data: { name: 'Ruang Rapat', building: 'Gedung A', capacity: 20, facilities: ['AC'] } });

      for (const facility of ['proyektor', 'PROYEKTOR', 'Proyektor']) {
        const res = await request(app.getHttpServer()).get(`/rooms?facility=${facility}`).expect(200);
        expect(res.body.total).toBe(1);
        expect(res.body.data[0].name).toBe('Aula Tesla');
      }
    });

    it('unknown facility: empty list', async () => {
      await prisma.room.create({ data: { name: 'Ruang Rapat', building: 'Gedung A', capacity: 20, facilities: ['AC'] } });
      const res = await request(app.getHttpServer()).get('/rooms?facility=kolam').expect(200);
      expect(res.body).toMatchObject({ total: 0, data: [] });
    });
  });
});