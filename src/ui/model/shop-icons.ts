/**
 * Pictograms of the shop types, drawn for this lab on a 24 x 24 grid in one colour (`currentColor`), so they follow
 * the theme and the tile they sit on. Original drawings, not the board game's artwork, and nothing is loaded: the
 * component inlines the paths as SVG.
 *
 * Keyed by the shop ids of rules/rules.json. The ids, names and sizes stay in the spec: the UI walks `SHOP_IDS` and
 * asks this table for a drawing, and a type the spec adds without a drawing gets `FALLBACK_ICON` (a shop front)
 * until one is drawn. `tests/ui-model.test.ts` checks that every type of the spec has a drawing of its own.
 * Pure data: no DOM, so Node tests cover it.
 */

/** One shape of a pictogram: filled (holes by the even-odd rule when `evenodd`), or a line of width `stroke`. */
export interface IconPart {
  readonly d: string;
  readonly stroke?: number;
  readonly evenodd?: boolean;
}

export interface ShopIconDrawing {
  /** What the drawing shows, for the docs and the tests; the accessible name is the shop's name from the spec. */
  readonly subject: string;
  readonly parts: readonly IconPart[];
}

/** Side of the square grid every path is drawn on. */
export const ICON_GRID = 24;

/** A circle as a path, so a hole can sit in the same path as the shape around it. */
function circle(cx: number, cy: number, r: number): string {
  const n = (v: number) => String(Math.round(v * 1000) / 1000);
  return `M${n(cx + r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx - r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 0 ${n(cx + r)} ${n(cy)}Z`;
}

