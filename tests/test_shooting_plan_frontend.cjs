"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  parseFoods,
  portionLabels,
  estimatePlan,
} = require("../annotation_app/static/shooting-plan.js");

function payload(changes = {}) {
  return {
    foods: ["鸡翅", "土豆"],
    containers: ["无", "玻璃容器"],
    accessories: ["无", "烤盘"],
    rack_level_min: 1,
    rack_level_max: 3,
    portion_count: 3,
    photos_per_case: 5,
    target_per_food: null,
    ...changes,
  };
}

test("food-list parsing removes duplicate names and blank lines", () => {
  assert.deepEqual(parseFoods(" 鸡翅 \n\n土豆\n鸡翅\n 土豆 \n玉米"), [
    "鸡翅", "土豆", "玉米",
  ]);
});

test("three portions use 小中大; other counts keep numeric order", () => {
  assert.deepEqual(portionLabels(3), ["小", "中", "大"]);
  assert.deepEqual(portionLabels(5), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(portionLabels(12), Array.from({ length: 12 }, (_, i) => String(i + 1)));
});

test("blank target estimates every layer and every complete case for each food", () => {
  const estimate = estimatePlan(payload());
  assert.equal(estimate.food_count, 2);
  assert.equal(estimate.cases_per_food, 36);
  assert.equal(estimate.available_per_food, 180);
  assert.equal(estimate.selected_per_food, 180);
  assert.equal(estimate.total_photos, 360);
  assert.equal(estimate.sampled, false);
});

test("target is a per-food count and need not be a multiple of case size", () => {
  const estimate = estimatePlan(payload({ target_per_food: 7 }));
  assert.equal(estimate.selected_per_food, 7);
  assert.equal(estimate.total_photos, 14);
  assert.equal(estimate.sampled, true);
});

test("an explicit target equal to capacity keeps all tasks", () => {
  const estimate = estimatePlan(payload({ target_per_food: 180 }));
  assert.equal(estimate.selected_per_food, 180);
  assert.equal(estimate.total_photos, 360);
  assert.equal(estimate.sampled, false);
});

test("layer zero is a valid inclusive range endpoint", () => {
  const estimate = estimatePlan(payload({
    foods: ["包子"], containers: ["无"], accessories: ["烤盘"],
    rack_level_min: 0, rack_level_max: 0, portion_count: 5, photos_per_case: 2,
  }));
  assert.equal(estimate.cases_per_food, 5);
  assert.equal(estimate.available_per_food, 10);
  assert.equal(estimate.total_photos, 10);
});
