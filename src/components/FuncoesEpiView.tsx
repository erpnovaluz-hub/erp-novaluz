"use client";

// =============================================================================
// RH → Funções e EPIs (EPI · Bloco 1, migration 0082)
// Cada empresa cadastra suas funções e, para cada uma, os EPIs obrigatórios:
// quantidade entregue por vez + troca a cada N dias. O colaborador recebe a
// função no cadastro dele (Colaboradores → Função).
// =============================================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { buscarTodos } from "@/lib/supabase/buscarTodos";
import { formatDate } from "@/lib/format";

type Funcao = { id: string; nome: string; descricao: string | null; ativo: boolean };
type FuncaoEpi = { id: string; funcao_id: string; produto_id: string; quantidade: number; troca_dias: number; observacao: string | null };
type Epi = { id: string; nome: string; codigo: string | null; unidade: string; ca_numero: string | null; ca_validade: string | null };
type Colab = { id: string; nome: string; funcao_id: string | null };

const num = (v: string) => { const n = parseFloat(String(v).replace(",", ".")); return isNaN(n) ? 0 : n; };
const hoje = () => new Date().toISOString().slice(0, 10);

function prazoTexto(d: number) {
  if (d % 365 === 0) return d === 365 ? "1 ano" : `${d / 365} anos`;
  if (d % 30 === 0) return d === 30 ? "1 mês" : `${d / 30} meses`;
  return `${d} dias`;
}

function CA({ epi }: { epi?: Epi }) {
  if (!epi?.ca_numero) return <span className="text-xs text-amber-600">sem CA</span>;
  const vencido = epi.ca_validade && epi.ca_validade < hoje();
  return (
    <span className={`text-xs ${vencido ? "font-medium text-red-600" : "text-gray-500"}`}>
      CA {epi.ca_numero}{epi.ca_validade ? ` · ${vencido ? "vencido em" : "válido até"} ${formatDate(epi.ca_validade)}` : ""}
    </span>
  );
}

