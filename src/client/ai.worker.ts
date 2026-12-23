// Dedicated Web Worker so Medium/Hard AI search never blocks main-thread rendering or input.
import type { Color, GameState } from '../shared/types';
import { aiPick } from './ai';
import type { Difficulty } from './types';

export interface AiWorkerRequest {
  reqId: number;
  state: GameState;
  color: Color;
  lv: Difficulty;
  mainNow: number;
}

export interface AiWorkerResponse {
  reqId: number;
  move: [number, number] | null;
}

const workerScope = self as unknown as {
  onmessage: ((e: MessageEvent<AiWorkerRequest>) => void) | null;
  postMessage: (msg: AiWorkerResponse) => void;
};

workerScope.onmessage = (e: MessageEvent<AiWorkerRequest>) => {
  const { reqId, state, color, lv, mainNow } = e.data;
  // Translate main-thread performance.now() timestamps into this worker's clock origin
  const workerNow = performance.now();
  const shift = workerNow - mainNow;
  state.ready.w = state.ready.w > mainNow ? state.ready.w + shift : 0;
  state.ready.b = state.ready.b > mainNow ? state.ready.b + shift : 0;
  for (const k of Object.keys(state.rec)) {
    const sq = Number(k);
    if (state.rec[sq] > mainNow) {
      state.rec[sq] = state.rec[sq] + shift;
    } else {
      delete state.rec[sq];
    }
  }
  const move = aiPick(state, color, lv);
  workerScope.postMessage({ reqId, move });
};
