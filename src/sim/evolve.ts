/**
 * Self-play evolution of the policy bot's parameter vector. Browser-safe: no Node API.
 *
 * Each generation evaluates a population of vectors. Every candidate plays the same games: game j has seed
 * F_g + j, where F_g is drawn from the run seed and the generation; the candidate sits in seat j mod N and the other
 * seats take, in turn, the fixed opponents (by default `heuristic` and `random`) and the champions of the last few
 * generations. Common seeds and lineups make the candidates' numbers differ only by their vectors. Candidates are
 * ranked by fitness: mean relative score (score minus the mean score of the table), or win rate, the other measure
 * breaking ties. The next generation keeps the best few unchanged (they are evaluated again on new seeds) and fills
 * the rest with children: a parent from the better half by binary tournament, uniform crossover with a second parent
 * at some rate, then Gaussian mutation of some entries in units of each entry's range, the step shrinking by a
 * factor every generation. Generation 0 is the default vector (the heuristic bot) and mutations of it.
 *
 * After the last generation, a final stage plays the champion of every generation and the default vector against
 * the fixed opponents alone, on new seeds; its top is the best vector. Without a final stage, the best vector is the
 * top of the last generation.
 *
 * `train` is a generator: it yields the game tasks of a stage and takes back their outcomes, in task order, so the
 * games can be played in this thread (`trainSync`) or in worker threads. All randomness comes from the run seed
 * through `Rng`, and the Gaussian draws use only + - x / and sqrt, so the same options give the same summary on
 * every machine.
 */
import { DEFAULT_POLICY_VECTOR, POLICY_PARAM_SPECS, paramsFromVector, paramsToVector, type PolicyParams } from "../bots/params.ts";
import { resolveConfig } from "../engine/game.ts";
import { Rng, mixSeed } from "../engine/rng.ts";
import { gameSeed } from "./simulate.ts";
import { Tally, playTask, type BotRef, type GameOutcome, type GameTask, type Performance } from "./tournament.ts";

export type Fitness = "relative" | "wins";

export interface TrainOptions {
  readonly generations: number;
  readonly population: number;
  /** Games each candidate plays in a generation. */
  readonly gamesPerEval: number;
  readonly seed: number;
  /** Players of every game (default 4). */
  readonly players?: number;
  /** Candidates kept unchanged into the next generation (default a quarter of the population, at least 1). */
  readonly elite?: number;
  /** Mutation step of generation 0, as a share of each entry's range (default 0.15). */
  readonly sigma?: number;
  /** Factor of the mutation step from one generation to the next (default 0.85). */
  readonly sigmaDecay?: number;
  /** Chance that a child mutates each entry (default 0.25); at least one entry always mutates. */
  readonly mutationRate?: number;
  /** Chance that a child has two parents (default 0.5). */
  readonly crossoverRate?: number;
  /** Champions of past generations among the opponents (default 3). */
  readonly hallOfFame?: number;
  /** Fixed opponents (default heuristic and random). */
  readonly opponents?: readonly BotRef[];
  /** Games of the final stage per candidate (default twice gamesPerEval); 0 skips it. */
  readonly finalGames?: number;
  readonly fitness?: Fitness;
  readonly maxTradeRounds?: number;
}

/** Options with every default filled in, as the summary records them. */
export interface TrainConfig {
  readonly players: number;
  readonly generations: number;
  readonly population: number;
  readonly gamesPerEval: number;
  readonly seed: number;
  readonly elite: number;
  readonly sigma: number;
  readonly sigmaDecay: number;
  readonly mutationRate: number;
  readonly crossoverRate: number;
  readonly hallOfFame: number;
  readonly opponents: readonly BotRef[];
  readonly finalGames: number;
  readonly fitness: Fitness;
  readonly maxTradeRounds: number;
  readonly maxOfferParties: number;
}

export type Origin = "default" | "mutation" | "crossover" | "elite" | "champion";

export interface RankedCandidate extends Performance {
  readonly rank: number;
  readonly id: string;
  readonly origin: Origin;
  readonly parents: readonly string[];
  /** The measure the ranking sorts by: mean relative score or win rate. */
  readonly fitness: number;
  readonly params: PolicyParams;
}

export interface StageSummary {
  /** Seed of the first game; game j has seed firstSeed + j. */
  readonly firstSeed: number;
  readonly lastSeed: number;
  /** Games each candidate played. */
  readonly gamesPerCandidate: number;
  /** Names of the opponents, in the order they fill the seats. */
  readonly opponents: readonly string[];
  readonly ranking: readonly RankedCandidate[];
}

