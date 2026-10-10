/**
 * Getting a replay in: a replay file (picked or dropped on the page), or a game simulated right here from a seed
 * with the engine and the bots of src/bots. The status line says where the replay came from and whether the
 * engine plays it back exactly. A loaded replay can be saved as a file again.
 */
import { useState } from "preact/hooks";
import { BOT_NAMES } from "../../bots/index.ts";
import { serializeReplay } from "../../replay/serialize.ts";
import { RULES } from "../../rules/index.ts";
import { LoadError, loadReplayText, parseBots, simulateReplay, type LoadedReplay } from "../model/load.ts";

/** Reads and checks a replay file. Rejects with a message the page can show. */
export async function readReplayFile(file: File): Promise<LoadedReplay> {
  let text: string;
  try {
    text = await file.text();
  } catch (error) {
    throw new LoadError(`không đọc được ${file.name}: ${(error as Error).message}`);
  }
  return loadReplayText(text, file.name);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Saves the replay of `loaded` as a file named `loaded.fileName`. */
export function saveReplay(loaded: LoadedReplay): void {
  const blob = new Blob([serializeReplay(loaded.replay)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = loaded.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export interface LoaderProps {
  readonly loaded: LoadedReplay | null;
  readonly error: string | null;
  readonly onLoaded: (loaded: LoadedReplay) => void;
  readonly onError: (message: string) => void;
}

const PLAYER_COUNTS = Array.from({ length: RULES.players.max - RULES.players.min + 1 }, (_, i) => RULES.players.min + i);

export function Loader({ loaded, error, onLoaded, onError }: LoaderProps) {
  const [players, setPlayers] = useState(4);
  const [seed, setSeed] = useState("7");
  const [bots, setBots] = useState("random");

  const simulate = (event: Event) => {
    event.preventDefault();
    try {
      if (!/^\d+$/.test(seed.trim())) throw new LoadError("seed phải là số nguyên từ 0 tới 4294967295");
      onLoaded(simulateReplay({ players, seed: Number(seed.trim()), bots: parseBots(bots, players) }));
    } catch (e) {
      onError(messageOf(e));
    }
  };

  return (
    <section class="loader" aria-label="Nạp replay">
      <div class="loader-row">
        <label class="button primary file-button">
          Chọn file replay
          <input
            type="file"
            accept=".json,application/json"
            data-testid="file-input"
            onChange={(e) => {
              const input = e.currentTarget;
              const file = input.files?.[0];
              input.value = "";
              if (file === undefined) return;
              readReplayFile(file).then(onLoaded, (err: unknown) => onError(messageOf(err)));
            }}
          />
        </label>
        <span class="muted small">hoặc thả file vào trang</span>
      </div>
      <form class="sim-form" onSubmit={simulate} data-testid="sim-form">
        <label>
          Số người
          <select value={String(players)} onChange={(e) => setPlayers(Number(e.currentTarget.value))} data-testid="sim-players">
            {PLAYER_COUNTS.map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          Seed
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={seed}
            size={10}
            onInput={(e) => setSeed(e.currentTarget.value)}
            data-testid="sim-seed"
          />
        </label>
        <label class="grow">
          Bot
          <input
            type="text"
            value={bots}
            title={`Một tên cho mọi ghế, hoặc một tên mỗi ghế cách nhau bằng dấu phẩy. Có: ${BOT_NAMES.join(", ")}`}
            onInput={(e) => setBots(e.currentTarget.value)}
            data-testid="sim-bots"
          />
        </label>
        <button type="submit" class="button" data-testid="simulate">
          Mô phỏng
        </button>
      </form>
      {error === null ? null : (
        <p class="status error" role="alert" data-testid="load-error">
          {error}
        </p>
      )}
      {loaded === null ? null : (
        <div class="status-row">
          <p class="status" data-testid="load-status">
            <span>
              {loaded.source}: {loaded.replay.config.players} người, seed {loaded.replay.config.seed}.
            </span>{" "}
            {loaded.check.ok ? (
              <span class="ok" data-testid="check-ok">
                Engine phát lại khớp từng sự kiện.
              </span>
            ) : (
              <span class="warn" data-testid="check-failed">
                Engine không phát lại được: {loaded.check.message}
              </span>
            )}
          </p>
          <button type="button" class="button" onClick={() => saveReplay(loaded)} data-testid="save-replay">
            Lưu replay
          </button>
        </div>
      )}
    </section>
  );
}
