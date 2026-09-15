import { Injectable, signal } from '@angular/core';

export interface ScanReading {
  angle: number;
  distance: number;
}

export interface BeliefStateSnapshot {
  timestamp: string;
  observed: { frontDistanceCm: number };
  inferred: { zones: { front: string; left: string; right: string } };
  scan: ScanReading[];
  estimatedPose: { x: number; y: number; heading: number; confidence: number };
  robotState: string;
  emergencyStop: boolean;
  moving: boolean;
  bestDirection: { angle: number; distance: number; label: string } | null;
  safetyTiers?: {
    planningClearanceCm: number;
    safetySupervisorCm: number;
    firmwareEmergencyCm: number;
  };
}

export interface PlanStep {
  skill: string;
  params?: Record<string, unknown>;
}

export interface SafetyEvent {
  skill: string;
  allowed: boolean;
  policy?: string;
  layer?: 'supervisor' | 'firmware';
  reason?: string;
  timestamp?: string;
}

export interface MemoryEvent {
  event: string;
  timestamp: string;
  [key: string]: unknown;
}

export interface CriticReport {
  skill: string;
  expected: unknown;
  observed: unknown;
  result: string;
  reason: string;
  recommendedNext?: string | null;
}

export interface PlannerCall {
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  source: 'gpt' | 'deterministic_fallback' | 'preset';
  error?: string;
}

export interface AgentSnapshot {
  phase: string;
  running: boolean;
  goal: string | null;
  interpretedGoal: {
    goalType: string;
    strategy: string;
    objectives: string[];
    constraints: string[];
    confidence: string;
    source?: string;
  } | null;
  strategy: string;
  nextSkill: string | null;
  plan: PlanStep[];
  planReasoning: string;
  currentSkill: string | null;
  beliefState: BeliefStateSnapshot | null;
  memory: { events: MemoryEvent[]; actionLog: unknown[]; homePose?: unknown } | null;
  safetyEvents: SafetyEvent[];
  criticReports: CriticReport[];
  lastExecution: {
    skill: string;
    expected: unknown;
    observed: unknown;
    result: string;
    reason: string;
  } | null;
  distanceHistory: number[];
  robotConnected: boolean;
  plannerMode: 'gpt' | 'deterministic_fallback';
  plannerLabel: string;
  plannerCall: PlannerCall | null;
  safetyTiers: {
    planningClearanceCm: number;
    safetySupervisorCm: number;
    firmwareEmergencyCm: number;
  };
  clarificationNeeded?: boolean;
  planInvalidated?: boolean;
  safetyDenied?: SafetyEvent;
  replanned?: boolean;
}

const API_BASE = 'http://localhost:3000';

@Injectable({ providedIn: 'root' })
export class AgentService {
  readonly phase = signal('idle');
  readonly running = signal(false);
  readonly goal = signal<string | null>(null);
  readonly interpretedGoal = signal<AgentSnapshot['interpretedGoal']>(null);
  readonly strategy = signal('');
  readonly nextSkill = signal<string | null>(null);
  readonly plan = signal<PlanStep[]>([]);
  readonly planReasoning = signal('');
  readonly currentSkill = signal<string | null>(null);
  readonly beliefState = signal<BeliefStateSnapshot | null>(null);
  readonly memoryEvents = signal<MemoryEvent[]>([]);
  readonly actionLog = signal<unknown[]>([]);
  readonly safetyEvents = signal<SafetyEvent[]>([]);
  readonly criticReports = signal<CriticReport[]>([]);
  readonly lastExecution = signal<AgentSnapshot['lastExecution']>(null);
  readonly distanceHistory = signal<number[]>([]);
  readonly robotConnected = signal(false);
  readonly clarificationNeeded = signal(false);
  readonly planInvalidated = signal(false);
  readonly lastSafetyDenied = signal<SafetyEvent | null>(null);
  readonly connected = signal(false);
  readonly plannerMode = signal<'gpt' | 'deterministic_fallback'>('deterministic_fallback');
  readonly plannerLabel = signal('DETERMINISTIC FALLBACK');
  readonly plannerCall = signal<PlannerCall | null>(null);
  readonly safetyTiers = signal<AgentSnapshot['safetyTiers']>({
    planningClearanceCm: 30,
    safetySupervisorCm: 20,
    firmwareEmergencyCm: 15,
  });

  private ws?: WebSocket;
  private started = false;

  connect(): void {
    if (this.started) return;
    this.started = true;
    this.openSocket();
  }

  private openSocket(): void {
    this.ws = new WebSocket('ws://localhost:8080');
    this.ws.onopen = () => this.connected.set(true);
    this.ws.onclose = () => {
      this.connected.set(false);
      setTimeout(() => this.openSocket(), 1500);
    };
    this.ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string);
        if (msg.type === 'agent') {
          this.applySnapshot(msg as AgentSnapshot);
        }
        if (msg.type === 'robot') {
          this.robotConnected.set(msg.event === 'connected');
        }
        if (msg.type === 'distance' && Number.isFinite(msg.value)) {
          this.distanceHistory.update((h) => [...h.slice(-19), msg.value]);
        }
      } catch {
        // ignore
      }
    };
  }

  private applySnapshot(s: AgentSnapshot): void {
    this.phase.set(s.phase ?? 'idle');
    this.running.set(!!s.running);
    this.goal.set(s.goal ?? null);
    this.interpretedGoal.set(s.interpretedGoal ?? null);
    this.strategy.set(s.strategy ?? '');
    this.nextSkill.set(s.nextSkill ?? null);
    this.plan.set(s.plan ?? []);
    this.planReasoning.set(s.planReasoning ?? '');
    this.currentSkill.set(s.currentSkill ?? null);
    this.beliefState.set(s.beliefState ?? null);
    this.memoryEvents.set(s.memory?.events ?? []);
    this.actionLog.set(s.memory?.actionLog ?? []);
    this.safetyEvents.set(s.safetyEvents ?? []);
    this.criticReports.set((s.criticReports ?? []) as CriticReport[]);
    this.lastExecution.set(s.lastExecution ?? null);
    if (s.distanceHistory?.length) {
      this.distanceHistory.set(s.distanceHistory);
    }
    this.robotConnected.set(!!s.robotConnected);
    this.clarificationNeeded.set(!!s.clarificationNeeded);
    this.planInvalidated.set(!!s.planInvalidated);
    if (s.safetyDenied) this.lastSafetyDenied.set(s.safetyDenied);
    if (s.plannerMode) this.plannerMode.set(s.plannerMode);
    if (s.plannerLabel) this.plannerLabel.set(s.plannerLabel);
    if (s.plannerCall) this.plannerCall.set(s.plannerCall);
    if (s.safetyTiers) this.safetyTiers.set(s.safetyTiers);
  }

  async submitGoal(text: string): Promise<void> {
    await fetch(`${API_BASE}/api/agent/goal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: text }),
    });
  }

  async runPreset(preset: 'explore' | 'conservative' | 'aggressive' | 'return' | 'stop'): Promise<void> {
    await fetch(`${API_BASE}/api/agent/demo/${preset}`, { method: 'POST' });
  }

  async abort(): Promise<void> {
    await fetch(`${API_BASE}/api/agent/stop`, { method: 'POST' });
  }
}
