"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { statusOSLabel } from "@/lib/os";
import { hojeBR } from "@/lib/equipe";

// =============================================================================
// Relatórios do Mapa da equipe (só gerência) — rpc equipe_relatorio (0087).
// Presença e faltas · Equipe x OS · Custo de mão de obra. Tudo do período escolhido.
// =============================================================================

export type PessoaRel = {
  id: string; nome: string; funcao: string | null; presentes: number; faltas: number; atestados: number;
  dias_os: number; dias_livre: number; faltas_segunda: number; faltas_sexta: number; horas: number;
};
export type OSRel = {
  id: string; numero: string | null; titulo: string; status: string; custo_estimado: number | null;
  dias_pessoa: number; pessoas: number; primeiro: string | null; ultimo: string | null; horas: number;
  custo_mo: number; mo_total: number; material_total: number; dias_parada: number;
};
export type Relatorio = {
  inicio: string; fim: string;
  resumo: { dias_chamada: number; pessoas: number; presentes: number; faltas: number; atestados: number; dias_os: number; dias_livre: number; horas: number; custo_mo: number };
  pessoas: PessoaRel[];
  dias_semana: { dow: number; presentes: number; faltas: number; atestados: number }[];
  dias: { data: string; presentes: number; faltas: number; livres: number }[];
  os: OSRel[];
};

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const DIAS_LONGO = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const brl = (v: number) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const num = (v: number) => Number(v || 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "—");
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function periodo(tipo: string, hoje: string): [string, string] {
  const [a, m, d] = hoje.split("-").map(Number);
  const h = new Date(a, m - 1, d);
  if (tipo === "semana") { const ini = new Date(h); ini.setDate(h.getDate() - ((h.getDay() + 6) % 7)); return [iso(ini), hoje]; }
  if (tipo === "mes_passado") return [iso(new Date(a, m - 2, 1)), iso(new Date(a, m - 1, 0))];
  if (tipo === "90") { const ini = new Date(h); ini.setDate(h.getDate() - 89); return [iso(ini), hoje]; }
  return [iso(new Date(a, m - 1, 1)), hoje];   // mês atual
}

// padrão de falta em volta do fim de semana: ≥2 faltas e ≥60% delas na segunda/sexta
export const padraoFimDeSemana = (p: PessoaRel) =>
  p.faltas >= 2 && (p.faltas_segunda + p.faltas_sexta) / p.faltas >= 0.6;
export const taxaPresenca = (p: { presentes: number; faltas: number; atestados: number }) =>
  pct(p.presentes, p.presentes + p.faltas + p.atestados);
// quanto do custo estimado da OS já foi consumido (mão de obra + material, acumulado)
export const consumoOS = (o: OSRel) => (o.custo_estimado ? ((o.mo_total + o.material_total) / o.custo_estimado) * 100 : null);

