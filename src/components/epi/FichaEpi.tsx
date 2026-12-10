"use client";

// =============================================================================
// Ficha de EPI do colaborador (EPI · Bloco 3)
// Na tela: situação atual (função × última entrega) + histórico.
// Impressa: Ficha de Controle de EPI (NR-6) com termo de responsabilidade e
// uma linha de assinatura por entrega — assinatura no papel.
// =============================================================================

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import DocHeader from "@/components/DocHeader";
import PrintButton from "@/components/PrintButton";
import { formatDate } from "@/lib/format";
import { qtdBR } from "@/lib/almox";
import { MOTIVO_ENTREGA, MOTIVOS_ANTECIPADA, SITUACAO_EPI, type SituacaoEpi } from "@/lib/epi";

type Colab = { id: string; nome: string; cargo: string | null; data_admissao: string | null; funcoes: { nome: string } | null };
type Entrega = {
  id: string; data: string; quantidade: number; ca_numero: string | null; motivo: string; motivo_detalhe: string | null;
  status: string; produto_id: string; produtos: { nome: string; unidade: string | null } | null;
  vales_almox: { id: string; numero: string } | null;
};

const LINHAS_EM_BRANCO = 5;

function motivoTexto(e: Entrega) {
  const base = MOTIVO_ENTREGA[e.motivo] ?? e.motivo;
  if (e.motivo !== "antecipada" || !e.motivo_detalhe) return base;
  return `${base} (${MOTIVOS_ANTECIPADA.find((m) => m.value === e.motivo_detalhe)?.label.toLowerCase() ?? e.motivo_detalhe})`;
}