export default function FuncoesEpiView() {
  const supabase = useMemo(() => createClient(), []);
  const [funcoes, setFuncoes] = useState<Funcao[]>([]);
  const [itens, setItens] = useState<FuncaoEpi[]>([]);
  const [epis, setEpis] = useState<Epi[]>([]);
  const [colabs, setColabs] = useState<Colab[]>([]);
  const [aberta, setAberta] = useState<string | null>(null);
  const [mostrarInativas, setMostrarInativas] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  const [nome, setNome] = useState("");
  // formulário "adicionar EPI" da função aberta
  const [novoEpi, setNovoEpi] = useState("");
  const [novaQtd, setNovaQtd] = useState("1");
  const [novoPrazo, setNovoPrazo] = useState("");

  const carregar = useCallback(async () => {
    setCarregando(true); setErro(null);
    const [f, fe, p, c] = await Promise.all([
      supabase.from("funcoes").select("id, nome, descricao, ativo").order("nome").range(0, 999),
      buscarTodos<FuncaoEpi>(supabase.from("funcao_epis").select("id, funcao_id, produto_id, quantidade, troca_dias, observacao")),
      buscarTodos<Epi>(supabase.from("produtos").select("id, nome, codigo, unidade, ca_numero, ca_validade").eq("secao", "epis").eq("ativo", true).order("nome"), "id"),
      buscarTodos<Colab>(supabase.from("colaboradores").select("id, nome, funcao_id").eq("ativo", true).order("nome"), "id"),
    ]);
    const e = f.error ?? fe.error ?? p.error ?? c.error;
    if (e) setErro(e.message.includes("funcoes") || e.message.includes("funcao_epis")
      ? "As tabelas de funções ainda não existem: rode a migration 0082_epi_funcoes.sql no SQL Editor do Supabase."
      : e.message);
    setFuncoes((f.data ?? []) as Funcao[]);
    setItens(fe.data);
    setEpis(p.data);
    setColabs(c.data);
    setCarregando(false);
  }, [supabase]);

  useEffect(() => { carregar(); }, [carregar]);

  const epiPorId = useMemo(() => Object.fromEntries(epis.map((e) => [e.id, e])), [epis]);
  const nomeProduto = useCallback((id: string) => epiPorId[id]?.nome ?? "(produto fora da seção EPIs)", [epiPorId]);
  const visiveis = funcoes.filter((f) => mostrarInativas || f.ativo);
  const semFuncao = colabs.filter((c) => !c.funcao_id);

  async function criarFuncao(e: React.FormEvent) {
    e.preventDefault();
    const n = nome.trim();
    if (!n) return;
    const { data, error } = await supabase.from("funcoes").insert({ nome: n }).select("id").single();
    if (error) { setErro(error.code === "23505" ? `Já existe uma função chamada "${n}".` : error.message); return; }
    setNome(""); setAberta(data.id); await carregar();
  }

  async function atualizarFuncao(f: Funcao, campos: Partial<Funcao>) {
    const { error } = await supabase.from("funcoes").update(campos).eq("id", f.id);
    if (error) { setErro(error.code === "23505" ? "Já existe uma função com esse nome." : error.message); return; }
    carregar();
  }

  async function excluirFuncao(f: Funcao) {
    const qtd = colabs.filter((c) => c.funcao_id === f.id).length;
    const aviso = qtd > 0 ? `\n\n${qtd} colaborador(es) ficarão sem função.` : "";
    if (!confirm(`Excluir a função "${f.nome}" e a lista de EPIs dela?${aviso}\n\nSe ela só não é mais usada, prefira "desativar".`)) return;
    const { error } = await supabase.from("funcoes").delete().eq("id", f.id);
    if (error) { setErro(error.message); return; }
    if (aberta === f.id) setAberta(null);
    carregar();
  }

  async function adicionarEpi(funcaoId: string) {
    if (!novoEpi) { setErro("Escolha o EPI."); return; }
    const qtd = num(novaQtd), prazo = Math.round(num(novoPrazo));
    if (qtd <= 0) { setErro("Informe a quantidade."); return; }
    if (prazo <= 0) { setErro("Informe a troca em dias (ex.: 30)."); return; }
    const { error } = await supabase.from("funcao_epis").insert({ funcao_id: funcaoId, produto_id: novoEpi, quantidade: qtd, troca_dias: prazo });
    if (error) { setErro(error.code === "23505" ? "Esse EPI já está na lista desta função." : error.message); return; }
    setErro(null); setNovoEpi(""); setNovaQtd("1"); setNovoPrazo("");
    carregar();
  }

  async function atualizarItem(it: FuncaoEpi, campos: Partial<FuncaoEpi>) {
    const { error } = await supabase.from("funcao_epis").update(campos).eq("id", it.id);
    if (error) { setErro(error.message); return; }
    carregar();
  }

  async function removerItem(it: FuncaoEpi) {
    if (!confirm(`Tirar "${nomeProduto(it.produto_id)}" da lista desta função?`)) return;
    const { error } = await supabase.from("funcao_epis").delete().eq("id", it.id);
    if (error) { setErro(error.message); return; }
    carregar();
  }

  async function copiarDe(destino: Funcao, origemId: string) {
    const origem = itens.filter((i) => i.funcao_id === origemId);
    const ja = new Set(itens.filter((i) => i.funcao_id === destino.id).map((i) => i.produto_id));
    const novos = origem.filter((i) => !ja.has(i.produto_id))
      .map((i) => ({ funcao_id: destino.id, produto_id: i.produto_id, quantidade: i.quantidade, troca_dias: i.troca_dias, observacao: i.observacao }));
    if (novos.length === 0) { setErro("Nada a copiar: os EPIs daquela função já estão nesta."); return; }
    const { error } = await supabase.from("funcao_epis").insert(novos);
    if (error) { setErro(error.message); return; }
    carregar();
  }

  return (
    <div className="max-w-4xl">
      <h1 className="mb-1 flex items-center gap-2 text-xl font-semibold text-gray-900">🦺 Funções e EPIs</h1>
      <p className="mb-4 text-sm text-gray-500">
        Cadastre as funções da empresa e, em cada uma, os <b>EPIs obrigatórios</b>: quantos entregar e de quanto em quanto tempo trocar.
        A função de cada pessoa é escolhida no <Link href="/e/colaboradores" className="text-brand-600 hover:underline">cadastro de colaboradores</Link>.
        Só aparecem aqui produtos da seção <b>EPIs</b>; o nº e a validade do CA ficam no <Link href="/e/produtos" className="text-brand-600 hover:underline">cadastro do produto</Link>.
      </p>

      {erro && (
        <div className="mb-4 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          <span className="flex-1">{erro}</span>
          <button className="text-red-400 hover:text-red-600" onClick={() => setErro(null)}>✕</button>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <form onSubmit={criarFuncao} className="card flex flex-1 items-end gap-2 p-3">
          <label className="block flex-1">
            <span className="mb-1 block text-xs text-gray-600">Nova função</span>
            <input className="inp" placeholder="Soldador" value={nome} onChange={(e) => setNome(e.target.value)} />
          </label>
          <button className="btn-primary" type="submit">+ Adicionar</button>
        </form>
        {funcoes.some((f) => !f.ativo) && (
          <label className="flex items-center gap-2 pb-3 text-sm text-gray-600">
            <input type="checkbox" checked={mostrarInativas} onChange={(e) => setMostrarInativas(e.target.checked)} /> mostrar inativas
          </label>
        )}
      </div>

      {!carregando && epis.length === 0 && !erro && (
        <div className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Nenhum produto ativo na seção <b>EPIs</b>. Cadastre os EPIs em <Link href="/e/produtos" className="underline">Produtos / Insumos</Link> com a seção “EPIs”.
        </div>
      )}

      {!carregando && semFuncao.length > 0 && (
        <div className="mb-4 rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
          <b>{semFuncao.length}</b> colaborador(es) ativo(s) sem função: {semFuncao.slice(0, 8).map((c) => c.nome).join(", ")}
          {semFuncao.length > 8 ? "…" : ""}. Defina em <Link href="/e/colaboradores" className="text-brand-600 hover:underline">Colaboradores</Link>.
        </div>
      )}

      <div className="card divide-y divide-gray-100">
        {carregando ? <div className="px-4 py-10 text-center text-gray-400">Carregando…</div>
          : visiveis.length === 0 ? <div className="px-4 py-10 text-center text-gray-400">Nenhuma função cadastrada.</div>
          : visiveis.map((f) => {
            const lista = itens.filter((i) => i.funcao_id === f.id)
              .sort((a, b) => nomeProduto(a.produto_id).localeCompare(nomeProduto(b.produto_id)));
            const pessoas = colabs.filter((c) => c.funcao_id === f.id);
            const caRuim = lista.filter((i) => { const e = epiPorId[i.produto_id]; return !e?.ca_numero || (e.ca_validade && e.ca_validade < hoje()); }).length;
            const outras = funcoes.filter((o) => o.id !== f.id && itens.some((i) => i.funcao_id === o.id));
            const disponiveis = epis.filter((e) => !lista.some((i) => i.produto_id === e.id));
            const aberto = aberta === f.id;
            return (
              <div key={f.id}>
                <button className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left hover:bg-gray-50"
                  onClick={() => { setAberta(aberto ? null : f.id); setNovoEpi(""); setNovaQtd("1"); setNovoPrazo(""); }}>
                  <span className="text-gray-400">{aberto ? "▾" : "▸"}</span>
                  <span className={`flex-1 font-medium ${f.ativo ? "text-gray-900" : "text-gray-400 line-through"}`}>{f.nome}</span>
                  <span className={`text-xs ${lista.length === 0 ? "text-amber-600" : "text-gray-500"}`}>
                    {lista.length === 0 ? "sem EPIs" : `${lista.length} EPI${lista.length > 1 ? "s" : ""}`}
                  </span>
                  {caRuim > 0 && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">{caRuim} CA pendente</span>}
                  <span className="text-xs text-gray-500">👷 {pessoas.length}</span>
                </button>

                {aberto && (
                  <div className="border-t border-gray-100 bg-gray-50 px-4 py-3">
                    <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
                      <button className="text-gray-500 hover:text-gray-800" onClick={() => {
                        const n = prompt("Nome da função:", f.nome)?.trim();
                        if (n && n !== f.nome) atualizarFuncao(f, { nome: n });
                      }}>renomear</button>
                      <button className={f.ativo ? "text-amber-600 hover:text-amber-700" : "text-green-600 hover:text-green-700"}
                        onClick={() => atualizarFuncao(f, { ativo: !f.ativo })}>{f.ativo ? "desativar" : "ativar"}</button>
                      <button className="text-red-500 hover:text-red-700" onClick={() => excluirFuncao(f)}>excluir</button>
                      {outras.length > 0 && (
                        <select className="rounded border border-gray-200 bg-white px-1 py-0.5 text-xs text-gray-600" value=""
                          onChange={(e) => e.target.value && copiarDe(f, e.target.value)}>
                          <option value="">copiar EPIs de outra função…</option>
                          {outras.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
                        </select>
                      )}
                    </div>

                    <table className="mb-3 w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs text-gray-500">
                          <th className="pb-1 font-normal">EPI</th>
                          <th className="w-24 pb-1 text-right font-normal">Qtd. por entrega</th>
                          <th className="w-32 pb-1 text-right font-normal">Troca a cada</th>
                          <th className="w-16 pb-1" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200">
                        {lista.length === 0 && (
                          <tr><td colSpan={4} className="py-3 text-center text-gray-400">Nenhum EPI nesta função ainda.</td></tr>
                        )}
                        {lista.map((it) => (
                          <tr key={it.id}>
                            <td className="py-1.5">
                              <span className="text-gray-900">{nomeProduto(it.produto_id)}</span>
                              <span className="block"><CA epi={epiPorId[it.produto_id]} /></span>
                            </td>
                            <td className="py-1.5 text-right tabular-nums">
                              <button className="hover:text-brand-600 hover:underline" title="alterar quantidade" onClick={() => {
                                const v = prompt("Quantidade entregue por vez:", String(it.quantidade));
                                if (v != null && num(v) > 0) atualizarItem(it, { quantidade: num(v) });
                              }}>{Number(it.quantidade)} {epiPorId[it.produto_id]?.unidade ?? ""}</button>
                            </td>
                            <td className="py-1.5 text-right">
                              <button className="hover:text-brand-600 hover:underline" title="alterar prazo de troca" onClick={() => {
                                const v = prompt("Trocar a cada quantos dias?", String(it.troca_dias));
                                if (v != null && Math.round(num(v)) > 0) atualizarItem(it, { troca_dias: Math.round(num(v)) });
                              }}>{prazoTexto(it.troca_dias)}</button>
                            </td>
                            <td className="py-1.5 text-right">
                              <button className="text-xs text-red-500 hover:text-red-700" onClick={() => removerItem(it)}>tirar</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <div className="grid gap-2 sm:grid-cols-[1fr_6rem_8rem_auto] sm:items-end">
                      <label className="block">
                        <span className="mb-1 block text-xs text-gray-600">Adicionar EPI</span>
                        <select className="inp" value={novoEpi} onChange={(e) => setNovoEpi(e.target.value)}>
                          <option value="">— escolha —</option>
                          {disponiveis.map((e) => <option key={e.id} value={e.id}>{e.nome}{e.ca_numero ? ` (CA ${e.ca_numero})` : ""}</option>)}
                        </select>
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs text-gray-600">Qtd.</span>
                        <input type="number" step="1" min="1" className="inp text-right" value={novaQtd} onChange={(e) => setNovaQtd(e.target.value)} />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs text-gray-600">Troca (dias)</span>
                        <input type="number" step="1" min="1" className="inp text-right" placeholder="30" value={novoPrazo} onChange={(e) => setNovoPrazo(e.target.value)} />
                      </label>
                      <button className="btn-primary" onClick={() => adicionarEpi(f.id)}>+ Incluir</button>
                    </div>
                    <p className="mt-1 text-[11px] text-gray-400">Dica: 30 = mensal · 90 = trimestral · 180 = semestral · 365 = anual.</p>

                    <div className="mt-3 text-xs text-gray-500">
                      <b>Colaboradores nesta função:</b>{" "}
                      {pessoas.length === 0 ? "nenhum." : pessoas.map((p) => p.nome).join(", ")}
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
