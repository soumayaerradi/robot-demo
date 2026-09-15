const config = require('../../lib/config');

const SKILL_CATALOG = [
  { name: 'scanSurroundings', description: 'Active sensing scan at multiple angles' },
  { name: 'moveForward', description: 'Move forward for a duration', params: { durationMs: 'number', speed: 'number' } },
  { name: 'moveBackward', description: 'Retreat backward', params: { durationMs: 'number' } },
  { name: 'turnLeft', description: 'Turn left', params: { angleDeg: 'number' } },
  { name: 'turnRight', description: 'Turn right', params: { angleDeg: 'number' } },
  { name: 'moveTowardFreeSpace', description: 'Scan and move toward freest direction' },
  { name: 'exploreStep', description: 'Single explore iteration' },
  { name: 'exploreArea', description: 'Explore area for a duration', params: { durationMs: 'number', strategy: 'string' } },
  { name: 'retreatAndReroute', description: 'Retreat and find alternative path when blocked' },
  { name: 'returnHome', description: 'Return toward starting position using memory' },
  { name: 'stop', description: 'Emergency stop all motors' },
];

function moveDuration(strategy) {
  if (strategy === 'conservative') return 450;
  if (strategy === 'aggressive') return 1100;
  return 800;
}

function shouldScanEveryStep(strategy, stepIndex) {
  if (strategy === 'conservative') return true;
  if (strategy === 'aggressive') return stepIndex % 2 === 0;
  return stepIndex % 2 === 0;
}

