"use strict";

// Standard fields may be redacted. Gen 12 LP, RDNA and the Arc brand span
// multiple GPU types, so a vendor or a shared architecture alone isn't enough.
function studioGpuKind({type, vendor, architecture, device, description = ""}) {
  const reported = type?.toLowerCase();
  if (reported === "integrated gpu") return "integrated";
  if (reported === "discrete gpu") return "discrete";

  // Both integrated GPUs and the discrete DG1 (0x4908) use "Iris Xe Graphics".
  if (vendor === "intel") {
    if (/^0x(?:46|4c|9a|a7|7d|64)[0-9a-f]{2}$/i.test(device)) return "integrated";
    if (/^0x(?:49|4f|56|e2)[0-9a-f]{2}$/i.test(device)) return "discrete";
  }

  const model = description.replace(/\((?:R|TM)\)|[®™]/gi, "").replace(/\s+/g, " ");
  if (/\bIntel (?:Iris Xe MAX|Arc (?:A\d{3}M?|B5[78]0))\b/i.test(model)) return "discrete";
  if (/\bIntel (?:U?HD Graphics|Iris (?:Plus|Pro)|Arc (?:1[34]0[TV]|B3[79]0))\b/i.test(model)) return "integrated";
  if (/\bRadeon (?:(?:610|660|680|740|760|780|840|860|880|890)M|(?:RX )?Vega (?:3|6|7|8|10|11))\b/i.test(model)) return "integrated";
  if (/\b(?:GeForce|Quadro|NVIDIA RTX|Radeon RX \d{3,4})/i.test(model)) return "discrete";

  // Chromium's WebGPU architecture groups: dawn/src/dawn/gpu_info.json.
  if (vendor === "intel") {
    if (/^(gen-(7|8|9|11)|xe-(2|3)?lpg|xe-3lpgxs)$/.test(architecture)) return "integrated";
    if (architecture === "gen-12hp" || architecture === "xe-2hpg") return "discrete";
  }
  if (vendor === "nvidia" && /^(turing|lovelace|blackwell)$/.test(architecture)) return "discrete";
  return "unknown";
}

function createAboutDialog($) {
  const dialog = $("aboutDialog"), notice = $("gpuNotice"), footer = $("gpuMessage");
  const guide = $("gpuGuide"), steps = $("gpuSteps");
  const windows = navigator.userAgentData?.platform === "Windows" || /Windows NT/.test(navigator.userAgent);
  if (windows) {
    const brands = navigator.userAgentData?.brands?.map(item => item.brand);
    const edge = brands ? brands.includes("Microsoft Edge") : /Edg\//.test(navigator.userAgent);
    const chrome = brands ? brands.includes("Google Chrome") : /Chrome\//.test(navigator.userAgent);
    if (edge) $("gpuBrowser").textContent = " Microsoft Edge（msedge.exe）";
    else if (chrome) $("gpuBrowser").textContent = " Google Chrome（chrome.exe）";
  }

  function expand(open) {
    steps.hidden = !open;
    guide.setAttribute("aria-expanded", String(open));
    guide.querySelector("span").textContent = open ? "收起步骤" : "切换指引";
  }
  function show(withGuide) {
    expand(withGuide && !guide.hidden);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  $("about").onclick = () => show(false);
  notice.onclick = () => show(true);
  guide.onclick = () => expand(steps.hidden);
  $("closeAbout").onclick = () => dialog.close();
  // A drag across the body and footer also targets the dialog on click.
  function onBackdrop(event) {
    if (event.target !== dialog) return false;
    const {left, right, top, bottom} = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
  }
  let backdropPointer = null;
  dialog.onpointerdown = event => {
    backdropPointer = event.button === 0 && onBackdrop(event) ? event.pointerId : null;
  };
  dialog.onpointercancel = () => { backdropPointer = null; };
  dialog.onpointerup = event => {
    if (event.pointerId !== backdropPointer) return;
    backdropPointer = null;
    if (onBackdrop(event)) dialog.close();
  };

  function update(name, kind, detail = "") {
    const warning = kind === "integrated", error = kind === "error";
    const title = warning ? "正在使用集显" : error ? "GPU 不可用" : "无法判断显卡类型";
    $("gpuName").textContent = name;
    notice.hidden = !warning && !error;
    if (!notice.hidden) {
      notice.dataset.kind = kind;
      notice.querySelector("span").textContent = title;
      notice.title = title + "，" + (warning && windows ? "查看独显设置步骤" : "查看详情");
      notice.setAttribute("aria-label", notice.title);
    }
    footer.hidden = !warning && !error && kind !== "unknown";
    guide.hidden = footer.hidden || error || !windows;
    expand(false);
    if (footer.hidden) return;
    footer.dataset.kind = kind;
    $("gpuTitle").textContent = title;
    $("gpuDetail").textContent = detail;
  }

  return {
    ready(info) {
      const {description = "", vendor = "", architecture = "", device = "", type} = info || {};
      const brand = ({intel:"Intel", amd:"AMD", nvidia:"NVIDIA", apple:"Apple"})[vendor] || vendor;
      const label = description.trim() || [brand, architecture, device].filter(Boolean).join(" / ");
      const kind = studioGpuKind({description, vendor, architecture, device, type});
      const detail = kind === "integrated" ? "预览和导出大图时可能较慢。" : "";
      update(label || "浏览器未提供型号", kind, detail);
    },
    recovering() { update("正在恢复…", "pending"); },
    failed(reason) { update("不可用", "error", reason); }
  };
}
