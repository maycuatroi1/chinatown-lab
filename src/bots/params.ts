/**
 * The parameter vector of the policy bot: every number that steers how it keeps building cards, trades and places
 * tiles. The heuristic bot is the policy bot with `DEFAULT_POLICY_PARAMS`, the values that follow
 * ../chinatown-harness/research/chien-thuat-thuong-luong.md; the parametric bot takes any vector, which is what
 * self-play evolves. Each entry has bounds, so a search can sample and clamp it. Browser-safe: no Node API.
 */

export interface PolicyParamSpec {
  readonly name: string;
  readonly min: number;
  readonly max: number;
  readonly default: number;
  /** Rounded to an integer when used. */
  readonly integer?: boolean;
  readonly description: string;
}

/** Entries of the vector, in vector order. */
export const POLICY_PARAM_SPECS = [
  {
    name: "lambdaRank",
    min: 0,
    max: 1,
    default: 1,
    description:
      "cách đặt λ: 0 là chia đều 1/(N - 1), 1 là theo hạng điểm dự kiến của đối thủ (0,6; 0,3; 0,1 cho ván 4 người), ở giữa là pha trộn",
  },
  {
    name: "openingFraction",
    min: 0,
    max: 1,
    default: 0.25,
    description: "tỉ lệ giá mở: mở ở giới hạn của đối tác cộng phần này của quãng tới giá chia đôi",
  },
  {
    name: "concessionRate",
    min: 0,
    max: 1,
    default: 0.5,
    description: "tốc độ nhượng: mỗi lần cùng thương vụ bị từ chối trong năm, giá dời thêm phần này của quãng từ giá mở tới giá chia đôi",
  },
  {
    name: "concessionCap",
    min: 0,
    max: 2,
    default: 1,
    description: "nhượng tối đa: 1 là dừng ở giá chia đôi, 2 là tới sát giới hạn của mình",
  },
  {
    name: "maxAttempts",
    min: 1,
    max: 8,
    default: 3,
    integer: true,
    description: "số lần đưa cùng một thương vụ trong một năm trước khi bỏ",
  },
  {
    name: "acceptThreshold",
    min: -20,
    max: 40,
    default: 0,
    description: "ngưỡng nhận offer: nhận khi W của mình lớn hơn số này (nghìn đô)",
  },
  {
    name: "proposeThreshold",
    min: 0,
    max: 40,
    default: 0,
    description: "chỉ đưa offer khi W của mình ở giá đưa lớn hơn số này (nghìn đô)",
  },
  {
    name: "lastYearUrgency",
    min: 0,
    max: 2,
    default: 0.5,
    description: "bán tháo năm cuối: phần nhượng cộng thêm ở năm cuối, khi món không đặt được sẽ về 0",
  },
  {
    name: "auctionWeight",
    min: 0,
    max: 1,
    default: 1,
    description: "đấu giá: khi hai người cùng cần món của mình, giá bán cho người trả cao nhất không thấp hơn phần này của trần người thứ hai",
  },
  {
    name: "blockAggression",
    min: 0,
    max: 1,
    default: 0.5,
    description: "độ hăng chặn: phần của λG (phần mình tụt nếu người khác chốt) cộng vào giá trị khi mua món người khác cần",
  },
  {
    name: "chainWeight",
    min: 0,
    max: 2,
    default: 1,
    description: "trọng số điểm của chuỗi B → mình → C làm bằng một giao dịch ba bên cùng lúc; 0 là không làm chuỗi",
  },
  {
    name: "swapBonus",
    min: 0,
    max: 2,
    default: 0.5,
    description: "ưu tiên đổi chéo mà cả hai bên cùng hoàn tất hoặc nối tiệm: nhân điểm với 1 + số này",
  },
  {
    name: "completionBonus",
    min: 0,
    max: 2,
    default: 0.5,
    description: "ưu tiên món hoàn tất hoặc nối tiệm của bên nhận: nhân điểm với 1 + số này",
  },
  {
    name: "optionWeight",
    min: 0,
    max: 2,
    default: 1,
    description: "trọng số quyền chọn của lô trống (Δ × Σ Pr[T ≤ s] theo túi còn lại) trong ΔV khi giữ thẻ và giao dịch",
  },
  {
    name: "clusterWeight",
    min: 0,
    max: 2,
    default: 0.3,
    description: "giá trị mỗi năm còn lại của cụm lô trống kề nhau, theo phần thu nhập một tiệm lớn hơn các ô lẻ",
  },
  {
    name: "holdFactor",
    min: 0,
    max: 3,
    default: 1,
    description: "ngưỡng giữ lô chờ: để trống lô khi hệ số này nhân quyền chọn của lô lớn hơn giá trị đặt ô ngay",
  },
] as const satisfies readonly PolicyParamSpec[];

export type PolicyParamName = (typeof POLICY_PARAM_SPECS)[number]["name"];

export type PolicyParams = { readonly [K in PolicyParamName]: number };

export const POLICY_PARAM_NAMES: readonly PolicyParamName[] = POLICY_PARAM_SPECS.map((s) => s.name);

function clampTo(spec: PolicyParamSpec, value: number): number {
  const v = Math.min(spec.max, Math.max(spec.min, value));
  return "integer" in spec && spec.integer ? Math.round(v) : v;
}

/** The vector of the heuristic bot. */
export const DEFAULT_POLICY_VECTOR: readonly number[] = Object.freeze(POLICY_PARAM_SPECS.map((s) => s.default));

/** Params from a vector in `POLICY_PARAM_SPECS` order, each entry clamped to its bounds. */
export function paramsFromVector(vector: readonly number[]): PolicyParams {
  if (vector.length !== POLICY_PARAM_SPECS.length) {
    throw new RangeError(`vector tham số cần ${POLICY_PARAM_SPECS.length} số, nhận ${vector.length}`);
  }
  const out: Record<string, number> = {};
  POLICY_PARAM_SPECS.forEach((spec, i) => {
    const value = vector[i] as number;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new RangeError(`tham số ${spec.name} phải là số hữu hạn, nhận ${String(value)}`);
    }
    out[spec.name] = clampTo(spec, value);
  });
  return Object.freeze(out) as PolicyParams;
}

/** The vector of `params`, in `POLICY_PARAM_SPECS` order. */
export function paramsToVector(params: PolicyParams): number[] {
  return POLICY_PARAM_NAMES.map((name) => params[name]);
}

export const DEFAULT_POLICY_PARAMS: PolicyParams = paramsFromVector(DEFAULT_POLICY_VECTOR);

/**
 * Params from JSON: a vector in spec order, or an object of named values where a missing name keeps its default.
 * An unknown name is an error, so a typo in a parameter file does not pass silently.
 */
export function parsePolicyParams(value: unknown): PolicyParams {
  if (Array.isArray(value)) return paramsFromVector(value as number[]);
  if (value === null || typeof value !== "object") {
    throw new RangeError("tham số phải là một vector số hoặc một object tên: giá trị");
  }
  const named = value as Record<string, unknown>;
  for (const name of Object.keys(named)) {
    if (!(POLICY_PARAM_NAMES as readonly string[]).includes(name)) {
      throw new RangeError(`không có tham số "${name}"; có: ${POLICY_PARAM_NAMES.join(", ")}`);
    }
  }
  return paramsFromVector(POLICY_PARAM_SPECS.map((s) => (s.name in named ? (named[s.name] as number) : s.default)));
}
