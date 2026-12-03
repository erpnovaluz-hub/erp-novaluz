"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { buscarTodos } from "@/lib/supabase/buscarTodos";
import { formatCurrency } from "@/lib/format";

// Painel de horas: horas extras pagas (folha), apontadas (lançador), faltas,
// diárias e adicionais — por mês e por colaborador.

type Colab = { id: string; nome: string; tipo_contrato: string | null };
type Lanc = {
  colaborador_id: string; competencia: string; diarista: boolean | null;
  he_util_horas: number | null; he_domingo_horas: number | null; horas_extras: number | null;
  faltas: number | null; dias_trabalhados: number | null; adicionais_dia_total: number | null; custo_total: number | null;
  bonificacao: number | null; adicional: number | null; adicional_dia15: number | null; abono_familia: number | null;
  adicionais_dia: Record<string, Record<string, number>> | null;
};
type HE = { colaborador_id: string; data: string; horas: number; tipo: "util" | "domingo"; status: string; motivo: string | null };

const MESES = ["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
const DOW = ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"];
// paleta categórica validada (slots 1 e 2): útil = azul, domingo/feriado = laranja
const COR_UTIL = "#257de0";
const COR_DOM = "#f47230";

const n = (v: unknown) => { const x = Number(v); return isNaN(x) ? 0 : x; };
const h = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}h`;

export default function PainelHoras() {
  const supabase = useMemo(() => createClient(), []);
  const hoje = new Date();
  const [ano, setAno] = useState(String(hoje.getFullYear()));
  const [mes, setMes] = useState("");          // "" = ano todo
  const [colabId, setColabId] = useState("");  // "" = todos

  const [colabs, setColabs] = useState<Colab[]>([]);
  const [lancs, setLancs] = useState<Lanc[]>([]);
  const [hes, setHes] = useState<HE[]>([]);
  const [nomesAdic, setNomesAdic] = useState<Record<string, string>>({});
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  const anos = useMemo(() => Array.from({ length: 6 }, (_, i) => String(hoje.getFullYear() - 4 + i)), [hoje]);

  useEffect(() => {
    supabase.from("colaboradores").select("id, nome, tipo_contrato").order("nome").range(0, 4999)
      .then(({ data }) => setColabs((data ?? []) as Colab[]));
    supabase.from("folha_adicionais_fixos").select("id, nome").range(0, 999)
      .then(({ data }) => setNomesAdic(Object.fromEntries((data ?? []).map((a: any) => [a.id, a.nome]))));
  }, [supabase]);

  const carregar = useCallback(async () => {
    setCarregando(true); setErro(null);
    const ini = `${ano}-01-01`, fim = `${+ano + 1}-01-01`;
    const [l, e] = await Promise.all([
      buscarTodos<Lanc>(supabase.from("vw_folha_lancamento")
        .select("colaborador_id, competencia, diarista, he_util_horas, he_domingo_horas, horas_extras, faltas, dias_trabalhados, adicionais_dia_total, custo_total, bonificacao, adicional, adicional_dia15, abono_familia, adicionais_dia")
        .gte("competencia", ini).lt("competencia", fim), "id"),
      buscarTodos<HE>(supabase.from("horas_extras").select("colaborador_id, data, horas, tipo, status, motivo")
        .gte("data", ini).lt("data", fim)),
    ]);
    if (l.error || e.error) setErro((l.error ?? e.error).message);
    // o "adicional dia 15" é pago junto do adiantamento e fica fora do custo_total da view: soma aqui
    setLancs(l.data.map((x) => ({ ...x, custo_total: n(x.custo_total) + n(x.adicional_dia15) }))); setHes(e.data);
    setCarregando(false);
  }, [supabase, ano]);

  useEffect(() => { carregar(); }, [carregar]);

  const nome = useMemo(() => Object.fromEntries(colabs.map((c) => [c.id, c.nome])), [colabs]);
  const mesDe = (iso: string) => Number(iso.slice(5, 7)) - 1;

  // filtro de colaborador vale para tudo; filtro de mês vale para KPIs e quebras (o gráfico mensal mostra o ano)
  const lancsC = lancs.filter((l) => !colabId || l.colaborador_id === colabId);
  const hesC = hes.filter((x) => !colabId || x.colaborador_id === colabId);
  const lancsF = lancsC.filter((l) => !mes || mesDe(l.competencia) === +mes - 1);
  const hesF = hesC.filter((x) => !mes || mesDe(x.data) === +mes - 1);

  const kpi = useMemo(() => {
    const k = { heUtil: 0, heDom: 0, heCusto: 0, custo: 0, faltas: 0, diarias: 0, adic: 0, pend: 0, pendQtd: 0, reprov: 0, bonif: 0, adicional: 0, abono: 0 };
    for (const l of lancsF) {
      k.heUtil += n(l.he_util_horas); k.heDom += n(l.he_domingo_horas); k.heCusto += n(l.horas_extras);
      k.custo += n(l.custo_total); k.faltas += n(l.faltas); k.adic += n(l.adicionais_dia_total);
      k.bonif += n(l.bonificacao); k.adicional += n(l.adicional) + n(l.adicional_dia15); k.abono += n(l.abono_familia);
      if (l.diarista) k.diarias += n(l.dias_trabalhados);
    }
    for (const x of hesF) {
      if (x.status === "pendente") { k.pend += n(x.horas); k.pendQtd++; }
      if (x.status === "reprovado") k.reprov += n(x.horas);
    }
    return k;
  }, [lancsF, hesF]);

  const porMes = useMemo(() => {
    const b = MESES.map(() => ({ util: 0, dom: 0, custo: 0 }));
    for (const l of lancsC) { const m = mesDe(l.competencia); b[m].util += n(l.he_util_horas); b[m].dom += n(l.he_domingo_horas); b[m].custo += n(l.horas_extras); }
    return b;
  }, [lancsC]);

  const porColab = useMemo(() => {
    const r: Record<string, { util: number; dom: number; heCusto: number; faltas: number; diarias: number; adic: number; custo: number; pend: number; diarista: boolean; bonif: number; adicional: number; abono: number }> = {};
    const get = (id: string) => (r[id] ??= { util: 0, dom: 0, heCusto: 0, faltas: 0, diarias: 0, adic: 0, custo: 0, pend: 0, diarista: false, bonif: 0, adicional: 0, abono: 0 });
    for (const l of lancsF) {
      const x = get(l.colaborador_id);
      x.util += n(l.he_util_horas); x.dom += n(l.he_domingo_horas); x.heCusto += n(l.horas_extras);
      x.faltas += n(l.faltas); x.adic += n(l.adicionais_dia_total); x.custo += n(l.custo_total);
      x.bonif += n(l.bonificacao); x.adicional += n(l.adicional) + n(l.adicional_dia15); x.abono += n(l.abono_familia);
      if (l.diarista) { x.diarista = true; x.diarias += n(l.dias_trabalhados); }
    }
    for (const e of hesF) if (e.status === "pendente") get(e.colaborador_id).pend += n(e.horas);
    return Object.entries(r).sort((a, b) => (b[1].util + b[1].dom) - (a[1].util + a[1].dom) || b[1].custo - a[1].custo);
  }, [lancsF, hesF]);

  // bonificações e adicionais: por tipo (escopo) e por mês (ano)
  const porTipoBonif = useMemo(() => {
    const r: Record<string, number> = { "Bonificação / produção": 0, "Adicional": 0, "Adicional dia 15": 0, "Abono família": 0 };
    for (const l of lancsF) {
      r["Bonificação / produção"] += n(l.bonificacao); r["Adicional"] += n(l.adicional);
      r["Adicional dia 15"] += n(l.adicional_dia15); r["Abono família"] += n(l.abono_familia);
      for (const tipos of Object.values(l.adicionais_dia ?? {})) {
        for (const [id, v] of Object.entries(tipos)) { const k = `🌙 ${nomesAdic[id] ?? "Adicional por dia"}`; r[k] = (r[k] ?? 0) + n(v); }
      }
    }
    return Object.entries(r).filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]);
  }, [lancsF, nomesAdic]);
  const bonifPorMes = useMemo(() => {
    const b = MESES.map(() => 0);
    for (const l of lancsC) b[mesDe(l.competencia)] += n(l.bonificacao) + n(l.adicional) + n(l.adicional_dia15) + n(l.abono_familia) + n(l.adicionais_dia_total);
    return b;
  }, [lancsC]);

  // apontadas e aprovadas no lançador
  const porDow = useMemo(() => {
    const b = DOW.map(() => 0);
    for (const x of hesF) if (x.status === "aprovado") b[new Date(x.data + "T00:00:00").getDay()] += n(x.horas);
    return b;
  }, [hesF]);
  const porMotivo = useMemo(() => {
    const r: Record<string, number> = {};
    for (const x of hesF) if (x.status === "aprovado") { const k = x.motivo?.trim() || "(sem motivo)"; r[k] = (r[k] ?? 0) + n(x.horas); }
    const arr = Object.entries(r).sort((a, b) => b[1] - a[1]);
    if (arr.length <= 8) return arr;
    const outros = arr.slice(7).reduce((s, [, v]) => s + v, 0);
    return [...arr.slice(0, 7), ["Outros", outros] as [string, number]];
  }, [hesF]);

  const heTotal = kpi.heUtil + kpi.heDom;
  const bonifTotal = kpi.bonif + kpi.adicional + kpi.abono + kpi.adic;
  const pctHe = kpi.custo > 0 ? (kpi.heCusto / kpi.custo) * 100 : 0;
  const escopo = mes ? `${MESES[+mes - 1]}/${ano}` : ano;

  return (
    <div className="max-w-6xl">
      {/* filtros: uma linha, acima de tudo */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-gray-900">📈 Painel de horas</h1>
        <div className="flex flex-wrap items-center gap-2">
          <select className="inp !w-auto py-1.5" value={colabId} onChange={(e) => setColabId(e.target.value)}>
            <option value="">Todos os colaboradores</option>
            {colabs.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
          <select className="inp !w-auto py-1.5" value={mes} onChange={(e) => setMes(e.target.value)}>
            <option value="">Ano todo</option>
            {MESES.map((m, i) => <option key={i} value={String(i + 1)}>{m}</option>)}
          </select>
          <select className="inp !w-auto py-1.5" value={ano} onChange={(e) => setAno(e.target.value)}>
            {anos.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
      </div>

      {erro && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{erro}</div>}

      {carregando ? <div className="card px-4 py-16 text-center text-gray-400">Carregando…</div> : (<>
        {/* KPIs */}
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-7">
          <Kpi titulo="Horas extras pagas" valor={h(heTotal)} sub={`${h(kpi.heUtil)} útil · ${h(kpi.heDom)} dom/fer`} />
          <Kpi titulo="Custo de horas extras" valor={formatCurrency(kpi.heCusto)} sub={`${pctHe.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% do custo da folha`} />
          <Kpi titulo="Aguardando aprovação" valor={h(kpi.pend)} sub={kpi.pendQtd ? `${kpi.pendQtd} apontamento(s)` : "nada pendente"}
            href={kpi.pendQtd ? "/rh/horas-extras" : undefined} alerta={kpi.pendQtd > 0} />
          <Kpi titulo="Faltas" valor={`${kpi.faltas.toLocaleString("pt-BR")} dia(s)`} sub="mensalistas" />
          <Kpi titulo="Diárias" valor={`${kpi.diarias.toLocaleString("pt-BR")}`} sub="diaristas" />
          <Kpi titulo="Bonificações e adicionais" valor={formatCurrency(bonifTotal)} sub={`bonif. ${formatCurrency(kpi.bonif)} · adic. ${formatCurrency(kpi.adicional)}`} />
          <Kpi titulo="Adicionais por dia" valor={formatCurrency(kpi.adic)} sub="ex.: noite no shopping" />
        </div>

        <div className="mb-4 grid gap-4 lg:grid-cols-5">
          {/* HE por mês */}
          <div className="card p-4 lg:col-span-3">
            <Cabecalho titulo={`Horas extras pagas por mês · ${ano}`} legenda />
            <BarrasMes dados={porMes} mesSel={mes ? +mes - 1 : null} onMes={(m) => setMes(mes === String(m + 1) ? "" : String(m + 1))} />
            <p className="mt-1 text-[11px] text-gray-400">Horas lançadas na calculadora da folha. Clique num mês para filtrar.</p>
          </div>
          {/* por dia da semana */}
          <div className="card p-4 lg:col-span-2">
            <Cabecalho titulo={`Horas extras por dia da semana · ${escopo}`} />
            <BarrasSimples itens={DOW.map((d, i) => [d, porDow[i]] as [string, number])} />
            <p className="mt-1 text-[11px] text-gray-400">Horas aprovadas no lançador, pelo dia em que aconteceram.</p>
          </div>
        </div>

        <div className="mb-4 grid gap-4 lg:grid-cols-5">
          {/* ranking */}
          <div className="card p-4 lg:col-span-3">
            <Cabecalho titulo={`Quem mais faz hora extra · ${escopo}`} legenda />
            <Ranking linhas={porColab.filter(([, r]) => r.util + r.dom > 0).slice(0, 10).map(([id, r]) => ({ nome: nome[id] ?? "—", util: r.util, dom: r.dom, custo: r.heCusto }))} />
          </div>
          {/* motivos */}
          <div className="card p-4 lg:col-span-2">
            <Cabecalho titulo={`Horas extras por motivo / obra · ${escopo}`} />
            {porMotivo.length === 0 ? <p className="py-8 text-center text-sm text-gray-400">Nenhuma hora aprovada no lançador.</p>
              : <BarrasHorizontais itens={porMotivo} />}
          </div>
        </div>

        <div className="mb-4 grid gap-4 lg:grid-cols-5">
          <div className="card p-4 lg:col-span-3">
            <Cabecalho titulo={`Bonificações e adicionais por mês · ${ano}`} />
            <BarrasSimples itens={MESES.map((m, i) => [m, bonifPorMes[i]] as [string, number])} fmt={formatCurrency} />
            <p className="mt-1 text-[11px] text-gray-400">Bonificação, adicional, adicional dia 15, abono família e adicionais por dia.</p>
          </div>
          <div className="card p-4 lg:col-span-2">
            <Cabecalho titulo={`Bonificações e adicionais por tipo · ${escopo}`} />
            {porTipoBonif.length === 0 ? <p className="py-8 text-center text-sm text-gray-400">Nada lançado no período.</p>
              : <BarrasHorizontais itens={porTipoBonif} fmt={formatCurrency} larguraValor="6rem" />}
          </div>
        </div>

        {/* tabela (também é a visão em tabela dos gráficos) */}
        <div className="card overflow-x-auto">
          <div className="border-b border-gray-100 px-4 py-2 text-sm font-medium text-gray-700">Por colaborador · {escopo}</div>
          {porColab.length === 0 ? <p className="px-4 py-10 text-center text-gray-400">Sem lançamentos de folha no período.</p> : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-right text-xs text-gray-500">
                <tr>
                  <th className="px-3 py-2 text-left">Colaborador</th>
                  <th className="px-3 py-2">HE útil</th>
                  <th className="px-3 py-2">HE dom/fer</th>
                  <th className="px-3 py-2">Custo HE</th>
                  <th className="px-3 py-2">Pendente</th>
                  <th className="px-3 py-2">Faltas</th>
                  <th className="px-3 py-2">Diárias</th>
                  <th className="px-3 py-2">Bonificação</th>
                  <th className="px-3 py-2" title="Adicional + adicional dia 15">Adicional</th>
                  <th className="px-3 py-2">Abono</th>
                  <th className="px-3 py-2">Adic. por dia</th>
                  <th className="px-3 py-2" title="Tudo o que o colaborador recebe no mês: adiantamento + fechamento (sem encargos)">Total pago</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50 text-right tabular-nums">
                {porColab.map(([id, r]) => (
                  <tr key={id} className="hover:bg-gray-50">
                    <td className="px-3 py-1.5 text-left">
                      <a className="text-gray-800 hover:text-brand-600 hover:underline" href={`/rh/calculadora?colab=${id}&ano=${ano}${mes ? `&mes=${mes.padStart(2, "0")}` : ""}`}>{nome[id] ?? "—"}</a>
                      {r.diarista && <span className="ml-1 rounded bg-amber-50 px-1 text-[10px] text-amber-700">diarista</span>}
                    </td>
                    <td className="px-3 py-1.5">{r.util ? h(r.util) : "—"}</td>
                    <td className="px-3 py-1.5">{r.dom ? h(r.dom) : "—"}</td>
                    <td className="px-3 py-1.5">{r.heCusto ? formatCurrency(r.heCusto) : "—"}</td>
                    <td className="px-3 py-1.5">{r.pend ? <span className="text-amber-700">{h(r.pend)}</span> : "—"}</td>
                    <td className="px-3 py-1.5">{r.faltas || "—"}</td>
                    <td className="px-3 py-1.5">{r.diarias || "—"}</td>
                    <td className="px-3 py-1.5">{r.bonif ? formatCurrency(r.bonif) : "—"}</td>
                    <td className="px-3 py-1.5">{r.adicional ? formatCurrency(r.adicional) : "—"}</td>
                    <td className="px-3 py-1.5">{r.abono ? formatCurrency(r.abono) : "—"}</td>
                    <td className="px-3 py-1.5">{r.adic ? formatCurrency(r.adic) : "—"}</td>
                    <td className="px-3 py-1.5 font-medium text-gray-900">{formatCurrency(r.custo)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-gray-200 text-right font-semibold tabular-nums">
                <tr>
                  <td className="px-3 py-2 text-left">Total</td>
                  <td className="px-3 py-2">{h(kpi.heUtil)}</td>
                  <td className="px-3 py-2">{h(kpi.heDom)}</td>
                  <td className="px-3 py-2">{formatCurrency(kpi.heCusto)}</td>
                  <td className="px-3 py-2">{h(kpi.pend)}</td>
                  <td className="px-3 py-2">{kpi.faltas}</td>
                  <td className="px-3 py-2">{kpi.diarias}</td>
                  <td className="px-3 py-2">{formatCurrency(kpi.bonif)}</td>
                  <td className="px-3 py-2">{formatCurrency(kpi.adicional)}</td>
                  <td className="px-3 py-2">{formatCurrency(kpi.abono)}</td>
                  <td className="px-3 py-2">{formatCurrency(kpi.adic)}</td>
                  <td className="px-3 py-2">{formatCurrency(kpi.custo)}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </>)}
    </div>
  );
}

// ---------------------------------------------------------------------------
function Kpi({ titulo, valor, sub, href, alerta }: { titulo: string; valor: string; sub?: string; href?: string; alerta?: boolean }) {
  const corpo = (
    <div className={`card h-full p-3 ${href ? "hover:ring-2 hover:ring-brand-200" : ""}`}>
      <p className="text-xs text-gray-500">{titulo}</p>
      <p className="mt-0.5 text-xl font-semibold tabular-nums text-gray-900">{valor}</p>
      {sub && <p className={`text-[11px] ${alerta ? "text-amber-700" : "text-gray-400"}`}>{alerta ? "⚠ " : ""}{sub}</p>}
    </div>
  );
  return href ? <a href={href}>{corpo}</a> : corpo;
}

function Cabecalho({ titulo, legenda }: { titulo: string; legenda?: boolean }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-medium text-gray-700">{titulo}</h3>
      {legenda && (
        <div className="flex items-center gap-3 text-[11px] text-gray-600">
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COR_UTIL }} /> Dia útil</span>
          <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COR_DOM }} /> Domingo/feriado</span>
        </div>
      )}
    </div>
  );
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md bg-gray-900 px-2 py-1 text-[11px] text-white shadow">
      {children}
    </div>
  );
}

// barras empilhadas verticais (útil embaixo, domingo em cima), 2px de vão entre segmentos
function BarrasMes({ dados, mesSel, onMes }: { dados: { util: number; dom: number; custo: number }[]; mesSel: number | null; onMes: (m: number) => void }) {
  const [hov, setHov] = useState<number | null>(null);
  const max = Math.max(1, ...dados.map((d) => d.util + d.dom));
  const H = 160;
  return (
    <div>
      <div className="relative flex items-end gap-1.5 border-b border-gray-200" style={{ height: H }}>
        {dados.map((d, i) => {
          const tot = d.util + d.dom;
          const apagado = mesSel != null && mesSel !== i;
          return (
            <button key={i} type="button" className="relative flex h-full flex-1 flex-col justify-end" onClick={() => onMes(i)}
              onMouseEnter={() => setHov(i)} onMouseLeave={() => setHov(null)} aria-label={`${MESES[i]}: ${h(tot)}`}>
              {hov === i && <Tip><b>{MESES[i]}</b> · {h(d.util)} útil · {h(d.dom)} dom/fer · {formatCurrency(d.custo)}</Tip>}
              <div className={`mx-auto flex w-full max-w-[28px] flex-col justify-end gap-[2px] ${apagado ? "opacity-30" : ""}`}>
                {d.dom > 0 && <div className="rounded-t-[4px]" style={{ height: (d.dom / max) * (H - 4), background: COR_DOM }} />}
                {d.util > 0 && <div className={d.dom > 0 ? "" : "rounded-t-[4px]"} style={{ height: (d.util / max) * (H - 4), background: COR_UTIL }} />}
              </div>
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex gap-1.5">
        {MESES.map((m, i) => <span key={m} className={`flex-1 text-center text-[10px] ${mesSel === i ? "font-semibold text-gray-800" : "text-gray-400"}`}>{m}</span>)}
      </div>
    </div>
  );
}

function BarrasSimples({ itens, fmt = h }: { itens: [string, number][]; fmt?: (v: number) => string }) {
  const [hov, setHov] = useState<number | null>(null);
  const max = Math.max(1, ...itens.map(([, v]) => v));
  const H = 160;
  return (
    <div>
      <div className="flex items-end gap-2 border-b border-gray-200" style={{ height: H }}>
        {itens.map(([k, v], i) => (
          <div key={k} className="relative flex h-full flex-1 flex-col justify-end" onMouseEnter={() => setHov(i)} onMouseLeave={() => setHov(null)}>
            {hov === i && <Tip><b>{k}</b> · {fmt(v)}</Tip>}
            {v > 0 && <div className="mx-auto w-full max-w-[28px] rounded-t-[4px]" style={{ height: (v / max) * (H - 4), background: COR_UTIL }} />}
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-2">
        {itens.map(([k]) => <span key={k} className="flex-1 text-center text-[10px] text-gray-400">{k}</span>)}
      </div>
    </div>
  );
}

function Ranking({ linhas }: { linhas: { nome: string; util: number; dom: number; custo: number }[] }) {
  const [hov, setHov] = useState<number | null>(null);
  if (!linhas.length) return <p className="py-8 text-center text-sm text-gray-400">Nenhuma hora extra paga no período.</p>;
  const max = Math.max(1, ...linhas.map((l) => l.util + l.dom));
  return (
    <div className="space-y-1.5">
      {linhas.map((l, i) => (
        <div key={i} className="relative grid grid-cols-[9rem_1fr_6.5rem] items-center gap-2 text-xs"
          onMouseEnter={() => setHov(i)} onMouseLeave={() => setHov(null)}>
          {hov === i && <Tip><b>{l.nome}</b> · {h(l.util)} útil · {h(l.dom)} dom/fer · {formatCurrency(l.custo)}</Tip>}
          <span className="truncate text-gray-700" title={l.nome}>{l.nome}</span>
          <div className="flex h-3.5 gap-[2px]">
            {l.util > 0 && <div className={l.dom > 0 ? "rounded-l-[4px]" : "rounded-[4px]"} style={{ width: `${(l.util / max) * 100}%`, background: COR_UTIL }} />}
            {l.dom > 0 && <div className={l.util > 0 ? "rounded-r-[4px]" : "rounded-[4px]"} style={{ width: `${(l.dom / max) * 100}%`, background: COR_DOM }} />}
          </div>
          <span className="text-right tabular-nums text-gray-600">{h(l.util + l.dom)}</span>
        </div>
      ))}
    </div>
  );
}

function BarrasHorizontais({ itens, fmt = h, larguraValor = "3.5rem" }: { itens: [string, number][]; fmt?: (v: number) => string; larguraValor?: string }) {
  const max = Math.max(1, ...itens.map(([, v]) => v));
  return (
    <div className="space-y-1.5">
      {itens.map(([k, v]) => (
        <div key={k} className="grid items-center gap-2 text-xs" style={{ gridTemplateColumns: `8rem 1fr ${larguraValor}` }} title={`${k}: ${fmt(v)}`}>
          <span className="truncate text-gray-700">{k}</span>
          <div className="h-3.5"><div className="h-full rounded-[4px]" style={{ width: `${(Math.max(0, v) / max) * 100}%`, background: COR_UTIL }} /></div>
          <span className="text-right tabular-nums text-gray-600">{fmt(v)}</span>
        </div>
      ))}
    </div>
  );
}
