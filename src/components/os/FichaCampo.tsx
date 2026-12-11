"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatDate } from "@/lib/format";
import { statusOSLabel } from "@/lib/os";
import { AUSENCIA, MOTIVO_SAIDA, PRESENCA, dataLocal, diasPassagem, hojeBR, type LinhaMapa, type MotivoSaida, type Presenca, type TipoAusencia } from "@/lib/equipe";

type Passagem = { id: string; os_id: string; entrada: string; saida: string | null; motivo_saida: string | null;
  ordens_servico: { numero: string | null; titulo: string; status: string } | null };

const ultimosDias = (n: number) => Array.from({ length: n }, (_, i) => {
  const d = new Date(); d.setDate(d.getDate() - (n - 1 - i));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
});

// Ficha de campo do colaborador (gerência): onde está, presença dos últimos 30 dias
// e todas as OS por onde passou, com dias e horas. Usada no mapa (painel) e em /os/mapa/[id].
export default function FichaCampo({ id, onFechar }: { id: string; onFechar?: () => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [pessoa, setPessoa] = useState<{ nome: string; cargo: string | null; funcao_padrao: string | null } | null>(null);
  const [mapa, setMapa] = useState<LinhaMapa | null>(null);
  const [pass, setPass] = useState<Passagem[]>([]);
  const [horas, setHoras] = useState<Record<string, number>>({});
  const [pres, setPres] = useState<Record<string, Presenca>>({});
  const [carregando, setCarregando] = useState(true);
  const dias = useMemo(() => ultimosDias(30), []);

  useEffect(() => {
    (async () => {
      setCarregando(true);
      const [p, m, e, a, f] = await Promise.all([
        supabase.from("vw_equipe").select("nome, cargo, funcao_padrao").eq("id", id).maybeSingle(),
        supabase.rpc("equipe_mapa", { p_data: hojeBR() }),
        supabase.from("os_equipe").select("id, os_id, entrada, saida, motivo_saida, ordens_servico(numero, titulo, status)")
          .eq("colaborador_id", id).order("entrada", { ascending: false }).range(0, 999),
        supabase.from("os_apontamentos").select("os_id, horas").eq("colaborador_id", id).range(0, 9999),
        supabase.from("equipe_presencas").select("data, status").eq("colaborador_id", id).gte("data", dias[0]).range(0, 999),
      ]);
      setPessoa(p.data as any);
      setMapa(((m.data ?? []) as LinhaMapa[]).find((l) => l.colaborador_id === id) ?? null);
      setPass((e.data ?? []) as any);
      const h: Record<string, number> = {};
      for (const x of (a.data ?? []) as { os_id: string; horas: number }[]) h[x.os_id] = (h[x.os_id] ?? 0) + Number(x.horas);
      setHoras(h);
      setPres(Object.fromEntries(((f.data ?? []) as { data: string; status: Presenca }[]).map((x) => [x.data, x.status])));
      setCarregando(false);
    })();
  }, [supabase, id, dias]);

  if (carregando) return <p className="py-10 text-center text-sm text-gray-400">Carregando…</p>;
  if (!pessoa) return <p className="py-10 text-center text-sm text-gray-500">Colaborador não encontrado.</p>;

  const atual = pass.find((p) => !p.saida);
  const totalHoras = Object.values(horas).reduce((s, v) => s + v, 0);
  // agrupa passagens por OS (a pessoa pode ter ido e voltado)
  const porOS = Object.values(pass.reduce<Record<string, { os_id: string; os: Passagem["ordens_servico"]; dias: number; ini: string; fim: string | null; aberta: boolean; motivo: string | null }>>((acc, p) => {
    const v = acc[p.os_id] ?? { os_id: p.os_id, os: p.ordens_servico, dias: 0, ini: p.entrada, fim: p.saida, aberta: false, motivo: p.motivo_saida };
    v.dias += diasPassagem(p.entrada, p.saida);
    if (p.entrada < v.ini) v.ini = p.entrada;
    if (!p.saida) v.aberta = true; else if (!v.fim || p.saida > v.fim) { v.fim = p.saida; v.motivo = p.motivo_saida; }
    acc[p.os_id] = v; return acc;
  }, {})).sort((a, b) => (b.aberta ? 1 : 0) - (a.aberta ? 1 : 0) || b.ini.localeCompare(a.ini));
  const agora = atual?.ordens_servico ? `${atual.ordens_servico.numero ?? "OS"} · ${atual.ordens_servico.titulo}`
    : mapa?.situacao === "ausente" ? `${AUSENCIA[mapa.ausencia_tipo as TipoAusencia]} até ${formatDate(mapa.ausencia_fim)}` : "Livre na base";
  const corDia = (d: string) => {
    const s = pres[d];
    if (s === "presente") return "bg-green-500";
    if (s === "falta") return "bg-red-500";
    if (s === "atestado") return "bg-amber-400";
    return "bg-gray-200";
  };

  return (
    <div className="space-y-4">
      <div className="-mx-1 flex items-start justify-between gap-3 rounded-xl bg-brand-600 p-4 text-white">
        <div className="min-w-0">
          <p className="text-sm text-white/85">{mapa?.funcao ?? pessoa.cargo ?? pessoa.funcao_padrao ?? "Colaborador"}</p>
          <h2 className="text-2xl font-bold leading-tight">{pessoa.nome}</h2>
          <p className="mt-1 truncate text-sm text-white/90">Agora: {agora}</p>
        </div>
        {onFechar && <button className="grid h-11 w-11 flex-none place-items-center rounded-lg bg-white/20 text-xl" onClick={onFechar} aria-label="Fechar">×</button>}
      </div>

      {mapa?.epi_pendente && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">EPI pendente: regularize antes de ir a campo. <Link className="underline" href={`/rh/epi/${id}`}>Ver ficha de EPI</Link></p>}

      <div className="grid grid-cols-2 gap-2 text-xs text-gray-500 sm:grid-cols-4">
        <div className="rounded-xl bg-gray-50 p-3"><b className="block text-2xl text-orange-600">{mapa?.sequencia ?? 0}</b>dias seguidos sem faltar</div>
        <div className="rounded-xl bg-gray-50 p-3"><b className={`block text-2xl ${mapa?.faltas_mes ? "text-red-600" : "text-gray-900"}`}>{mapa?.faltas_mes ?? 0}</b>faltas no mês</div>
        <div className="rounded-xl bg-gray-50 p-3"><b className="block text-2xl text-gray-900">{porOS.length}</b>OS pelo mapa</div>
        <div className="rounded-xl bg-gray-50 p-3"><b className="block text-2xl text-gray-900">{totalHoras.toLocaleString("pt-BR")}h</b>apontadas em OS</div>
      </div>

      <div>
        <p className="mb-2 text-sm font-semibold text-gray-700">Presença nos últimos 30 dias</p>
        <div className="grid grid-cols-[repeat(30,minmax(0,1fr))] gap-0.5">
          {dias.map((d) => <span key={d} title={`${formatDate(d)} · ${pres[d] ? PRESENCA[pres[d]].label : "sem chamada"}`} className={`h-6 rounded-sm ${corDia(d)}`} />)}
        </div>
        <p className="mt-1.5 flex flex-wrap gap-3 text-xs text-gray-500">
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-green-500" />presente</span>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-red-500" />falta</span>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-amber-400" />atestado</span>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-gray-200" />sem chamada</span>
        </p>
      </div>

      <div>
        <p className="mb-2 text-sm font-semibold text-gray-700">Serviços</p>
        {porOS.length ? (
          <ol className="space-y-2">
            {porOS.map((o) => (
              <li key={o.os_id} className={`rounded-xl border p-3 text-sm ${o.aberta ? "border-brand-600 bg-brand-50" : "border-gray-200"}`}>
                <div className="flex items-start justify-between gap-3">
                  <Link href={`/os/${o.os_id}`} className="min-w-0 hover:underline">
                    <span className="text-xs text-gray-500">{o.os?.numero ?? "OS"} · {statusOSLabel(o.os?.status)}</span>
                    <span className="block truncate font-medium text-gray-900">{o.os?.titulo ?? "—"}</span>
                  </Link>
                  <b className="whitespace-nowrap text-gray-800">{(horas[o.os_id] ?? 0).toLocaleString("pt-BR")}h</b>
                </div>
                <p className="mt-0.5 text-xs text-gray-500">
                  {formatDate(dataLocal(o.ini))} → {o.aberta ? "hoje" : formatDate(dataLocal(o.fim!))} · {o.dias} dia(s)
                  {!o.aberta && o.motivo ? ` · ${MOTIVO_SAIDA[o.motivo as MotivoSaida] ?? ""}` : ""}
                </p>
              </li>
            ))}
          </ol>
        ) : <p className="rounded-lg border border-dashed border-gray-200 p-4 text-center text-sm text-gray-500">Ainda não passou por nenhuma OS pelo mapa.</p>}
      </div>
    </div>
  );
}
