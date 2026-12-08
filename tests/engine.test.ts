import { describe, expect, it } from "vitest";
import { createInitialGameState, orderMove, step, TICKS_PER_SECOND } from "../src/sim/engine";

describe("цикл симуляции M1", () => {
  it("двигает юнита по пути фиксированными тиками и завершает приказ", () => {
    const initial = createInitialGameState();
    const start = initial.units[0].pos;
    const target = { x: start.x + 3, y: start.y };
    const commanded = orderMove(initial, 1, target);

    expect(TICKS_PER_SECOND).toBe(20);
    expect(initial.units[0].target).toBeNull();
    expect(commanded.units[0].status).toBe("moving");

    let state = commanded;
    state = step(state);
    expect(state.tick).toBe(1);
    expect(state.units[0].pos.x).toBeGreaterThan(start.x);

    for (let i = 0; i < 59; i += 1) {
      state = step(state);
    }

    expect(state.tick).toBe(60);
    expect(state.units[0].status).toBe("idle");
    expect(state.units[0].target).toBeNull();
    expect(state.units[0].pos).toEqual(target);
  });

  it("доезжает до центра тайла при повторном приказе в уже занятый тайл", () => {
    const start = createInitialGameState().units[0].pos;
    const target = { x: start.x + 1, y: start.y };
    let state = orderMove(createInitialGameState(), 1, target);
    for (let i = 0; i < 6; i += 1) {
      state = step(state);
    }
    expect(state.units[0].pos.x).toBeGreaterThan(start.x);
    expect(state.units[0].pos.x).toBeLessThan(target.x);

    state = orderMove(state, 1, target);
    expect(state.units[0].status).toBe("moving");
    for (let i = 0; i < 12; i += 1) {
      state = step(state);
    }
    expect(state.units[0].status).toBe("idle");
    expect(state.units[0].pos).toEqual(target);
  });

  it("не меняет состояние при приказе в непроходимый тайл", () => {
    const state = createInitialGameState();
    expect(orderMove(state, 1, { x: 31, y: 0 })).toBe(state);
  });
});
