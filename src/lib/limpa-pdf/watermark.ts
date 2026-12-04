import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  decodePDFRawStream,
} from "pdf-lib";

export type CleanMode = "auto" | "last-layer";

export interface CleanReport {
  pages: number;
  annotsRemoved: number;
  artifactsRemoved: number;
  formCallsRemoved: number;
  layersRemoved: number;
  maxStreams: number;
}

// Apenas /Watermark é removido; comentários (/FreeText, /Text, /Popup, /Highlight, /Ink, /Stamp, etc.) são preservados.
const WM_ANNOTS = new Set(["/Watermark"]);

const toStr = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};
const toBytes = (s: string) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
  return b;
};

/** Removes every "/Artifact ... BDC|BMC" block up to its matching EMC. */
export function stripArtifacts(src: string): { out: string; count: number } {
  const start = /\/Artifact\b(?:\s*<<[\s\S]*?>>|\s*\/\w+)?\s*(BDC|BMC)\b/g;
  let out = "";
  let pos = 0;
  let count = 0;
  let m: RegExpExecArray | null;
  while ((m = start.exec(src))) {
    const ops = /\b(BDC|BMC|EMC)\b/g;
    ops.lastIndex = m.index + m[0].length;
    let depth = 1;
    let o: RegExpExecArray | null;
    let end = -1;
    while ((o = ops.exec(src))) {
      depth += o[1] === "EMC" ? -1 : 1;
      if (depth === 0) {
        end = o.index + 3;
        break;
      }
    }
    if (end < 0) break;
    out += src.slice(pos, m.index) + "\n";
    pos = end;
    start.lastIndex = end;
    count++;
  }
  return { out: out + src.slice(pos), count };
}

/** Removes "/Name Do" calls for the given Form XObject names. */
export function stripFormCalls(src: string, names: string[]): { out: string; count: number } {
  let count = 0;
  let out = src;
  for (const n of names) {
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`/${esc}\\s+Do\\b`, "g"), () => {
      count++;
      return "";
    });
  }
  return { out, count };
}

function decode(s: PDFStream): Uint8Array {
  if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode();
  return s.getContents();
}

export async function cleanPdf(data: ArrayBuffer, mode: CleanMode): Promise<{ bytes: Uint8Array; report: CleanReport }> {
  const doc = await PDFDocument.load(data, { ignoreEncryption: true, updateMetadata: false });
  const ctx = doc.context;
  doc.catalog.delete(PDFName.of("OCProperties"));
  const r: CleanReport = { pages: 0, annotsRemoved: 0, artifactsRemoved: 0, formCallsRemoved: 0, layersRemoved: 0, maxStreams: 0 };

  for (const page of doc.getPages()) {
    r.pages++;
    const node = page.node;
    node.delete(PDFName.of("PieceInfo"));

    // 1. Annotations
    const annots = node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (annots) {
      const keep = PDFArray.withContext(ctx);
      for (let i = 0; i < annots.size(); i++) {
        const a = annots.lookupMaybe(i, PDFDict);
        const sub = a?.get(PDFName.of("Subtype"))?.toString();
        if (sub && WM_ANNOTS.has(sub)) r.annotsRemoved++;
        else keep.push(annots.get(i));
      }
      if (keep.size()) node.set(PDFName.of("Annots"), keep);
      else node.delete(PDFName.of("Annots"));
    }

    // 2. Content streams
    const raw = node.get(PDFName.of("Contents"));
    const resolved = raw instanceof PDFRef ? ctx.lookup(raw) : raw;
    let refs: unknown[] = [];
    if (resolved instanceof PDFArray) refs = resolved.asArray();
    else if (resolved) refs = [raw];
    r.maxStreams = Math.max(r.maxStreams, refs.length);

    if (mode === "last-layer" && refs.length > 1) {
      refs = refs.slice(0, -1);
      r.layersRemoved++;
    }

    const formNames: string[] = [];
    const xobj = node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    if (xobj) {
      for (const [k, v] of xobj.entries()) {
        const s = v instanceof PDFRef ? ctx.lookup(v) : v;
        if (s instanceof PDFStream && s.dict.get(PDFName.of("Subtype"))?.toString() === "/Form")
          formNames.push(k.asString().slice(1));
      }
    }

    const newRefs: PDFRef[] = [];
    for (const ref of refs) {
      const s = ref instanceof PDFRef ? ctx.lookup(ref) : ref;
      if (!(s instanceof PDFStream)) continue;
      let text = toStr(decode(s));
      const a = stripArtifacts(text);
      text = a.out;
      r.artifactsRemoved += a.count;
      if (mode === "auto") {
        const f = stripFormCalls(text, formNames);
        text = f.out;
        r.formCallsRemoved += f.count;
      }
      newRefs.push(ctx.register(ctx.flateStream(toBytes(text))));
    }
    node.set(PDFName.of("Contents"), ctx.obj(newRefs));
  }

  const bytes = await doc.save();
  return { bytes, report: r };
}
