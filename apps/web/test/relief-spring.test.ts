import { describe, expect, it } from 'vitest';
import { SEAT, SETTLE, Spring } from '@/shared/relief/engine/spring';

function run(spring: Spring, frame = 1 / 60, limit = 5) {
  const seen: number[] = [];
  let seconds = 0;
  while (!spring.resting && seconds < limit) {
    spring.step(frame);
    seen.push(spring.value);
    seconds += frame;
  }
  return { seen, seconds };
}

describe('the spring a layer moves on', () => {
  it('comes to rest exactly on its target, so drawing can stop', () => {
    const s = new Spring(0, 0.05);
    s.target = 100;
    const { seconds } = run(s);

    expect(s.value).toBe(100);
    expect(s.velocity).toBe(0);
    expect(seconds).toBeLessThan(1.2);
  });

  it('settles without passing its place, and seats by passing it once', () => {
    const settle = new Spring(0, 0.05, SETTLE);
    settle.target = 100;
    expect(Math.max(...run(settle).seen)).toBeLessThanOrEqual(100.01);

    const seat = new Spring(0, 0.05, SEAT);
    seat.target = 100;
    const top = Math.max(...run(seat).seen);
    expect(top).toBeGreaterThan(101);
    expect(top).toBeLessThan(106);
  });

  it('survives a frame that took far too long', () => {
    const s = new Spring(0, 0.05);
    s.target = 100;
    s.step(0.5);

    expect(Number.isFinite(s.value)).toBe(true);
    expect(s.value).toBeLessThanOrEqual(100.01);
  });

  it('keeps its speed when it is sent somewhere else halfway', () => {
    const s = new Spring(0, 0.05);
    s.target = 100;
    s.step(0.08);
    const speed = s.velocity;
    s.target = 0;

    expect(speed).toBeGreaterThan(0);
    expect(s.velocity).toBe(speed);
  });
});
