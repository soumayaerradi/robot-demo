import { Injectable, computed, signal } from '@angular/core';
import { map, retry } from 'rxjs';
import { webSocket, WebSocketSubject } from 'rxjs/webSocket';

interface Telemetry {
  type: string;
  value: number;
}

export interface RobotCommand {
  speedL: number;
  speedR: number;
}

@Injectable({
  providedIn: 'root',
})
export class Robot {
  private socket$?: WebSocketSubject<unknown>;
  private telemetryStarted = false;

  readonly currentDistance = signal<number>(0);
  readonly wsConnected = signal(false);

  readonly isEmergencyStop = computed(
    () => this.currentDistance() > 0 && this.currentDistance() < 15,
  );

  private ensureSocket(): WebSocketSubject<unknown> {
    if (this.socket$ && !this.socket$.closed) {
      return this.socket$;
    }

    this.socket$ = webSocket({
      url: 'ws://localhost:8080',
      openObserver: {
        next: () => this.wsConnected.set(true),
      },
      closeObserver: {
        next: () => this.wsConnected.set(false),
      },
    });

    return this.socket$;
  }

  connectWebSocket(): void {
    if (this.telemetryStarted) {
      return;
    }
    this.telemetryStarted = true;

    const parseTelemetry = (raw: unknown): Telemetry => {
      if (typeof raw === 'string') {
        try {
          return JSON.parse(raw) as Telemetry;
        } catch {
          return { type: 'unknown', value: 0 };
        }
      }
      return raw as Telemetry;
    };

    this.ensureSocket()
      .pipe(
        map(parseTelemetry),
        retry({ delay: 1000 }),
      )
      .subscribe((msg) => {
        if (msg.type === 'distance') {
          this.currentDistance.set(Number(msg.value));
        }
      });
  }

  sendCommand(command: RobotCommand): void {
    if (this.isEmergencyStop() && (command.speedL > 0 || command.speedR > 0)) {
      return;
    }

    this.ensureSocket().next(command);
  }
}