export interface GenerationSummary extends StageSummary {
  readonly generation: number;
  /** Mutation step that made the children of this generation. */
  readonly sigma: number;
}

export interface TrainSummary {
  readonly format: "chinatown-train-summary";
  readonly version: 1;
  readonly config: TrainConfig;
  /** Games played in the whole run. */
  readonly games: number;
  readonly generations: readonly GenerationSummary[];
  readonly final: StageSummary | null;
  /** Top of the final stage, or of the last generation when there is none. */
  readonly best: RankedCandidate;
}

/** A stage's games, as the generator yields them. */
export interface TrainBatch {
  /** "generation" with its index, or "final". */
  readonly stage: "generation" | "final";
  readonly generation?: number;
  readonly tasks: readonly GameTask[];
}

export interface TrainHooks {
  onGeneration?(summary: GenerationSummary): void;
  onFinal?(summary: StageSummary): void;
}

/** Streams of the run seed: the evolution's own draws, the final stage, and generation g at GENERATION + g. */
const STREAM = { evolution: 6000, final: 6001, generation: 7000 } as const;

const DEFAULT_OPPONENTS: readonly BotRef[] = [
  { name: "heuristic", bot: "heuristic" },
  { name: "random", bot: "random" },
];

interface Candidate {
  readonly id: string;
  readonly origin: Origin;
  readonly parents: readonly string[];
  readonly vector: readonly number[];
}

function positiveInt(name: string, value: number, min = 1): number {
  if (!Number.isInteger(value) || value < min) throw new RangeError(`${name} phải là số nguyên từ ${min}, nhận ${value}`);
  return value;
}

function share(name: string, value: number, max = 1): number {
  if (!Number.isFinite(value) || value < 0 || value > max) throw new RangeError(`${name} phải từ 0 tới ${max}, nhận ${value}`);
  return value;
}

/** `options` with defaults filled in; throws on a value out of range. */
export function resolveTrainConfig(options: TrainOptions): TrainConfig {
  const players = options.players ?? 4;
  const game = resolveConfig({
    players,
    seed: options.seed,
    ...(options.maxTradeRounds === undefined ? {} : { maxTradeRounds: options.maxTradeRounds }),
  });
  const population = positiveInt("số cá thể", options.population, 2);
  const gamesPerEval = positiveInt("số ván mỗi lần đánh giá", options.gamesPerEval);
  const elite = positiveInt("số cá thể giữ nguyên", options.elite ?? Math.max(1, Math.floor(population / 4)));
  if (elite >= population) throw new RangeError(`số cá thể giữ nguyên phải nhỏ hơn số cá thể (${population}), nhận ${elite}`);
  const opponents = options.opponents ?? DEFAULT_OPPONENTS;
  if (opponents.length === 0) throw new RangeError("cần ít nhất một đối thủ cố định");
  const fitness = options.fitness ?? "relative";
  if (fitness !== "relative" && fitness !== "wins") throw new RangeError(`fitness phải là relative hoặc wins, nhận ${String(fitness)}`);
  return {
    players,
    generations: positiveInt("số thế hệ", options.generations),
    population,
    gamesPerEval,
    seed: game.seed,
    elite,
    sigma: share("bước đột biến", options.sigma ?? 0.15),
    sigmaDecay: share("hệ số giảm bước đột biến", options.sigmaDecay ?? 0.85),
    mutationRate: share("tỉ lệ đột biến", options.mutationRate ?? 0.25),
    crossoverRate: share("tỉ lệ lai", options.crossoverRate ?? 0.5),
    hallOfFame: positiveInt("số nhà vô địch cũ làm đối thủ", options.hallOfFame ?? 3, 0),
    opponents,
    finalGames: positiveInt("số ván vòng cuối", options.finalGames ?? 2 * gamesPerEval, 0),
    fitness,
    maxTradeRounds: game.maxTradeRounds,
    maxOfferParties: game.maxOfferParties,
  };
}

// ----------------------------------------------------------------------------- vectors

/** Rounds to 4 decimals, so vectors print short and read back the same. */
const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

/** The vector the bot plays: clamped to bounds, integers rounded, other entries to 4 decimals. */
export function normalizeVector(vector: readonly number[]): number[] {
  return paramsToVector(paramsFromVector(vector.map(round4)));
}

/**
 * A draw of a standard normal approximated by the sum of four uniforms (Irwin-Hall), scaled to variance 1. It uses
 * only arithmetic and sqrt, which IEEE 754 fixes exactly, so it is the same on every machine.
 */
