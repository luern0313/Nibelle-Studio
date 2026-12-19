"use strict";
const {gpuAvailable}=require("./tests/gpu-view.cjs");
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {execFileSync} = require("node:child_process");
const {chromium} = require("playwright");
const {PNG} = require("playwright-core/lib/utilsBundle");
const {launchOptions} = require("./cli/renderer.cjs");
const {comparePng, savePng} = require("./tests/studio-png.cjs");

function fixture(dir, mode) {
  const venv = path.join(__dirname, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const python = process.env.NIBELLE_TEST_PYTHON || (fs.existsSync(venv) ? venv : "python");
  const helper = path.join(__dirname, "tests/test_named_inputs.py");
  return JSON.parse(execFileSync(python, ["-X", "utf8", helper, mode, dir], {encoding: "utf8"}));
}

async function expectHarborPixel(page, x, rgb) {
  await page.waitForFunction(() => document.querySelector("#view").dataset.quality === "exact");
  const paper = await page.locator("#paper").boundingBox();
  const clip = {x: Math.floor(paper.x + (x + 0.5) * paper.width / 1120),
    y: Math.floor(paper.y + 100.5 * paper.height / 256), width: 1, height: 1};
  const pixel = PNG.sync.read(await page.screenshot({clip})).data;
  assert.deepEqual([...pixel], [...Buffer.from(rgb, "hex"), 255], `画布 (${x}, 100)`);
}

async function runStudio(t, mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nibelle-named-studio-"));
  t.after(() => {
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith("nibelle-named-studio-"));
    fs.rmSync(dir, {recursive: true, force: true});
  });
  const {package: art, names, rows} = fixture(dir, mode);
  const browser = await chromium.launch(launchOptions());
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1320, height: 840}, acceptDownloads: true});
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(pathToFileURL(path.join(__dirname, "studio.html")).href);
  assert.ok(await gpuAvailable(page), await page.locator("#toast").textContent());
  await page.locator("#file").setInputFiles(art);
  try {
    await page.waitForFunction(filename => document.querySelector("#filename")?.textContent === filename &&
      document.querySelector("#view")?.dataset.quality === "exact", path.basename(art));
  } catch (error) {
    throw Error(`打开 ${path.basename(art)} 失败：${await page.locator("#toast").innerText()} ${errors.join("\n")}`, {cause: error});
  }

  const output = path.join(dir, "studio.png");
  const original = path.join(dir, "studio-original.png");
  await savePng(page, original);
  // Native Vulkan and WebGPU may round an interpolated color one byte apart.
  // Solid synthetic controls, alpha, and same-backend restorations are exact.
  const rgbTolerance = mode === "--studio-fixture" ? 1 : 0;
  comparePng(original, path.join(dir, "original.png"), "首次导出", rgbTolerance);
  if (mode === "--studio-fixture") {
    await page.locator("#fit").click();
    await expectHarborPixel(page, 261, "b95441");
    await expectHarborPixel(page, 1023, "d7795b");
  }

  for (const use of rows) {
    const button = page.locator(`[data-binding="${use.address}"]`);
    if (await button.count() === 0) {
      await page.locator(`[data-layer-id="${use.owner}"] [data-action="fold"]`).click();
    }
    assert.equal(await button.getAttribute("aria-pressed"), String(use.enabled));
    const row = page.locator("li.lpA-use").filter({has: button});
    const chips = row.locator("[data-input]");
    assert.deepEqual(await chips.evaluateAll(els => els.map(el => el.dataset.input)), use.inputs.map(i => i.name));
    for (const input of use.inputs) {
      const chip = chips.and(row.getByRole("button", {name: new RegExp(input.label)}));
      assert.ok((await chip.innerText()).includes(input.label), use.address);
      if (input.source === null) {
        assert.match(await chip.innerText(), /未绑|未指定|透明/);
        assert.ok(await chip.isDisabled(), "空输入不应跳转");
        continue;
      }
      assert.ok((await chip.innerText()).includes(names[input.source]), input.source);
      await chip.click();
      const selected = page.locator(`[data-layer-id="${input.source}"]`);
      assert.equal(await selected.getAttribute("aria-selected"), "true", `${use.address} / ${input.label}`);
    }
    await button.click();
    assert.equal(await button.getAttribute("aria-pressed"), String(!use.enabled));
    if (mode === "--studio-fixture") await expectHarborPixel(page, use.owner === "west-glass" ? 261 : 1023, "b9d6d4");
    await savePng(page, output);
    comparePng(output, path.join(dir, use.file), `切换 ${use.address}`, rgbTolerance);
    await button.click();
    assert.equal(await button.getAttribute("aria-pressed"), String(use.enabled));
    await savePng(page, output);
    comparePng(output, original, `恢复 ${use.address}`);
  }
  if (mode === "--studio-fixture") {
    const tide = page.locator('[data-layer-id="tide-map"]');
    if (await tide.getAttribute("aria-expanded") === "false") await tide.locator('[data-action="fold"]').click();
    const calm = page.locator('[data-layer-id="calm-strip"] [data-action="eye"]');
    assert.equal(await calm.getAttribute("aria-pressed"), "false");
    await calm.click();
    await expectHarborPixel(page, 261, "e1bf97");
    await savePng(page, output);
    comparePng(output, path.join(dir, "calm.png"), "修改隐藏来源内的静水带", rgbTolerance);
    await calm.click();
    await expectHarborPixel(page, 261, "b95441");
    await savePng(page, output);
    comparePng(output, original, "还原静水带");
    for (const [file, diagnostic] of [["missing-module.nibl", /glass\.wgsl/], ["cycle.nibl", /循环|cycle/i]]) {
      await page.locator("#file").setInputFiles(path.join(dir, file));
      await page.waitForFunction(name => document.querySelector("#toast").textContent.includes(name), file);
      const toast = await page.locator("#toast").innerText();
      assert.match(toast.replace(file, ""), diagnostic);
      assert.equal(await page.getByRole("tab").count(), 1);
      assert.equal(await page.locator("#filename").innerText(), path.basename(art));
      await savePng(page, output);
      comparePng(output, original, `拒绝 ${file} 后原包仍可导出`);
    }
  }
  assert.deepEqual(errors, []);
}

test("正式 Studio 打开海港双窗，定位全部绑定来源并导出同包对照", t => runStudio(t, "--studio-fixture"));
test("正式 Studio 导出四输入裁片，逐像素保留透明、半透明及分块取样", t => runStudio(t, "--studio-controls"));
