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

function fillReleasePanel(panel, entries, version, label) {
  function add(parent, tag, text) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    parent.append(element);
    return element;
  }
  for (const entry of entries) {
    const details = add(panel, "details");
    const summary = add(details, "summary");
    const name = "v" + entry.version;
    add(summary, "strong", name);
    if (name === version) add(summary, "small", label);
    add(summary, "time", entry.date).dateTime = entry.date;
    details.open = version ? name === version : entry === entries[0];
    details.ontoggle = () => {
      if (details.open) details.scrollIntoView({block:"nearest"});
    };
    const list = add(details, "ul");
    for (const item of entry.items) add(list, "li", item);
    if (entry.tag) {
      const link = add(details, "a", "下载 Skill");
      link.href = "https://github.com/luern0313/Nibelle-Studio/releases/tag/" + entry.tag;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  }
}

function setupReleaseHistory($, dialog) {
  const overview = $("aboutInfo"), history = $("releaseHistory"), open = $("showReleases");
  const title = dialog.ariaLabel;
  const pages = [
    {key:"studio", version:$("studioVersion").textContent, label:"当前版本"},
    {key:"skill"},
    {key:"engine", version:$("engineVersion").textContent, label:"当前"}
  ].map(page => ({...page, tab:$(page.key+"Releases"), panel:$(page.key+"Notes")}));
  let notes;
  function select(index) {
    pages.forEach(({tab, panel}, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panel.hidden = i !== index;
    });
    const {key, tab, panel, version, label} = pages[index];
    if (!panel.childElementCount) {
      notes ??= JSON.parse($("releaseNotes").textContent);
      fillReleasePanel(panel, notes[key], version, label);
      panel.scrollTop = 0;
    }
    tab.focus({preventScroll:true});
  }
  pages.forEach(({tab}, index) => {
    tab.onclick = () => select(index);
    tab.onkeydown = event => {
      const count = pages.length;
      const target = {ArrowLeft:(index + count - 1) % count, ArrowRight:(index + 1) % count,
        Home:0, End:count - 1}[event.key];
      if (target === undefined) return;
      event.preventDefault();
      select(target);
    };
  });
  function showHistory(visible) {
    dialog.ariaLabel = visible ? "更新日志" : title;
    overview.hidden = visible;
    history.hidden = !visible;
  }
  open.onclick = () => {
    showHistory(true);
    select(0);
  };
  $("backToAbout").onclick = () => {
    showHistory(false);
    open.focus({preventScroll:true});
  };
  $("closeReleases").onclick = () => dialog.close();
  dialog.addEventListener("close", () => {
    showHistory(false);
    for (const {panel} of pages) panel.replaceChildren();
  });
}

function createAboutDialog($) {
  const dialog = $("aboutDialog"), notice = $("gpuNotice"), footer = $("gpuMessage");
  const guide = $("gpuGuide"), steps = $("gpuSteps");
  setupReleaseHistory($, dialog);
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
    $("aboutInfo").scrollTop = 0;
  }
  $("about").onclick = () => show(false);
  notice.onclick = () => show(true);
  guide.onclick = () => expand(steps.hidden);
  $("closeAbout").onclick = () => dialog.close();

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
