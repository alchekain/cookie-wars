import { describe, expect, it } from "vitest";
import { createInitialGameState } from "../src/sim/engine";
import { createFogGrid, updateFog } from "../src/sim/fog";

function indexAt(width: number, x: number, y: number): number {
  return y * width + x;
}

describe("туман войны", () => {
  it("проходит переход hidden -> visible -> explored", () => {
    const width = 5;
    const height = 5;
    const initial = createFogGrid(width, height);
    const center = indexAt(width, 2, 2);

    expect(initial[center]).toBe("hidden");

    const visible = updateFog(width, height, initial, [{ pos: { x: 2, y: 2 }, radius: 1 }]);
    expect(visible[center]).toBe("visible");
    expect(visible[indexAt(width, 2, 1)]).toBe("visible");
    expect(visible[indexAt(width, 1, 1)]).toBe("hidden");

    const explored = updateFog(width, height, visible, []);
    expect(explored[center]).toBe("explored");
    expect(explored[indexAt(width, 2, 1)]).toBe("explored");
    expect(explored[indexAt(width, 1, 1)]).toBe("hidden");
  });

  it("оставляет explored explored и снова делает его visible в радиусе обзора", () => {
    const width = 4;
    const height = 4;
    const center = indexAt(width, 1, 1);
    const visible = updateFog(width, height, createFogGrid(width, height), [
      { pos: { x: 1, y: 1 }, radius: 0 },
    ]);
    const explored = updateFog(width, height, visible, []);
    expect(explored[center]).toBe("explored");

    const stillExplored = updateFog(width, height, explored, [
      { pos: { x: 3, y: 3 }, radius: 0 },
    ]);
    expect(stillExplored[center]).toBe("explored");

    const visibleAgain = updateFog(width, height, explored, [
      { pos: { x: 1, y: 1 }, radius: 0 },
    ]);
    expect(visibleAgain[center]).toBe("visible");
  });

  it("создаёт независимый туман для обеих фракций в стартовом состоянии", () => {
    const state = createInitialGameState();
    const [dogsStart, catsStart] = state.map.startPositions;
    const dogsIndex = indexAt(state.map.width, dogsStart.x, dogsStart.y);
    const catsIndex = indexAt(state.map.width, catsStart.x, catsStart.y);

    expect(state.fog.dogs[dogsIndex]).toBe("visible");
    expect(state.fog.dogs[catsIndex]).toBe("hidden");
    expect(state.fog.cats[catsIndex]).toBe("visible");
    expect(state.fog.cats[dogsIndex]).toBe("hidden");
  });
});
