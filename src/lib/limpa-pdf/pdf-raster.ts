export interface RasterPage {
  pageNumber: number;
  original: ImageData;
  current: ImageData;
  history: ImageData[];
  widthPt: number;
  heightPt: number;
  dirty?: boolean;
}

export const RENDER_SCALE = 2.5;

export async function getPdfPageCount(data: ArrayBuffer): Promise<number> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  return doc.numPages;
}

export async function renderPdfPages(data: ArrayBuffer, pageNumbers: number[]): Promise<Map<number, RasterPage>> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  const out = new Map<number, RasterPage>();
  const unique = [...new Set(pageNumbers)].filter((n) => n >= 1 && n <= doc.numPages);
  for (const n of unique) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: RENDER_SCALE });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas } as never).promise;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    out.set(n, {
      pageNumber: n,
      original: img,
      current: new ImageData(new Uint8ClampedArray(img.data), img.width, img.height),
      history: [],
      widthPt: base.width,
      heightPt: base.height,
      dirty: false,
    });
  }
  return out;
}

export async function renderPdf(data: ArrayBuffer): Promise<RasterPage[]> {
  const count = await getPdfPageCount(data.slice(0));
  const map = await renderPdfPages(data, Array.from({ length: count }, (_, i) => i + 1));
  return Array.from({ length: count }, (_, i) => map.get(i + 1)!);
}

/**
 * Exports the full PDF preserving untouched pages in their original vector form,
 * and replacing only pages that were edited on the canvas.
 */
export async function exportMergedPdf(originalData: ArrayBuffer, renderedPages: Map<number, RasterPage>): Promise<Blob> {
  const { PDFDocument } = await import("pdf-lib");
  const srcDoc = await PDFDocument.load(originalData);
  const outDoc = await PDFDocument.create();
  const total = srcDoc.getPageCount();
  const canvas = document.createElement("canvas");

  for (let i = 0; i < total; i++) {
    const pageNum = i + 1;
    const edited = renderedPages.get(pageNum);
    if (edited && edited.dirty) {
      canvas.width = edited.current.width;
      canvas.height = edited.current.height;
      canvas.getContext("2d")!.putImageData(edited.current, 0, 0);
      const jpgBlob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("JPEG failed"))), "image/jpeg", 0.92),
      );
      const jpgBytes = await jpgBlob.arrayBuffer();
      const jpgImage = await outDoc.embedJpg(jpgBytes);
      const page = outDoc.addPage([edited.widthPt, edited.heightPt]);
      page.drawImage(jpgImage, { x: 0, y: 0, width: edited.widthPt, height: edited.heightPt });
    } else {
      const [copied] = await outDoc.copyPages(srcDoc, [i]);
      if (copied) outDoc.addPage(copied);
    }
  }

  const saved = await outDoc.save();
  return new Blob([saved as BlobPart], { type: "application/pdf" });
}

export async function exportPdf(pages: RasterPage[]): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  let pdf: InstanceType<typeof jsPDF> | null = null;
  const canvas = document.createElement("canvas");
  for (const p of pages) {
    const o = p.widthPt > p.heightPt ? "landscape" : "portrait";
    if (!pdf) pdf = new jsPDF({ unit: "pt", format: [p.widthPt, p.heightPt], orientation: o });
    else pdf.addPage([p.widthPt, p.heightPt], o);
    canvas.width = p.current.width;
    canvas.height = p.current.height;
    canvas.getContext("2d")!.putImageData(p.current, 0, 0);
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, p.widthPt, p.heightPt);
  }
  return pdf!.output("blob");
}
