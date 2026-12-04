export interface RasterPage {
  original: ImageData;
  current: ImageData;
  history: ImageData[];
  widthPt: number;
  heightPt: number;
}

export const RENDER_SCALE = 2.5;

export async function renderPdf(data: ArrayBuffer): Promise<RasterPage[]> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  const pages: RasterPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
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
    pages.push({ original: img, current: new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), history: [], widthPt: base.width, heightPt: base.height });
  }
  return pages;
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
