"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {execFileSync} = require("node:child_process");

const sample = path.resolve(__dirname, "../../nibsvg-anime-redraw/assets/shader-study");
const system = {win32: "windows", darwin: "macos", linux: "linux"}[process.platform];
const target = process.platform === "win32" ? "windows-x64" : system + "-" + process.arch;
const exe = path.resolve(__dirname, "../cli/bin", target, process.platform === "win32" ? "nibsvg.exe" : "nibsvg");

function native(...args) {
  return execFileSync(exe, args, {encoding: "utf8", windowsHide: true});
}

function shaderWorkdir(t) {
  const parent = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, "nibsvg-studio-shader-"));
  t.after(() => {
    assert.equal(path.dirname(dir), parent);
    assert.ok(path.basename(dir).startsWith("nibsvg-studio-shader-"));
    fs.rmSync(dir, {recursive: true, force: true});
  });
  return dir;
}

function multiShaderPackage(t) {
  const dir = shaderWorkdir(t);
  const draft = path.join(dir, "draft");
  fs.cpSync(sample, draft, {recursive: true});
  const scene = path.join(draft, "scene.svg");
  let xml = fs.readFileSync(scene, "utf8");
  // Keep the teaching draft's eight bindings and append six uses to its existing owners.
  function append(anchor, addition) {
    assert.equal(xml.split(anchor).length, 2, "Expected one shader-study anchor: " + anchor);
    xml = xml.replace(anchor, () => anchor + addition);
  }
  append("<defs>", `
    <nib:effect id="soften" builtin="gaussian-blur@1"><nib:set name="sigma" value="0.6"/></nib:effect>
    <nib:effect id="screen" builtin="luma-halftone@1"/>
    <nib:effect id="jitter" builtin="glitch@1" seed="6"/>
    <nib:effectStack id="line-fx"><nib:apply id="jitter-use" ref="#jitter"/></nib:effectStack>`);
  append('<g id="bonbons"', ' nib:material="#bands"');
  append('<path id="stroke"', ' nib:effects="#line-fx"');
  append('<nib:apply id="register-use" ref="#register"/>', `
      <nib:apply id="soften-use" ref="#soften"/>
      <nib:apply id="screen-use" ref="#screen" enabled="false"/>`);
  append('<nib:apply id="bend-use" ref="#bend" source="#behind"/>', '<nib:apply id="split-use" ref="#register"/>');
  append('<nib:apply id="warm-use" ref="#warm"/>', '<nib:apply id="halftone-use" ref="#screen" enabled="false"/>');
  fs.writeFileSync(scene, xml, "utf8");
  const art = path.join(dir, "multi-shader.nibsvg");
  native("pack", "--draft", draft, "--out", art);
  return art;
}

module.exports = {sample, native, shaderWorkdir, multiShaderPackage};