export function gaussian(rng: Rng): number {
  return (rng.float() + rng.float() + rng.float() + rng.float() - 2) * Math.sqrt(3);
}

/**
 * `vector` with Gaussian noise of standard deviation `sigma` (as a share of each entry's range) added to each entry
 * with chance `rate`, and to one entry at least.
 */
export function mutateVector(vector: readonly number[], sigma: number, rate: number, rng: Rng): number[] {
  const picked = POLICY_PARAM_SPECS.map(() => rng.chance(rate));
  if (!picked.includes(true)) picked[rng.int(picked.length)] = true;
  const out = POLICY_PARAM_SPECS.map((spec, i) => {
    const x = vector[i] as number;
    if (!picked[i]) return x;
    const span = spec.max - spec.min;
    const u = Math.min(1, Math.max(0, (x - spec.min) / span + sigma * gaussian(rng)));
    return spec.min + u * span;
  });
  return normalizeVector(out);
}

function uniformCrossover(a: readonly number[], b: readonly number[], rng: Rng): number[] {
  return a.map((x, i) => (rng.chance(0.5) ? x : (b[i] as number)));
}

const vectorKey = (vector: readonly number[]) => vector.join(",");

// ----------------------------------------------------------------------------- stages

function better(fitness: Fitness) {
  return (a: { p: Performance; i: number }, b: { p: Performance; i: number }): number => {
    const [first, second] =
      fitness === "relative" ? (["relativeScore", "winRate"] as const) : (["winRate", "relativeScore"] as const);
    return b.p[first] - a.p[first] || b.p[second] - a.p[second] || a.i - b.i;
  };
}

/**
 * Plays every candidate against `pool` on the same games and ranks them. Game j has seed firstSeed + j; the
 * candidate sits in seat j mod N and the other seats take pool entries (j (N - 1) + k) mod |pool| for k = 0, 1, ...
 */
function* evaluate(
  config: TrainConfig,
  stage: Omit<TrainBatch, "tasks">,
  candidates: readonly Candidate[],
  pool: readonly BotRef[],
  firstSeed: number,
  games: number,
): Generator<TrainBatch, StageSummary, readonly GameOutcome[]> {
  const n = config.players;
  const tasks: GameTask[] = [];
  for (const c of candidates) {
    const me: BotRef = { name: c.id, vector: c.vector };
    for (let j = 0; j < games; j++) {
      let k = 0;
      tasks.push({
        players: n,
        seed: gameSeed(firstSeed, j),
        seats: Array.from({ length: n }, (_, s) => (s === j % n ? me : (pool[(j * (n - 1) + k++) % pool.length] as BotRef))),
        maxTradeRounds: config.maxTradeRounds,
      });
    }
  }
  const outcomes = yield { ...stage, tasks };
  if (outcomes.length !== tasks.length) throw new RangeError(`cần ${tasks.length} kết quả, nhận ${outcomes.length}`);
  const performances = candidates.map((_, ci) => {
    const tally = new Tally();
    for (let j = 0; j < games; j++) {
      const index = ci * games + j;
      const outcome = outcomes[index] as GameOutcome;
      if (outcome.seed !== (tasks[index] as GameTask).seed) throw new RangeError(`kết quả ${index} sai seed`);
      tally.add(outcome, j % n);
    }
    return tally.performance();
  });
  const order = performances.map((p, i) => ({ p, i })).sort(better(config.fitness));
  return {
    firstSeed: gameSeed(firstSeed, 0),
    lastSeed: gameSeed(firstSeed, games - 1),
    gamesPerCandidate: games,
    opponents: pool.map((r) => r.name),
    ranking: order.map(({ p, i }, r) => {
      const c = candidates[i] as Candidate;
      return {
        rank: r + 1,
        id: c.id,
        origin: c.origin,
        parents: c.parents,
        fitness: config.fitness === "relative" ? p.relativeScore : p.winRate,
        ...p,
        params: paramsFromVector(c.vector),
      };
    }),
  };
}

function firstGeneration(config: TrainConfig, rng: Rng): Candidate[] {
  const base = normalizeVector(DEFAULT_POLICY_VECTOR);
  const out: Candidate[] = [{ id: "g0-0", origin: "default", parents: [], vector: base }];
  for (let i = 1; i < config.population; i++) {
    out.push({ id: `g0-${i}`, origin: "mutation", parents: ["g0-0"], vector: mutateVector(base, config.sigma, 0.5, rng) });
  }
  return out;
}

