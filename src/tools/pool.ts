/**
 * A pool of worker threads that play game tasks in parallel. Outcomes come back in task order whatever order the
 * workers finish in, and each game depends on its task alone, so a run gives the same numbers with any number of
 * workers. A pool of one plays in this thread. Node only.
 */
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { playTask, type GameOutcome, type GameTask } from "../sim/tournament.ts";

/** Workers when none is asked for: one per hardware thread but one, at least 1. */
export function defaultWorkers(): number {
  return Math.max(1, availableParallelism() - 1);
}

type Reply = { readonly outcomes: GameOutcome[] } | { readonly error: { readonly name: string; readonly message: string } };

interface Slot {
  readonly worker: Worker;
  pending: { resolve(outcomes: GameOutcome[]): void; reject(error: Error): void } | null;
}

/** Workers run the TypeScript sources, so they need tsx's loader; under tsx they inherit it. */
function workerExecArgv(): string[] {
  const argv = [...process.execArgv];
  return argv.some((a) => a.includes("tsx")) ? argv : [...argv, "--import", "tsx"];
}

function remoteError(error: { name: string; message: string }): Error {
  const e = new Error(error.message);
  e.name = error.name;
  return e;
}

export class GamePool {
  /** Number of threads that play: the workers, or 1 for this thread. */
  readonly size: number;
  private readonly slots: Slot[];

  private constructor(size: number, slots: Slot[]) {
    this.size = size;
    this.slots = slots;
  }

  /** A pool of `size` workers; 1 plays in this thread. */
  static create(size: number): GamePool {
    if (!Number.isInteger(size) || size < 1) throw new RangeError(`số worker phải là số nguyên dương, nhận ${size}`);
    if (size === 1) return new GamePool(1, []);
    const url = new URL("./game-worker.ts", import.meta.url);
    const slots: Slot[] = [];
    for (let i = 0; i < size; i++) {
      const slot: Slot = { worker: new Worker(url, { execArgv: workerExecArgv() }), pending: null };
      slot.worker.on("message", (reply: Reply) => {
        const pending = slot.pending;
        slot.pending = null;
        if (pending === null) return;
        if ("error" in reply) pending.reject(remoteError(reply.error));
        else pending.resolve(reply.outcomes);
      });
      slot.worker.on("error", (error: Error) => {
        const pending = slot.pending;
        slot.pending = null;
        pending?.reject(error);
      });
      slot.worker.on("exit", (code) => {
        const pending = slot.pending;
        slot.pending = null;
        pending?.reject(new Error(`worker dừng với mã ${code}`));
      });
      slots.push(slot);
    }
    return new GamePool(size, slots);
  }

  private send(slot: Slot, tasks: readonly GameTask[]): Promise<GameOutcome[]> {
    return new Promise((resolve, reject) => {
      slot.pending = { resolve, reject };
      slot.worker.postMessage(tasks);
    });
  }

  /** Plays `tasks` and returns their outcomes in task order. `onProgress` gets the count done so far. */
  async run(tasks: readonly GameTask[], onProgress?: (done: number, total: number) => void): Promise<GameOutcome[]> {
    const total = tasks.length;
    if (this.slots.length === 0) {
      const out: GameOutcome[] = [];
      for (const task of tasks) {
        out.push(playTask(task));
        onProgress?.(out.length, total);
      }
      return out;
    }
    const results = new Array<GameOutcome>(total);
    // Small chunks keep every worker busy to the end; a chunk saves a message round trip per game.
    const chunk = Math.max(1, Math.min(8, Math.ceil(total / (this.slots.length * 4))));
    let next = 0;
    let done = 0;
    let failed = false;
    const work = async (slot: Slot): Promise<void> => {
      while (next < total && !failed) {
        const start = next;
        const slice = tasks.slice(start, start + chunk);
        next += slice.length;
        let outcomes: GameOutcome[];
        try {
          outcomes = await this.send(slot, slice);
        } catch (error) {
          failed = true;
          throw error;
        }
        if (outcomes.length !== slice.length) throw new Error(`worker trả ${outcomes.length} kết quả cho ${slice.length} ván`);
        outcomes.forEach((o, k) => {
          results[start + k] = o;
        });
        done += outcomes.length;
        onProgress?.(done, total);
      }
    };
    await Promise.all(this.slots.map(work));
    return results;
  }

  /** Stops the workers. */
  async close(): Promise<void> {
    await Promise.all(this.slots.map((s) => s.worker.terminate()));
  }
}
