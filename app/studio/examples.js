"use strict";

const StudioExamples = (() => {
  const folder = "examples/";
  const loadTimeoutMs = 30000;
  let pending = null;

  function mount(actions) {
    const catalog = JSON.parse(document.getElementById("exampleCatalog").textContent);
    const list = document.getElementById("examples");
    const row = document.getElementById("exampleRow").content.firstElementChild;
    for (const {title, author, model} of catalog) {
      const button = row.cloneNode(true);
      button.querySelector("strong").textContent = title;
      const credit = button.querySelector("small");
      if (author) {
        credit.querySelector(".example-author").textContent = author;
        credit.querySelector(".example-model").textContent = model;
      } else credit.remove();

      const preview = button.querySelector("img");
      preview.onerror = () => { preview.hidden = true; };
      preview.src = folder + title + ".png";
      button.onclick = () => select(title, button, actions);
      list.append(button);
    }
  }

  function drawingFile(title, data) {
    if (!data) throw Error("示例画稿数据为空");
    const bytes = Uint8Array.fromBase64
      ? Uint8Array.fromBase64(data)
      : Uint8Array.from(atob(data), c => c.charCodeAt(0));
    return new File([bytes], title + ".nibl");
  }

  function detachPending() {
    if (!pending) return;
    const {button, script, timer} = pending;
    pending = null;
    clearTimeout(timer);
    // Removing a script need not stop its download. Detach both callbacks
    // so a late response cannot open a tab or overwrite a newer error.
    script.onload = script.onerror = null;
    script.remove();
    return button;
  }

  function cancelPending() {
    detachPending()?.removeAttribute("aria-busy");
  }

  function select(title, button, {open, report}) {
    if (pending?.button === button) return;
    cancelPending();
    report("");
    button.setAttribute("aria-busy", "true");

    // Classic scripts work on file: URLs. Each carries its own drawing.
    const script = document.createElement("script");
    script.src = folder + title + ".js";
    function fail(reason) {
      cancelPending();
      report("打开失败，" + title + "（" + reason + "）");
    }
    script.onload = () => {
      let file;
      try { file = drawingFile(title, script.nibl); }
      catch (error) { fail(error.message); return; }
      // The script is done, but the row stays busy until the drawing opens.
      detachPending();
      open(file).finally(() => button.removeAttribute("aria-busy"));
    };
    script.onerror = () => fail("未能加载示例画稿，请检查示例文件");
    const timer = setTimeout(() => fail("加载超时，请重试"), loadTimeoutMs);
    pending = {button, script, timer};
    document.head.append(script);
  }

  return {mount, cancelPending};
})();
