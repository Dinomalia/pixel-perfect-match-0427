import type { CloudPlannerPayload } from "./cloudStorage";

/**
 * Merge de 3 vias (base × local × nuvem) por item.
 *
 * O Planner grava o estado inteiro em um único JSON. Sem merge, quem salva por
 * último apaga as edições feitas por outra pessoa que estava com a tela aberta.
 * Aqui, só o que ESTA sessão alterou/criou/removeu (em relação à última versão
 * conhecida da nuvem) é aplicado por cima da versão atual da nuvem.
 */

type Json = unknown;
type Obj = Record<string, unknown>;

const same = (a: Json, b: Json) => JSON.stringify(a) === JSON.stringify(b);

const ID_KEYS: Record<string, (item: Obj) => string | undefined> = {
  tasks: (i) => str(i["id"]),
  projects: (i) => str(i["code"]),
  parentProjects: (i) => str(i["id"]),
  projectPhases: (i) => str(i["id"]),
  stages: (i) => str(i["id"]),
  plannedEmissions: (i) => str(i["id"]),
  taskComments: (i) => str(i["id"]),
  mentionNotifications: (i) => str(i["id"]),
  assignmentNotifications: (i) => str(i["id"]),
  timeLogs: (i) => str(i["id"]),
  companies: (i) => str(i["id"]),
  revTrash: (i) => str(i["id"]),
  people: (i) => str(i["id"]),
  customDocTypes: (i) => str(i["code"]),
};

function str(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

function mergeKeyedArray(base: unknown[], local: unknown[], remote: unknown[], keyOf: (i: Obj) => string | undefined): unknown[] {
  const toMap = (arr: unknown[]) => {
    const m = new Map<string, Obj>();
    for (const it of arr) {
      if (it && typeof it === "object") {
        const k = keyOf(it as Obj);
        if (k !== undefined) m.set(k, it as Obj);
      }
    }
    return m;
  };
  const baseM = toMap(base);
  const localM = toMap(local);
  const remoteM = toMap(remote);

  const result = new Map<string, Obj>(remoteM);
  for (const [k, item] of localM) {
    const b = baseM.get(k);
    if (!b || !same(b, item)) result.set(k, item); // criado ou alterado localmente
  }
  for (const k of baseM.keys()) {
    if (!localM.has(k)) result.delete(k); // removido localmente
  }

  // Ordem: a da nuvem, depois itens novos na ordem local.
  const ordered: Obj[] = [];
  const seen = new Set<string>();
  for (const it of remote) {
    const k = it && typeof it === "object" ? keyOf(it as Obj) : undefined;
    if (k !== undefined && result.has(k) && !seen.has(k)) {
      ordered.push(result.get(k)!);
      seen.add(k);
    }
  }
  for (const it of local) {
    const k = it && typeof it === "object" ? keyOf(it as Obj) : undefined;
    if (k !== undefined && result.has(k) && !seen.has(k)) {
      ordered.push(result.get(k)!);
      seen.add(k);
    }
  }
  return ordered;
}

function mergeStringArray(base: string[], local: string[], remote: string[]): string[] {
  const out = new Set(remote);
  for (const v of local) if (!base.includes(v)) out.add(v);
  for (const v of base) if (!local.includes(v)) out.delete(v);
  return [...out];
}

function mergeRecord(base: Obj, local: Obj, remote: Obj): Obj {
  const out: Obj = { ...remote };
  for (const [k, v] of Object.entries(local)) {
    if (!(k in base) || !same(base[k], v)) out[k] = v;
  }
  for (const k of Object.keys(base)) {
    if (!(k in local)) delete out[k];
  }
  return out;
}

export function mergeCloudPayload(
  base: CloudPlannerPayload | null,
  local: CloudPlannerPayload,
  remote: CloudPlannerPayload | null,
): CloudPlannerPayload {
  if (!remote) return local;
  const b = (base ?? {}) as Obj;
  const l = local as Obj;
  const r = remote as Obj;
  const out: Obj = { ...r };

  for (const key of Object.keys(l)) {
    const lv = l[key];
    const bv = b[key];
    const rv = r[key];
    const keyOf = ID_KEYS[key];

    if (Array.isArray(lv)) {
      const bArr = Array.isArray(bv) ? bv : [];
      const rArr = Array.isArray(rv) ? rv : [];
      if (keyOf) out[key] = mergeKeyedArray(bArr, lv, rArr, keyOf);
      else if (lv.every((x) => typeof x === "string")) {
        out[key] = mergeStringArray(bArr as string[], lv as string[], rArr as string[]);
      } else out[key] = lv;
    } else if (lv && typeof lv === "object") {
      out[key] = mergeRecord(
        (bv && typeof bv === "object" ? bv : {}) as Obj,
        lv as Obj,
        (rv && typeof rv === "object" ? rv : {}) as Obj,
      );
    } else if (!same(lv, bv)) {
      out[key] = lv;
    }
  }
  return out as CloudPlannerPayload;
}
