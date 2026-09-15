import { ChangeDetectionStrategy, Component, HostListener, effect, inject, signal } from '@angular/core';
import { AgentPanel } from '../agent-panel/agent-panel';
import { AgentService } from '../../services/agent';
import { Robot, type RobotCommand } from '../../services/robot';

type Dir = 'up' | 'down' | 'left' | 'right';
type DashboardMode = 'agent' | 'manual';

@Component({
  selector: 'app-robot-dashboard',
  imports: [AgentPanel],
  templateUrl: './robot-dashboard.html',
  styleUrl: './robot-dashboard.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RobotDashboard {
  protected readonly robot = inject(Robot);
  protected readonly agentService = inject(AgentService);

  protected readonly mode = signal<DashboardMode>('agent');
  protected readonly speedPct = signal(75);
  protected readonly activeDir = signal<Dir | null>(null);

  constructor() {
    this.robot.connectWebSocket();
    this.agentService.connect();

    effect(() => {
      if (this.robot.isEmergencyStop() && this.activeDir() === 'up') {
        this.activeDir.set(null);
      }
    });
  }

  protected setMode(next: DashboardMode): void {
    this.mode.set(next);
    if (next === 'manual') {
      void this.agentService.abort();
    }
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
    if (this.mode() !== 'manual' || this.agentService.running()) return;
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
    if (!Number.isFinite(n)) return;
    this.speedPct.set(Math.min(100, Math.max(10, Math.round(n))));
    const d = this.activeDir();
    if (d && this.mode() === 'manual') {
      this.robot.sendCommand(this.commandFor(d));
    }
  }

  protected onStopPress(ev: Event): void {
    ev.preventDefault();
    this.releaseMove();
    void this.agentService.abort();
  }

  private releaseMove(): void {
    if (this.activeDir() === null) return;
    this.activeDir.set(null);
    this.robot.sendCommand({ speedL: 0, speedR: 0 });
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(ev: KeyboardEvent): void {
    if (ev.key === ' ' || ev.key === 'Escape') {
      ev.preventDefault();
      this.releaseMove();
      void this.agentService.abort();
      return;
    }

    if (this.mode() !== 'manual' || this.agentService.running()) return;

    if (ev.repeat || ev.metaKey || ev.ctrlKey || ev.altKey) return;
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
