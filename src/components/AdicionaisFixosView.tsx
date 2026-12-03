"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency } from "@/lib/format";
import { CORES_ADICIONAL, corAdicional, siglaAdicional, type AdicionalFixo } from "@/lib/adicionaisDia";

const num = (v: string) => { const n = parseFloat(String(v).replace(",", ".")); return isNaN(n) ? 0 : n; };

export default function AdicionaisFixosView() {
  const supabase = useMemo(() => createClient(), []);
  const [lista, setLista] = useState<AdicionalFixo[]>([]);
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
        em que ele aconteceu; o total entra no pagamento. Mudar o valor aqui não altera meses já salvos.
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
          : lista.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${corAdicional(a.cor).chip} ${a.ativo ? "" : "opacity-40"}`}>{siglaAdicional(a)}</span>
              <span className={`flex-1 ${a.ativo ? "text-gray-900" : "text-gray-400 line-through"}`}>{a.nome}</span>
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
          ))}
      </div>
    </div>
  );
}
