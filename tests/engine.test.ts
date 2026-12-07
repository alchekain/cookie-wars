import { describe, expect, it } from "vitest";
import { createInitialGameState, orderMove, step, TICKS_PER_SECOND } from "../src/sim/engine";

describe("цикл симуляции M1", () => {
  it("двигает юнита по пути фиксированными тиками и завершает приказ", () => {
    const initial = createInitialGameState();
    const commanded = orderMove(initial, 1, { x: 8, y: 5 });

    expect(TICKS_PER_SECOND).toBe(20);
    expect(initial.units[0].target).toBeNull();
    expect(commanded.units[0].status).toBe("moving");

    let state = commanded;
    state = step(state);
    expect(state.tick).toBe(1);
    expect(state.units[0].pos.x).toBeGreaterThan(5);

    for (let i = 0; i < 39; i += 1) {
      state = step(state);
    }

    expect(state.tick).toBe(40);
    expect(state.units[0].status).toBe("idle");
    expect(state.units[0].target).toBeNull();
    expect(state.units[0].pos).toEqual({ x: 8, y: 5 });
  });

  it("доезжает до центра тайла при повторном приказе в уже занятый тайл", () => {
    let state = orderMove(createInitialGameState(), 1, { x: 6, y: 5 });
    for (let i = 0; i < 6; i += 1) {
      state = step(state);
    }
    expect(state.units[0].pos.x).toBeGreaterThan(5.5);
    expect(state.units[0].pos.x).toBeLessThan(6);

    state = orderMove(state, 1, { x: 6, y: 5 });
    expect(state.units[0].status).toBe("moving");
    for (let i = 0; i < 6; i += 1) {
      state = step(state);
    }
    expect(state.units[0].status).toBe("idle");
    expect(state.units[0].pos).toEqual({ x: 6, y: 5 });
  });

  it("не меняет состояние при приказе в непроходимый тайл", () => {
    const state = createInitialGameState();
    expect(orderMove(state, 1, { x: 31, y: 0 })).toBe(state);
  });
});