export default function FichaEpi({ id }: { id: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [colab, setColab] = useState<Colab | null>(null);
  const [situacao, setSituacao] = useState<SituacaoEpi[]>([]);
  const [entregas, setEntregas] = useState<Entrega[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [desde, setDesde] = useState("");           // imprimir só a partir de (fichas antigas já assinadas)
  const [verCanceladas, setVerCanceladas] = useState(false);

  useEffect(() => {
    (async () => {
      const [c, s, e] = await Promise.all([
        supabase.from("colaboradores").select("id, nome, cargo, data_admissao, funcoes(nome)").eq("id", id).maybeSingle(),
        supabase.rpc("epi_situacao", { p_colaborador: id }),
        supabase.from("entregas_epi")
          .select("id, data, quantidade, ca_numero, motivo, motivo_detalhe, status, produto_id, produtos(nome, unidade), vales_almox(id, numero)")
          .eq("colaborador_id", id).order("data").order("criado_em").range(0, 4999),
      ]);
      const er = c.error ?? s.error ?? e.error;
      if (er) setErro(er.message);
      setColab(c.data as unknown as Colab | null);
      setSituacao((s.data ?? []) as SituacaoEpi[]);
      setEntregas((e.data ?? []) as unknown as Entrega[]);
      setCarregando(false);
    })();
  }, [supabase, id]);

  if (carregando) return <div className="p-8 text-center text-sm text-gray-400">Carregando…</div>;
  if (!colab) return <div className="card mx-auto mt-10 max-w-md p-6 text-center text-sm text-gray-500">{erro ?? "Colaborador não encontrado."}</div>;

  const ativas = entregas.filter((e) => e.status === "ativa");
  const impressas = ativas.filter((e) => !desde || e.data >= desde);
  const historico = verCanceladas ? entregas : ativas;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-gray-400">
          <Link href="/rh/epi" className="hover:text-gray-700">Controle de EPI</Link> <span>/</span>
          <span className="text-gray-600">{colab.nome}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-gray-500" title="Para não reimprimir entregas que já estão numa ficha assinada">
            imprimir a partir de
            <input type="date" className="inp !w-36 py-1 text-xs" value={desde} onChange={(e) => setDesde(e.target.value)} />
          </label>
          <PrintButton label="Imprimir ficha NR-6" />
        </div>
      </div>

      {erro && <div className="no-print rounded-lg bg-red-50 p-3 text-sm text-red-700">{erro}</div>}

      {/* ---- tela: situação atual ---- */}
      <section className="no-print card p-4">
        <div className="mb-3 flex flex-wrap items-baseline gap-2">
          <h1 className="text-lg font-semibold text-gray-900">🦺 {colab.nome}</h1>
          <span className="text-sm text-gray-500">{colab.funcoes?.nome ?? "sem função"}</span>
          <Link href="/estoque/balcao" className="ml-auto text-sm text-brand-600 hover:underline">entregar no balcão →</Link>
        </div>
        {!colab.funcoes ? (
          <p className="text-sm text-amber-700">Sem função definida — escolha a função no <Link href="/e/colaboradores" className="underline">cadastro do colaborador</Link> para o sistema saber que EPIs cobrar.</p>
        ) : situacao.length === 0 ? (
          <p className="text-sm text-gray-500">A função <b>{colab.funcoes.nome}</b> não tem EPIs cadastrados. Veja <Link href="/rh/funcoes" className="text-brand-600 hover:underline">Funções e EPIs</Link>.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500">
                <th className="pb-1 font-normal">EPI</th><th className="pb-1 font-normal">Situação</th>
                <th className="pb-1 font-normal">Última entrega</th><th className="pb-1 font-normal">Próxima troca</th>
                <th className="pb-1 text-right font-normal">Regra</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {situacao.map((s) => {
                const st = SITUACAO_EPI[s.situacao];
                return (
                  <tr key={s.produto_id}>
                    <td className="py-1.5">{s.produto_nome}</td>
                    <td className="py-1.5"><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${st.chip}`}>{st.label}</span></td>
                    <td className="py-1.5 text-gray-600">{s.ultima_entrega ? formatDate(s.ultima_entrega) : "—"}</td>
                    <td className="py-1.5 text-gray-600">{s.proxima_troca ? formatDate(s.proxima_troca) : "—"}</td>
                    <td className="py-1.5 text-right text-xs text-gray-500">{qtdBR(s.quantidade)} {s.unidade} a cada {s.troca_dias} dias</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {/* ---- tela: histórico ---- */}
      <section className="no-print card p-4">
        <div className="mb-2 flex items-center gap-2">
          <h2 className="flex-1 text-sm font-semibold text-gray-700">Histórico de entregas</h2>
          {entregas.some((e) => e.status === "cancelada") && (
            <label className="flex items-center gap-1 text-xs text-gray-500">
              <input type="checkbox" checked={verCanceladas} onChange={(e) => setVerCanceladas(e.target.checked)} /> mostrar canceladas
            </label>
          )}
        </div>
        {historico.length === 0 ? <p className="py-4 text-center text-sm text-gray-400">Nenhuma entrega registrada.</p> : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500">
                <th className="pb-1 font-normal">Data</th><th className="pb-1 font-normal">EPI</th><th className="pb-1 font-normal">CA</th>
                <th className="pb-1 text-right font-normal">Qtd</th><th className="pb-1 pl-3 font-normal">Motivo</th><th className="pb-1 text-right font-normal">Vale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {[...historico].reverse().map((e) => (
                <tr key={e.id} className={e.status === "cancelada" ? "text-gray-400 line-through" : ""}>
                  <td className="py-1.5">{formatDate(e.data)}</td>
                  <td className="py-1.5">{e.produtos?.nome}</td>
                  <td className="py-1.5 text-gray-500">{e.ca_numero || "—"}</td>
                  <td className="py-1.5 text-right tabular-nums">{qtdBR(e.quantidade)} {e.produtos?.unidade}</td>
                  <td className="py-1.5 pl-3 text-gray-600">{motivoTexto(e)}</td>
                  <td className="py-1.5 text-right">
                    {e.vales_almox && <Link href={`/estoque/vale/${e.vales_almox.id}`} className="text-brand-600 hover:underline">{e.vales_almox.numero}</Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* ---- impresso: Ficha de Controle de EPI (NR-6) ---- */}
      <div className="doc rounded-xl bg-white p-6 text-gray-800 shadow-sm sm:p-8 print:p-0 print:shadow-none">
        <p className="no-print mb-4 text-xs text-gray-400">Pré-visualização do impresso ↓</p>
        <DocHeader titulo="Ficha de Controle de EPI" subtitulo="NR-6 · Equipamento de Proteção Individual" />

        <div className="mt-4 grid grid-cols-3 gap-x-6 gap-y-2 text-sm">
          <Campo rot="Colaborador" val={colab.nome} />
          <Campo rot="Função" val={colab.funcoes?.nome ?? colab.cargo} />
          <Campo rot="Admissão" val={colab.data_admissao ? formatDate(colab.data_admissao) : null} />
        </div>

        <div className="mt-4 rounded border border-gray-300 p-3 text-[11px] leading-snug text-gray-700">
          <p className="mb-1 font-semibold uppercase tracking-wide">Termo de responsabilidade</p>
          <p>
            Declaro ter recebido gratuitamente os Equipamentos de Proteção Individual relacionados abaixo, em perfeito estado, e ter sido
            orientado(a) sobre seu uso correto. Comprometo-me, conforme a NR-6, a: (a) usá-los apenas para a finalidade a que se destinam;
            (b) responsabilizar-me pela sua guarda e conservação; (c) comunicar à empresa qualquer alteração que os torne impróprios para uso;
            e (d) cumprir as determinações da empresa sobre o uso adequado. Estou ciente de que a recusa injustificada ao uso do EPI
            constitui ato faltoso (art. 158 da CLT) e de que, em caso de perda ou dano por mau uso, a substituição poderá ser descontada,
            na forma da lei.
          </p>
        </div>

        <table className="mt-4 w-full border-collapse text-[12px]">
          <thead>
            <tr className="text-left text-[10px] uppercase tracking-wide text-gray-600">
              <th className="border border-gray-400 px-2 py-1.5 w-20">Data</th>
              <th className="border border-gray-400 px-2 py-1.5">EPI</th>
              <th className="border border-gray-400 px-2 py-1.5 w-20">CA</th>
              <th className="border border-gray-400 px-2 py-1.5 w-14 text-right">Qtd</th>
              <th className="border border-gray-400 px-2 py-1.5 w-32">Motivo</th>
              <th className="border border-gray-400 px-2 py-1.5 w-44">Assinatura do colaborador</th>
            </tr>
          </thead>
          <tbody>
            {impressas.map((e) => (
              <tr key={e.id} className="break-inside-avoid">
                <td className="border border-gray-400 px-2 py-2">{formatDate(e.data)}</td>
                <td className="border border-gray-400 px-2 py-2">{e.produtos?.nome}</td>
                <td className="border border-gray-400 px-2 py-2">{e.ca_numero || ""}</td>
                <td className="border border-gray-400 px-2 py-2 text-right tabular-nums">{qtdBR(e.quantidade)}</td>
                <td className="border border-gray-400 px-2 py-2 text-[11px]">{motivoTexto(e)}</td>
                <td className="border border-gray-400 px-2 py-2" />
              </tr>
            ))}
            {Array.from({ length: LINHAS_EM_BRANCO }).map((_, i) => (
              <tr key={`b${i}`} className="break-inside-avoid">
                {Array.from({ length: 6 }).map((__, k) => <td key={k} className="border border-gray-400 px-2 py-3" />)}
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-14 grid grid-cols-2 gap-10 text-center text-xs text-gray-600">
          <div className="border-t border-gray-400 pt-1">{colab.nome}<br />Colaborador</div>
          <div className="border-t border-gray-400 pt-1">Responsável pela entrega (empresa)</div>
        </div>
        <p className="mt-6 text-[10px] text-gray-400">Emitida em {new Date().toLocaleDateString("pt-BR")}.</p>
      </div>
    </div>
  );
}

function Campo({ rot, val }: { rot: string; val: string | null | undefined }) {
  return <div><p className="text-xs text-gray-400">{rot}</p><p className="font-medium text-gray-800">{val || "—"}</p></div>;
}
