import { describe, expect, it } from "vitest";
import { Rational } from "../src/valuation/rational.ts";

describe("Rational", () => {
  it("keeps fractions reduced with a positive denominator", () => {
    const x = Rational.fraction(6, -4);
    expect([x.num, x.den]).toEqual([-3n, 2n]);
    expect(x.toString()).toBe("-3/2");
    expect(Rational.fraction(0, -7).toString()).toBe("0");
    expect(Rational.fraction(10, 5).isInteger()).toBe(true);
  });

  it("parses integers, fractions and decimals exactly", () => {
    expect(Rational.parse("280/3").toString()).toBe("280/3");
    expect(Rational.parse("-40").toString()).toBe("-40");
    expect(Rational.parse("0.7").toString()).toBe("7/10");
    expect(Rational.parse("-1.25").toString()).toBe("-5/4");
    expect(Rational.parse("12/8").toString()).toBe("3/2");
    expect(() => Rational.parse("1/0")).toThrow(RangeError);
    expect(() => Rational.parse("abc")).toThrow(RangeError);
    expect(() => Rational.of(0.1)).toThrow(RangeError);
  });

  it("does exact arithmetic and comparison", () => {
    const third = Rational.fraction(1, 3);
    expect(third.add(third).add(third).eq(1)).toBe(true);
    expect(Rational.of(200).sub(Rational.fraction(-40, 3)).div(Rational.fraction(4, 3)).toString()).toBe("160");
    expect(third.mul(-3).toString()).toBe("-1");
    expect(third.lt("1/2") && third.gt("0.3") && third.le(third) && third.ge(third)).toBe(true);
    expect(third.cmp("2/6")).toBe(0);
    expect(Rational.sum(["1/2", "1/3", "1/6"]).eq(1)).toBe(true);
    expect(Rational.min("1/2", "1/3", 1).toString()).toBe("1/3");
    expect(Rational.max("1/2", "1/3", -1).toString()).toBe("1/2");
    expect(() => third.div(0)).toThrow(RangeError);
    expect(third.neg().abs().eq(third)).toBe(true);
    expect([third.sign(), Rational.ZERO.sign(), third.neg().sign()]).toEqual([1, 0, -1]);
  });

  it("rounds toward minus and plus infinity", () => {
    expect([Rational.parse("355/2").floor(), Rational.parse("355/2").ceil()]).toEqual([177n, 178n]);
    expect([Rational.parse("-355/2").floor(), Rational.parse("-355/2").ceil()]).toEqual([-178n, -177n]);
    expect([Rational.of(5).floor(), Rational.of(5).ceil()]).toEqual([5n, 5n]);
    expect(Rational.parse("355/2").toNumber()).toBe(177.5);
    expect(JSON.stringify({ p: Rational.parse("486/29") })).toBe('{"p":"486/29"}');
  });
});
