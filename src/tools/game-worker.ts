/**
 * Worker thread of `GamePool`: plays each list of game tasks it is sent and posts back their outcomes, or the
 * first error. Node only.
 */
import { parentPort } from "node:worker_threads";
import { playTask, type GameTask } from "../sim/tournament.ts";

const port = parentPort;
if (port === null) throw new Error("game-worker chỉ chạy trong một worker thread");

port.on("message", (tasks: readonly GameTask[]) => {
  try {
    port.postMessage({ outcomes: tasks.map(playTask) });
  } catch (error) {
    const e = error instanceof Error ? error : new Error(String(error));
    port.postMessage({ error: { name: e.name, message: e.message } });
  }
});
