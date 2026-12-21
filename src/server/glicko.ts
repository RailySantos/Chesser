// Glicko-1 (Glickman 1999), one game per rating period.
// q = ln(10)/400, g(RD) = 1 / sqrt(1 + 3*q^2*RD^2 / pi^2),
// E = 1 / (1 + 10^(-g(RDj)*(r - rj)/400)), d^2 = 1 / (q^2 * g^2 * E * (1 - E)),
// r' = r + q / (1/RD^2 + 1/d^2) * g * (s - E), RD' = sqrt(1 / (1/RD^2 + 1/d^2)).

export interface GlickoRating {
  rating: number;
  rd: number;
}

export interface GlickoPlayerInput extends GlickoRating {
  last?: number;
}

const Q = Math.log(10) / 400;
const C = 34.6;
const MIN_RD = 30;
const MAX_RD = 350;

export const INIT: Readonly<GlickoRating> = {
  rating: 1500,
  rd: 350,
};

export function g(rd: number): number {
  return 1 / Math.sqrt(1 + (3 * Q * Q * rd * rd) / (Math.PI * Math.PI));
}

export function E(r: number, rj: number, rdj: number): number {
  return 1 / (1 + Math.pow(10, (-g(rdj) * (r - rj)) / 400));
}

// RD grows with inactivity (1 period = 1 day)
export function inflate(rd: number, last: number, now: number = Date.now()): number {
  return Math.min(MAX_RD, Math.sqrt(rd * rd + C * C * Math.max(0, (now - last) / 864e5)));
}

export function prep(p: GlickoPlayerInput, now: number = Date.now()): GlickoRating {
  return {
    rating: p.rating,
    rd: inflate(p.rd, p.last ?? now, now),
  };
}

export function update(me: GlickoRating, opp: GlickoRating, score: number): GlickoRating {
  const gj = g(opp.rd);
  const e = E(me.rating, opp.rating, opp.rd);
  const d2 = 1 / (Q * Q * gj * gj * e * (1 - e));
  const den = 1 / (me.rd * me.rd) + 1 / d2;
  return {
    rating: me.rating + (Q / den) * gj * (score - e),
    rd: Math.max(MIN_RD, Math.sqrt(1 / den)),
  };
}
