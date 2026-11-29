import type { BindingKind, WranglerConfig } from "./types.js";

export type MatrixCell = "present" | "missing" | "kind-mismatch";

export interface MatrixRow {
  name: string;
  kind: BindingKind;
  cells: Record<string, { state: MatrixCell; resource?: string | undefined; kind?: BindingKind }>;
}

export interface Matrix {
  file: string;
  envs: string[];
  rows: MatrixRow[];
}

/** Every binding name × every environment, in declaration order. */
export function buildMatrix(config: WranglerConfig): Matrix {
  const blocks = [config.top, ...config.envs];
  const envs = blocks.map((b) => (b.name === null ? "top-level" : b.name));
  const order: Array<{ name: string; kind: BindingKind }> = [];
  const seen = new Set<string>();
  for (const block of blocks) {
    for (const b of block.bindings) {
      if (seen.has(b.name)) continue;
      seen.add(b.name);
      order.push({ name: b.name, kind: b.kind });
    }
  }
  const rows = order.map(({ name, kind }) => {
    const cells: MatrixRow["cells"] = {};
    blocks.forEach((block, i) => {
      const env = envs[i] as string;
      let hit = block.bindings.find((b) => b.name === name);
      // assets is inherited until an environment overrides it.
      if (!hit && kind === "assets" && block.name !== null && block.raw.assets === undefined) {
        hit = config.top.bindings.find((b) => b.name === name);
      }
      if (!hit) cells[env] = { state: "missing" };
      else if (hit.kind !== kind)
        cells[env] = { state: "kind-mismatch", kind: hit.kind, resource: hit.resource };
      else cells[env] = { state: "present", resource: hit.resource };
    });
    return { name, kind, cells };
  });
  return { file: config.file, envs, rows };
}
