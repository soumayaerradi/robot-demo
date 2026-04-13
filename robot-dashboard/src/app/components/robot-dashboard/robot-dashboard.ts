import { CommonModule } from '@angular/common';
import { Component, effect, HostListener, inject, signal } from '@angular/core';
import { Robot, type RobotCommand } from '../../services/robot';

type Dir = 'up' | 'down' | 'left' | 'right';

@Component({
  selector: 'app-robot-dashboard',
  imports: [CommonModule],
  templateUrl: './robot-dashboard.html',
  styleUrl: './robot-dashboard.scss',
})
export class RobotDashboard {
  protected readonly robot = inject(Robot);

  /** 10–100 (% of max motor PWM 255) */
  protected readonly speedPct = signal(75);
  protected readonly activeDir = signal<Dir | null>(null);

  constructor() {
    this.robot.connectWebSocket();

    effect(() => {
      if (this.robot.isEmergencyStop() && this.activeDir() === 'up') {
        this.activeDir.set(null);
      }
    });
  }

  private motorValue(): number {
    return Math.round((this.speedPct() / 100) * 255);
  }

  protected commandFor(dir: Dir): RobotCommand {
    const v = this.motorValue();
    const turn = Math.round(v * 0.75);
    switch (dir) {
      case 'up':
        return { speedL: v, speedR: v };
      case 'down':
        return { speedL: -v, speedR: -v };
      case 'left':
        return { speedL: -turn, speedR: turn };
      case 'right':
        return { speedL: turn, speedR: -turn };
    }
  }

  protected onPointerDown(dir: Dir, ev: PointerEvent): void {
    ev.preventDefault();
    const el = ev.currentTarget;
    if (el instanceof HTMLElement && 'setPointerCapture' in el) {
      el.setPointerCapture(ev.pointerId);
    }
    this.activeDir.set(dir);
    this.robot.sendCommand(this.commandFor(dir));
  }

  @HostListener('document:pointerup')
  @HostListener('document:pointercancel')
  protected onGlobalPointerEnd(): void {
    this.releaseMove();
  }

  protected onSpeedInput(ev: Event): void {
    const raw = (ev.target as HTMLInputElement).value;
    const n = Number(raw);
    if (!Number.isFinite(n)) {
      return;
    }
    this.speedPct.set(Math.min(100, Math.max(10, Math.round(n))));
    const d = this.activeDir();
    if (d) {
      this.robot.sendCommand(this.commandFor(d));
    }
  }

  protected onStopPress(ev: Event): void {
    ev.preventDefault();
    this.releaseMove();
  }

  private releaseMove(): void {
    if (this.activeDir() === null) {
      return;
    }
    this.activeDir.set(null);
    this.robot.sendCommand({ speedL: 0, speedR: 0 });
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(ev: KeyboardEvent): void {
    if (ev.repeat || ev.metaKey || ev.ctrlKey || ev.altKey) {
      return;
    }
    const keyMap: Partial<Record<string, Dir>> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
    };
    const dir = keyMap[ev.key];
    if (dir) {
      ev.preventDefault();
      if (this.activeDir() !== dir) {
        this.activeDir.set(dir);
        this.robot.sendCommand(this.commandFor(dir));
      }
      return;
    }
    if (ev.key === ' ' || ev.key === 'Escape') {
      ev.preventDefault();
      this.releaseMove();
    }
  }

  @HostListener('window:keyup', ['$event'])
  protected onKeyUp(ev: KeyboardEvent): void {
    const keyMap: Partial<Record<string, Dir>> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
    };
    const dir = keyMap[ev.key];
    if (dir && this.activeDir() === dir) {
      ev.preventDefault();
      this.releaseMove();
    }
  }
}
