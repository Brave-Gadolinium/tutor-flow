import { describe, expect, it } from "vitest";
import { trailingHomeworkStreak } from "../../backend/src/rewards/service";

/** T16: критерий «три подряд» зависит от порядка заданий; количество проверенных само по себе его не открывает. */
describe("T16: серия проверенных домашних заданий", () => {
  it("трогает только непрерывный хвост хронологии", () => {
    expect(trailingHomeworkStreak([{ rewarded: true }, { rewarded: true }, { rewarded: false }, { rewarded: true }])).toBe(1);
    expect(trailingHomeworkStreak([{ rewarded: true }, { rewarded: true }, { rewarded: false }])).toBe(0);
  });
  it("три последовательных открывают серию, четыре продолжают её", () => {
    expect(trailingHomeworkStreak([{ rewarded: true }, { rewarded: true }, { rewarded: true }])).toBe(3);
    expect(trailingHomeworkStreak([{ rewarded: true }, { rewarded: false }, { rewarded: true }, { rewarded: true }, { rewarded: true }])).toBe(3);
  });
  it("пустой список и отсутствие проверенных дают ноль", () => {
    expect(trailingHomeworkStreak([])).toBe(0);
    expect(trailingHomeworkStreak([{ rewarded: false }, { rewarded: false }])).toBe(0);
  });
});
