import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { renderFile } from 'ejs';
import { join } from 'path';

export function configureApp(app: NestExpressApplication) {
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.use(cookieParser());
  // Only needed when a frontend runs on another origin.
  if (process.env.FRONTEND_URL) {
    app.enableCors({ origin: process.env.FRONTEND_URL, credentials: true });
  }

  // EJS pages. The engine is registered explicitly because pnpm's strict
  // node_modules stops Express from finding "ejs" on its own.
  app.engine('ejs', (file: string, data: object, cb: (err: Error | null, html?: string) => void) => {
    renderFile(file, data as Record<string, unknown>, (err, html) => cb(err, html));
  });
  app.setBaseViewsDir(join(process.cwd(), 'views'));
  app.setViewEngine('ejs');
  app.useStaticAssets(join(process.cwd(), 'public'), { prefix: '/assets/' });
}