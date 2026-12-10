"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {PNG} = require("playwright-core/lib/utilsBundle");

function readPng(file) {
  return PNG.sync.read(fs.readFileSync(file));
}

function comparePng(actualPath, expectedPath, name, rgbTolerance = 0) {
  const actual = readPng(actualPath);
  const expected = readPng(expectedPath);
  assert.deepEqual([actual.width, actual.height], [expected.width, expected.height], name);
  if (actual.data.equals(expected.data)) return;
  const i = actual.data.findIndex((value, k) =>
    Math.abs(value - expected.data[k]) > (k % 4 === 3 ? 0 : rgbTolerance));
  if (i === -1) return;
  const start = i - i % 4;
  const x = (start / 4) % actual.width, y = Math.floor(start / 4 / actual.width);
  assert.deepEqual([...actual.data.subarray(start, start + 4)], [...expected.data.subarray(start, start + 4)],
    `${name} · 首个 RGBA 差异 (${x}, ${y})`);
}

async function savePng(page, output) {
  await page.locator("#export").click();
  const pending = page.waitForEvent("download");
  await page.locator("#save").click();
  await (await pending).saveAs(output);
}

module.exports = {comparePng, readPng, savePng};
