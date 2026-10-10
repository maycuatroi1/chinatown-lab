/**
 * The offer composer of the play mode: on the human's trade turn, an offer is built one transfer at a time (who
 * gives, who receives, a lot, tiles from hand or money) between the human and one or two other seats. The choices
 * offered come from the human's observation: a giver's lots that the rules let it trade and the tiles in its hand,
 * which are public; money in multiples of the smallest bill. Clicking a lot on the board fills the form with it. The
 * engine checks the offer when it is sent.
 */
import { useEffect, useState } from "preact/hooks";
import type { ShopId } from "../../engine/board.ts";
import { MONEY_UNIT, partiesOf } from "../../engine/game.ts";
import type { Observation, Transfer } from "../../engine/types.ts";
import { seatLabel, shopName } from "../model/labels.ts";
import { handOf, tradableLots } from "../model/play.ts";
import { SeatTag } from "./common.tsx";
import { ShopIcon, TransferItem } from "./shop-icon.tsx";

type Kind = Transfer["kind"];

const KIND_LABELS: Readonly<Record<Kind, string>> = { lot: "Lô", tile: "Ô trên tay", money: "Tiền" };

export interface ComposerProps {
  readonly obs: Observation;
  readonly seatText: (seat: number) => string;
  readonly maxParties: number;
  readonly draft: readonly Transfer[];
  readonly onDraft: (draft: readonly Transfer[]) => void;
  /** A lot clicked on the board, with a counter so the same lot clicked twice still counts. */
  readonly picked: { readonly lot: number; readonly n: number } | null;
  readonly onSend: () => void;
  readonly onPass: () => void;
}