export default function RelatoriosEquipe({ onAnalise }: { onAnalise?: (r: Relatorio) => React.ReactNode }) {
  const supabase = useMemo(() => createClient(), []);
  const hoje = hojeBR();
  const [tipo, setTipo] = useState("mes");
  const [[ini, fim], setPer] = useState<[string, string]>(() => periodo("mes", hoje));
  const [rel, setRel] = useState<Relatorio | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [verTodos, setVerTodos] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true); setErro(null);
    const { data, error } = await supabase.rpc("equipe_relatorio", { p_inicio: ini, p_fim: fim });
    setCarregando(false);
    if (error) { setErro(/equipe_relatorio/.test(error.message) && /function|find/.test(error.message) ? "Falta rodar a migration 0087 no Supabase." : error.message); setRel(null); return; }
    setRel(data as Relatorio);
  }, [supabase, ini, fim]);
  useEffect(() => { carregar(); }, [carregar]);

  const escolher = (t: string) => { setTipo(t); if (t !== "outro") setPer(periodo(t, hoje)); };

  return (
    <div className="space-y-4">
      {/* filtro de período: uma linha acima de tudo */}
      <div className="card flex flex-wrap items-end gap-2 p-3">
        {[["semana", "Esta semana"], ["mes", "Mês atual"], ["mes_passado", "Mês passado"], ["90", "Últimos 90 dias"], ["outro", "Outro"]].map(([v, l]) => (
          <button key={v} type="button" onClick={() => escolher(v)}
            className={`min-h-[40px] rounded-lg border px-3 text-sm ${tipo === v ? "border-brand-600 bg-brand-50 font-semibold text-brand-700" : "border-gray-200 text-gray-600"}`}>{l}</button>
        ))}
        {tipo === "outro" && (
          <div className="flex gap-2">
            <label><span className="lbl">De</span><input type="date" className="inp" value={ini} max={fim} onChange={(e) => e.target.value && setPer([e.target.value, fim])} /></label>
            <label><span className="lbl">Até</span><input type="date" className="inp" value={fim} min={ini} onChange={(e) => e.target.value && setPer([ini, e.target.value])} /></label>
          </div>
        )}
        <span className="ml-auto self-center text-xs text-gray-500">{ddmm(ini)} a {ddmm(fim)}</span>
      </div>

      {erro && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erro}</p>}
      {carregando && !rel && <p className="py-10 text-center text-sm text-gray-400">Carregando…</p>}
      {rel && !rel.resumo.dias_chamada && !carregando && (
        <p className="card p-6 text-center text-sm text-gray-500">Nenhuma chamada neste período. Os relatórios começam a aparecer depois dos primeiros dias de mapa.</p>
      )}
      {rel && rel.resumo.dias_chamada > 0 && (
        <div className={`space-y-4 transition-opacity ${carregando ? "opacity-50" : ""}`}>
          <Numeros r={rel} />
          {onAnalise?.(rel)}
          <Presenca r={rel} verTodos={verTodos} setVerTodos={setVerTodos} />
          <EquipeOS r={rel} />
          <Custo r={rel} />
        </div>
      )}
    </div>
  );
}

// ---- números do período -------------------------------------------------------------------
function Numeros({ r }: { r: Relatorio }) {
  const s = r.resumo;
  const chamados = s.presentes + s.faltas + s.atestados;
  const itens: [string, string, string?][] = [
    [`${taxaPresenca(s)}%`, "presença", `${s.presentes} de ${chamados} chamadas`],
    [String(s.faltas), "faltas sem justificativa", s.atestados ? `+ ${s.atestados} atestado(s)` : undefined],
    [`${pct(s.dias_os, s.presentes)}%`, "ocupação em OS", `${s.dias_livre} dia(s)-pessoa livres`],
    [`${num(s.horas)}h`, "horas apontadas", `${s.dias_chamada} dia(s) de chamada`],
    [brl(s.custo_mo), "custo de mão de obra", "horas × custo/hora"],
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {itens.map(([v, l, sub]) => (
        <div key={l} className="card p-3.5">
          <b className="block text-2xl leading-tight text-gray-900">{v}</b>
          <span className="text-sm text-gray-600">{l}</span>
          {sub && <span className="block text-xs text-gray-400">{sub}</span>}
        </div>
      ))}
    </div>
  );
}

