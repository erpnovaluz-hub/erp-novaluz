"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAcesso } from "@/components/AcessoProvider";
import { formatDate } from "@/lib/format";
import { MOTIVO_SAIDA, dataLocal, diasPassagem, type MotivoSaida, type PassagemOS } from "@/lib/equipe";

type Ev = { quando: string; tipo: "entrou" | "saiu" | "falta" | "atestado"; colab: string; texto: string };

// Equipe de campo da OS (mapa da equipe, migration 0086): quem está agora,
// quem já passou (dias e horas) e a linha do tempo de entradas, saídas e faltas.
export default function OSEquipeHistorico({ osId }: { osId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const { gerencia } = useAcesso();
  const [pass, setPass] = useState<PassagemOS[]>([]);
  const [faltas, setFaltas] = useState<{ data: string; colaborador_id: string; status: string }[]>([]);
  const [horas, setHoras] = useState<Record<string, number>>({});
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const [verTudo, setVerTudo] = useState(false);
  const [semTabela, setSemTabela] = useState(false);

  const carregar = useCallback(async () => {
    const [p, f, a] = await Promise.all([
      supabase.from("os_equipe").select("id, os_id, colaborador_id, entrada, saida, motivo_saida").eq("os_id", osId).order("entrada").range(0, 1999),
      supabase.from("equipe_presencas").select("data, colaborador_id, status").eq("os_id", osId).in("status", ["falta", "atestado"]).range(0, 1999),
      supabase.from("os_apontamentos").select("colaborador_id, horas").eq("os_id", osId).range(0, 9999),
    ]);
    if (p.error) { setSemTabela(true); return; }   // migration 0086 ainda não rodada
    const ps = (p.data ?? []) as PassagemOS[];
    const h: Record<string, number> = {};
    for (const x of (a.data ?? []) as { colaborador_id: string; horas: number }[]) h[x.colaborador_id] = (h[x.colaborador_id] ?? 0) + Number(x.horas);
    const ids = [...new Set([...ps.map((x) => x.colaborador_id), ...Object.keys(h)])];
    const n = ids.length ? await supabase.from("vw_equipe").select("id, nome").in("id", ids) : { data: [] };
    setPass(ps);
    setFaltas((f.data ?? []) as any[]);
    setHoras(h);
    setNomes(Object.fromEntries(((n.data ?? []) as { id: string; nome: string }[]).map((x) => [x.id, x.nome])));
  }, [supabase, osId]);
  useEffect(() => { carregar(); }, [carregar]);

  if (semTabela || (!pass.length && !faltas.length)) return null;

  const nome = (id: string) => nomes[id] ?? "—";
  const pessoa = (id: string) => gerencia
    ? <Link href={`/os/mapa/${id}`} className="font-medium text-gray-800 hover:underline">{nome(id)}</Link>
    : <b className="font-medium text-gray-800">{nome(id)}</b>;

  const agora = pass.filter((p) => !p.saida);
  // por pessoa: total de dias na OS (somando passagens) e horas apontadas
  const porPessoa = Object.values(pass.reduce<Record<string, { id: string; dias: number; ini: string; fim: string | null; aberta: boolean }>>((acc, p) => {
    const v = acc[p.colaborador_id] ?? { id: p.colaborador_id, dias: 0, ini: p.entrada, fim: p.saida, aberta: false };
    v.dias += diasPassagem(p.entrada, p.saida);
    if (p.entrada < v.ini) v.ini = p.entrada;
    if (!p.saida) v.aberta = true; else if (!v.fim || p.saida > v.fim) v.fim = p.saida;
    acc[p.colaborador_id] = v; return acc;
  }, {})).sort((a, b) => (horas[b.id] ?? 0) - (horas[a.id] ?? 0));
  const maxH = Math.max(1, ...porPessoa.map((p) => horas[p.id] ?? 0));

  const eventos: Ev[] = [
    ...pass.map((p) => ({ quando: p.entrada, tipo: "entrou" as const, colab: p.colaborador_id, texto: "entrou na OS" })),
    ...pass.filter((p) => p.saida).map((p) => ({ quando: p.saida!, tipo: "saiu" as const, colab: p.colaborador_id,
      texto: `saiu · ${MOTIVO_SAIDA[p.motivo_saida as MotivoSaida] ?? ""}` })),
    ...faltas.map((f) => ({ quando: f.data + "T12:00:00", tipo: f.status as "falta" | "atestado", colab: f.colaborador_id,
      texto: f.status === "atestado" ? "não veio (atestado)" : "faltou" })),
  ].sort((a, b) => b.quando.localeCompare(a.quando));
  const visiveis = verTudo ? eventos : eventos.slice(0, 8);
  const ponto = { entrou: "border-brand-600 bg-white", saiu: "border-gray-400 bg-white", falta: "border-red-600 bg-red-600", atestado: "border-amber-500 bg-amber-500" };

  return (
    <div className="card space-y-4 p-4 text-sm">
      <div>
        <p className="font-semibold text-gray-900">👷 Equipe de campo</p>
        <p className="text-xs text-gray-500">
          {agora.length ? `Agora: ${agora.map((p) => nome(p.colaborador_id).split(" ")[0]).join(", ")}` : "Ninguém alocado agora"}
          {" · "}{porPessoa.length} pessoa(s) já passaram por esta OS
        </p>
      </div>

      <div className="space-y-2">
        {porPessoa.map((p) => (
          <div key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1">
            <span className="min-w-0 truncate">{pessoa(p.id)}
              <span className="text-xs text-gray-500"> · {p.dias} dia(s) · {formatDate(dataLocal(p.ini))} → {p.aberta ? "hoje" : formatDate(dataLocal(p.fim!))}</span>
            </span>
            <b className="text-gray-800">{(horas[p.id] ?? 0).toLocaleString("pt-BR")}h</b>
            <div className="col-span-2 h-1.5 overflow-hidden rounded-full bg-gray-100">
              <span className={`block h-full rounded-full ${p.aberta ? "bg-brand-600" : "bg-gray-400"}`} style={{ width: `${((horas[p.id] ?? 0) / maxH) * 100}%` }} />
            </div>
          </div>
        ))}
      </div>

      <div>
        <p className="mb-2 text-xs font-semibold text-gray-500">Linha do tempo da equipe</p>
        <ol className="space-y-2.5 border-l-2 border-gray-100 pl-4">
          {visiveis.map((e, i) => (
            <li key={i} className="relative text-xs text-gray-600">
              <span className={`absolute -left-[23px] top-0.5 h-3 w-3 rounded-full border-2 ${ponto[e.tipo]}`} />
              {pessoa(e.colab)} {e.texto}
              <span className="text-gray-400"> — {formatDate(dataLocal(e.quando))}</span>
            </li>
          ))}
        </ol>
        {eventos.length > 8 && (
          <button className="mt-2 text-xs text-brand-600 hover:underline" onClick={() => setVerTudo(!verTudo)}>
            {verTudo ? "Ver menos" : `Ver tudo (${eventos.length})`}
          </button>
        )}
      </div>
    </div>
  );
}
