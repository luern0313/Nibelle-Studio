"use strict";

const StudioExamples = (() => {
  const folder = "studio/examples/";
  const catalog = [
    {title: "虹彩"},
    {title: "朝颜", author: "Nayu_dada", model: "anima"},
    {title: "浮光", author: "晓湮Daybreak_Dawn", model: "krea2"},
  ];
  const loadTimeoutMs = 30000;
  let pending = null;

  function mount(actions) {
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
      preview.onerror = () => {
        // A standalone download of studio.html has no example directory.
        if (location.protocol === "file:") button.remove();
        else preview.hidden = true;
      };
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

  function cancelPending() {
    if (!pending) return;
    const {button, script, timer} = pending;
    pending = null;
    clearTimeout(timer);
    // Removing a script need not stop its download. Detach both callbacks
    // so a late response cannot open a tab or overwrite a newer error.
    script.onload = script.onerror = null;
    script.remove();
    button.removeAttribute("aria-busy");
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
      cancelPending();
      open(file);
    };
    script.onerror = () => fail("未能加载示例画稿，请检查示例文件");
    const timer = setTimeout(() => fail("加载超时，请重试"), loadTimeoutMs);
    pending = {button, script, timer};
    document.head.append(script);
  }

  return {mount, cancelPending};
})();
