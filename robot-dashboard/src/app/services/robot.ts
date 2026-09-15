import { Injectable, computed, signal } from '@angular/core';
import { map, retry } from 'rxjs';
import { webSocket, WebSocketSubject } from 'rxjs/webSocket';

interface Telemetry {
  type: string;
  value?: number;
  moving?: boolean;
  emergencyStop?: boolean;
  event?: string;
}

export interface RobotCommand {
  speedL: number;
  speedR: number;
}

/** Distance below this (cm) triggers emergency stop when reading > 0. */
export const EMERGENCY_STOP_DISTANCE_CM = 40;

/** Straight forward: both wheels commanded forward (positive). */
export function isForwardCommand(c: RobotCommand): boolean {
  return c.speedL > 0 && c.speedR > 0;
}

@Injectable({
  providedIn: 'root',
})
export class Robot {
  private socket$?: WebSocketSubject<unknown>;
  private telemetryStarted = false;
  /** Tracks edge so we send a hardware stop only when entering the danger zone while driving forward. */
  private wasEmergencyStop = false;
  /** Last command sent to the bridge (for emergency auto-stop). */
  private lastCommand: RobotCommand = { speedL: 0, speedR: 0 };

  readonly currentDistance = signal<number>(0);
  readonly wsConnected = signal(false);

  readonly isEmergencyStop = computed(
    () =>
      this.currentDistance() > 0 &&
      this.currentDistance() < EMERGENCY_STOP_DISTANCE_CM,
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
        if (msg.type === 'distance' && Number.isFinite(msg.value)) {
          const dist = msg.value!;
          this.currentDistance.set(dist);
          const emergency = dist > 0 && dist < EMERGENCY_STOP_DISTANCE_CM;
          if (
            emergency &&
            !this.wasEmergencyStop &&
            isForwardCommand(this.lastCommand)
          ) {
            const stop = { speedL: 0, speedR: 0 };
            this.lastCommand = stop;
            this.ensureSocket().next(stop);
          }
          this.wasEmergencyStop = emergency;
        }
      });
  }

  sendCommand(command: RobotCommand): void {
    if (this.isEmergencyStop() && isForwardCommand(command)) {
      return;
    }

    this.lastCommand = command;
    this.ensureSocket().next(command);
  }
}
