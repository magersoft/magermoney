import { describe, expect, it } from 'vitest';
import { POINTS, Water, type WaterLevels } from '@/modules/dashboard/scene/water';

const FULL: WaterLevels = { level: 160, charges: 90, colour: [0, 0.8, 0.9] };
const FRAME = 1 / 60;

/** Runs to rest; says what was seen on the way and how long it took. */
function run(water: Water, frame = FRAME, limit = 12) {
  const levels: number[] = [];
  let seconds = 0;
  while (seconds < limit) {
    const moving = water.step(frame);
    levels.push(water.level.value);
    seconds += frame;
    if (!moving) return { levels, seconds };
  }
  throw new Error('still moving');
}
const flat = (water: Water) => water.wave.every((v) => v === 0);

describe('the water in the glass', () => {
  it('is poured from the bottom up, stops at the level and never stands over it', () => {
    const water = new Water();
    water.pour(FULL);
    expect(water.level.value).toBe(0);
    const { levels, seconds } = run(water);

    expect(Math.max(...levels)).toBeLessThanOrEqual(160.01);
    expect(levels.every((v, i) => i === 0 || v >= levels[i - 1]! - 0.01)).toBe(true);
    expect(water.level.value).toBe(160);
    expect(water.charges.value).toBe(90);
    expect(water.jet.value).toBe(0);
    expect(seconds).toBeLessThan(6);
  });

  it('owes no frame at rest, and its surface is flat', () => {
    const water = new Water();
    water.rest(FULL);

    expect(water.step(FRAME)).toBe(false);
    expect(water.level.value).toBe(160);
    expect(flat(water)).toBe(true);
    expect(water.stir).toBe(0);
  });

  it('goes on from where it is when the numbers change halfway', () => {
    const water = new Water();
    water.pour(FULL);
    for (let i = 0; i < 20; i += 1) water.step(FRAME);
    const there = water.level.value;
    water.settle({ ...FULL, level: 40, charges: 40 });

    expect(water.level.value).toBe(there);
    run(water);
    expect(water.level.value).toBe(40);
  });

  it('is stirred by a finger and calms down where it was', () => {
    const water = new Water();
    water.rest(FULL);
    water.splash(0.5, 85);
    expect(water.step(FRAME)).toBe(true);
    let highest = 0;
    for (let i = 0; i < 30; i += 1) {
      water.step(FRAME);
      highest = Math.max(highest, ...water.wave.map(Math.abs));
    }
    expect(highest).toBeGreaterThan(1);
    expect(highest).toBeLessThanOrEqual(7);
    run(water);
    expect(flat(water)).toBe(true);
    expect(water.level.value).toBe(160);
  });

  it('has nothing to stir in an empty glass', () => {
    const water = new Water();
    water.rest({ ...FULL, level: 0, charges: 0 });
    water.splash(0.5, 85);

    expect(water.step(FRAME)).toBe(false);
  });

  it('looks the same at rest whatever it went through', () => {
    const [stirred, fresh] = [new Water(), new Water()];
    stirred.pour(FULL);
    stirred.splash(0.5, 60);
    for (let i = 0; i < 40; i += 1) stirred.step(0.016);
    stirred.rest(FULL);
    fresh.rest(FULL);
    expect(stirred.time).toBe(fresh.time);
    expect(Array.from(stirred.wave)).toEqual(Array.from(fresh.wave));
  });

  it('is at rest at once when it is told to be, whatever it was doing', () => {
    const water = new Water();
    water.pour(FULL);
    for (let i = 0; i < 10; i += 1) water.step(FRAME);
    water.rest({ ...FULL, level: 70 });

    expect(water.level.value).toBe(70);
    expect(water.step(FRAME)).toBe(false);
    expect(flat(water)).toBe(true);
  });

  /* A busy device holds a frame back about every tenth of a second, which is in time with the waves. */
  it.each([
    [15, 20, 15, 50],
    [8, 20, 8, 20, 46],
    [17, 17, 50],
    [33, 50],
    [4, 4, 4, 50],
  ])('is not kept moving by frames of uneven length (%i, %i, …)', (...lengths) => {
    const water = new Water();
    water.pour(FULL);
    let seconds = 0;
    for (let i = 0; water.step(lengths[i % lengths.length]! / 1000); i += 1) {
      seconds += lengths[i % lengths.length]! / 1000;
      if (seconds > 6) throw new Error('still moving');
    }
    expect(flat(water)).toBe(true);
  });

  it('keeps the light where it was when it is woken with nothing to do', () => {
    const water = new Water();
    water.rest(FULL);
    for (let i = 0; i < 5; i += 1) expect(water.step(0.016)).toBe(false);
    expect(water.time).toBe(0);
  });

  it('survives slow frames and splashes at both walls', () => {
    const water = new Water();
    water.pour(FULL);
    for (let i = 0; i < 40; i += 1) {
      water.splash(i % 2, 85);
      water.step(0.05);
    }
    expect(water.wave).toHaveLength(POINTS);
    expect(water.wave.every((v) => Number.isFinite(v) && Math.abs(v) <= 7)).toBe(true);
    run(water, 0.05);
  });
});