function nextGeneration(
  config: TrainConfig,
  generation: number,
  ranking: readonly RankedCandidate[],
  vectors: ReadonlyMap<string, readonly number[]>,
  sigma: number,
  rng: Rng,
): Candidate[] {
  const vectorOf = (id: string) => vectors.get(id) as readonly number[];
  const out: Candidate[] = [];
  const id = (i: number) => `g${generation}-${i}`;
  for (const r of ranking.slice(0, config.elite)) {
    out.push({ id: id(out.length), origin: "elite", parents: [r.id], vector: vectorOf(r.id) });
  }
  const parents = ranking.slice(0, Math.max(2, Math.ceil(ranking.length / 2)));
  const pick = (): RankedCandidate => {
    const a = parents[rng.int(parents.length)] as RankedCandidate;
    const b = parents[rng.int(parents.length)] as RankedCandidate;
    return a.rank <= b.rank ? a : b;
  };
  while (out.length < config.population) {
    const a = pick();
    if (rng.chance(config.crossoverRate)) {
      let b = pick();
      if (b.id === a.id) b = parents.find((p) => p.id !== a.id) as RankedCandidate;
      const child = uniformCrossover(vectorOf(a.id), vectorOf(b.id), rng);
      out.push({
        id: id(out.length),
        origin: "crossover",
        parents: [a.id, b.id],
        vector: mutateVector(child, sigma, config.mutationRate, rng),
      });
    } else {
      out.push({
        id: id(out.length),
        origin: "mutation",
        parents: [a.id],
        vector: mutateVector(vectorOf(a.id), sigma, config.mutationRate, rng),
      });
    }
  }
  return out;
}

/** Runs the evolution: yields each stage's game tasks and takes back their outcomes, in task order. */
export function* train(options: TrainOptions, hooks: TrainHooks = {}): Generator<TrainBatch, TrainSummary, readonly GameOutcome[]> {
  const config = resolveTrainConfig(options);
  const rng = Rng.create(config.seed, STREAM.evolution);
  const vectors = new Map<string, readonly number[]>();
  const champions: Candidate[] = [];
  const generations: GenerationSummary[] = [];
  let games = 0;
  let population = firstGeneration(config, rng);
  let sigma = config.sigma;

  for (let g = 0; g < config.generations; g++) {
    for (const c of population) vectors.set(c.id, c.vector);
    const pool: BotRef[] = [
      ...config.opponents,
      ...champions.slice(Math.max(0, champions.length - config.hallOfFame)).map((c) => ({ name: c.id, vector: c.vector })),
    ];
    const stage = yield* evaluate(
      config,
      { stage: "generation", generation: g },
      population,
      pool,
      mixSeed(config.seed, STREAM.generation + g),
      config.gamesPerEval,
    );
    games += population.length * config.gamesPerEval;
    const summary: GenerationSummary = { generation: g, sigma, ...stage };
    generations.push(summary);
    hooks.onGeneration?.(summary);

    const top = stage.ranking[0] as RankedCandidate;
    const topVector = vectors.get(top.id) as readonly number[];
    if (!champions.some((c) => vectorKey(c.vector) === vectorKey(topVector))) {
      champions.push({ id: top.id, origin: "champion", parents: [], vector: topVector });
    }
    if (g + 1 < config.generations) {
      sigma *= config.sigmaDecay;
      population = nextGeneration(config, g + 1, stage.ranking, vectors, sigma, rng);
    }
  }

  let final: StageSummary | null = null;
  if (config.finalGames > 0) {
    const base = normalizeVector(DEFAULT_POLICY_VECTOR);
    const finalists: Candidate[] = champions.map((c) =>
      vectorKey(c.vector) === vectorKey(base) ? { ...c, origin: "default" } : c,
    );
    if (!finalists.some((c) => c.origin === "default")) {
      finalists.push({ id: "default", origin: "default", parents: [], vector: base });
    }
    final = yield* evaluate(
      config,
      { stage: "final" },
      finalists,
      config.opponents,
      mixSeed(config.seed, STREAM.final),
      config.finalGames,
    );
    games += finalists.length * config.finalGames;
    hooks.onFinal?.(final);
  }

  const last = generations[generations.length - 1] as GenerationSummary;
  return {
    format: "chinatown-train-summary",
    version: 1,
    config,
    games,
    generations,
    final,
    best: (final ?? last).ranking[0] as RankedCandidate,
  };
}

/** Runs `train` with every game played in this thread by `play`. */
export function trainSync(
  options: TrainOptions,
  hooks: TrainHooks = {},
  play: (task: GameTask) => GameOutcome = playTask,
): TrainSummary {
  const run = train(options, hooks);
  let step = run.next();
  while (!step.done) step = run.next(step.value.tasks.map(play));
  return step.value;
}
