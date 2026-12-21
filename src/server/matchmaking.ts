// Global 1v1 matchmaking queue with adaptive Elo widening and move packet deduplication.
import type { GameMode } from '../shared/types';

export type { GameMode };

export const ALLOWED_COOLDOWNS = [500, 1000, 1500, 2000, 3000] as const;
export type AllowedCooldown = (typeof ALLOWED_COOLDOWNS)[number];

export const DEFAULT_COOLDOWN: AllowedCooldown = 1000;

export function normalizeCooldown(cd?: number): AllowedCooldown {
  if (
    typeof cd === 'number' &&
    Number.isFinite(cd) &&
    (ALLOWED_COOLDOWNS as readonly number[]).includes(cd)
  ) {
    return cd as AllowedCooldown;
  }
  return DEFAULT_COOLDOWN;
}

export function normalizeGameMode(m?: string): GameMode {
  return typeof m === 'string' && m.trim().toLowerCase() === 'supreme'
    ? 'supreme'
    : 'classic';
}

export interface QueueEntry {
  id: string;
  rating: number;
  mode: GameMode;
  cdMs: number;
  ranked: boolean;
  joinedAt: number;
}

export type BlockChecker = (aId: string, bId: string) => boolean;

const BASE_ELO_GAP = 150;
const ELO_STEP_PER_5S = 100;
const ELO_STEP_INTERVAL_MS = 5000;
const MAX_ELO_GAP = 1200;

/**
 * Adaptive Elo window: starts at +/-150 Elo and widens smoothly (+100 per 5s),
 * capped at +/-1200 Elo after ~52.5s.
 */
export function allowedEloGap(waitMs: number): number {
  const clampedWait = Math.max(0, waitMs);
  const gap = BASE_ELO_GAP + (clampedWait / ELO_STEP_INTERVAL_MS) * ELO_STEP_PER_5S;
  return Math.min(MAX_ELO_GAP, Math.round(gap));
}

export class MatchQueue {
  private readonly entries = new Map<string, QueueEntry>();

  public enqueue(
    rawEntry: QueueEntry,
    isBlocked: BlockChecker = () => false,
    now: number = Date.now()
  ): [QueueEntry, QueueEntry] | null {
    const entry: QueueEntry = {
      id: rawEntry.id,
      rating: rawEntry.rating,
      mode: normalizeGameMode(rawEntry.mode),
      cdMs: normalizeCooldown(rawEntry.cdMs),
      ranked: Boolean(rawEntry.ranked),
      joinedAt: rawEntry.joinedAt || now,
    };

    // Prevent duplicate queue entries for the same playerId
    this.entries.delete(entry.id);

    const best = this.findBestMatch(entry, now, isBlocked);
    if (best) {
      this.entries.delete(best.id);
      return [entry, best];
    }

    this.entries.set(entry.id, entry);
    return null;
  }

  public sweep(
    now: number = Date.now(),
    isBlocked: BlockChecker = () => false
  ): [QueueEntry, QueueEntry][] {
    const pairs: [QueueEntry, QueueEntry][] = [];
    const ordered = Array.from(this.entries.values()).sort(
      (a, b) => a.joinedAt - b.joinedAt
    );
    const matchedIds = new Set<string>();

    for (const a of ordered) {
      if (matchedIds.has(a.id)) continue;

      let best: QueueEntry | null = null;
      let bestDiff = Infinity;

      for (const b of ordered) {
        if (b.id === a.id || matchedIds.has(b.id)) continue;
        if (!this.isCompatible(a, b, now, isBlocked)) continue;

        const diff = Math.abs(a.rating - b.rating);
        if (
          diff < bestDiff ||
          (diff === bestDiff && best !== null && b.joinedAt < best.joinedAt)
        ) {
          best = b;
          bestDiff = diff;
        }
      }

      if (best) {
        matchedIds.add(a.id);
        matchedIds.add(best.id);
        this.entries.delete(a.id);
        this.entries.delete(best.id);
        pairs.push([a, best]);
      }
    }

    return pairs;
  }

  public remove(playerId: string): boolean {
    return this.entries.delete(playerId);
  }

  public has(playerId: string): boolean {
    return this.entries.has(playerId);
  }

  public get(playerId: string): QueueEntry | undefined {
    return this.entries.get(playerId);
  }

  public size(): number {
    return this.entries.size;
  }

  public clear(): void {
    this.entries.clear();
  }

  private isCompatible(
    a: QueueEntry,
    b: QueueEntry,
    now: number,
    isBlocked: BlockChecker
  ): boolean {
    if (a.id === b.id) return false;
    if (a.mode !== b.mode || a.cdMs !== b.cdMs || a.ranked !== b.ranked) {
      return false;
    }
    if (isBlocked(a.id, b.id) || isBlocked(b.id, a.id)) {
      return false;
    }
    const maxGap = Math.max(
      allowedEloGap(now - a.joinedAt),
      allowedEloGap(now - b.joinedAt)
    );
    return Math.abs(a.rating - b.rating) <= maxGap;
  }

  private findBestMatch(
    entry: QueueEntry,
    now: number,
    isBlocked: BlockChecker
  ): QueueEntry | null {
    let best: QueueEntry | null = null;
    let bestDiff = Infinity;

    for (const candidate of this.entries.values()) {
      if (!this.isCompatible(entry, candidate, now, isBlocked)) continue;
      const diff = Math.abs(entry.rating - candidate.rating);
      if (
        diff < bestDiff ||
        (diff === bestDiff && best !== null && candidate.joinedAt < best.joinedAt)
      ) {
        best = candidate;
        bestDiff = diff;
      }
    }

    return best;
  }
}

/**
 * Tracks recent `clientMoveId` strings per room/player key (FIFO bounded set)
 * so duplicate or retried WebSocket move packets cannot execute the same move twice.
 */
export class MoveDeduplicator {
  private readonly seenByKey = new Map<string, Set<string>>();
  private readonly maxPerKey: number;

  constructor(maxPerKey = 64) {
    this.maxPerKey = Math.max(1, maxPerKey);
  }

  public makeKey(roomCode: string, playerId: string): string {
    return `${roomCode}:${playerId}`;
  }

  /**
   * Returns `true` if `clientMoveId` was already processed for `key`.
   * Otherwise records it and returns `false`.
   * Empty/undefined IDs are treated as non-duplicates (not recorded).
   */
  public checkAndRecord(key: string, clientMoveId?: string | null): boolean {
    if (typeof clientMoveId !== 'string') return false;
    const id = clientMoveId.trim();
    if (!id) return false;

    let set = this.seenByKey.get(key);
    if (!set) {
      set = new Set<string>();
      this.seenByKey.set(key, set);
    }

    if (set.has(id)) {
      return true;
    }

    if (set.size >= this.maxPerKey) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) {
        set.delete(oldest);
      }
    }

    set.add(id);
    return false;
  }

  public has(key: string, clientMoveId: string): boolean {
    const set = this.seenByKey.get(key);
    return set ? set.has(clientMoveId) : false;
  }

  public clearKey(key: string): void {
    this.seenByKey.delete(key);
  }

  public clearRoom(roomCode: string): void {
    const prefix = `${roomCode}:`;
    for (const key of this.seenByKey.keys()) {
      if (key.startsWith(prefix)) {
        this.seenByKey.delete(key);
      }
    }
  }
}