function createSkillRegistry(capabilities, worldState, memory) {
  const skills = {
    stop: {
      name: 'stop',
      execute: async () => {
        await capabilities.stop();
        return { stopped: true };
      },
    },

    scanSurroundings: {
      name: 'scanSurroundings',
      execute: async (params = {}) =>
        capabilities.scanSurroundings(params.angles, {
          demoPacing: !!params.demoPacing,
        }),
    },

    moveForward: {
      name: 'moveForward',
      execute: async (params = {}, ctx = {}) =>
        capabilities.moveForward(
          params.durationMs || moveDuration(ctx.strategy),
          params.speed,
          ctx.strategy,
        ),
    },

    moveBackward: {
      name: 'moveBackward',
      execute: async (params = {}) => capabilities.moveBackward(params.durationMs || 600, params.speed),
    },

    turnLeft: {
      name: 'turnLeft',
      execute: async (params = {}) => capabilities.turnLeft(params.angleDeg || 30, params.speed),
    },

    turnRight: {
      name: 'turnRight',
      execute: async (params = {}) => capabilities.turnRight(params.angleDeg || 30, params.speed),
    },

    moveTowardFreeSpace: {
      name: 'moveTowardFreeSpace',
      execute: async (_params = {}, ctx = {}) => {
        const scan = await capabilities.scanSurroundings(undefined, { demoPacing: ctx.firstScan });
        const best = scan.bestDirection || capabilities.selectBestDirection();
        if (!best || best.distance < config.planningClearanceCm) {
          return { blocked: true, scan: scan.scan, zones: scan.zones };
        }

        if (best.angle < -5) await capabilities.turnLeft(Math.abs(best.angle));
        else if (best.angle > 5) await capabilities.turnRight(Math.abs(best.angle));

        const durationMs = Math.min(1200, Math.max(400, best.distance * 8));
        return capabilities.moveForward(durationMs, undefined, ctx.strategy);
      },
    },

    exploreStep: {
      name: 'exploreStep',
      execute: async (params = {}, ctx = {}) => {
        const strategy = ctx.strategy || 'balanced';
        const stepIndex = params.stepIndex ?? 0;

        if (shouldScanEveryStep(strategy, stepIndex)) {
          const scan = await capabilities.scanSurroundings(undefined, {
            demoPacing: stepIndex === 0 && ctx.firstScan,
          });
          const frontBlocked =
            worldState.inferred.zones.front === 'blocked' ||
            worldState.inferred.zones.front === 'constrained';

          if (frontBlocked) {
            memory.recordEvent('path_blocked', { direction: 'front', zones: worldState.inferred.zones });
            const best = scan.bestDirection;
            if (!best) return { blocked: true, scan: scan.scan };
            if (best.label === 'left') await capabilities.turnLeft(Math.abs(best.angle) || 30);
            else if (best.label === 'right') await capabilities.turnRight(Math.abs(best.angle) || 30);
          }
        } else if (
          worldState.observed.frontDistanceCm >= 0 &&
          worldState.observed.frontDistanceCm < config.planningClearanceCm
        ) {
          await capabilities.scanSurroundings();
        }

        return capabilities.moveForward(moveDuration(strategy), undefined, strategy);
      },
    },

    retreatAndReroute: {
      name: 'retreatAndReroute',
      execute: async () => {
        await capabilities.stop();
        memory.recordEvent('obstacle_detected', {
          estimatedPosition: [worldState.estimatedPose.x, worldState.estimatedPose.y],
        });
        await capabilities.moveBackward(500);
        const scan = await capabilities.scanSurroundings(undefined, { demoPacing: true });
        const best = scan.bestDirection;

        if (!best) {
          return { blocked: true, scan: scan.scan, zones: scan.zones };
        }

        if (best.label === 'left') await capabilities.turnLeft(Math.abs(best.angle) || 45);
        else if (best.label === 'right') await capabilities.turnRight(Math.abs(best.angle) || 45);
        else await capabilities.moveForward(600);

        return {
          scan: scan.scan,
          zones: scan.zones,
          bestDirection: best,
          rerouted: true,
          strategyUpdate: `Previous route no longer viable. Explore through the ${best.label} sector.`,
        };
      },
    },

    exploreArea: {
      name: 'exploreArea',
      execute: async (params = {}, ctx = {}) => {
        const durationMs = params.durationMs || config.exploreDurationMs;
        const strategy = params.strategy || ctx.strategy || 'balanced';
        const start = Date.now();
        const steps = [];
        let stepIndex = 0;

        while (Date.now() - start < durationMs && !ctx.aborted?.()) {
          const stepCtx = { ...ctx, strategy, firstScan: stepIndex === 0, stepIndex };

          if (worldState.emergencyStop) {
            const reroute = await skills.retreatAndReroute.execute({}, stepCtx);
            steps.push({ skill: 'retreatAndReroute', result: reroute });
            if (reroute.blocked) break;
            stepIndex++;
            continue;
          }

          if (
            worldState.observed.frontDistanceCm >= 0 &&
            worldState.observed.frontDistanceCm < config.safetySupervisorCm
          ) {
            const reroute = await skills.retreatAndReroute.execute({}, stepCtx);
            steps.push({ skill: 'retreatAndReroute', result: reroute });
            stepIndex++;
            continue;
          }

          const step = await skills.exploreStep.execute({ stepIndex }, stepCtx);
          steps.push({ skill: 'exploreStep', result: step });

          if (step.blocked) {
            const reroute = await skills.retreatAndReroute.execute({}, stepCtx);
            steps.push({ skill: 'retreatAndReroute', result: reroute });
          }

          stepIndex++;
          await new Promise((r) => setTimeout(r, config.demoStepPauseMs));
        }

        return { steps: steps.length, durationMs: Date.now() - start, strategy };
      },
    },

    returnHome: {
      name: 'returnHome',
      execute: async (_params = {}, ctx = {}) => {
        memory.recordEvent('return_home_start', {
          note: 'Toborino does not know where home is — only what it believes it did',
          believedActions: memory.actionLog.length,
        });

        const reversePlan = memory.getReversePlan();
        const executed = [];

        for (const step of reversePlan) {
          if (ctx.aborted?.()) break;

          const skill = skills[step.skill];
          if (!skill) continue;

          const result = await skill.execute(step.params, ctx);
          executed.push({ skill: step.skill, result });

          if (result.blocked || worldState.emergencyStop) {
            memory.recordEvent('return_blocked', { step: step.skill });
            const reroute = await skills.retreatAndReroute.execute({}, ctx);
            executed.push({ skill: 'retreatAndReroute', result: reroute });
          }

          await new Promise((r) => setTimeout(r, 150));
        }

        return {
          executed: executed.length,
          estimatedPose: worldState.estimatedPose,
          approximate: true,
          note: 'Return is belief-based — error accumulates without encoders',
        };
      },
    },
  };

  return { skills, catalog: SKILL_CATALOG };
}

module.exports = { createSkillRegistry, SKILL_CATALOG };