const DRAWINGS: Readonly<Record<string, ShopIconDrawing>> = {
  photo: {
    subject: "máy ảnh",
    parts: [
      {
        evenodd: true,
        d:
          "M3.5 7.5H7.3L8.9 5Q9.3 4.4 10 4.4H14Q14.7 4.4 15.1 5L16.7 7.5H20.5Q22 7.5 22 9V18.5Q22 20 20.5 20H3.5" +
          "Q2 20 2 18.5V9Q2 7.5 3.5 7.5Z" +
          circle(12, 13.6, 4.7) +
          circle(18.6, 10.3, 0.95),
      },
      { d: circle(12, 13.6, 3) },
      { d: "M4 7.5V6.4Q4 5.9 4.5 5.9H6Q6.5 5.9 6.5 6.4V7.5Z" },
    ],
  },
  tea_house: {
    subject: "ấm trà",
    parts: [
      { d: circle(11, 4.6, 1.4) },
      { d: "M6.8 9Q7 6.4 11 6.2Q15 6.4 15.2 9Z" },
      { d: "M4.5 10H17.5Q18.2 10 18.2 10.8Q18.2 16 15.5 18.6Q14 20 11 20Q8 20 6.5 18.6Q3.8 16 3.8 10.8Q3.8 10 4.5 10Z" },
      { d: "M5 14.8Q2.4 14 1.7 10", stroke: 2.2 },
      { d: "M17.6 11.6Q21.6 11.4 21.2 14.4Q20.8 17 16.8 17.4", stroke: 2 },
    ],
  },
  sea_food: {
    subject: "con cua",
    parts: [
      { d: "M5.4 15A6.6 4.4 0 1 0 18.6 15A6.6 4.4 0 1 0 5.4 15Z" },
      { d: "M4.6 6.4L5.95 4.06A2.7 2.7 0 1 1 3.25 4.06Z" },
      { d: "M19.4 6.4L20.75 4.06A2.7 2.7 0 1 1 18.05 4.06Z" },
      { d: "M5.4 8.6L7.6 11.6M18.6 8.6L16.4 11.6", stroke: 1.8 },
      { d: "M10.2 11L9.7 8.6M13.8 11L14.3 8.6", stroke: 1.2 },
      { d: circle(9.6, 8.1, 1.1) + circle(14.4, 8.1, 1.1) },
      {
        d: "M5.8 14L2.4 12.6M5.6 16.2L2.2 16.4M6.6 18.2L3.4 20M18.2 14L21.6 12.6M18.4 16.2L21.8 16.4M17.4 18.2L20.6 20",
        stroke: 1.6,
      },
    ],
  },
  jewellery: {
    subject: "viên kim cương",
    parts: [
      {
        d:
          "M7 4H9.1L7.6 8.8H2.4ZM10.3 4H13.7L15.2 8.8H8.8ZM14.9 4H17L21.6 8.8H16.4Z" +
          "M2.5 10H7.4L11.3 20.2ZM8.7 10H15.3L12 19.6ZM16.6 10H21.5L12.7 20.2Z",
      },
    ],
  },
  tropical_fish: {
    subject: "cá thần tiên có sọc",
    parts: [
      { evenodd: true, d: "M7.6 7.353A6.5 5 0 0 0 7.6 16.647Z" + circle(5.6, 10.9, 1.05) },
      { d: "M9 7.06A6.5 5 0 0 1 11.6 7.154V16.846A6.5 5 0 0 1 9 16.94Z" },
      { d: "M13 7.564A6.5 5 0 0 1 13 16.436Z" },
      { d: "M9.2 7.2Q11.8 1.6 15.6 2Q13.8 4.8 13.6 7.8ZM9.2 16.8Q11.8 22.4 15.6 22Q13.8 19.2 13.6 16.2Z" },
      { d: "M16 12L21.6 7.4Q20.4 12 21.6 16.6Z" },
    ],
  },
  florist: {
    subject: "bông hoa có cuống và lá",
    parts: [
      {
        d:
          circle(12, 3.7, 2.5) +
          circle(15.899, 6.533, 2.5) +
          circle(14.41, 11.117, 2.5) +
          circle(9.59, 11.117, 2.5) +
          circle(8.101, 6.533, 2.5) +
          circle(12, 7.8, 1.1),
      },
      { d: "M12 13.6V22", stroke: 1.8 },
      { d: "M12 19.2Q7 19.6 6.3 15Q10.6 14.8 12 19.2ZM12 17.6Q16.9 17.8 17.7 13.4Q13.4 13.2 12 17.6Z" },
    ],
  },
  take_out: {
    subject: "hộp giấy đựng đồ ăn mang đi, có quai",
    parts: [
      { evenodd: true, d: "M4.4 9.4H19.6L17.6 21H6.4ZM11.2 9.4L12 14L12.8 9.4Z" },
      { d: "M4.6 8.4L8 4.6L11.2 8.4ZM12.8 8.4L16 4.6L19.4 8.4Z" },
      { d: "M8 4.6Q12 0.6 16 4.6", stroke: 1.4 },
    ],
  },
  laundry: {
    subject: "máy giặt",
    parts: [
      {
        evenodd: true,
        d:
          "M5 2.5H19Q21 2.5 21 4.5V6.8H3V4.5Q3 2.5 5 2.5Z" +
          circle(6.6, 4.65, 1.05) +
          circle(9.6, 4.65, 0.7) +
          "M13.6 3.9H18.2Q18.6 3.9 18.6 4.3V5Q18.6 5.4 18.2 5.4H13.6Q13.2 5.4 13.2 5V4.3Q13.2 3.9 13.6 3.9Z",
      },
      { evenodd: true, d: "M3 8.2H21V19.5Q21 21.5 19 21.5H5Q3 21.5 3 19.5Z" + circle(12, 14.6, 5.3) },
      { d: "M8.36 13.9Q9.3 12.9 10.2 13.9T12 13.9T13.8 13.9T15.64 13.9A3.7 3.7 0 1 1 8.36 13.9Z" },
    ],
  },
  dim_sum: {
    subject: "hai bánh bao trong xửng hấp đang bốc hơi",
    parts: [
      {
        evenodd: true,
        d:
          "M2.6 15.2A4.6 4.6 0 0 1 11.8 15.2ZM6.7 11.5Q4.6 12.6 4.8 14.6H5.6Q5.4 12.8 7.1 11.8Z" +
          "M7.7 11.5Q9.8 12.6 9.6 14.6H8.8Q9 12.8 7.3 11.8Z",
      },
      {
        evenodd: true,
        d:
          "M12.2 15.2A4.6 4.6 0 0 1 21.4 15.2ZM16.3 11.5Q14.2 12.6 14.4 14.6H15.2Q15 12.8 16.7 11.8Z" +
          "M17.3 11.5Q19.4 12.6 19.2 14.6H18.4Q18.6 12.8 16.9 11.8Z",
      },
      { d: "M6.2 10.9Q7.2 9 8.2 10.9ZM15.8 10.9Q16.8 9 17.8 10.9Z" },
      {
        evenodd: true,
        d:
          "M3.2 16.2H20.8Q22 16.2 22 17.4V20.2Q22 21.4 20.8 21.4H3.2Q2 21.4 2 20.2V17.4Q2 16.2 3.2 16.2Z" +
          "M6.1 17.2H7V20.4H6.1ZM9.6 17.2H10.5V20.4H9.6ZM13.5 17.2H14.4V20.4H13.5ZM17 17.2H17.9V20.4H17Z",
      },
      { d: "M12 8.8Q11 7.6 12 6.4Q13 5.2 12 4Q11 2.8 12 1.6", stroke: 1.3 },
    ],
  },
  antiques: {
    subject: "bình gốm cổ hai quai",
    parts: [
      { d: "M8.6 2.4H15.4Q16 2.4 16 3V3.6Q16 4.2 15.4 4.2H8.6Q8 4.2 8 3.6V3Q8 2.4 8.6 2.4Z" },
      {
        evenodd: true,
        d: "M10 4.2H14V6.8Q18.6 9 18.6 13.8Q18.6 17.8 14.8 20H9.2Q5.4 17.8 5.4 13.8Q5.4 9 10 6.8ZM6.2 12.6H17.8V13.6H6.2Z",
      },
      { d: "M8.8 20H15.2L15.8 21.6H8.2Z" },
      { d: "M10 5.4Q4.6 4.8 5.6 11.2M14 5.4Q19.4 4.8 18.4 11.2", stroke: 1.7 },
    ],
  },
  factory: {
    subject: "nhà máy có ống khói",
    parts: [
      {
        evenodd: true,
        d:
          "M2 21.5V12L7 8.6V12L12 8.6V12L17 8.6V12H18.2V3H21.2V12H22V21.5Z" +
          "M4.6 14.6H7.4V17.4H4.6ZM10.6 14.6H13.4V17.4H10.6ZM16.6 14.6H19.4V17.4H16.6Z",
      },
    ],
  },
  restaurant: {
    subject: "bát mì và đôi đũa",
    parts: [
      { evenodd: true, d: "M2.5 11.5H21.5Q21.3 17.6 15.6 19.4H8.4Q2.7 17.6 2.5 11.5ZM3.2 12.7H20.8V13.5H3.2Z" },
      { d: "M8.8 20.2H15.2L14.6 21.8H9.4Z" },
      { d: "M5.6 10.7Q8.2 7.6 12 8Q15.8 7.6 18.4 10.7Z" },
      { d: "M13 9.6L21.2 2.4M10.6 9.4L17.6 1.8", stroke: 1.6 },
    ],
  },
};

/** A shop front under an awning, for a shop type of the spec that has no drawing yet. */
export const FALLBACK_ICON: ShopIconDrawing = {
  subject: "mặt tiền cửa hàng",
  parts: [
    { d: "M3 9L4.5 4H19.5L21 9Z" },
    { evenodd: true, d: "M4.5 10.5H19.5V20.5H4.5ZM10 13.5H14V20.5H10Z" },
  ],
};

/** Whether `id` has a drawing of its own. */
export function hasShopIcon(id: string): boolean {
  return Object.hasOwn(DRAWINGS, id);
}

/** The drawing of a shop type, or the shop front for a type without one. */
export function shopIcon(id: string): ShopIconDrawing {
  return hasShopIcon(id) ? (DRAWINGS[id] as ShopIconDrawing) : FALLBACK_ICON;
}
