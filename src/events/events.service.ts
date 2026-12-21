import { Injectable, type MessageEvent } from '@nestjs/common';
import { interval, map, merge, Observable, Subject } from 'rxjs';

// What changed. Public stream, so no names, emails or activity titles: only ids and dates.
export interface ChangeEvent {
  action: 'submitted' | 'approved' | 'rejected' | 'cancelled' | 'blocked' | 'unblocked' | 'room-updated';
  roomId: string;
  date?: string; // booking date, or first day of a block
  dateTo?: string; // last day of a block
  schedule: boolean; // true = the public calendar / room status may have changed
}

const PING_MS = 25_000;

// Broadcasts changes to every open browser tab through Server-Sent Events (GET /events).
// Services call emit() after their transaction has committed, same as the emails.
@Injectable()
export class EventsService {
  private readonly changes = new Subject<ChangeEvent>();
  readonly changes$ = this.changes.asObservable();

  emit(event: ChangeEvent) {
    this.changes.next(event);
  }

  // One stream per connection. The ping keeps proxies and browsers from closing an idle connection.
  stream(): Observable<MessageEvent> {
    return merge(
      this.changes$.pipe(map((data): MessageEvent => ({ type: 'change', data }))),
      interval(PING_MS).pipe(map((): MessageEvent => ({ type: 'ping', data: '' }))),
    );
  }
}
