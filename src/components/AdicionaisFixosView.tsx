"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency } from "@/lib/format";
import { CORES_ADICIONAL, corAdicional, siglaAdicional, type AdicionalFixo } from "@/lib/adicionaisDia";

type Colab = { id: string; nome: string };
const num = (v: string) => { const n = parseFloat(String(v).replace(",", ".")); return isNaN(n) ? 0 : n; };

export default function AdicionaisFixosView() {
  const supabase = useMemo(() => createClient(), []);
  const [lista, setLista] = useState<AdicionalFixo[]>([]);
  const [colabs, setColabs] = useState<Colab[]>([]);
  const [aberto, setAberto] = useState<string | null>(null);   // adicional com a lista de colaboradores aberta
  const [busca, setBusca] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  const [nome, setNome] = useState("");
  const [sigla, setSigla] = useState("");
  const [valor, setValor] = useState("");
  const [cor, setCor] = useState("indigo");

  const carregar = useCallback(async () => {
    setCarregando(true); setErro(null);
    const { data, error } = await supabase.from("folha_adicionais_fixos").select("*").order("ordem").order("nome").range(0, 999);
    if (error) setErro(error.message);
    setLista((data ?? []) as AdicionalFixo[]); setCarregando(false);
  }, [supabase]);

  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => {
    supabase.from("colaboradores").select("id, nome").eq("ativo", true).order("nome").range(0, 4999)
      .then(({ data }) => setColabs((data ?? []) as Colab[]));
  }, [supabase]);
  const nomeColab = useMemo(() => Object.fromEntries(colabs.map((c) => [c.id, c.nome])), [colabs]);

  function alternarColab(a: AdicionalFixo, cid: string) {
    const atual = a.colaborador_ids ?? [];
    const novo = atual.includes(cid) ? atual.filter((x) => x !== cid) : [...atual, cid];
    // otimista: atualiza a tela já, grava em seguida
    setLista((ls) => ls.map((x) => (x.id === a.id ? { ...x, colaborador_ids: novo } : x)));
    supabase.from("folha_adicionais_fixos").update({ colaborador_ids: novo }).eq("id", a.id)
      .then(({ error }) => { if (error) { setErro(error.message); carregar(); } });
  }

  async function adicionar(e: React.FormEvent) {
    e.preventDefault();
    if (!nome.trim()) return;
    if (num(valor) <= 0) { setErro("Informe o valor por dia."); return; }
    const ordem = lista.reduce((m, t) => Math.max(m, t.ordem), 0) + 1;
    const { error } = await supabase.from("folha_adicionais_fixos")
      .insert({ nome: nome.trim(), sigla: sigla.trim() || null, valor: num(valor), cor, ordem });
    if (error) { setErro(error.message); return; }
    setNome(""); setSigla(""); setValor(""); carregar();
  }

  async function atualizar(a: AdicionalFixo, campos: Partial<AdicionalFixo>) {
    const { error } = await supabase.from("folha_adicionais_fixos").update(campos).eq("id", a.id);
    if (error) { setErro(error.message); return; }
    carregar();
  }

  return (
    <div className="max-w-3xl">
      <h1 className="mb-1 flex items-center gap-2 text-xl font-semibold text-gray-900">🌙 Adicionais pré-fixados</h1>
      <p className="mb-4 text-sm text-gray-500">
        Adicionais com valor fixo por dia — ex.: <b>noite no shopping</b>. Na calculadora da folha você escolhe o adicional e clica nos dias
        em que ele aconteceu; o total entra no pagamento. Em <b>colaboradores</b> você define para quem ele aparece (nenhum marcado = todos).
        Mudar o valor aqui não altera meses já salvos.
      </p>

      {erro && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{erro}</div>}

      <form onSubmit={adicionar} className="card mb-4 grid gap-2 p-3 sm:grid-cols-[1fr_7rem_8rem_8rem_auto] sm:items-end">
        <label className="block">
          <span className="mb-1 block text-xs text-gray-600">Nome</span>
          <input className="inp" placeholder="Noite no shopping" value={nome} onChange={(e) => setNome(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-gray-600">Sigla</span>
          <input className="inp" maxLength={6} placeholder="SHOP" value={sigla} onChange={(e) => setSigla(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-gray-600">Valor por dia (R$)</span>
          <input type="number" step="0.01" className="inp text-right" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-gray-600">Cor</span>
          <select className="inp" value={cor} onChange={(e) => setCor(e.target.value)}>
            {Object.entries(CORES_ADICIONAL).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
          </select>
        </label>
        <button className="btn-primary" type="submit">+ Adicionar</button>
      </form>

      <div className="card divide-y divide-gray-100">
        {carregando ? <div className="px-4 py-10 text-center text-gray-400">Carregando…</div>
          : lista.length === 0 ? <div className="px-4 py-10 text-center text-gray-400">Nenhum adicional cadastrado.</div>
          : lista.map((a) => {
            const ids = a.colaborador_ids ?? [];
            const filtrados = colabs.filter((c) => !busca || c.nome.toLowerCase().includes(busca.toLowerCase()));
            return (
            <div key={a.id}>
            <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${corAdicional(a.cor).chip} ${a.ativo ? "" : "opacity-40"}`}>{siglaAdicional(a)}</span>
              <span className={`flex-1 ${a.ativo ? "text-gray-900" : "text-gray-400 line-through"}`}>
                {a.nome}
                <span className="block text-[11px] text-gray-400">
                  {ids.length === 0 ? "Todos os colaboradores"
                    : ids.length <= 3 ? ids.map((id) => nomeColab[id] ?? "—").join(", ")
                    : `${ids.length} colaboradores`}
                </span>
              </span>
              <button className={`text-sm ${aberto === a.id ? "font-medium text-brand-600" : "text-gray-500 hover:text-gray-800"}`}
                onClick={() => { setAberto(aberto === a.id ? null : a.id); setBusca(""); }}>
                👥 colaboradores
              </button>
              <span className="tabular-nums text-gray-700">{formatCurrency(Number(a.valor))}<span className="text-xs text-gray-400">/dia</span></span>
              <button className="text-sm text-gray-500 hover:text-gray-800" onClick={() => {
                const v = prompt(`Novo valor por dia de "${a.nome}" (R$):`, String(a.valor));
                if (v != null && num(v) > 0) atualizar(a, { valor: num(v) });
              }}>valor</button>
              <button className="text-sm text-gray-500 hover:text-gray-800" onClick={() => {
                const n = prompt("Nome:", a.nome)?.trim();
                if (!n) return;
                const s = prompt("Sigla (até 6 letras, aparece no calendário):", a.sigla ?? "")?.trim();
                atualizar(a, { nome: n, sigla: s || null });
              }}>renomear</button>
              <select className="rounded border border-gray-200 px-1 py-0.5 text-xs text-gray-600" value={a.cor} onChange={(e) => atualizar(a, { cor: e.target.value })}>
                {Object.entries(CORES_ADICIONAL).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
              </select>
              <button className={`text-sm ${a.ativo ? "text-amber-600 hover:text-amber-700" : "text-green-600 hover:text-green-700"}`} onClick={() => atualizar(a, { ativo: !a.ativo })}>
                {a.ativo ? "desativar" : "ativar"}
              </button>
            </div>
            {aberto === a.id && (
              <div className="border-t border-gray-100 bg-gray-50 px-4 py-3">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                  <input className="inp !w-56 py-1 text-sm" placeholder="Buscar colaborador…" value={busca} onChange={(e) => setBusca(e.target.value)} />
                  <span className="text-gray-500">{ids.length === 0 ? "Nenhum marcado = aparece para todos." : `${ids.length} marcado(s) — só eles veem este adicional.`}</span>
                  {ids.length > 0 && (
                    <button className="text-gray-500 hover:underline" onClick={() => atualizar(a, { colaborador_ids: [] })}>limpar (voltar a todos)</button>
                  )}
                </div>
                <div className="grid max-h-64 gap-x-4 gap-y-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                  {filtrados.map((c) => (
                    <label key={c.id} className="flex items-center gap-2 text-sm text-gray-700">
                      <input type="checkbox" checked={ids.includes(c.id)} onChange={() => alternarColab(a, c.id)} />
                      <span className="truncate">{c.nome}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            </div>
            );
          })}
      </div>
    </div>
  );
}