// ---- presença e faltas --------------------------------------------------------------------
function Presenca({ r, verTodos, setVerTodos }: { r: Relatorio; verTodos: boolean; setVerTodos: (v: boolean) => void }) {
  const semana = r.dias_semana.filter((d) => d.dow !== 0 || d.presentes + d.faltas + d.atestados > 0);
  const max = Math.max(1, ...semana.map((d) => d.faltas));
  const totalF = semana.reduce((s, d) => s + d.faltas, 0);
  const pico = semana.reduce((a, d) => (d.faltas > a.faltas ? d : a), semana[0]);
  const pessoas = r.pessoas.filter((p) => p.presentes + p.faltas + p.atestados > 0);
  const lista = verTodos ? pessoas : pessoas.slice(0, 8);
  return (
    <section className="card p-4">
      <h2 className="text-lg font-semibold text-gray-900">Faltas e presença</h2>
      <div className="mt-3 grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div>
          <p className="mb-2 text-sm font-medium text-gray-700">Faltas por dia da semana</p>
          {totalF ? (
            <>
              <div className="flex h-36 items-end gap-2 border-b border-gray-200" role="img"
                aria-label={semana.map((d) => `${DIAS_LONGO[d.dow]}: ${d.faltas} falta(s)`).join(", ")}>
                {semana.map((d) => (
                  <div key={d.dow} className="group relative flex h-full flex-1 flex-col items-center justify-end">
                    {d.faltas > 0 && <span className="mb-1 text-xs font-medium text-gray-700">{d.faltas}</span>}
                    <span className="w-full max-w-[28px] rounded-t bg-brand-600 group-hover:bg-brand-700" style={{ height: `${(d.faltas / max) * 80}%`, minHeight: d.faltas ? 4 : 0 }} />
                    <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-md bg-gray-900 px-2 py-1 text-xs text-white group-hover:block">
                      {DIAS_LONGO[d.dow]}: {d.faltas} falta(s), {d.atestados} atestado(s), {d.presentes} presença(s)
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-1 flex gap-2">{semana.map((d) => <span key={d.dow} className="flex-1 text-center text-xs text-gray-500">{DIAS[d.dow]}</span>)}</div>
              {pico && pct(pico.faltas, totalF) >= 35 && totalF >= 3 && (
                <p className="mt-2 text-sm text-gray-700"><b>{DIAS_LONGO[pico.dow][0].toUpperCase() + DIAS_LONGO[pico.dow].slice(1)}</b> concentra {pct(pico.faltas, totalF)}% das faltas.</p>
              )}
            </>
          ) : <p className="rounded-lg bg-green-50 p-3 text-sm text-green-800">Nenhuma falta sem justificativa no período.</p>}
        </div>

        <div className="min-w-0">
          <p className="mb-2 text-sm font-medium text-gray-700">Por pessoa <span className="font-normal text-gray-400">· quem mais faltou primeiro</span></p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-gray-500">
                <tr><th className="py-1.5 pr-2 font-medium">Pessoa</th><th className="px-2 font-medium">Presença</th><th className="px-2 text-right font-medium">Faltas</th><th className="px-2 text-right font-medium">Atestados</th><th className="px-2 text-right font-medium">Dias em OS</th><th className="px-2 text-right font-medium">Livre</th><th className="pl-2 text-right font-medium">Horas</th></tr>
              </thead>
              <tbody>
                {lista.map((p) => {
                  const t = taxaPresenca(p);
                  return (
                    <tr key={p.id} className="border-t border-gray-100">
                      <td className="py-2 pr-2">
                        <Link href={`/os/mapa/${p.id}`} className="font-medium text-gray-800 hover:underline">{p.nome}</Link>
                        <span className="block text-xs text-gray-500">{p.funcao ?? "—"}
                          {padraoFimDeSemana(p) && <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">⚠ faltas perto do fim de semana</span>}
                        </span>
                      </td>
                      <td className="px-2">
                        <span className="flex items-center gap-2">
                          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-gray-100"><span className="block h-full rounded-full bg-brand-600" style={{ width: `${t}%` }} /></span>
                          <span className="text-xs text-gray-700">{t}%</span>
                        </span>
                      </td>
                      <td className={`px-2 text-right ${p.faltas ? "font-semibold text-gray-900" : "text-gray-400"}`}>{p.faltas}</td>
                      <td className="px-2 text-right text-gray-600">{p.atestados}</td>
                      <td className="px-2 text-right text-gray-600">{p.dias_os}</td>
                      <td className="px-2 text-right text-gray-600">{p.dias_livre}</td>
                      <td className="pl-2 text-right text-gray-600">{num(p.horas)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {pessoas.length > 8 && <button className="mt-2 text-sm font-medium text-brand-700 hover:underline" onClick={() => setVerTodos(!verTodos)}>{verTodos ? "Mostrar menos" : `Ver todas as ${pessoas.length} pessoas`}</button>}
        </div>
      </div>
    </section>
  );
}

// ---- equipe x OS --------------------------------------------------------------------------
function EquipeOS({ r }: { r: Relatorio }) {
  const s = r.resumo;
  const livres = [...r.pessoas].filter((p) => p.dias_livre > 0).sort((a, b) => b.dias_livre - a.dias_livre).slice(0, 5);
  const paradas = r.os.filter((o) => o.dias_parada > 0);
  return (
    <section className="card p-4">
      <h2 className="text-lg font-semibold text-gray-900">Equipe x OS</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl bg-gray-50 p-3">
          <p className="text-sm font-medium text-gray-700">Ociosidade</p>
          <p className="text-sm text-gray-600"><b className="text-gray-900">{s.dias_livre}</b> dia(s)-pessoa presentes mas sem OS ({pct(s.dias_livre, s.presentes)}% das presenças).</p>
          {livres.length > 0 && <p className="mt-1 text-xs text-gray-500">Mais tempo livre: {livres.map((p) => `${p.nome.split(" ")[0]} (${p.dias_livre})`).join(", ")}</p>}
        </div>
        <div className="rounded-xl bg-gray-50 p-3">
          <p className="text-sm font-medium text-gray-700">OS que pararam</p>
          {paradas.length
            ? <p className="text-sm text-gray-600">{paradas.map((o) => `${o.numero ?? "OS"} (${o.dias_parada} dia${o.dias_parada > 1 ? "s" : ""})`).join(", ")} ficaram sem ninguém entre o primeiro e o último dia com equipe.</p>
            : <p className="text-sm text-gray-600">Nenhuma OS ficou sem equipe no meio do trabalho.</p>}
        </div>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-gray-500">
            <tr><th className="py-1.5 pr-2 font-medium">OS</th><th className="px-2 text-right font-medium">Pessoas</th><th className="px-2 text-right font-medium">Dias-pessoa</th><th className="px-2 text-right font-medium">Horas</th><th className="px-2 font-medium">Período</th><th className="pl-2 text-right font-medium">Dias parada</th></tr>
          </thead>
          <tbody>
            {r.os.map((o) => (
              <tr key={o.id} className="border-t border-gray-100">
                <td className="py-2 pr-2">
                  <Link href={`/os/${o.id}`} className="font-medium text-gray-800 hover:underline">{o.numero ?? "OS"} · {o.titulo}</Link>
                  <span className="block text-xs text-gray-500">{statusOSLabel(o.status)}</span>
                </td>
                <td className="px-2 text-right text-gray-600">{o.pessoas}</td>
                <td className="px-2 text-right font-semibold text-gray-900">{o.dias_pessoa}</td>
                <td className="px-2 text-right text-gray-600">{num(o.horas)}</td>
                <td className="whitespace-nowrap px-2 text-xs text-gray-500">{o.primeiro ? `${ddmm(o.primeiro)} a ${ddmm(o.ultimo)}` : "só apontamento"}</td>
                <td className={`pl-2 text-right ${o.dias_parada ? "font-semibold text-gray-900" : "text-gray-400"}`}>{o.dias_parada}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ---- custo de mão de obra -----------------------------------------------------------------
function Custo({ r }: { r: Relatorio }) {
  const lista = [...r.os].sort((a, b) => b.custo_mo - a.custo_mo);
  const semCusto = r.resumo.horas > 0 && r.resumo.custo_mo === 0;
  return (
    <section className="card p-4">
      <h2 className="text-lg font-semibold text-gray-900">Custo de mão de obra</h2>
      <p className="text-sm text-gray-500">Horas apontadas × custo/hora do cadastro de cada pessoa. A barra mostra quanto do custo estimado da OS já foi usado (mão de obra + material, desde o início da OS).</p>
      {semCusto && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">⚠ Há horas no período mas o custo deu zero: confira o custo/hora no cadastro dos colaboradores.</p>}
      <div className="mt-3 space-y-3">
        {lista.map((o) => {
          const c = consumoOS(o);
          const nivel = c === null ? null : c > 100 ? { cor: "bg-red-600", txt: "text-red-700", rot: "⛔ passou do estimado" } : c >= 80 ? { cor: "bg-amber-500", txt: "text-amber-800", rot: "⚠ perto do estimado" } : { cor: "bg-brand-600", txt: "text-gray-600", rot: "" };
          return (
            <div key={o.id} className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_260px] sm:items-center sm:gap-4">
              <div className="min-w-0">
                <Link href={`/os/${o.id}`} className="block truncate text-sm font-medium text-gray-800 hover:underline">{o.numero ?? "OS"} · {o.titulo}</Link>
                <span className="text-xs text-gray-500">{brl(o.custo_mo)} no período · {num(o.horas)}h</span>
              </div>
              {c === null ? <span className="text-xs text-gray-400">sem custo estimado na OS</span> : (
                <div title={`Mão de obra ${brl(o.mo_total)} + material ${brl(o.material_total)} de ${brl(o.custo_estimado ?? 0)} estimados`}>
                  <div className="h-2 overflow-hidden rounded-full bg-gray-100"><span className={`block h-full rounded-full ${nivel!.cor}`} style={{ width: `${Math.min(100, c)}%` }} /></div>
                  <span className={`text-xs ${nivel!.txt}`}>{Math.round(c)}% de {brl(o.custo_estimado ?? 0)} {nivel!.rot}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