export function OfferComposer({ obs, seatText, maxParties, draft, onDraft, picked, onSend, onPass }: ComposerProps) {
  const human = obs.seat;
  const seats = Array.from({ length: obs.players }, (_, k) => k);
  const firstOther = (human + 1) % obs.players;
  const [from, setFrom] = useState(human);
  const [to, setTo] = useState(firstOther);
  const [kind, setKind] = useState<Kind>("lot");
  const [lot, setLot] = useState<number | null>(null);
  const [shop, setShop] = useState<ShopId | null>(null);
  const [count, setCount] = useState(1);
  const [amount, setAmount] = useState(String(MONEY_UNIT * 2));
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (picked === null) return;
    const owner = obs.lots[picked.lot - 1]?.owner ?? null;
    if (owner === null) {
      setMessage(`Lô ${picked.lot} chưa ai giữ, không giao dịch được.`);
      return;
    }
    setKind("lot");
    setFrom(owner);
    setTo(owner === human ? (to === human ? firstOther : to) : human);
    setLot(picked.lot);
    setMessage(null);
  }, [picked]);

  // Choices left for the giver: lots not in the draft yet, tiles not already given in it.
  const inDraft = new Set(draft.flatMap((t) => (t.kind === "lot" ? [t.lot] : [])));
  const lots = tradableLots(obs, from).filter((l) => !inDraft.has(l));
  const given = (s: ShopId) =>
    draft.reduce((n, t) => n + (t.kind === "tile" && t.from === from && t.shop === s ? t.count : 0), 0);
  const tiles = handOf(obs, from)
    .map((h) => ({ shop: h.shop, count: h.count - given(h.shop) }))
    .filter((h) => h.count > 0);
  const lotValue = lot !== null && lots.includes(lot) ? lot : (lots[0] ?? null);
  const tile = tiles.find((t) => t.shop === shop) ?? tiles[0] ?? null;
  const countValue = tile === null ? 1 : Math.min(Math.max(1, count), tile.count);

  const add = (event: Event) => {
    event.preventDefault();
    if (from === to) {
      setMessage("Người đưa và người nhận phải khác nhau.");
      return;
    }
    let t: Transfer;
    if (kind === "lot") {
      if (lotValue === null) {
        setMessage(`${seatLabel(from)} không có lô nào giao dịch được.`);
        return;
      }
      t = { kind: "lot", lot: lotValue, from, to };
    } else if (kind === "tile") {
      if (tile === null) {
        setMessage(`${seatLabel(from)} không còn ô nào trên tay.`);
        return;
      }
      t = { kind: "tile", shop: tile.shop, count: countValue, from, to };
    } else {
      const value = Number(amount.trim());
      if (!Number.isInteger(value) || value < MONEY_UNIT || value % MONEY_UNIT !== 0) {
        setMessage(`Số tiền phải là bội dương của ${MONEY_UNIT} (nghìn đô).`);
        return;
      }
      t = { kind: "money", amount: value, from, to };
    }
    const next = [...draft, t];
    const parties = partiesOf({ transfers: next });
    if (parties.length > maxParties) {
      setMessage(`Offer có tối đa ${maxParties} bên.`);
      return;
    }
    setMessage(null);
    onDraft(next);
  };

  const parties = partiesOf({ transfers: draft });
  const problems: string[] = [];
  if (draft.length > 0 && !parties.includes(human)) problems.push("Bạn phải là một bên của offer.");

  return (
    <section class="panel composer" aria-labelledby="composer-title" data-testid="composer">
      <div class="panel-head">
        <h2 id="composer-title">Lượt giao dịch của bạn</h2>
        <span class="muted small">
          Offer giữa bạn và một hoặc {maxParties > 2 ? "hai" : "một"} người khác, thành khi mọi bên đồng ý.
        </span>
      </div>
      <form class="composer-form" onSubmit={add}>
        <label>
          Người đưa
          <select value={String(from)} data-testid="draft-from" onChange={(e) => setFrom(Number(e.currentTarget.value))}>
            {seats.map((k) => (
              <option key={k} value={String(k)}>
                {seatText(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Người nhận
          <select value={String(to)} data-testid="draft-to" onChange={(e) => setTo(Number(e.currentTarget.value))}>
            {seats.map((k) => (
              <option key={k} value={String(k)}>
                {seatText(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Món
          <select value={kind} data-testid="draft-kind" onChange={(e) => setKind(e.currentTarget.value as Kind)}>
            {(Object.keys(KIND_LABELS) as Kind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        {kind === "lot" ? (
          <label>
            Lô
            <select
              value={lotValue === null ? "" : String(lotValue)}
              data-testid="draft-lot"
              disabled={lots.length === 0}
              onChange={(e) => setLot(Number(e.currentTarget.value))}
            >
              {lots.length === 0 ? <option value="">không có</option> : null}
              {lots.map((l) => (
                <option key={l} value={String(l)}>
                  {obs.lots[l - 1]?.shop ? `${l} (${shopName(obs.lots[l - 1]?.shop as ShopId)})` : `${l} (trống)`}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {kind === "tile" ? (
          <>
            <label>
              <span class="label-with-icon">
                Loại ô{tile === null ? null : <ShopIcon shop={tile.shop} />}
              </span>
              <select
                value={tile?.shop ?? ""}
                data-testid="draft-shop"
                disabled={tiles.length === 0}
                onChange={(e) => setShop(e.currentTarget.value)}
              >
                {tiles.length === 0 ? <option value="">không có</option> : null}
                {tiles.map((t) => (
                  <option key={t.shop} value={t.shop}>
                    {shopName(t.shop)} (có {t.count})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Số ô
              <input
                type="number"
                min={1}
                max={tile?.count ?? 1}
                value={String(countValue)}
                data-testid="draft-count"
                onInput={(e) => setCount(Number(e.currentTarget.value))}
              />
            </label>
          </>
        ) : null}
        {kind === "money" ? (
          <label>
            Số tiền (nghìn đô)
            <input
              type="number"
              min={MONEY_UNIT}
              step={MONEY_UNIT}
              value={amount}
              data-testid="draft-amount"
              onInput={(e) => setAmount(e.currentTarget.value)}
            />
          </label>
        ) : null}
        <button type="submit" class="button" data-testid="draft-add">
          Thêm vào offer
        </button>
      </form>
      {message === null ? null : (
        <p class="status error" role="alert" data-testid="draft-message">
          {message}
        </p>
      )}
      <h3>Offer đang soạn</h3>
      {draft.length === 0 ? (
        <p class="muted small">Chưa có món nào. Bấm một lô trên bàn để điền nhanh.</p>
      ) : (
        <ul class="draft-list" data-testid="draft-list">
          {draft.map((t, i) => (
            <li key={i} data-testid="draft-item">
              <SeatTag seat={t.from} /> <span aria-label="đưa cho">→</span> <SeatTag seat={t.to} />:{" "}
              <TransferItem transfer={t} />
              <button
                type="button"
                class="link-button"
                data-testid={`draft-remove-${i}`}
                onClick={() => onDraft(draft.filter((_, j) => j !== i))}
              >
                Bỏ
              </button>
            </li>
          ))}
        </ul>
      )}
      {problems.map((p) => (
        <p key={p} class="warn small">
          {p}
        </p>
      ))}
      <div class="action-row">
        <button
          type="button"
          class="button primary"
          disabled={draft.length === 0}
          data-testid="offer-send"
          onClick={onSend}
        >
          Gửi offer
        </button>
        <button type="button" class="button" data-testid="trade-pass" onClick={onPass}>
          Bỏ qua lượt
        </button>
        {draft.length === 0 ? null : (
          <button type="button" class="button" data-testid="draft-clear" onClick={() => onDraft([])}>
            Xoá offer
          </button>
        )}
      </div>
    </section>
  );
}
