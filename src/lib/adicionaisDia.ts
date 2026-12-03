// Adicionais pré-fixados por dia (ex.: "Noite no shopping" R$ 50 por noite).
// No lançamento: adicionais_dia = { "yyyy-mm-dd": { "<tipo_id>": valor } }.

export type AdicionalFixo = {
  id: string; nome: string; sigla: string | null; valor: number; cor: string; ativo: boolean; ordem: number;
  colaborador_ids?: string[] | null;   // vazio = vale para todos
};

// o adicional vale para este colaborador? (lista vazia = todos)
export const adicionalVale = (a: AdicionalFixo, colaboradorId: string) =>
  !a.colaborador_ids || a.colaborador_ids.length === 0 || a.colaborador_ids.includes(colaboradorId);
export type AdicionaisDia = Record<string, Record<string, number>>;

// classes estáticas (o Tailwind só gera o que aparece escrito no código)
export const CORES_ADICIONAL: Record<string, { chip: string; dot: string; label: string }> = {
  indigo: { chip: "bg-indigo-600 text-white", dot: "bg-indigo-500", label: "Roxo" },
  pink:   { chip: "bg-pink-600 text-white",   dot: "bg-pink-500",   label: "Rosa" },
  orange: { chip: "bg-orange-500 text-white", dot: "bg-orange-500", label: "Laranja" },
  teal:   { chip: "bg-teal-600 text-white",   dot: "bg-teal-500",   label: "Verde-água" },
  sky:    { chip: "bg-sky-600 text-white",    dot: "bg-sky-500",    label: "Azul" },
  slate:  { chip: "bg-slate-700 text-white",  dot: "bg-slate-600",  label: "Grafite" },
};
export const corAdicional = (c?: string | null) => CORES_ADICIONAL[c ?? ""] ?? CORES_ADICIONAL.indigo;

export const siglaAdicional = (a: Pick<AdicionalFixo, "nome" | "sigla">) =>
  (a.sigla?.trim() || a.nome.trim().split(/\s+/)[0]).slice(0, 6).toUpperCase();

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function totalAdicionaisDia(m: AdicionaisDia, ateDia?: number): number {
  let t = 0;
  for (const [dia, tipos] of Object.entries(m ?? {})) {
    if (ateDia != null && Number(dia.slice(8)) > ateDia) continue;
    for (const v of Object.values(tipos)) t += Number(v) || 0;
  }
  return r2(t);
}

// resumo por tipo: { tipoId: { qtd, total } }
export function resumoAdicionaisDia(m: AdicionaisDia): Record<string, { qtd: number; total: number }> {
  const r: Record<string, { qtd: number; total: number }> = {};
  for (const tipos of Object.values(m ?? {})) {
    for (const [id, v] of Object.entries(tipos)) {
      const x = (r[id] ??= { qtd: 0, total: 0 });
      x.qtd++; x.total = r2(x.total + (Number(v) || 0));
    }
  }
  return r;
}
