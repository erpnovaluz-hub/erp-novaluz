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

// ===== Reconhecimento (só reconhecimento: não entra em bônus nem avaliação) =====
// Tudo calculado do histórico; nenhuma tabela guarda medalha.
export type StatsCampo = {
  osConcluidas: number;     // OS concluídas/faturadas em que trabalhou (mapa ou apontamento)
  horas: number;            // horas apontadas em OS
  sequencia: number;        // dias presentes desde a última falta
  epiPendente: boolean;
  mesAnteriorSemFalta: boolean;  // houve chamada no mês passado e nenhuma falta
};

export type Medalha = { id: string; nome: string; dica: string; icone: string; ganhou: boolean; progresso: number };

// ícones: caminhos SVG 24×24 (traço)
const IC = {
  estrela: "M12 3l2.6 5.4 5.9.9-4.3 4.1 1 5.9L12 16.5 6.8 19.3l1-5.9L3.5 9.3l5.9-.9z",
  medalha: "M12 9a6 6 0 1 1 0 12 6 6 0 0 1 0-12zM8 2l4 7 4-7",
  relogio: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zm0 4v5l4 2",
  chama: "M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-6 1-9.5z",
  escudo: "M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z",
  calendario: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4",
};

export function medalhas(s: StatsCampo): Medalha[] {
  const m = (id: string, nome: string, dica: string, icone: string, atual: number, meta: number) =>
    ({ id, nome, dica, icone, ganhou: atual >= meta, progresso: Math.min(1, meta ? atual / meta : 0) });
  return [
    m("os1", "Primeira OS", "Concluiu a primeira OS", IC.estrela, s.osConcluidas, 1),
    m("os10", "10 OS concluídas", "Participou de 10 OS concluídas", IC.medalha, s.osConcluidas, 10),
    m("os50", "50 OS concluídas", "Participou de 50 OS concluídas", IC.medalha, s.osConcluidas, 50),
    m("h500", "500 horas", "500 horas apontadas em OS", IC.relogio, s.horas, 500),
    m("h1000", "1.000 horas", "1.000 horas apontadas em OS", IC.relogio, s.horas, 1000),
    m("seq30", "30 dias sem faltar", "30 dias de presença seguidos", IC.chama, s.sequencia, 30),
    m("seq100", "100 dias sem faltar", "100 dias de presença seguidos", IC.chama, s.sequencia, 100),
    m("mes", "Mês sem faltas", "Nenhuma falta no mês passado", IC.calendario, s.mesAnteriorSemFalta ? 1 : 0, 1),
    m("epi", "EPI em dia", "Todos os EPIs da função em dia", IC.escudo, s.epiPendente ? 0 : 1, 1),
  ];
}

// nível pelas horas em OS: a cada 500h sobe um nível
export const NOMES_NIVEL = ["Aprendiz", "Profissional", "Experiente", "Referência", "Mestre"];
export function nivel(horas: number) {
  const n = Math.floor(Math.max(0, horas) / 500) + 1;
  return { numero: n, nome: NOMES_NIVEL[Math.min(n - 1, NOMES_NIVEL.length - 1)], progresso: (Math.max(0, horas) % 500) / 500, faltam: 500 - (Math.max(0, horas) % 500) };
}

// marcos da sequência que merecem comemoração na chamada
export const MARCOS_SEQUENCIA = [10, 30, 60, 100, 200, 365];
