import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe, JsonPipe } from '@angular/common';
import { AgentService } from '../../services/agent';

@Component({
  selector: 'app-agent-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, DecimalPipe, JsonPipe],
  templateUrl: './agent-panel.html',
  styleUrl: './agent-panel.scss',
})
export class AgentPanel {
  protected readonly agent = inject(AgentService);
  protected readonly goalInput = signal(
    'Explore this area. Try to cover free space while keeping a safe distance from obstacles.',
  );
  protected readonly showPlannerDetail = signal(false);

  protected phaseLabel(): string {
    const labels: Record<string, string> = {
      idle: 'IDLE',
      interpreting: 'INTERPRETING GOAL',
      planning: 'PLANNING STRATEGY',
      planned: 'STRATEGY READY',
      executing: 'EXECUTING',
      observe: 'OBSERVING',
      replanning: 'REPLANNING',
      safety_denied: 'SAFETY DENIED',
      complete: 'COMPLETE',
      aborted: 'ABORTED',
      needs_clarification: 'NEEDS CLARIFICATION',
    };
    return labels[this.agent.phase()] ?? this.agent.phase().toUpperCase();
  }

  protected zoneClass(zone: string): string {
    return `zone zone--${zone}`;
  }

  protected distClass(d: number): string {
    const tiers = this.agent.safetyTiers();
    if (d > 0 && d < tiers.firmwareEmergencyCm) return 'dist-chip dist-chip--firmware';
    if (d > 0 && d < tiers.safetySupervisorCm) return 'dist-chip dist-chip--supervisor';
    if (d > 0 && d < tiers.planningClearanceCm) return 'dist-chip dist-chip--planning';
    return 'dist-chip';
  }

  protected onGoalInput(ev: Event): void {
    this.goalInput.set((ev.target as HTMLTextAreaElement).value);
  }

  protected async onSubmitGoal(): Promise<void> {
    await this.agent.submitGoal(this.goalInput());
  }

  protected async onPreset(preset: 'explore' | 'conservative' | 'aggressive' | 'return' | 'stop'): Promise<void> {
    await this.agent.runPreset(preset);
  }

  protected async onAbort(): Promise<void> {
    await this.agent.abort();
  }

  protected togglePlannerDetail(): void {
    this.showPlannerDetail.update((v) => !v);
  }

  protected scanMax(): number {
    const scan = this.agent.beliefState()?.scan ?? [];
    const vals = scan.map((r) => r.distance).filter((d) => d >= 0);
    return vals.length ? Math.max(...vals, 100) : 100;
  }

  protected scanBarHeight(distance: number): number {
    if (distance < 0) return 4;
    return Math.max(8, Math.min(100, (distance / this.scanMax()) * 100));
  }

  protected plannerConnected(): boolean {
    return this.agent.plannerMode() === 'gpt';
  }

  protected expectedOutcome(): string {
    const exp = this.agent.lastExecution()?.expected;
    if (exp && typeof exp === 'object' && 'outcome' in exp) {
      return String((exp as { outcome: string }).outcome);
    }
    return 'Skill success';
  }
}
