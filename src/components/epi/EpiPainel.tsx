"use client";

// =============================================================================
// RH → Controle de EPI (EPI · Bloco 3): a empresa toda numa tela.
// Fonte: rpc epi_situacao() (migration 0083) — função × última entrega.
// =============================================================================

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatDate } from "@/lib/format";
import { normalizar } from "@/lib/planilha";
import { SITUACAO_EPI, type Situacao, type SituacaoEpi } from "@/lib/epi";

type Pessoa = { id: string; nome: string; funcao: string; itens: SituacaoEpi[]; pior: Situacao };
const PESO: Record<Situacao, number> = { nunca: 3, vencido: 2, vence_breve: 1, em_dia: 0 };
const hoje = () => new Date().toLocaleDateString("sv-SE");   // AAAA-MM-DD local

export default function EpiPainel() {
  const supabase = useMemo(() => createClient(), []);
  const [linhas, setLinhas] = useState<SituacaoEpi[]>([]);
  const [semFuncao, setSemFuncao] = useState<{ id: string; nome: string }[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"pendentes" | Situacao | "todos">("pendentes");
  const [funcao, setFuncao] = useState("");
  const [busca, setBusca] = useState("");

  useEffect(() => {
    (async () => {
      const [s, c] = await Promise.all([
        supabase.rpc("epi_situacao", { p_colaborador: null }),
        supabase.from("colaboradores").select("id, nome").eq("ativo", true).is("funcao_id", null).order("nome").range(0, 999),
      ]);
      if (s.error) setErro(s.error.message.includes("epi_situacao")
        ? "Rode as migrations 0082 e 0083 no SQL Editor do Supabase para usar o controle de EPI."
        : s.error.message);
      setLinhas((s.data ?? []) as SituacaoEpi[]);
      setSemFuncao(c.data ?? []);
      setCarregando(false);
    })();
  }, [supabase]);

  const pessoas = useMemo(() => {
    const m = new Map<string, Pessoa>();
    for (const l of linhas) {
      let p = m.get(l.colaborador_id);
      if (!p) { p = { id: l.colaborador_id, nome: l.colaborador_nome, funcao: l.funcao_nome, itens: [], pior: "em_dia" }; m.set(p.id, p); }
      p.itens.push(l);
      if (PESO[l.situacao] > PESO[p.pior]) p.pior = l.situacao;
    }
    return [...m.values()];
  }, [linhas]);

  const contagem = useMemo(() => {
    const c: Record<Situacao, number> = { nunca: 0, vencido: 0, vence_breve: 0, em_dia: 0 };
    for (const l of linhas) c[l.situacao]++;
    return c;
  }, [linhas]);

  const funcoes = useMemo(() => [...new Set(pessoas.map((p) => p.funcao))].sort(), [pessoas]);

  // CA vencido ou sem CA entre os EPIs exigidos (um por produto)
  const caPendentes = useMemo(() => {
    const m = new Map<string, SituacaoEpi>();
    for (const l of linhas) if (!l.ca_numero || (l.ca_validade && l.ca_validade < hoje())) m.set(l.produto_id, l);
    return [...m.values()].sort((a, b) => a.produto_nome.localeCompare(b.produto_nome));
  }, [linhas]);

  const q = normalizar(busca);
  const visiveis = pessoas
    .filter((p) => !funcao || p.funcao === funcao)
    .filter((p) => !q || normalizar(p.nome).includes(q))
    .map((p) => ({
      ...p,
      itens: filtro === "todos" ? p.itens
        : filtro === "pendentes" ? p.itens.filter((i) => i.situacao !== "em_dia")
        : p.itens.filter((i) => i.situacao === filtro),
    }))
    .filter((p) => filtro === "todos" || p.itens.length > 0)
    .sort((a, b) => PESO[b.pior] - PESO[a.pior] || a.nome.localeCompare(b.nome));

  const tiles: { key: Situacao; label: string; cor: string }[] = [
    { key: "nunca", label: "Nunca entregues", cor: "text-red-700" },
    { key: "vencido", label: "Vencidos", cor: "text-red-700" },
    { key: "vence_breve", label: "Vencem em 7 dias", cor: "text-amber-700" },
    { key: "em_dia", label: "Em dia", cor: "text-green-700" },
  ];

  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">🦺 Controle de EPI</h1>
          <p className="text-sm text-gray-500">O que cada função exige × o que cada colaborador recebeu. As entregas são feitas no balcão do almoxarifado.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/rh/funcoes" className="btn-ghost text-sm ring-1 ring-gray-200">Funções e EPIs</Link>
          <Link href="/estoque/balcao" className="btn-ghost text-sm ring-1 ring-gray-200">🏪 Balcão</Link>
        </div>
      </div>

      {erro && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{erro}</div>}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((t) => (
          <button key={t.key} onClick={() => setFiltro(filtro === t.key ? "pendentes" : t.key)}
            className={`card p-3 text-left transition ${filtro === t.key ? "ring-2 ring-brand-500" : "hover:bg-gray-50"}`}>
            <p className={`text-2xl font-semibold tabular-nums ${t.cor}`}>{contagem[t.key]}</p>
            <p className="text-xs text-gray-500">{t.label}</p>
          </button>
        ))}
      </div>

      {(semFuncao.length > 0 || caPendentes.length > 0) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {semFuncao.length > 0 && (
            <div className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
              <b>{semFuncao.length}</b> colaborador(es) sem função — o controle não sabe que EPIs cobrar:{" "}
              {semFuncao.slice(0, 6).map((c) => c.nome).join(", ")}{semFuncao.length > 6 ? "…" : ""}.{" "}
              <Link href="/e/colaboradores" className="text-brand-600 hover:underline">Definir</Link>
            </div>
          )}
          {caPendentes.length > 0 && (
            <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              <b>CA pendente</b> em {caPendentes.length} EPI(s):{" "}
              {caPendentes.slice(0, 5).map((c) => `${c.produto_nome} (${c.ca_numero ? `vencido ${formatDate(c.ca_validade)}` : "sem CA"})`).join(", ")}
              {caPendentes.length > 5 ? "…" : ""}. <Link href="/e/produtos" className="underline">Atualizar no produto</Link>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input className="inp !w-56" placeholder="Buscar colaborador…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <select className="inp !w-48" value={funcao} onChange={(e) => setFuncao(e.target.value)}>
          <option value="">Todas as funções</option>
          {funcoes.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <select className="inp !w-52" value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)}>
          <option value="pendentes">Só pendências</option>
          <option value="todos">Todos os EPIs</option>
          {tiles.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
      </div>

      <div className="card divide-y divide-gray-100">
        {carregando ? <div className="px-4 py-10 text-center text-gray-400">Carregando…</div>
          : visiveis.length === 0 ? (
            <div className="px-4 py-10 text-center text-gray-400">
              {pessoas.length === 0 ? "Nenhum colaborador com função que exija EPI." : filtro === "pendentes" ? "Nenhuma pendência. 👍" : "Nada com esse filtro."}
            </div>
          ) : visiveis.map((p) => (
            <div key={p.id} className="px-4 py-3">
              <div className="mb-1.5 flex flex-wrap items-center gap-2">
                <Link href={`/rh/epi/${p.id}`} className="font-medium text-gray-900 hover:text-brand-600 hover:underline">{p.nome}</Link>
                <span className="text-xs text-gray-400">{p.funcao}</span>
                <Link href={`/rh/epi/${p.id}`} className="ml-auto text-xs text-brand-600 hover:underline">ficha →</Link>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {p.itens.map((i) => {
                  const st = SITUACAO_EPI[i.situacao];
                  return (
                    <span key={i.produto_id} className={`rounded px-2 py-0.5 text-xs ${st.chip}`}
                      title={i.ultima_entrega ? `Última entrega ${formatDate(i.ultima_entrega)} · troca ${formatDate(i.proxima_troca)}` : "Nunca recebeu"}>
                      {i.produto_nome}
                      <span className="opacity-70"> · {i.situacao === "nunca" ? "nunca" : formatDate(i.proxima_troca)}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}
