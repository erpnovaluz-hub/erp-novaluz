"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { osAtrasada, statusOSLabel } from "@/lib/os";
import FichaCampo from "@/components/os/FichaCampo";
import { AUSENCIA, MARCOS_SEQUENCIA, diaNaOS, hojeBR, pendenteChamada, type LinhaMapa, type Presenca, type TipoAusencia } from "@/lib/equipe";

// =============================================================================
// Mapa da equipe (só gerência): chamada da manhã → quem está em qual OS → fechar o dia.
// Dados: rpc equipe_mapa + OS ativas. Toda mudança passa pelas rpcs equipe_* (0086).
// =============================================================================

type OS = { id: string; numero: string | null; titulo: string; cliente_id: string | null; status: string; prazo: string | null; motivo_pausa: string | null };
type Resumo = { os_id: string; atividades: number; atividades_concluidas: number; progresso_pct: number; horas_apontadas: number };
type Desfazer = { tipo: "mover"; colab: string; de: string | null } | { tipo: "marcar"; colab: string; antes: Presenca | null };
type Destino = string | "livre" | "falta";

const CORES = ["#1e40af", "#0891b2", "#c2410c", "#7c3aed", "#475569", "#be185d", "#047857", "#b45309"];
const corDe = (s: string | null) => CORES[[...(s ?? "")].reduce((a, c) => a + c.charCodeAt(0), 0) % CORES.length];
const iniciais = (n: string) => n.split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
const primeiro = (n: string) => n.split(/\s+/)[0];
const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");
const semMovimento = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function MapaEquipe() {
  const supabase = useMemo(() => createClient(), []);
  const hoje = hojeBR();
  const [linhas, setLinhas] = useState<LinhaMapa[]>([]);
  const [oss, setOss] = useState<OS[]>([]);
  const [resumo, setResumo] = useState<Record<string, Resumo>>({});
  const [check, setCheck] = useState<Record<string, [number, number]>>({});
  const [clientes, setClientes] = useState<Record<string, string>>({});
  const [fechadoEm, setFechadoEm] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const [pilha, setPilha] = useState<Desfazer[]>([]);
  const [faltaDe, setFaltaDe] = useState<string | null>(null);      // quem está escolhendo falta × atestado
  const [modal, setModal] = useState<null | "fechar" | "ausencia">(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [verAFazer, setVerAFazer] = useState(false);
  const [ficha, setFicha] = useState<string | null>(null);
  const avisoT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const avisar = useCallback((t: string) => {
    setAviso(t); clearTimeout(avisoT.current); avisoT.current = setTimeout(() => setAviso(null), 2800);
  }, []);

  const carregar = useCallback(async () => {
    const [m, o, d] = await Promise.all([
      supabase.rpc("equipe_mapa", { p_data: hoje }),
      supabase.from("ordens_servico").select("id, numero, titulo, cliente_id, status, prazo, motivo_pausa")
        .in("status", ["a_fazer", "em_andamento", "pausada"]).order("numero").range(0, 999),
      supabase.from("equipe_dias").select("fechado_em").eq("data", hoje).maybeSingle(),
    ]);
    if (m.error) { setErro(m.error.message); setCarregando(false); return; }
    const lista = (o.data ?? []) as OS[];
    const ids = lista.map((x) => x.id);
    const cli = [...new Set(lista.map((x) => x.cliente_id).filter(Boolean))] as string[];
    const [r, c, k] = await Promise.all([
      ids.length ? supabase.from("vw_os_resumo").select("os_id, atividades, atividades_concluidas, progresso_pct, horas_apontadas").in("os_id", ids) : Promise.resolve({ data: [] }),
      cli.length ? supabase.from("clientes").select("id, nome").in("id", cli) : Promise.resolve({ data: [] }),
      ids.length ? supabase.from("os_checklist").select("os_id, feito").in("os_id", ids).range(0, 9999) : Promise.resolve({ data: [] }),
    ]);
    const ck: Record<string, [number, number]> = {};
    for (const x of (k.data ?? []) as { os_id: string; feito: boolean }[]) {
      const v = ck[x.os_id] ?? [0, 0]; ck[x.os_id] = [v[0] + (x.feito ? 1 : 0), v[1] + 1];
    }
    setLinhas((m.data ?? []) as LinhaMapa[]);
    setOss(lista);
    setResumo(Object.fromEntries(((r.data ?? []) as Resumo[]).map((x) => [x.os_id, x])));
    setClientes(Object.fromEntries(((c.data ?? []) as { id: string; nome: string }[]).map((x) => [x.id, x.nome])));
    setCheck(ck);
    setFechadoEm((d.data as { fechado_em: string } | null)?.fechado_em ?? null);
    setCarregando(false);
  }, [supabase, hoje]);
  useEffect(() => { carregar(); }, [carregar]);

  // ---- animação: avatares deslizam até o novo lugar (FLIP) ---------------------------
  const raiz = useRef<HTMLDivElement>(null);
  const posicoes = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    const el = raiz.current; if (!el) return;
    const novas = new Map<string, DOMRect>();
    el.querySelectorAll<HTMLElement>("[data-p]").forEach((a) => {
      const r = a.getBoundingClientRect(); novas.set(a.dataset.p!, r);
      const v = posicoes.current.get(a.dataset.p!);
      if (semMovimento() || !posicoes.current.size) return;
      if (v) {
        const dx = v.left - r.left, dy = v.top - r.top;
        if (Math.abs(dx) + Math.abs(dy) > 2) a.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], { duration: 500, easing: "cubic-bezier(.2,.8,.2,1)" });
      } else a.animate([{ transform: "scale(.4)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 350, easing: "cubic-bezier(.2,1.4,.4,1)" });
    });
    posicoes.current = novas;
  }, [linhas]);

  // ---- grupos ------------------------------------------------------------------------
  const faltou = (l: LinhaMapa) => l.presenca === "falta" || l.presenca === "atestado";
  const naOS = (id: string) => linhas.filter((l) => l.os_id === id && !faltou(l));
  const livres = linhas.filter((l) => l.situacao === "livre" && !faltou(l));
  const faltas = linhas.filter(faltou);
  const ausentes = linhas.filter((l) => l.situacao === "ausente" && !faltou(l));
  const pendentes = linhas.filter(pendenteChamada);
  const chamaveis = linhas.filter((l) => l.situacao !== "ausente");
  const fase: "chamada" | "dia" | "fechado" = fechadoEm ? "fechado" : pendentes.length ? "chamada" : "dia";
  const emCampo = oss.filter((o) => o.status !== "a_fazer");
  const aFazer = oss.filter((o) => o.status === "a_fazer");
  const pessoa = (id: string) => linhas.find((l) => l.colaborador_id === id);

  // ---- ações ---------------------------------------------------------------------------
  async function rpc(nome: string, args: Record<string, unknown>) {
    setOcupado(true); setErro(null);
    const { error } = await supabase.rpc(nome, args);
    setOcupado(false);
    if (error) { setErro(error.message); return false; }
    return true;
  }

  async function marcar(colab: string, status: Presenca | null, guardar = true) {
    const antes = pessoa(colab)?.presenca ?? null;
    if (!(await rpc("equipe_marcar", { p_colaborador: colab, p_status: status, p_data: hoje }))) return false;
    if (guardar) setPilha((p) => [...p, { tipo: "marcar", colab, antes }]);
    const l = pessoa(colab);
    if (l && status === "presente") {
      // a chamada de hoje ainda não contava: com ela a sequência vira +1
      const seq = l.presenca === "presente" ? l.sequencia : l.sequencia + 1;
      if (l.presenca !== "presente" && MARCOS_SEQUENCIA.includes(seq)) { avisar(`${primeiro(l.nome)} chegou a ${seq} dias seguidos sem faltar!`); festa(); }
      else avisar(`${primeiro(l.nome)} presente · ${seq} dias seguidos`);
    }
    if (l && status === "falta") avisar(`${primeiro(l.nome)} marcado com falta`);
    if (l && status === "atestado") avisar(`${primeiro(l.nome)} com atestado`);
    await carregar();
    return true;
  }

  async function mover(colab: string, destino: Destino) {
    const l = pessoa(colab); if (!l) return;
    setSel(null);
    if (destino === "falta") { if (!faltou(l)) setFaltaDe(colab); return; }
    if (fechadoEm) { setErro("O dia já foi fechado. Reabra para mexer na equipe."); return; }
    // quem faltou e volta para o mapa passa a presente
    if (faltou(l) && !(await marcar(colab, "presente"))) return;
    const os = destino === "livre" ? null : destino;
    if ((l.os_id ?? null) === os) { if (faltou(l)) await carregar(); return; }
    if (!(await rpc("equipe_mover", { p_colaborador: colab, p_os: os }))) return;
    setPilha((p) => [...p, { tipo: "mover", colab, de: l.os_id }]);
    const o = oss.find((x) => x.id === os);
    if (o?.status === "a_fazer") avisar(`${o.numero ?? "OS"} começou hoje`);
    await carregar();
  }

  async function desfazer() {
    const u = pilha[pilha.length - 1]; if (!u) return;
    const ok = u.tipo === "mover"
      ? await rpc("equipe_mover", { p_colaborador: u.colab, p_os: u.de })
      : await rpc("equipe_marcar", { p_colaborador: u.colab, p_status: u.antes, p_data: hoje });
    if (ok) { setPilha((p) => p.slice(0, -1)); await carregar(); }
  }

  async function todosPresentes() {
    const marcos = pendentes.filter((l) => MARCOS_SEQUENCIA.includes(l.sequencia + 1));
    if (!(await rpc("equipe_marcar_todos", { p_data: hoje }))) return;
    setPilha([]);
    const semFalta = !faltas.length;
    pendAnt.current = 0;   // a comemoração da chamada completa fica aqui
    await carregar();
    avisar(marcos.length ? `Marco de presença: ${marcos.map((l) => `${primeiro(l.nome)} (${l.sequencia + 1} dias)`).join(", ")}`
      : semFalta ? "Chamada completa · equipe inteira presente" : "Chamada completa");
    if (semFalta || marcos.length) festa();
  }

  // chamada fechou sozinha (último marcado) → comemora se ninguém faltou
  const pendAnt = useRef<number | null>(null);
  useEffect(() => {
    if (carregando) return;
    if (pendAnt.current && pendAnt.current > 0 && pendentes.length === 0 && !fechadoEm) {
      avisar(faltas.length ? `Chamada completa · ${faltas.length} ausência(s)` : "Chamada completa · equipe inteira presente");
      if (!faltas.length) festa();
    }
    pendAnt.current = pendentes.length;
  }, [pendentes.length, faltas.length, carregando, fechadoEm, avisar]);

  // ---- arrastar e soltar + tocar ------------------------------------------------------
  const alvo = (destino: Destino) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setSobre(destino); },
    onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setSobre(null); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setSobre(null); const id = e.dataTransfer.getData("text/plain"); if (id) mover(id, destino); },
    onClick: (e: React.MouseEvent) => { if (sel && !(e.target as HTMLElement).closest("a,button")) mover(sel, destino); },
  });

  function avatar(l: LinhaMapa, sub?: string) {
    const pend = fase === "chamada" && pendenteChamada(l);
    return (
      <button key={l.colaborador_id} type="button" data-p={l.colaborador_id} draggable={!ocupado}
        onDragStart={(e) => { e.dataTransfer.setData("text/plain", l.colaborador_id); e.dataTransfer.effectAllowed = "move"; }}
        onClick={(e) => { e.stopPropagation(); if (sel === l.colaborador_id) { setSel(null); setFicha(l.colaborador_id); } else setSel(l.colaborador_id); }}
        aria-pressed={sel === l.colaborador_id}
        aria-label={`${l.nome}${l.funcao ? `, ${l.funcao}` : ""}${pend ? ", aguardando chamada" : ""}`}
        className={`flex min-h-[44px] cursor-grab items-center gap-2 rounded-full border bg-gray-50 py-1 pl-1 pr-3 text-left active:cursor-grabbing
          ${sel === l.colaborador_id ? "border-brand-600 ring-4 ring-brand-100" : "border-gray-200"} ${pend ? "border-dashed opacity-60" : ""}`}>
        <span className={`relative grid h-9 w-9 flex-none place-items-center rounded-full text-xs font-bold text-white ${pend ? "grayscale" : ""}`} style={{ background: corDe(l.funcao) }}>
          {iniciais(l.nome)}
          {l.epi_pendente && <span title="EPI pendente" className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-white bg-red-600" />}
        </span>
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[13.5px] font-medium text-gray-800">{primeiro(l.nome)}</span>
          <span className="block truncate text-xs text-gray-500">{sub ?? l.funcao ?? "—"}</span>
        </span>
      </button>
    );
  }

  const zona = (destino: Destino, titulo: string, itens: LinhaMapa[], sub?: (l: LinhaMapa) => string, cor = "") => (
    <div {...alvo(destino)} className={`card p-3.5 transition ${sobre === destino ? "border-brand-600 bg-brand-50" : ""} ${cor}`}>
      <p className="mb-2 flex justify-between text-sm font-semibold text-gray-500"><span>{titulo}</span><span>{itens.length}</span></p>
      <div className="flex flex-wrap gap-2">
        {itens.length ? itens.map((l) => avatar(l, sub?.(l))) : <p className="w-full rounded-lg border border-dashed border-gray-200 p-3 text-center text-xs text-gray-400">ninguém</p>}
      </div>
    </div>
  );

  function cartaoOS(o: OS, compacto = false) {
    const eq = naOS(o.id);
    const r = resumo[o.id]; const ck = check[o.id];
    const faltaram = faltas.filter((l) => l.os_id === o.id);
    const epi = eq.filter((l) => l.epi_pendente);
    const alertas = [
      osAtrasada(o) ? `Prazo venceu em ${ddmm(o.prazo)}` : "",
      epi.length ? `EPI pendente: ${epi.map((l) => primeiro(l.nome)).join(", ")}` : "",
      faltaram.length ? `Faltou hoje: ${faltaram.map((l) => primeiro(l.nome)).join(", ")}` : "",
      o.status === "em_andamento" && !eq.length ? "Em execução sem ninguém" : "",
    ].filter(Boolean);
    const chip = o.status === "pausada" ? "bg-amber-100 text-amber-800" : o.status === "a_fazer" ? "bg-gray-100 text-gray-600" : "bg-brand-50 text-brand-700";
    return (
      <article key={o.id} {...alvo(o.id)} className={`card grid content-start gap-3 p-4 transition ${o.status === "pausada" ? "border-dashed" : ""} ${sobre === o.id ? "border-brand-600 bg-brand-50" : ""} ${sel ? "cursor-pointer" : ""}`}>
        <div className="flex items-start justify-between gap-2">
          <Link href={`/os/${o.id}`} className="min-w-0 hover:underline">
            <span className="text-xs font-medium text-gray-500">{o.numero ?? "s/ nº"}</span>
            <span className="block font-semibold leading-tight text-gray-900">{o.titulo}</span>
            {o.cliente_id && clientes[o.cliente_id] && <span className="block truncate text-xs text-gray-500">{clientes[o.cliente_id]}</span>}
          </Link>
          <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${chip}`}>{statusOSLabel(o.status)}</span>
        </div>
        {!compacto && (
          <div>
            <div className="mb-1 flex flex-wrap justify-between gap-2 text-xs text-gray-500">
              <span>Atividades <b className="text-gray-800">{r ? `${r.atividades_concluidas}/${r.atividades}` : "—"}</b></span>
              <span>Horas <b className="text-gray-800">{r ? Number(r.horas_apontadas).toLocaleString("pt-BR") : 0}h</b></span>
              {ck && <span>Checklist <b className="text-gray-800">{ck[0]}/{ck[1]}</b></span>}
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-gray-100">
              <span className="block h-full rounded-full bg-brand-600 transition-all duration-700" style={{ width: `${Math.min(100, Number(r?.progresso_pct ?? 0))}%` }} />
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {eq.length ? eq.map((l) => avatar(l, `${diaNaOS(l.desde, hoje)}º dia na OS`))
            : <p className="w-full rounded-lg border border-dashed border-gray-200 p-3 text-center text-xs text-gray-400">Sem equipe — solte alguém aqui</p>}
        </div>
        {alertas.length ? <p className="text-xs font-medium text-red-600">{alertas.join(" · ")}</p>
          : o.prazo ? <p className="text-xs text-gray-500">Prazo {ddmm(o.prazo)}</p> : null}
      </article>
    );
  }

  if (carregando) return <p className="py-10 text-center text-sm text-gray-400">Carregando…</p>;

  const numeros: [number, string, boolean?][] = [
    [linhas.filter((l) => l.os_id && !faltou(l)).length, "em campo"],
    [livres.length, "livres"],
    [faltas.length, "faltas hoje", faltas.length > 0],
    [ausentes.length, "folga / férias / afastados"],
    [emCampo.filter((o) => !naOS(o.id).length).length, "OS sem equipe", emCampo.some((o) => !naOS(o.id).length)],
    [oss.filter((o) => osAtrasada(o)).length, "OS atrasadas", oss.some((o) => osAtrasada(o))],
  ];

  return (
    <div ref={raiz} className="space-y-4" onClick={() => sel && setSel(null)}>
      {/* topo */}
      <section className="-mx-3 -mt-3 bg-brand-600 px-3 pt-5 text-white sm:-mx-4 sm:-mt-4 sm:px-4 md:-mx-6 md:-mt-6 md:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold leading-none">Mapa da equipe</h1>
            <p className="mt-1.5 text-sm text-white/85">{new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })} · só gerência</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="min-h-[44px] rounded-lg border border-white/35 bg-white/15 px-3.5 text-sm disabled:opacity-40" disabled={!pilha.length || ocupado} onClick={(e) => { e.stopPropagation(); desfazer(); }}>Desfazer</button>
            <button className="min-h-[44px] rounded-lg border border-white/35 bg-white/15 px-3.5 text-sm" onClick={(e) => { e.stopPropagation(); setModal("ausencia"); }}>Lançar ausência</button>
            {fase === "dia" && <button className="min-h-[44px] rounded-lg bg-white px-4 text-sm font-semibold text-brand-700" onClick={(e) => { e.stopPropagation(); setModal("fechar"); }}>Fechar o dia</button>}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-1.5 text-xs">
          {["Chamada", "Em campo", "Dia fechado"].map((s, i) => {
            const at = ["chamada", "dia", "fechado"].indexOf(fase);
            return <span key={s} className={`rounded-full px-3 py-1 ${i === at ? "bg-white font-semibold text-brand-700" : i < at ? "bg-white/15 text-white" : "bg-white/10 text-white/70"}`}>
              {i < at ? "✓ " : ""}{s}{i === 0 && fase === "chamada" ? ` · ${chamaveis.length - pendentes.length}/${chamaveis.length}` : ""}{i === 2 && fechadoEm ? ` às ${new Date(fechadoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}
            </span>;
          })}
        </div>
        <div className="mt-3 grid grid-cols-2 border-t border-white/30 sm:grid-cols-3 lg:grid-cols-6">
          {numeros.map(([v, l, al]) => (
            <div key={l} className="py-3 pr-2"><b className={`block text-3xl leading-none ${al ? "text-amber-200" : ""}`}>{v}</b><span className="text-xs text-white/85">{l}</span></div>
          ))}
        </div>
      </section>

      {erro && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{erro}</p>}

      {/* chamada / estado do dia */}
      <section className="card p-4" onClick={(e) => e.stopPropagation()}>
        {fase === "chamada" ? (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Chamada da manhã</h2>
                <p className="text-sm text-gray-500">Faltam {pendentes.length} de {chamaveis.length}. Cada um aparece onde estava ontem.</p>
              </div>
              <div className="h-2.5 w-56 max-w-full overflow-hidden rounded-full bg-gray-100">
                <span className="block h-full rounded-full bg-green-600 transition-all duration-500" style={{ width: `${chamaveis.length ? ((chamaveis.length - pendentes.length) / chamaveis.length) * 100 : 0}%` }} />
              </div>
              <button className="btn-ghost min-h-[44px] ring-1 ring-gray-200" disabled={ocupado} onClick={todosPresentes}>Marcar todos presentes</button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {pendentes.map((l) => {
                const o = oss.find((x) => x.id === l.os_id);
                return (
                  <div key={l.colaborador_id} className="flex items-center gap-2.5 rounded-xl border border-gray-200 bg-gray-50 py-2 pl-2.5 pr-2">
                    <span className="grid h-9 w-9 flex-none place-items-center rounded-full text-xs font-bold text-white" style={{ background: corDe(l.funcao) }}>{iniciais(l.nome)}</span>
                    <div className="min-w-0 flex-1 leading-tight">
                      <p className="truncate text-sm font-medium text-gray-800">{l.nome}</p>
                      <p className="truncate text-xs text-gray-500">{o?.numero ?? "Base"} · <span className="font-semibold text-orange-600">{l.sequencia}</span> dias seguidos</p>
                    </div>
                    {faltaDe === l.colaborador_id ? (
                      <>
                        <button className="min-h-[44px] rounded-lg bg-red-100 px-2.5 text-xs font-semibold text-red-700" disabled={ocupado} onClick={() => { setFaltaDe(null); marcar(l.colaborador_id, "falta"); }}>Sem justificativa</button>
                        <button className="min-h-[44px] rounded-lg bg-amber-100 px-2.5 text-xs font-semibold text-amber-800" disabled={ocupado} onClick={() => { setFaltaDe(null); marcar(l.colaborador_id, "atestado"); }}>Atestado</button>
                      </>
                    ) : (
                      <>
                        <button className="min-h-[44px] rounded-lg bg-green-100 px-3 text-sm font-semibold text-green-700" disabled={ocupado} onClick={() => marcar(l.colaborador_id, "presente")}>Presente</button>
                        <button className="min-h-[44px] rounded-lg bg-red-100 px-3 text-sm font-semibold text-red-700" disabled={ocupado} onClick={() => setFaltaDe(l.colaborador_id)}>Faltou</button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        ) : fase === "fechado" ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-gray-700"><b>Dia fechado.</b> Confira as horas em <Link className="text-brand-700 underline" href="/os/apontar">Apontar horas</Link>. Amanhã a chamada começa com esta mesma equipe.</p>
            <button className="btn-ghost ring-1 ring-gray-200" disabled={ocupado} onClick={async () => { if (await rpc("equipe_reabrir_dia", { p_data: hoje })) carregar(); }}>Reabrir o dia</button>
          </div>
        ) : (
          <p className="text-sm text-gray-700"><b>Dia em andamento.</b> Arraste as pessoas (ou toque nelas e depois no destino) conforme o dia muda; cada troca fica no histórico da OS. No fim, feche o dia.</p>
        )}
      </section>

      {/* falta escolhida pelo arrastar */}
      {faltaDe && !pendentes.some((l) => l.colaborador_id === faltaDe) && (
        <Escolha titulo={`${pessoa(faltaDe)?.nome ?? ""} faltou hoje`} onFechar={() => setFaltaDe(null)}>
          <button className="btn min-h-[44px] bg-red-100 text-red-700" onClick={() => { const c = faltaDe; setFaltaDe(null); marcar(c, "falta"); }}>Sem justificativa</button>
          <button className="btn min-h-[44px] bg-amber-100 text-amber-800" onClick={() => { const c = faltaDe; setFaltaDe(null); marcar(c, "atestado"); }}>Atestado</button>
        </Escolha>
      )}

      <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="grid content-start gap-3">
          <p className="text-xs text-gray-500">Arraste uma pessoa para uma OS, ou toque nela e depois no destino. Toque de novo na pessoa selecionada para abrir a ficha. A bolinha vermelha é EPI pendente.</p>
          {zona("livre", "Livres na base", livres)}
          {zona("falta", "Faltaram hoje", faltas,
            (l) => `${l.presenca === "atestado" ? "atestado" : "falta"}${l.os_id ? ` · era ${oss.find((o) => o.id === l.os_id)?.numero ?? "OS"}` : ""}`, "border-red-200")}
          <div className="card p-3.5">
            <p className="mb-2 flex justify-between text-sm font-semibold text-gray-500"><span>Folga / férias / afastados</span><span>{ausentes.length}</span></p>
            <div className="flex flex-wrap gap-2">
              {ausentes.length ? ausentes.map((l) => avatar(l, `${AUSENCIA[l.ausencia_tipo as TipoAusencia] ?? "Ausente"} até ${ddmm(l.ausencia_fim)}`))
                : <p className="w-full rounded-lg border border-dashed border-gray-200 p-3 text-center text-xs text-gray-400">ninguém</p>}
            </div>
          </div>
        </aside>

        <section className="min-w-0 space-y-4">
          <h2 className="text-sm font-semibold text-gray-700">OS em execução</h2>
          {emCampo.length ? (
            <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr))]">
              {emCampo.map((o) => cartaoOS(o))}
            </div>
          ) : <p className="card p-6 text-center text-sm text-gray-500">Nenhuma OS em execução. Solte alguém numa OS aprovada para começar.</p>}

          {aFazer.length > 0 && (
            <div>
              <button className="text-sm font-semibold text-gray-700" onClick={(e) => { e.stopPropagation(); setVerAFazer(!verAFazer); }}>
                {verAFazer ? "▾" : "▸"} Aprovadas aguardando equipe ({aFazer.length})
              </button>
              {verAFazer && (
                <div className="mt-3 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr))]">
                  {aFazer.map((o) => cartaoOS(o, true))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {modal === "fechar" && (
        <FecharDia oss={emCampo} naOS={naOS} faltas={faltas} ocupado={ocupado} onFechar={() => setModal(null)}
          onConfirmar={async () => {
            if (!(await rpc("equipe_fechar_dia", { p_data: hoje }))) return;
            setModal(null); setPilha([]); festa(); avisar("Dia fechado · confira as horas em Apontar horas"); carregar();
          }} />
      )}
      {modal === "ausencia" && (
        <NovaAusencia linhas={linhas} hoje={hoje} onFechar={() => setModal(null)}
          onSalvar={async (a) => {
            setOcupado(true); setErro(null);
            const { error } = await supabase.from("colaborador_ausencias").insert(a);
            setOcupado(false);
            if (error) { setErro(error.message); return; }
            // começa hoje (ou já começou) → sai da OS
            if (a.inicio <= hoje && a.fim >= hoje && pessoa(a.colaborador_id)?.os_id) await rpc("equipe_mover", { p_colaborador: a.colaborador_id, p_os: null });
            setModal(null); avisar("Ausência lançada"); carregar();
          }} />
      )}

      {ficha && (
        <div className="fixed inset-0 z-[60] flex justify-end bg-black/40" onClick={() => setFicha(null)}>
          <div className="h-full w-full max-w-lg overflow-y-auto bg-white p-4" onClick={(e) => e.stopPropagation()}
            style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}>
            <FichaCampo id={ficha} onFechar={() => setFicha(null)} />
          </div>
        </div>
      )}

      <div role="status" aria-live="polite"
        className={`pointer-events-none fixed bottom-6 left-1/2 z-[70] max-w-[90vw] -translate-x-1/2 rounded-xl bg-gray-900 px-4 py-3 text-sm font-medium text-white shadow-lg transition-all duration-300 ${aviso ? "translate-y-0 opacity-100" : "translate-y-6 opacity-0"}`}>
        {aviso}
      </div>
    </div>
  );
}

// ---- peças ------------------------------------------------------------------------------
function Escolha({ titulo, onFechar, children }: { titulo: string; onFechar: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center" onClick={onFechar}>
      <div className="w-full max-w-sm rounded-t-2xl bg-white p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}
        style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }}>
        <p className="mb-3 font-semibold text-gray-900">{titulo}</p>
        <div className="grid grid-cols-2 gap-2">{children}</div>
        <button className="btn-ghost mt-3 w-full" onClick={onFechar}>Cancelar</button>
      </div>
    </div>
  );
}

function FecharDia({ oss, naOS, faltas, ocupado, onFechar, onConfirmar }: {
  oss: OS[]; naOS: (id: string) => LinhaMapa[]; faltas: LinhaMapa[]; ocupado: boolean; onFechar: () => void; onConfirmar: () => void;
}) {
  const com = oss.filter((o) => naOS(o.id).length);
  const pessoas = com.reduce((s, o) => s + naOS(o.id).length, 0);
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center" onClick={onFechar}>
      <div className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-brand-600 px-5 py-4 text-white">
          <p className="text-sm text-white/85">{new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}</p>
          <p className="text-xl font-bold">Fechar o dia</p>
        </div>
        <div className="space-y-4 p-5" style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }}>
          <div className="grid grid-cols-3 gap-2 text-xs text-gray-500">
            <div className="rounded-xl bg-gray-50 p-3"><b className="block text-2xl text-gray-900">{pessoas}</b>em campo</div>
            <div className="rounded-xl bg-gray-50 p-3"><b className={`block text-2xl ${faltas.length ? "text-red-600" : "text-gray-900"}`}>{faltas.length}</b>faltas / atestados</div>
            <div className="rounded-xl bg-gray-50 p-3"><b className="block text-2xl text-gray-900">{com.length}</b>OS com equipe</div>
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold text-gray-700">Horas sugeridas (8h por pessoa)</p>
            <div className="space-y-1.5 text-sm">
              {com.map((o) => (
                <div key={o.id} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate">{o.numero ?? "OS"} · {naOS(o.id).map((l) => primeiro(l.nome)).join(", ")}</span>
                  <b>{naOS(o.id).length * 8}h</b>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-gray-500">São só sugestão: o lançamento continua em Apontar horas, onde o encarregado ajusta.</p>
          </div>
          {faltas.length > 0 && <p className="text-sm"><b>Faltas:</b> {faltas.map((l) => `${l.nome}${l.presenca === "atestado" ? " (atestado)" : ""}`).join(", ")}</p>}
          <div className="flex justify-end gap-2">
            <button className="btn-ghost" onClick={onFechar}>Voltar</button>
            <button className="btn-primary" disabled={ocupado} onClick={onConfirmar}>Fechar o dia</button>
          </div>
        </div>
      </div>
    </div>
  );
}

type AusenciaNova = { colaborador_id: string; tipo: TipoAusencia; inicio: string; fim: string; obs: string | null };
function NovaAusencia({ linhas, hoje, onFechar, onSalvar }: { linhas: LinhaMapa[]; hoje: string; onFechar: () => void; onSalvar: (a: AusenciaNova) => void }) {
  const [colab, setColab] = useState("");
  const [tipo, setTipo] = useState<TipoAusencia>("folga");
  const [inicio, setInicio] = useState(hoje);
  const [fim, setFim] = useState(hoje);
  const [obs, setObs] = useState("");
  const ok = colab && inicio && fim && fim >= inicio;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 sm:items-center" onClick={onFechar}>
      <div className="w-full max-w-md rounded-t-2xl bg-white p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}
        style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }}>
        <p className="mb-3 font-semibold text-gray-900">Lançar ausência</p>
        <div className="space-y-3">
          <label className="block"><span className="lbl">Colaborador</span>
            <select id="aus-colab" className="inp" value={colab} onChange={(e) => setColab(e.target.value)}>
              <option value="">Escolha…</option>
              {linhas.map((l) => <option key={l.colaborador_id} value={l.colaborador_id}>{l.nome}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-4 gap-1.5">
            {(Object.keys(AUSENCIA) as TipoAusencia[]).map((t) => (
              <button key={t} type="button" onClick={() => setTipo(t)}
                className={`min-h-[44px] rounded-lg border text-sm ${tipo === t ? "border-brand-600 bg-brand-50 font-semibold text-brand-700" : "border-gray-200 text-gray-600"}`}>{AUSENCIA[t]}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label><span className="lbl">De</span><input id="aus-ini" type="date" className="inp" value={inicio} onChange={(e) => { setInicio(e.target.value); if (fim < e.target.value) setFim(e.target.value); }} /></label>
            <label><span className="lbl">Até (volta no dia seguinte)</span><input id="aus-fim" type="date" className="inp" value={fim} min={inicio} onChange={(e) => setFim(e.target.value)} /></label>
          </div>
          <textarea id="aus-obs" className="inp" rows={2} placeholder="Observação (opcional)" value={obs} onChange={(e) => setObs(e.target.value)} />
          {tipo === "afastado" && <p className="text-xs text-gray-500">Afastado não vai para a sugestão de ponto da folha (regras de INSS): lance na folha à mão.</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost" onClick={onFechar}>Cancelar</button>
          <button className="btn-primary" disabled={!ok} onClick={() => onSalvar({ colaborador_id: colab, tipo, inicio, fim, obs: obs.trim() || null })}>Salvar</button>
        </div>
      </div>
    </div>
  );
}

// ---- confete ------------------------------------------------------------------------------
function festa() {
  if (typeof window === "undefined" || semMovimento()) return;
  const c = document.createElement("canvas");
  Object.assign(c.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: "80" });
  c.width = innerWidth; c.height = innerHeight; document.body.appendChild(c);
  const x = c.getContext("2d"); if (!x) { c.remove(); return; }
  const cores = ["#2563eb", "#059669", "#f59e0b", "#ec4899", "#ffffff"];
  const ps = Array.from({ length: 120 }, () => ({ x: innerWidth / 2, y: innerHeight * 0.35, vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 12 - 4, r: Math.random() * 6 + 3, c: cores[Math.floor(Math.random() * cores.length)], a: Math.random() * 6 }));
  let f = 0;
  const passo = () => {
    x.clearRect(0, 0, c.width, c.height);
    for (const p of ps) { p.vy += 0.35; p.x += p.vx; p.y += p.vy; p.a += 0.2; x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.fillStyle = p.c; x.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); x.restore(); }
    if (++f < 110) requestAnimationFrame(passo); else c.remove();
  };
  requestAnimationFrame(passo);
}
