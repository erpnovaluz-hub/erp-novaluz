"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { buscarTodos } from "@/lib/supabase/buscarTodos";
import { useAcesso, usePode } from "@/components/AcessoProvider";

type Colab = { id: string; nome: string; tipo_contrato: string | null };
type Status = "pendente" | "aprovado" | "reprovado";
type HE = {
  id: string; colaborador_id: string; data: string; horas: number; tipo: "util" | "domingo";
  motivo: string | null; status: Status; aprovado_em: string | null; obs_aprovacao: string | null;
};

const MESES = ["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
const DOW = ["dom","seg","ter","qua","qui","sex","sáb"];
const ESTILO: Record<Status, string> = {
  pendente: "bg-amber-100 text-amber-800",
  aprovado: "bg-green-100 text-green-800",
  reprovado: "bg-red-100 text-red-700",
};
const ROTULO: Record<Status, string> = { pendente: "Pendente", aprovado: "Aprovada", reprovado: "Reprovada" };
const num = (v: string) => { const n = parseFloat(String(v).replace(",", ".")); return isNaN(n) ? 0 : n; };
const fmtH = (h: number) => `${Number(h).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}h`;
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const tipoDaData = (iso: string): "util" | "domingo" => (iso && new Date(iso + "T00:00:00").getDay() === 0 ? "domingo" : "util");

export default function LancadorHorasExtras() {
  const supabase = useMemo(() => createClient(), []);
  const { gerencia } = useAcesso();
  const podeEditar = usePode("rh", "editar");
  const hoje = new Date();

  const [ano, setAno] = useState(String(hoje.getFullYear()));
  const [mes, setMes] = useState(String(hoje.getMonth() + 1).padStart(2, "0"));
  const [filtroColab, setFiltroColab] = useState("");
  const [filtroStatus, setFiltroStatus] = useState<"" | Status>("");

  const [colabs, setColabs] = useState<Colab[]>([]);
  const [lista, setLista] = useState<HE[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // formulário
  const [fColab, setFColab] = useState("");
  const [fData, setFData] = useState(hojeISO());
  const [fHoras, setFHoras] = useState("");
  const [fTipo, setFTipo] = useState<"util" | "domingo">(tipoDaData(hojeISO()));
  const [fMotivo, setFMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);

  const ini = `${ano}-${mes}-01`;
  const fim = (() => { const d = new Date(+ano, +mes, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; })();
  const anos = useMemo(() => Array.from({ length: 6 }, (_, i) => String(hoje.getFullYear() - 3 + i)), [hoje]);

  useEffect(() => {
    supabase.from("colaboradores").select("id, nome, tipo_contrato").eq("ativo", true).order("nome").range(0, 4999)
      .then(({ data }) => setColabs((data ?? []) as Colab[]));
  }, [supabase]);

  const carregar = useCallback(async () => {
    setCarregando(true); setErro(null);
    const { data, error } = await buscarTodos<HE>(
      supabase.from("horas_extras").select("id, colaborador_id, data, horas, tipo, motivo, status, aprovado_em, obs_aprovacao")
        .gte("data", ini).lt("data", fim).order("data", { ascending: false }).order("criado_em", { ascending: false }),
    );
    if (error) setErro(error.message);
    setLista((data ?? []) as HE[]);
    setCarregando(false);
  }, [supabase, ini, fim]);

  useEffect(() => { carregar(); }, [carregar]);

  const nomeColab = useMemo(() => Object.fromEntries(colabs.map((c) => [c.id, c.nome])), [colabs]);
  const filtrada = lista.filter((h) => (!filtroColab || h.colaborador_id === filtroColab) && (!filtroStatus || h.status === filtroStatus));
  const pendentesFiltro = filtrada.filter((h) => h.status === "pendente");

  // resumo por colaborador (mês inteiro, respeita o filtro de colaborador)
  const resumo = useMemo(() => {
    const r: Record<string, { util: number; domingo: number; pend: number }> = {};
    for (const h of lista) {
      if (filtroColab && h.colaborador_id !== filtroColab) continue;
      const x = (r[h.colaborador_id] ??= { util: 0, domingo: 0, pend: 0 });
      if (h.status === "aprovado") x[h.tipo] += Number(h.horas);
      if (h.status === "pendente") x.pend += Number(h.horas);
    }
    return Object.entries(r).sort((a, b) => (nomeColab[a[0]] ?? "").localeCompare(nomeColab[b[0]] ?? ""));
  }, [lista, filtroColab, nomeColab]);

  async function lancar(e: React.FormEvent) {
    e.preventDefault();
    if (!fColab) { setErro("Escolha o colaborador."); return; }
    if (num(fHoras) <= 0) { setErro("Informe as horas."); return; }
    setSalvando(true); setErro(null); setMsg(null);
    const { error } = await supabase.from("horas_extras").insert({
      colaborador_id: fColab, data: fData, horas: num(fHoras), tipo: fTipo, motivo: fMotivo || null,
    });
    setSalvando(false);
    if (error) { setErro(error.message); return; }
    setMsg(`Lançado: ${fmtH(num(fHoras))} para ${nomeColab[fColab]} em ${fData.split("-").reverse().join("/")} — aguardando aprovação.`);
    setFHoras(""); setFMotivo("");
    // se lançou noutro mês, pula para ele
    if (fData.slice(0, 7) !== `${ano}-${mes}`) { setAno(fData.slice(0, 4)); setMes(fData.slice(5, 7)); } else carregar();
  }

  async function decidir(ids: string[], status: Status) {
    if (!ids.length) return;
    let obs: string | null = null;
    if (status === "reprovado") {
      obs = prompt("Motivo da reprovação (opcional):") ?? null;
    }
    setErro(null); setMsg(null);
    const { error } = await supabase.from("horas_extras").update({ status, obs_aprovacao: obs }).in("id", ids);
    if (error) { setErro(error.message); return; }
    setMsg(status === "aprovado" ? `${ids.length} hora(s) extra(s) aprovada(s).` : status === "reprovado" ? "Reprovada." : "Voltou para pendente.");
    carregar();
  }

  async function excluir(h: HE) {
    if (!confirm(`Excluir ${fmtH(h.horas)} de ${nomeColab[h.colaborador_id]} em ${h.data.split("-").reverse().join("/")}?`)) return;
    const { error } = await supabase.from("horas_extras").delete().eq("id", h.id);
    if (error) { setErro(error.message); return; }
    carregar();
  }

  return (
    <div className="max-w-5xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-gray-900">⏰ Horas extras</h1>
        <div className="flex flex-wrap items-center gap-2">
          <select className="inp !w-auto py-1.5" value={filtroColab} onChange={(e) => setFiltroColab(e.target.value)}>
            <option value="">Todos os colaboradores</option>
            {colabs.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
          <select className="inp !w-auto py-1.5" value={filtroStatus} onChange={(e) => setFiltroStatus(e.target.value as any)}>
            <option value="">Todas</option>
            <option value="pendente">Pendentes</option>
            <option value="aprovado">Aprovadas</option>
            <option value="reprovado">Reprovadas</option>
          </select>
          <select className="inp !w-auto py-1.5" value={mes} onChange={(e) => setMes(e.target.value)}>
            {MESES.map((mn, i) => <option key={i} value={String(i + 1).padStart(2, "0")}>{mn}</option>)}
          </select>
          <select className="inp !w-auto py-1.5" value={ano} onChange={(e) => setAno(e.target.value)}>
            {anos.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
      </div>

      {msg && <div className="mb-4 rounded-lg bg-green-50 p-3 text-sm text-green-700">{msg}</div>}
      {erro && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{erro}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        {/* LANÇAR */}
        <div className="space-y-4 lg:col-span-1">
          {podeEditar && (
            <form onSubmit={lancar} className="card space-y-3 p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-400">Apontar hora extra</h3>
              <label className="block">
                <span className="mb-1 block text-xs text-gray-600">Colaborador</span>
                <select className="inp" value={fColab} onChange={(e) => setFColab(e.target.value)}>
                  <option value="">Escolha…</option>
                  {colabs.map((c) => <option key={c.id} value={c.id}>{c.nome}{c.tipo_contrato === "diarista" ? " (diarista)" : ""}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="mb-1 block text-xs text-gray-600">Dia</span>
                  <input type="date" className="inp" value={fData} onChange={(e) => { setFData(e.target.value); setFTipo(tipoDaData(e.target.value)); }} />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs text-gray-600">Horas</span>
                  <input type="number" step="0.25" min="0" inputMode="decimal" className="inp text-right" value={fHoras}
                    onChange={(e) => setFHoras(e.target.value)} placeholder="ex.: 2,5" />
                </label>
              </div>
              <label className="block">
                <span className="mb-1 block text-xs text-gray-600">Tipo</span>
                <select className="inp" value={fTipo} onChange={(e) => setFTipo(e.target.value as any)}>
                  <option value="util">Dia útil (50% / 63%)</option>
                  <option value="domingo">Domingo / feriado (100%)</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-gray-600">Motivo / obra</span>
                <input className="inp" value={fMotivo} onChange={(e) => setFMotivo(e.target.value)} placeholder="opcional" />
              </label>
              <button className="btn-primary w-full" disabled={salvando}>{salvando ? "Lançando…" : "➕ Lançar"}</button>
              <p className="text-[11px] text-gray-400">
                Entra como <b>pendente</b>. {gerencia ? "Você aprova na lista ao lado." : "A gerência aprova."} Só as aprovadas vão para a calculadora da folha.
              </p>
            </form>
          )}

          <div className="card p-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Resumo de {MESES[+mes - 1]}/{ano}</h3>
            {resumo.length === 0 ? <p className="text-sm text-gray-400">Nenhuma hora extra no mês.</p> : (
              <div className="divide-y divide-gray-50 text-sm">
                {resumo.map(([cid, r]) => (
                  <div key={cid} className="py-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-gray-800">{nomeColab[cid] ?? "—"}</span>
                      <a className="text-xs text-brand-600 hover:underline" href={`/rh/calculadora?colab=${cid}&mes=${mes}&ano=${ano}`}>🧮 folha</a>
                    </div>
                    <p className="text-xs text-gray-500">
                      Aprovadas: {fmtH(r.util)} útil · {fmtH(r.domingo)} dom/fer
                      {r.pend > 0 && <span className="text-amber-700"> · {fmtH(r.pend)} pendente</span>}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* LISTA */}
        <div className="card overflow-hidden lg:col-span-2">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-2">
            <span className="text-sm text-gray-500">{filtrada.length} apontamento(s)</span>
            {gerencia && pendentesFiltro.length > 0 && (
              <button className="btn-ghost py-1 text-sm" onClick={() => {
                if (confirm(`Aprovar ${pendentesFiltro.length} hora(s) extra(s) pendente(s) da lista?`)) decidir(pendentesFiltro.map((h) => h.id), "aprovado");
              }}>✅ Aprovar todas pendentes ({pendentesFiltro.length})</button>
            )}
          </div>
          {carregando ? <p className="px-4 py-10 text-center text-gray-400">Carregando…</p>
            : filtrada.length === 0 ? <p className="px-4 py-10 text-center text-gray-400">Nada lançado com esse filtro.</p> : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left text-xs text-gray-500">
                <tr>
                  <th className="px-3 py-2">Dia</th>
                  <th className="px-3 py-2">Colaborador</th>
                  <th className="px-3 py-2 text-right">Horas</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filtrada.map((h) => {
                  const d = new Date(h.data + "T00:00:00");
                  return (
                    <tr key={h.id} className="align-top">
                      <td className="whitespace-nowrap px-3 py-2 text-gray-700">{h.data.slice(8)}/{h.data.slice(5, 7)} <span className="text-xs text-gray-400">{DOW[d.getDay()]}</span></td>
                      <td className="px-3 py-2">
                        <span className="text-gray-800">{nomeColab[h.colaborador_id] ?? "—"}</span>
                        {h.motivo && <span className="block text-xs text-gray-400">{h.motivo}</span>}
                        {h.status === "reprovado" && h.obs_aprovacao && <span className="block text-xs text-red-500">Reprovada: {h.obs_aprovacao}</span>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                        {fmtH(h.horas)} <span className="text-xs text-gray-400">{h.tipo === "domingo" ? "100%" : "útil"}</span>
                      </td>
                      <td className="px-3 py-2"><span className={`rounded px-1.5 py-0.5 text-xs ${ESTILO[h.status]}`}>{ROTULO[h.status]}</span></td>
                      <td className="whitespace-nowrap px-3 py-2 text-right text-xs">
                        {gerencia && h.status !== "aprovado" && <button className="mr-2 text-green-700 hover:underline" onClick={() => decidir([h.id], "aprovado")}>Aprovar</button>}
                        {gerencia && h.status !== "reprovado" && <button className="mr-2 text-red-600 hover:underline" onClick={() => decidir([h.id], "reprovado")}>Reprovar</button>}
                        {gerencia && h.status !== "pendente" && <button className="mr-2 text-gray-500 hover:underline" onClick={() => decidir([h.id], "pendente")}>Desfazer</button>}
                        {podeEditar && (h.status === "pendente" || gerencia) && <button className="text-gray-400 hover:text-red-600" title="Excluir" onClick={() => excluir(h)}>🗑</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
