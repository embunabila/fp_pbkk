import { Injectable } from '@nestjs/common';
import { nowJakarta } from './time';

// "Now" as an injectable service, so tests can replace it with a fixed time.
@Injectable()
export class ClockService {
  now() {
    return nowJakarta();
  }
}
