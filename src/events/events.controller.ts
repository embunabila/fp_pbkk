import { Controller, type MessageEvent, Sse } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { EventsService } from './events.service';

@Controller()
export class EventsController {
  constructor(private readonly events: EventsService) {}

  // Public: the browser opens it with `new EventSource('/events')` and reconnects by itself.
  @Sse('events')
  stream(): Observable<MessageEvent> {
    return this.events.stream();
  }
}
