import { expect, test } from 'bun:test';
import { Playhead } from '../projects/geometry/stock-playback.ts';

test('sampling frequency, hitches and repeated pause intervals do not move the playhead', () => {
  for (const hz of [30,60,120,144]) {
    const clock = new Playhead(2.5);
    clock.seek(.123456);
    clock.play(100);
    for (let i=1; i<=hz/2; i++) {
      expect(clock.at(100+i*1000/hz)).toBeCloseTo(.123456+i/hz, 10);
    }
    clock.pause(600);
    expect(clock.at(2600)).toBeCloseTo(.623456,10);
    clock.play(2600);
    clock.pause(2600+1000/60);
    expect(clock.at(5000)).toBeCloseTo(.623456+1/60,10);
    clock.play(5000);
    expect(clock.at(10200)).toBeCloseTo(.823456+1/60,10);
  }
});

test('manual inspection includes the last pose and playback wraps in either direction', () => {
  const clock = new Playhead(2.5);
  clock.seek(2.5);
  expect(clock.at(0)).toBe(2.5);
  clock.play(100);
  expect(clock.at(50)).toBe(2.5); // a queued frame can predate the click
  expect(clock.at(200)).toBeCloseTo(.1,10);
  clock.changeRate(-2,200);
  expect(clock.at(300)).toBeCloseTo(2.4,10);
  clock.changeRate(.5,300);
  expect(clock.at(700)).toBeCloseTo(.1,10);
  clock.seek(0);
  expect(clock.playing).toBe(false);
  expect(clock.at(800)).toBe(0);
});

test('wind time stays continuous through repeated scrub windows and reverse', () => {
  const clock = new Playhead();
  clock.play(0);
  for (const ms of [9999,10000,10001,19999,20000,20001]) {
    expect(clock.at(ms)).toBe(ms/1000);
  }
  clock.changeRate(-1,20001);
  expect(clock.at(41001)).toBeCloseTo(-.999,10);
});
