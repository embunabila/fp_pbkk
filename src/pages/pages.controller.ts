import { Controller, Get, Render } from '@nestjs/common';

// Page shells only. Data is loaded in the browser through the JSON API,
// so access control stays in the API guards.
@Controller()
export class PagesController {
  @Get()
  @Render('pages/home')
  home() {
    return { title: 'Ruangan sekarang' };
  }

  @Get('kalender')
  @Render('pages/calendar')
  calendar() {
    return { title: 'Kalender' };
  }

  // The room id is read from the URL by public/js/room.js; a wrong id shows "not found" there.
  @Get('ruangan/:id')
  @Render('pages/room')
  room() {
    return { title: 'Detail ruangan' };
  }

  @Get('login')
  @Render('pages/login')
  login() {
    return { title: 'Masuk' };
  }

  @Get('register')
  @Render('pages/register')
  register() {
    return { title: 'Daftar' };
  }

  @Get('cari')
  @Render('pages/search')
  search() {
    return { title: 'Cari ruangan' };
  }

  @Get('pengajuan/baru')
  @Render('pages/booking-form')
  bookingForm() {
    return { title: 'Ajukan peminjaman' };
  }

  @Get('riwayat')
  @Render('pages/my-bookings')
  myBookings() {
    return { title: 'Riwayat pengajuan' };
  }

  @Get('admin')
  @Render('pages/admin')
  admin() {
    return { title: 'Dashboard admin' };
  }

  @Get('admin/ruangan')
  @Render('pages/admin-rooms')
  adminRooms() {
    return { title: 'Kelola ruangan' };
  }
}