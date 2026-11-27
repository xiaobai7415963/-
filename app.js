"use strict";

const $ = id => document.getElementById(id);
const tools = {
  merge: { title: "合并 PDF", description: "按指定顺序，将多个 PDF 合并为一份文档。", hint: "支持一次选择多个 PDF", action: "开始合并" },
  split: { title: "拆分 PDF", description: "将每一页或指定的页码范围导出为独立文档。", hint: "选择一份需要拆分的 PDF", action: "开始拆分" },
  compress: { title: "压缩 PDF", description: "无损压缩文档结构与未压缩的数据，保留原始文字和图像。", hint: "选择一份需要压缩的 PDF", action: "开始压缩" }
};
const queues = { merge: [], split: [], compress: [] };
let current = "merge";
let busy = false;
let resultUrl;
let dragDepth = 0;
const toolButtons = [...document.querySelectorAll("[data-tool]")];
const size = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

function transitionView(change) {
  if (!reduced.matches && document.startViewTransition) {
    document.startViewTransition(change);
  } else {
    change();
  }
}

function message(text, error = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", error);
}

function clearResult() {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = undefined;
  $("download").hidden = true;
  $("download").removeAttribute("href");
  message("");
}

function iconButton(icon, label, action, disabled) {
  const button = document.createElement("button");
  button.className = "row-button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.disabled = disabled;
  const image = document.createElement("img");
  image.src = `vendor/icons/${icon}.svg`;
  image.alt = "";
  button.append(image);
  button.addEventListener("click", action);
  return button;
}

function refresh() {
  for (const button of toolButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.tool === current));
    button.disabled = busy;
  }
  const ledger = $("income-panel");
  const showIncome = current === "income";
  $("pdf-panel").hidden = showIncome;
  ledger.hidden = !showIncome;
  document.body.classList.toggle("income-open", showIncome);
  if (showIncome) {
    if (!ledger.hasAttribute("src")) ledger.src = "income-details.html";
    return;
  }
  const config = tools[current];
  const queue = queues[current];
  $("tool-title").textContent = config.title;
  $("description").textContent = config.description;
  $("hint").textContent = config.hint;
  $("picker").multiple = current === "merge";
  $("choose").disabled = busy;
  $("choose").querySelector("span").textContent = queue.length ? (current === "merge" ? "继续添加文件" : "更换文件") : "选择 PDF 文件";
  $("drop").classList.toggle("compact", queue.length > 0);
  $("actions").hidden = queue.length === 0;
  $("run").textContent = config.action;
  $("run").disabled = busy || (current === "merge" && queue.length < 2);
  $("split-options").hidden = current !== "split" || !queue.length;
  $("range-box").hidden = $("split-mode").value !== "ranges";
  $("split-mode").disabled = $("ranges").disabled = busy;
  $("files").replaceChildren();
  queue.forEach(({ file, doc }, i) => {
    const row = document.createElement("li");
    const detail = document.createElement("div");
    detail.className = "filename";
    detail.textContent = file.name;
    const meta = document.createElement("small");
    meta.textContent = `${doc.getPageCount()} 页 · ${size(file.size)}`;
    detail.append(meta);
    row.append(detail);
    if (current === "merge") {
      for (const [step, icon, label] of [[-1, "arrow-up", "上移"], [1, "arrow-down", "下移"]]) {
        const target = i + step;
        row.append(iconButton(icon, `${label} ${file.name}`, () => transitionView(() => {
          clearResult();
          [queue[i], queue[target]] = [queue[target], queue[i]];
          refresh();
          const controls = $("files").children[target].querySelectorAll("button");
          const control = controls[step === -1 ? 0 : 1];
          (control.disabled ? controls[step === -1 ? 1 : 0] : control).focus();
          message(`${file.name} 已移至第 ${target + 1} 位。`);
        }), busy || target < 0 || target >= queue.length));
      }
    }
    row.append(iconButton("x", `移除 ${file.name}`, () => transitionView(() => {
      clearResult();
      queue.splice(i, 1);
      refresh();
      $("choose").focus();
    }), busy));
    $("files").append(row);
  });
}

async function ingest(files) {
  if (busy || !files.length) return;
  clearResult();
  if (current !== "merge" && files.length !== 1) return message("此工具每次处理一份 PDF，请重新选择。", true);
  busy = true;
  refresh();
  let reading;
  try {
    const entries = [];
    for (const file of files) {
      reading = file.name;
      message(`正在读取 ${reading}…`);
      entries.push(await pdfTools.read(file));
    }
    if (current === "merge") queues.merge.push(...entries);
    else queues[current] = entries;
    if (current === "split") $("ranges").value = "";
    message(current === "merge" && queues.merge.length === 1 ? "再添加一份 PDF 即可合并。" : "");
  } catch (error) {
    message(error instanceof PDFLib.EncryptedPDFError ? `「${reading}」已加密，请先解锁后重试。` : `无法读取「${reading}」，请确认文件是可打开的 PDF。`, true);
  } finally {
    busy = false;
    refresh();
  }
}

async function processFiles() {
  if (busy || $("run").disabled) return;
  busy = true;
  clearResult();
  refresh();
  message("正在处理…");
  await new Promise(resolve => setTimeout(resolve, 30));
  try {
    const queue = queues[current];
    const entry = queue[0];
    let result;
    if (current === "merge") {
      result = { bytes: await pdfTools.merge(queue), name: "合并文档.pdf", message: `已合并 ${queue.length} 份文档，共 ${queue.reduce((total, item) => total + item.doc.getPageCount(), 0)} 页。` };
    } else if (current === "split") {
      result = await pdfTools.split(entry, $("split-mode").value, $("ranges").value, message);
    } else {
      const bytes = await pdfTools.compress(entry);
      if (!bytes) return message(`原文件 ${size(entry.file.size)}，本次无损压缩未能进一步缩小，可继续使用原文件。`);
      const saving = 100 * (1 - bytes.length / entry.file.size);
      result = { bytes, name: entry.file.name.replace(/\.pdf$/i, "") + "-压缩.pdf", message: `${size(entry.file.size)} → ${size(bytes.length)}，节省 ${saving.toFixed(1)}%。` };
    }
    const type = result.name.endsWith(".zip") ? "application/zip" : "application/pdf";
    resultUrl = URL.createObjectURL(new Blob([result.bytes], { type }));
    $("download").href = resultUrl;
    $("download").download = result.name;
    $("download").hidden = false;
    message(result.message);
  } catch (error) {
    message(`处理失败。 ${error.message}`, true);
  } finally {
    busy = false;
    refresh();
  }
}

for (const button of toolButtons) button.onclick = () => {
  if (busy || current === button.dataset.tool) return;
  transitionView(() => {
    clearResult();
    current = button.dataset.tool;
    refresh();
  });
};
$("choose").onclick = () => $("picker").click();
$("picker").onchange = event => {
  const files = Array.from(event.target.files);
  event.target.value = "";
  ingest(files);
};
$("split-mode").onchange = () => { clearResult(); refresh(); };
$("ranges").oninput = clearResult;
$("run").onclick = processFiles;
for (const type of ["dragover", "drop"]) window.addEventListener(type, event => {
  if (event.dataTransfer.types.includes("Files")) event.preventDefault();
});
$("drop").ondragenter = event => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  dragDepth++;
  if (!busy) $("drop").classList.add("over");
};
$("drop").ondragleave = () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $("drop").classList.remove("over");
};
$("drop").ondrop = event => {
  event.preventDefault();
  dragDepth = 0;
  $("drop").classList.remove("over");
  ingest(Array.from(event.dataTransfer.files));
};
refresh();
