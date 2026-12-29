"use strict";

const StudioExamples = (() => {
  const folder = "examples/";
  const loadTimeoutMs = 30000;
  const catalog = JSON.parse(document.getElementById("exampleCatalog").textContent);
  let pending = null;

  function mount(actions) {
    const list = document.getElementById("examples");
    const row = document.getElementById("exampleRow").content.firstElementChild;
    for (const entry of catalog) {
      const {title, author, model} = entry;
      const button = row.cloneNode(true);
      button.querySelector("strong").textContent = title;
      const credit = button.querySelector("small");
      if (author) {
        credit.querySelector(".example-author").textContent = author;
        credit.querySelector(".example-model").textContent = model;
      } else credit.remove();

      const preview = button.querySelector("img");
      preview.onerror = () => { preview.hidden = true; };
      preview.src = folder + title + ".webp";
      button.onclick = () => select(entry, button, actions);
      list.append(button);
    }
  }

  function decode(data) {
    if (!data) throw Error("示例数据为空");
    return Uint8Array.fromBase64
      ? Uint8Array.fromBase64(data)
      : Uint8Array.from(atob(data), c => c.charCodeAt(0));
  }

  // Classic scripts also work on file: URLs, where fetching local bytes is blocked.
  function loadScript(filename, loaded, failed) {
    const script = document.createElement("script");
    script.src = folder + filename;
    function detach() {
      clearTimeout(timer);
      // A detached script can still finish downloading. Ignore late results.
      script.onload = script.onerror = null;
      script.remove();
    }
    script.onload = () => { detach(); loaded(script); };
    script.onerror = () => { detach(); failed("未能加载，请检查示例文件"); };
    const timer = setTimeout(() => { detach(); failed("加载超时，请重试"); }, loadTimeoutMs);
    document.head.append(script);
    return detach;
  }

  const find = name => catalog.find(item => item.title + ".nibl" === name);
  const pathFor = ({title, version}, suffix) => title + suffix + (version ? "?v=" + version : "");
  const readScript = filename => new Promise((resolve, reject) =>
    loadScript(filename, resolve, reason => reject(Error(reason))));
  const drawingFile = (entry, script) => new File([decode(script.nibl)], entry.title + ".nibl");

  function updateFor({name, example}) {
    // Older workspaces stored true for built-in drawings (version 1).
    const entry = example && find(name);
    if (!entry?.version || Number(example) >= entry.version) return null;
    return () => readScript(pathFor(entry, ".js")).then(script => ({
      // As with references, check the tab before decoding the payload.
      get file() { return drawingFile(entry, script); },
      example:entry.version
    }));
  }

  function referenceFor({name, example}) {
    const entry = find(name);
    if (!entry?.reference || entry.version !== example) return null;
    return readScript(pathFor(entry, ".reference.js")).then(script => ({
      builtin:true,
      name:"《" + entry.title + "》原图作者 " + entry.author,
      // Read only after the tab has accepted this request.
      get blob() { return new Blob([decode(script.reference)], {type:"image/webp"}); }
    }));
  }

  function cancelPending() {
    if (!pending) return;
    pending.detach();
    pending.button.removeAttribute("aria-busy");
    pending = null;
  }

  function select(entry, button, {open, report}) {
    const {title, version = 1} = entry;
    if (pending?.button === button) return;
    cancelPending();
    report("");
    button.setAttribute("aria-busy", "true");

    function fail(reason) {
      cancelPending();
      report("打开失败，" + title + "（" + reason + "）");
    }
    const detach = loadScript(pathFor(entry, ".js"), script => {
      let file;
      try { file = drawingFile(entry, script); }
      catch (error) { fail(error.message); return; }
      // The script is done, but the row stays busy until the drawing opens.
      pending = null;
      open(file, version).finally(() => button.removeAttribute("aria-busy"));
    }, fail);
    pending = {button, detach};
  }

  return {mount, cancelPending, updateFor, referenceFor};
})();
