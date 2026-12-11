// =============================================================================
// Mapa da equipe (migration 0086) — fonte única de rótulos e tipos para as telas.
// Só a gerência grava (rpcs equipe_*); OS e RH leem.
// =============================================================================

export type Presenca = "presente" | "falta" | "atestado";
export type TipoAusencia = "folga" | "ferias" | "atestado" | "afastado";
export type SituacaoMapa = "os" | "livre" | "ausente";
export type MotivoSaida = "troca" | "base" | "os_encerrada" | "inativo";

// linha da rpc equipe_mapa(data): um colaborador de campo ativo
export type LinhaMapa = {
  colaborador_id: string;
  nome: string;
  funcao: string | null;
  situacao: SituacaoMapa;
  os_id: string | null;
  desde: string | null;          // entrada na OS atual (timestamptz)
  ausencia_tipo: TipoAusencia | null;
  ausencia_fim: string | null;   // yyyy-mm-dd
  presenca: Presenca | null;     // null = ainda não chamado
  sequencia: number;             // dias presentes desde a última falta
  faltas_mes: number;
  epi_pendente: boolean;         // EPI vencido ou nunca entregue
};

// passagem de um colaborador por uma OS (tabela os_equipe)
export type PassagemOS = {
  id: string;
  os_id: string;
  colaborador_id: string;
  entrada: string;
  saida: string | null;
  motivo_saida: MotivoSaida | null;
};

export const PRESENCA: Record<Presenca, { label: string; chip: string }> = {
  presente: { label: "Presente", chip: "bg-green-100 text-green-700" },
  falta: { label: "Faltou", chip: "bg-red-100 text-red-700" },
  atestado: { label: "Atestado", chip: "bg-amber-100 text-amber-800" },
};

export const AUSENCIA: Record<TipoAusencia, string> = {
  folga: "Folga",
  ferias: "Férias",
  atestado: "Atestado",
  afastado: "Afastado",
};

export const MOTIVO_SAIDA: Record<MotivoSaida, string> = {
  troca: "foi para outra OS",
  base: "voltou para a base",
  os_encerrada: "OS encerrada",
  inativo: "desligado",
};

// "hoje" no fuso do Brasil, como yyyy-mm-dd (o banco usa America/Sao_Paulo)
export function hojeBR(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// timestamptz → yyyy-mm-dd no fuso do navegador
export function dataLocal(ts: string): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// dias corridos de uma passagem (aberta conta até hoje), mínimo 1
export function diasPassagem(entrada: string, saida: string | null): number {
  const a = dataLocal(entrada).split("-").map(Number), b = (saida ? dataLocal(saida) : hojeBR()).split("-").map(Number);
  return Math.max(1, Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 864e5) + 1);
}

// nº do dia na OS (1º dia = dia da entrada)
export function diaNaOS(entrada: string | null, hoje = hojeBR()): number {
  if (!entrada) return 0;
  const e = new Date(entrada);   // timestamptz → data local
  const fim = hoje.split("-").map(Number);
  const ms = Date.UTC(fim[0], fim[1] - 1, fim[2]) - Date.UTC(e.getFullYear(), e.getMonth(), e.getDate());
  return Math.max(1, Math.round(ms / 864e5) + 1);
}

// pendente na chamada: campo, sem ausência e ainda não marcado
export const pendenteChamada = (l: LinhaMapa) => l.situacao !== "ausente" && l.presenca === null;
