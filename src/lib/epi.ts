// =============================================================================
// EPI por colaborador (migrations 0082 e 0083)
// =============================================================================

export type Situacao = "nunca" | "vencido" | "vence_breve" | "em_dia";
export type MotivoAntecipada = "dano" | "perda" | "outro";

// linha da rpc epi_situacao(): o que a função exige × a última entrega
export type SituacaoEpi = {
  colaborador_id: string; colaborador_nome: string; funcao_id: string; funcao_nome: string;
  produto_id: string; produto_nome: string; unidade: string | null; ca_numero: string | null; ca_validade: string | null;
  quantidade: number; troca_dias: number; ultima_entrega: string | null; proxima_troca: string | null; situacao: Situacao;
};

export const SITUACAO_EPI: Record<Situacao, { label: string; chip: string }> = {
  nunca: { label: "NUNCA ENTREGUE", chip: "bg-red-100 text-red-700" },
  vencido: { label: "VENCIDO", chip: "bg-red-100 text-red-700" },
  vence_breve: { label: "VENCE EM BREVE", chip: "bg-amber-100 text-amber-800" },
  em_dia: { label: "EM DIA", chip: "bg-green-100 text-green-700" },
};

export const precisaEntregar = (s: Situacao) => s !== "em_dia";

export const MOTIVOS_ANTECIPADA: { value: MotivoAntecipada; label: string }[] = [
  { value: "dano", label: "Danificado" },
  { value: "perda", label: "Perdido" },
  { value: "outro", label: "Outro" },
];

export const MOTIVO_ENTREGA: Record<string, string> = {
  primeira: "Primeira entrega",
  troca: "Troca no prazo",
  antecipada: "Troca antecipada",
};
