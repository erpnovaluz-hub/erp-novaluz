"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency, formatDate } from "@/lib/format";
import { useEmissora } from "@/lib/useEmissora";
import DocHeader from "@/components/DocHeader";
import PrintButton from "@/components/PrintButton";
import Badge from "@/components/Badge";

type Row = Record<string, any>;
const STATUS = [
  { value: "aberta", label: "Aberta", color: "blue" },
  { value: "decidida", label: "Decidida (gerou pedido)", color: "green" },
  { value: "cancelada", label: "Cancelada", color: "gray" },
];
const MAX_FORNECEDORES = 3;
const chave = (produto: string, fornecedor: string) => `${produto}|${fornecedor}`;

export default function CotacaoCompraDocumento({ id }: { id: string }) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const EMISSORA = useEmissora();

  const [cot, setCot] = useState<Row | null>(null);
  const [requisicao, setRequisicao] = useState<Row | null>(null);
  const [itens, setItens] = useState<Row[]>([]);
  const [participantes, setParticipantes] = useState<Row[]>([]); // cotacao_fornecedores
  const [precos, setPrecos] = useState<Record<string, string>>({}); // chave -> preço (string p/ input)
  const [produtos, setProdutos] = useState<Record<string, { nome: string; unidade: string }>>({});
  const [fornNome, setFornNome] = useState<Record<string, string>>({});
  const [fornecedores, setFornecedores] = useState<Row[]>([]);
  const [depositos, setDepositos] = useState<Row[]>([]);
  const [categorias, setCategorias] = useState<Row[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const importouAuto = useRef(false);

  // item avulso
  const [novoProduto, setNovoProduto] = useState("");
  const [novaQtd, setNovaQtd] = useState("");

  // painel de decisão
  const [vencedorId, setVencedorId] = useState("");
  const [depositoId, setDepositoId] = useState("");
  const [categoriaId, setCategoriaId] = useState("");
  const [vencimento, setVencimento] = useState("");
  const [gerando, setGerando] = useState(false);

  /** copia para a cotação os itens pendentes da requisição que ainda não estão nela */
  const importarDaRequisicao = useCallback(async (reqId: string, jaNaCotacao: Row[]) => {
    const { data: itReq, error } = await supabase
      .from("itens_requisicao_compra").select("produto_id, quantidade, quantidade_atendida").eq("requisicao_id", reqId);
    if (error) { setErro(error.message); return 0; }
    const presentes = new Set(jaNaCotacao.map((i) => i.produto_id));
    const novos = (itReq ?? [])
      .map((r: Row) => ({ produto_id: r.produto_id, quantidade: Number(r.quantidade) - Number(r.quantidade_atendida ?? 0) }))
      .filter((r) => r.quantidade > 0 && !presentes.has(r.produto_id))
      .map((r) => ({ cotacao_id: id, ...r }));
    if (!novos.length) return 0;
    const ins = await supabase.from("itens_cotacao").insert(novos);
    if (ins.error) { setErro(ins.error.message); return 0; }
    return novos.length;
  }, [supabase, id]);

  const carregar = useCallback(async () => {
    const c = (await supabase.from("cotacoes_compra").select("*").eq("id", id).maybeSingle()).data;
    let it = (await supabase.from("itens_cotacao").select("*").eq("cotacao_id", id)).data ?? [];

    // cotação criada pelo formulário referenciando uma requisição: traz os itens dela automaticamente
    if (c?.status === "aberta" && c.requisicao_id && it.length === 0 && !importouAuto.current) {
      importouAuto.current = true;
      if (await importarDaRequisicao(c.requisicao_id, [])) {
        it = (await supabase.from("itens_cotacao").select("*").eq("cotacao_id", id)).data ?? [];
      }
    }

    const pf = await supabase.from("cotacao_fornecedores").select("*").eq("cotacao_id", id);
    const pr = await supabase.from("cotacao_precos").select("*").eq("cotacao_id", id);
    setCot(c); setItens(it); setParticipantes(pf.data ?? []);
    const mapPr: Record<string, string> = {};
    for (const p of (pr.data ?? []) as Row[]) mapPr[chave(p.produto_id, p.fornecedor_id)] = String(p.preco_unitario);
    setPrecos(mapPr);
    setRequisicao(c?.requisicao_id
      ? (await supabase.from("requisicoes_compra").select("id, numero").eq("id", c.requisicao_id).maybeSingle()).data
      : null);
    const prods = await supabase.from("produtos").select("id, nome, unidade").order("nome").range(0, 4999);
    setProdutos(Object.fromEntries((prods.data ?? []).map((x: any) => [x.id, { nome: x.nome, unidade: x.unidade }])));
    const forns = (await supabase.from("fornecedores").select("id, nome").order("nome")).data ?? [];
    setFornecedores(forns);
    setFornNome(Object.fromEntries(forns.map((x: any) => [x.id, x.nome])));
    setDepositos((await supabase.from("depositos").select("id, nome").order("nome")).data ?? []);
    setCategorias((await supabase.from("categorias_financeiras").select("id, nome").order("nome")).data ?? []);
    setCarregando(false);
  }, [supabase, id, importarDaRequisicao]);

  useEffect(() => { carregar(); }, [carregar]);

  const editavel = cot?.status === "aberta";

  async function reimportar() {
    if (!cot?.requisicao_id) return;
    setErro(null);
    const n = await importarDaRequisicao(cot.requisicao_id, itens);
    if (n === 0) setErro("Todos os itens pendentes da requisição já estão na cotação.");
    carregar();
  }
  async function addItem() {
    if (!novoProduto || !novaQtd) return;
    const { error } = await supabase.from("itens_cotacao").insert({ cotacao_id: id, produto_id: novoProduto, quantidade: Number(novaQtd) });
    if (error) return setErro(error.message);
    setNovoProduto(""); setNovaQtd(""); carregar();
  }
  async function removerItem(itemId: string) {
    if (!confirm("Remover este item da cotação?")) return;
    await supabase.from("itens_cotacao").delete().eq("id", itemId);
    carregar();
  }
  async function escolherFornecedor(fornecedorId: string) {
    if (!fornecedorId) return;
    if (participantes.length >= MAX_FORNECEDORES) return setErro(`Máximo de ${MAX_FORNECEDORES} fornecedores por cotação.`);
    setErro(null);
    const { error } = await supabase.from("cotacao_fornecedores").insert({ cotacao_id: id, fornecedor_id: fornecedorId });
    if (error) return setErro(error.message);
    carregar();
  }
  async function removerFornecedor(fornecedorId: string) {
    if (!confirm("Remover este fornecedor da cotação? Os preços dele serão apagados.")) return;
    await supabase.from("cotacao_precos").delete().eq("cotacao_id", id).eq("fornecedor_id", fornecedorId);
    await supabase.from("cotacao_fornecedores").delete().eq("cotacao_id", id).eq("fornecedor_id", fornecedorId);
    if (vencedorId === fornecedorId) setVencedorId("");
    carregar();
  }

  async function salvarPreco(produtoId: string, fornecedorId: string, valor: string) {
    const k = chave(produtoId, fornecedorId);
    const v = valor.trim().replace(",", ".");
    if (v === "") {
      await supabase.from("cotacao_precos").delete().eq("cotacao_id", id).eq("produto_id", produtoId).eq("fornecedor_id", fornecedorId);
      setPrecos((p) => { const n = { ...p }; delete n[k]; return n; });
      return;
    }
    const num = Number(v);
    if (isNaN(num) || num < 0) return;
    const { error } = await supabase.from("cotacao_precos").upsert(
      { cotacao_id: id, produto_id: produtoId, fornecedor_id: fornecedorId, preco_unitario: num },
      { onConflict: "cotacao_id,produto_id,fornecedor_id" }
    );
    if (error) setErro(error.message);
  }

  const preco = (produtoId: string, fornecedorId: string): number | null => {
    const s = precos[chave(produtoId, fornecedorId)];
    if (s == null || s.trim() === "") return null;
    const n = Number(s.replace(",", "."));
    return isNaN(n) ? null : n;
  };

  async function gerarPedido() {
    setErro(null);
    if (!vencedorId) { setErro("Escolha o fornecedor vencedor."); return; }
    const r = resumo.find((x) => x.id === vencedorId);
    if (r && r.faltam > 0 && !confirm(`${fornNome[vencedorId]} não cotou ${r.faltam} item(ns) — eles entram no pedido com preço R$ 0,00. Continuar?`)) return;
    setGerando(true);
    const { data, error } = await supabase.rpc("gerar_pedido_de_cotacao", {
      p_cotacao_id: id, p_fornecedor_id: vencedorId,
      p_deposito_id: depositoId || null, p_categoria_id: categoriaId || null, p_vencimento: vencimento || null,
    });
    setGerando(false);
    if (error) { setErro(error.message); return; }
    router.push(`/compras/pedido/${data}`);
  }

  // ---- comparação ---------------------------------------------------------
  const fornIds = participantes.map((p) => p.fornecedor_id as string);

  // menor preço unitário de cada item (entre quem cotou)
  const menorPorItem: Record<string, number | null> = {};
  for (const it of itens) {
    const vals = fornIds.map((f) => preco(it.produto_id, f)).filter((v): v is number => v != null && v > 0);
    menorPorItem[it.id] = vals.length ? Math.min(...vals) : null;
  }

  const resumo = fornIds.map((f) => {
    let total = 0, cotados = 0, ganhos = 0;
    for (const it of itens) {
      const p = preco(it.produto_id, f);
      if (p != null && p > 0) {
        cotados++;
        total += p * Number(it.quantidade);
        if (menorPorItem[it.id] != null && p === menorPorItem[it.id]) ganhos++;
      }
    }
    return { id: f, total, cotados, faltam: itens.length - cotados, ganhos };
  });
  // "mais barato" só entre quem cotou TODOS os itens (senão quem cotou menos parece mais barato)
  const completos = resumo.filter((r) => r.faltam === 0 && r.cotados > 0);
  const menorTotal = completos.length ? Math.min(...completos.map((r) => r.total)) : null;
  const maisBaratoId = menorTotal != null ? completos.find((r) => r.total === menorTotal)?.id ?? null : null;
  const maiorTotal = completos.length ? Math.max(...completos.map((r) => r.total)) : null;
  const economia = menorTotal != null && maiorTotal != null && completos.length > 1 ? maiorTotal - menorTotal : 0;
  // compra ideal: cada item no fornecedor mais barato
  const totalIdeal = itens.reduce((s, it) => s + (menorPorItem[it.id] ?? 0) * Number(it.quantidade), 0);
  const todosItensCotados = itens.length > 0 && itens.every((it) => menorPorItem[it.id] != null);

  if (carregando) return <p className="text-gray-400">Carregando…</p>;
  if (!cot) return <p className="text-gray-400">Cotação não encontrada. <Link href="/e/cotacoes_compra" className="text-brand-600">voltar</Link></p>;

  const fornDisponiveis = fornecedores.filter((f) => !fornIds.includes(f.id));
  const vagas = editavel ? Math.max(0, MAX_FORNECEDORES - participantes.length) : 0;
  const colunas = participantes.length;

  return (
    <div className="mx-auto max-w-6xl">
      <div className="no-print mb-4 flex items-center justify-between">
        <Link href="/e/cotacoes_compra" className="text-sm text-gray-500 hover:text-gray-800">← voltar</Link>
        <PrintButton />
      </div>

      {erro && <div className="no-print mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{erro}</div>}

      {cot.status === "decidida" && cot.pedido_id && (
        <div className="no-print mb-4 rounded-xl border border-green-200 bg-green-50 p-4 text-sm">
          Cotação decidida — vencedor: <b>{fornNome[cot.fornecedor_vencedor_id] ?? "—"}</b>.{" "}
          <Link href={`/compras/pedido/${cot.pedido_id}`} className="font-medium text-brand-700 hover:underline">Ver pedido de compra →</Link>
        </div>
      )}

      <div className="doc rounded-xl bg-white p-8 text-gray-800 shadow-sm print:p-0 print:shadow-none">
        <DocHeader titulo="COTAÇÃO DE PREÇOS" numero={cot.numero || "—"} />

        <div className="mt-4 flex flex-wrap items-center gap-6 text-sm">
          <Campo rot="Data" val={formatDate(cot.data)} />
          <div><p className="text-[11px] uppercase text-gray-400">Status</p><Badge value={cot.status} options={STATUS} /></div>
          {requisicao && (
            <div>
              <p className="text-[11px] uppercase text-gray-400">Requisição de origem</p>
              <Link href={`/compras/requisicao/${requisicao.id}`} className="font-medium text-brand-700 hover:underline">
                {requisicao.numero || "ver requisição"}
              </Link>
            </div>
          )}
          <Campo rot="Itens" val={String(itens.length)} />
        </div>

        {/* 1) escolha dos fornecedores — até 3 */}
        {editavel && (
          <div className="no-print mt-5 rounded-lg bg-gray-50 p-4">
            <p className="mb-2 text-sm font-semibold text-gray-700">
              Fornecedores para comparar <span className="font-normal text-gray-500">(escolha até {MAX_FORNECEDORES})</span>
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {participantes.map((pf, i) => (
                <div key={pf.id} className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase text-gray-400">Fornecedor {i + 1}</p>
                    <p className="truncate text-sm font-medium" title={fornNome[pf.fornecedor_id]}>{fornNome[pf.fornecedor_id] ?? "—"}</p>
                  </div>
                  <button className="ml-2 text-red-400 hover:text-red-600" title="remover fornecedor" onClick={() => removerFornecedor(pf.fornecedor_id)}>✕</button>
                </div>
              ))}
              {Array.from({ length: vagas }).map((_, i) => (
                <label key={`vaga-${i}`} className="rounded-lg border border-dashed border-gray-300 bg-white px-3 py-2">
                  <span className="block text-[11px] uppercase text-gray-400">Fornecedor {participantes.length + i + 1}</span>
                  <select className="inp mt-1 w-full" value="" onChange={(e) => escolherFornecedor(e.target.value)}>
                    <option value="">Escolher fornecedor…</option>
                    {fornDisponiveis.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* 2) itens — vêm da requisição; item avulso é exceção */}
        {editavel && (
          <div className="no-print mt-3 flex flex-wrap items-end gap-2 rounded-lg bg-gray-50 p-4">
            <label className="min-w-[240px] flex-1 text-sm">
              <span className="mb-1 block text-xs font-medium text-gray-600">Adicionar item avulso</span>
              <select className="inp w-full" value={novoProduto} onChange={(e) => setNovoProduto(e.target.value)}>
                <option value="">Produto…</option>
                {Object.entries(produtos).map(([pid, p]) => <option key={pid} value={pid}>{p.nome}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-gray-600">Qtd</span>
              <input className="inp w-28" type="number" step="any" value={novaQtd} onChange={(e) => setNovaQtd(e.target.value)} />
            </label>
            <button className="btn-ghost" onClick={addItem}>+ item</button>
            {cot.requisicao_id && (
              <button className="btn-ghost ml-auto text-xs" onClick={reimportar} title="Traz itens pendentes da requisição que não estão na cotação">
                ↻ trazer itens da requisição
              </button>
            )}
          </div>
        )}

        {/* 3) mapa comparativo: item × fornecedor (unitário + total) */}
        <div className="mt-6 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-xs uppercase text-gray-500">
              <tr>
                <th rowSpan={2} className="border-b py-2 pr-3 text-left align-bottom">Produto</th>
                <th rowSpan={2} className="border-b py-2 pr-3 text-center align-bottom">Un</th>
                <th rowSpan={2} className="border-b py-2 pr-3 text-right align-bottom">Qtd</th>
                {participantes.map((pf, i) => (
                  <th key={pf.id} colSpan={2}
                    className={`border-b border-l px-2 py-2 text-center normal-case ${pf.fornecedor_id === maisBaratoId ? "bg-green-50 text-green-800" : "bg-gray-50 text-gray-700"}`}>
                    <span className="block text-[10px] uppercase text-gray-400">Fornecedor {i + 1}</span>
                    <span className="text-xs font-semibold">{fornNome[pf.fornecedor_id] ?? "—"}</span>
                  </th>
                ))}
              </tr>
              <tr>
                {participantes.map((pf) => (
                  <FragmentCols key={pf.id} />
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {itens.length === 0 ? (
                <tr><td colSpan={3 + colunas * 2} className="py-6 text-center text-gray-400">
                  {cot.requisicao_id ? "A requisição não tem itens pendentes para cotar." : "Sem itens. Referencie uma requisição ou adicione itens avulsos acima."}
                </td></tr>
              ) : itens.map((it) => (
                <tr key={it.id}>
                  <td className="py-2 pr-3">
                    {editavel && <button className="no-print mr-1 text-red-400 hover:text-red-600" title="remover item" onClick={() => removerItem(it.id)}>✕</button>}
                    {produtos[it.produto_id]?.nome ?? "—"}
                  </td>
                  <td className="py-2 pr-3 text-center text-gray-500">{produtos[it.produto_id]?.unidade ?? ""}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{Number(it.quantidade)}</td>
                  {participantes.map((pf) => {
                    const k = chave(it.produto_id, pf.fornecedor_id);
                    const p = preco(it.produto_id, pf.fornecedor_id);
                    const melhor = p != null && p > 0 && p === menorPorItem[it.id] && colunas > 1;
                    const cor = melhor ? "bg-green-50 font-semibold text-green-800" : "";
                    return [
                      <td key={`${pf.id}-u`} className={`border-l px-2 py-1 text-right ${cor}`}>
                        {editavel ? (
                          <>
                            <input
                              className={`inp no-print w-24 text-right ${melhor ? "border-green-400" : ""}`}
                              type="number" step="0.01" min="0" placeholder="R$"
                              value={precos[k] ?? ""}
                              onChange={(e) => setPrecos((s) => ({ ...s, [k]: e.target.value }))}
                              onBlur={(e) => salvarPreco(it.produto_id, pf.fornecedor_id, e.target.value)}
                            />
                            <span className="hidden tabular-nums print:inline">{p != null ? formatCurrency(p) : "—"}</span>
                          </>
                        ) : (
                          <span className="tabular-nums">{p != null ? formatCurrency(p) : "—"}</span>
                        )}
                      </td>,
                      <td key={`${pf.id}-t`} className={`px-2 py-1 text-right tabular-nums ${cor || "text-gray-600"}`}>
                        {p != null ? formatCurrency(p * Number(it.quantidade)) : <span className="text-gray-300">—</span>}
                      </td>,
                    ];
                  })}
                </tr>
              ))}
            </tbody>
            {colunas > 0 && itens.length > 0 && (
              <tfoot className="border-t-2 border-brand-600">
                <tr className="font-semibold">
                  <td className="py-2 pr-3 text-right" colSpan={3}>TOTAL</td>
                  {resumo.map((r) => (
                    <td key={r.id} colSpan={2}
                      className={`border-l px-2 py-2 text-right tabular-nums ${r.id === maisBaratoId ? "bg-green-50 text-green-700" : "text-brand-700"}`}>
                      {formatCurrency(r.total)}
                      {r.id === maisBaratoId && colunas > 1 && <span className="ml-1 text-[10px] uppercase">✓ menor</span>}
                    </td>
                  ))}
                </tr>
                <tr className="text-xs text-gray-500">
                  <td className="py-1 pr-3 text-right" colSpan={3}>Itens cotados</td>
                  {resumo.map((r) => (
                    <td key={r.id} colSpan={2} className="border-l px-2 py-1 text-right">
                      {r.cotados}/{itens.length}
                      {r.faltam > 0 && <span className="ml-1 text-amber-600">· faltam {r.faltam}</span>}
                      {colunas > 1 && r.ganhos > 0 && <span className="ml-1 text-green-700">· {r.ganhos} melhor preço</span>}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* resumo da comparação */}
        {colunas > 1 && itens.length > 0 && (
          <div className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
            <Resumo rot="Menor proposta completa"
              val={maisBaratoId ? `${fornNome[maisBaratoId]} — ${formatCurrency(menorTotal!)}` : "nenhum fornecedor cotou todos os itens"} />
            <Resumo rot="Diferença p/ a proposta mais cara" val={economia > 0 ? formatCurrency(economia) : "—"} />
            <Resumo rot="Se comprar cada item no mais barato"
              val={todosItensCotados ? formatCurrency(totalIdeal) : "faltam preços"} />
          </div>
        )}

        {cot.observacao && <p className="mt-4 text-sm text-gray-600"><b>Observação:</b> {cot.observacao}</p>}

        <div className="mt-8 border-t pt-3 text-center text-xs text-gray-400">
          {EMISSORA.nome} · CNPJ {EMISSORA.cnpj} · Cotação Nº {cot.numero || "—"} · {EMISSORA.sistema}
        </div>
      </div>

      {/* painel de decisão */}
      {editavel && colunas > 0 && itens.length > 0 && (
        <div className="no-print mt-4 rounded-xl border border-brand-200 bg-brand-50 p-4">
          <p className="mb-3 text-sm font-semibold text-brand-800">Definir vencedor e gerar pedido</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-gray-600">Fornecedor vencedor *</span>
              <select className="inp w-full" value={vencedorId} onChange={(e) => setVencedorId(e.target.value)}>
                <option value="">Selecione…</option>
                {resumo.map((r) => (
                  <option key={r.id} value={r.id}>
                    {fornNome[r.id] ?? "—"} — {formatCurrency(r.total)}{r.id === maisBaratoId ? " (menor)" : ""}{r.faltam > 0 ? ` (faltam ${r.faltam})` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-gray-600">Depósito de destino</span>
              <select className="inp w-full" value={depositoId} onChange={(e) => setDepositoId(e.target.value)}>
                <option value="">—</option>
                {depositos.map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-gray-600">Categoria (a pagar)</span>
              <select className="inp w-full" value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
                <option value="">—</option>
                {categorias.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-gray-600">Vencimento (a pagar)</span>
              <input type="date" className="inp w-full" value={vencimento} onChange={(e) => setVencimento(e.target.value)} />
            </label>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button className="btn-primary" disabled={gerando} onClick={gerarPedido}>
              {gerando ? "Gerando…" : "Gerar pedido de compra →"}
            </button>
            {maisBaratoId && vencedorId !== maisBaratoId && (
              <button type="button" className="btn-ghost text-xs" onClick={() => setVencedorId(maisBaratoId)}>usar o mais barato</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FragmentCols() {
  return (
    <>
      <th className="border-b border-l px-2 py-1 text-right text-[10px] font-medium">Unitário</th>
      <th className="border-b px-2 py-1 text-right text-[10px] font-medium">Total</th>
    </>
  );
}

function Campo({ rot, val }: { rot: string; val: any }) {
  return <div><p className="text-[11px] uppercase text-gray-400">{rot}</p><p className="font-medium text-gray-800">{val || "—"}</p></div>;
}

function Resumo({ rot, val }: { rot: string; val: string }) {
  return (
    <div className="rounded-lg border border-gray-200 px-3 py-2">
      <p className="text-[11px] uppercase text-gray-400">{rot}</p>
      <p className="font-medium text-gray-800">{val}</p>
    </div>
  );
}
