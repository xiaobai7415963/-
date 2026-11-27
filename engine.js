"use strict";

const pdfTools = (() => {
  const { PDFDocument, PDFName, PDFRawStream } = PDFLib;
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));

  async function read(file) {
    const doc = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
    if (!doc.getPageCount()) throw new Error("PDF 中没有页面");
    return { file, doc };
  }

  async function appendPages(output, source, indices) {
    const pages = await output.copyPages(source, indices);
    for (const page of pages) output.addPage(page);
  }

  async function merge(entries) {
    const output = await PDFDocument.create();
    for (const { doc } of entries) await appendPages(output, doc, doc.getPageIndices());
    return output.save();
  }

  function pageGroups(value, count) {
    return value.replaceAll("，", ",").split(",").map(group => {
      const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(group.trim());
      if (!match) throw new Error("请按示例输入页码，如 1-3, 5。");
      const first = Number(match[1]);
      const last = match[2] === undefined ? first : Number(match[2]);
      if (first < 1 || last > count || first > last) throw new Error(`每组页码须在 1 至 ${count} 之间，并按升序填写。`);
      return [first, last];
    });
  }

  async function split({ file, doc }, mode, ranges, progress) {
    const groups = mode === "pages" ? doc.getPageIndices().map(i => [i + 1, i + 1]) : pageGroups(ranges, doc.getPageCount());
    const stem = file.name.replace(/\.pdf$/i, "");
    const parts = Object.create(null);
    for (const [i, [first, last]] of groups.entries()) {
      progress(`正在生成第 ${i + 1} / ${groups.length} 份 PDF…`);
      await tick();
      const output = await PDFDocument.create();
      await appendPages(output, doc, Array.from({ length: last - first + 1 }, (_, offset) => first - 1 + offset));
      const bytes = await output.save();
      const pageLabel = first === last ? first : `${first}-${last}`;
      const name = `${stem}-第${pageLabel}页.pdf`;
      if (groups.length === 1) return { bytes, name, message: "已提取所选页面。" };
      parts[`${String(i + 1).padStart(String(groups.length).length, "0")}_${name}`] = bytes;
    }
    return { bytes: fflate.zipSync(parts, { level: 0 }), name: `${stem}-拆分.zip`, message: `已生成 ${groups.length} 份 PDF。` };
  }

  async function compress({ file, doc }) {
    const filter = PDFName.of("Filter");
    const external = PDFName.of("F");
    // Keep original encodings (including JPEG and JPEG 2000) and their parameters intact.
    for (const [ref, stream] of doc.context.enumerateIndirectObjects()) {
      if (!(stream instanceof PDFRawStream) || stream.dict.has(filter) || stream.dict.has(external)) continue;
      if (stream.contents.length < 64) continue;
      const packed = fflate.zlibSync(stream.contents, { level: 9 });
      if (packed.length + 24 >= stream.contents.length) continue;
      const dict = stream.dict.clone();
      dict.set(filter, PDFName.of("FlateDecode"));
      doc.context.assign(ref, PDFRawStream.of(dict, packed));
      await tick();
    }
    const bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
    if (bytes.length >= file.size) return null;
    return bytes;
  }
  return { read, merge, split, compress };
})();
