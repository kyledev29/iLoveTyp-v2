/**
 * Replaces a fixed number of rounds. A run may take as many steps as it needs while it is getting somewhere;
 * it pauses when it goes in circles. The ceiling is only a backstop against a bill running away.
 */
export const SAFETY_CEILING = 60;
const SAME_CALL_LIMIT = 4, FAILED_STEPS_LIMIT = 6;
const MUTATING = new Set(["write_file", "append_file", "fill_section", "edit_file", "create_dir", "delete_path", "move_path", "copy_path", "apply_template"]);

export interface Guard {
  call(name: string, input: unknown): void;
  result(name: string, failed: boolean): void;
  endStep(): void;
  stalled(): boolean;
}

export function createGuard(): Guard {
  const seen = new Map<string, number>();
  let stepCalls = 0, stepFails = 0, badSteps = 0, repeated = false;
  return {
    call(name, input) {
      const key = `${name}:${JSON.stringify(input)}`, n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (n >= SAME_CALL_LIMIT) repeated = true;
    },
    result(name, failed) {
      stepCalls++;
      if (failed) stepFails++;
      // The project changed, so reading or compiling again is new work, not a loop.
      else if (MUTATING.has(name)) seen.clear();
    },
    endStep() {
      badSteps = stepCalls > 0 && stepFails === stepCalls ? badSteps + 1 : 0;
      stepCalls = stepFails = 0;
    },
    stalled: () => repeated || badSteps >= FAILED_STEPS_LIMIT,
  };
}
