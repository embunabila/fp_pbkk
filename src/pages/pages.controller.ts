import { Controller, Get, Render } from '@nestjs/common';

// Page shells only. Data is loaded in the browser through the JSON API,
// so access control stays in the API guards.
@Controller()
export class PagesController {
  @Get()
  @Render('pages/calendar')
  calendar() {
    return { title: 'Kalender' };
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
}