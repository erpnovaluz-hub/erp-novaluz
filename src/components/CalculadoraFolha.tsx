"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency } from "@/lib/format";
import { adicionalVale, corAdicional, siglaAdicional, totalAdicionaisDia, resumoAdicionaisDia, type AdicionalFixo, type AdicionaisDia } from "@/lib/adicionaisDia";
import { calcularFolha, ultimoDiaMes, pontoPadrao, contarPonto, contarDsrPerdidos, aplicarSugestaoPonto, diferencasPonto, type Ponto, type PontoStatus } from "@/lib/folha";

type Colab = { id: string; nome: string; cargo: string | null; salario_base: number | null; tipo_contrato: string | null; valor_diaria: number | null };
type Tipo = { id: string; nome: string; modo: "diario" | "fixo" };

const MESES = ["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
const MESES_LONGO = ["JAN","FEV","MAR","ABR","MAI","JUN","JUL","AGO","SET","OUT","NOV","DEZ"];
const CATEGORIA_FOLHA = "Despesas com pessoal (folha/encargos)";
const num = (v: string | number | null | undefined) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(",", "."));
  return isNaN(n) ? 0 : n;
};

export default function CalculadoraFolha() {
  const supabase = useMemo(() => createClient(), []);
  const hoje = new Date();

  const [ano, setAno] = useState(String(hoje.getFullYear()));
  const [mes, setMes] = useState(String(hoje.getMonth() + 1).padStart(2, "0"));
  const [colaboradorId, setColaboradorId] = useState("");

  // pré-seleção via query (?colab=&mes=&ano=) — lida só no cliente
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("ano")) setAno(p.get("ano")!);
    if (p.get("mes")) setMes(p.get("mes")!);
    if (p.get("colab")) setColaboradorId(p.get("colab")!);
  }, []);

  const [colabs, setColabs] = useState<Colab[]>([]);
  const [tipos, setTipos] = useState<Tipo[]>([]);

  // campos editáveis
  const [salario, setSalario] = useState("");
  const [pct, setPct] = useState("40");
  const [beneficios, setBeneficios] = useState<Record<string, string>>({});
  const [heUtil, setHeUtil] = useState("");
  const [heUtilPct, setHeUtilPct] = useState("63");
  const [heDomingo, setHeDomingo] = useState("");
  const [ponto, setPonto] = useState<Ponto>({});
  // ponto sugerido pelo Mapa da equipe; doMapa = nº de dias que vieram dele no preenchimento automático
  const [pontoMapa, setPontoMapa] = useState<Ponto>({});
  const [doMapa, setDoMapa] = useState(0);
  const [ignorarMapa, setIgnorarMapa] = useState(false);
  const [descHoras, setDescHoras] = useState("");
  const [descValor, setDescValor] = useState("");
  const [bonificacao, setBonificacao] = useState("");
  const [adicional, setAdicional] = useState("");
  const [adicionalDia15, setAdicionalDia15] = useState("");
  const [abono, setAbono] = useState("");
  const [observacao, setObservacao] = useState("");
  // diarista: calendário marca os dias de diária; total = dias × (diária + almoço + passagem) + adicional − desconto
  const [diarista, setDiarista] = useState(false);
  const [valorDiaria, setValorDiaria] = useState("");
  const [almocoDia, setAlmocoDia] = useState("");
  const [passagemDia, setPassagemDia] = useState("");
  const [dividir, setDividir] = useState(false);        // diarista: paga diárias até o corte no dia 15
  const [diaCorte, setDiaCorte] = useState("15");
  const [valorHoraDia, setValorHoraDia] = useState(""); // diarista: valor da hora (vazio = diária ÷ 8)
  // adicionais pré-fixados marcados por dia (ex.: noite no shopping)
  const [adicionaisFixos, setAdicionaisFixos] = useState<AdicionalFixo[]>([]);
  const [adicDia, setAdicDia] = useState<AdicionaisDia>({});
  // horas extras aprovadas no lançador (mês)
  const [heAprov, setHeAprov] = useState({ util: 0, domingo: 0, pend: 0 });

  // ids do lançamento carregado
  const [lancId, setLancId] = useState<string | null>(null);
  const [tituloAdiantId, setTituloAdiantId] = useState<string | null>(null);
  const [tituloFechId, setTituloFechId] = useState<string | null>(null);

  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const competencia = `${ano}-${mes}-01`;
  const anos = useMemo(() => Array.from({ length: 6 }, (_, i) => String(hoje.getFullYear() - 3 + i)), [hoje]);

  // refs (colaboradores + tipos de benefício)
  useEffect(() => {
    (async () => {
      const [c, t] = await Promise.all([
        supabase.from("colaboradores").select("id, nome, cargo, salario_base, tipo_contrato, valor_diaria, ativo").order("nome").range(0, 4999),
        supabase.from("folha_tipos_beneficio").select("id, nome, modo").eq("ativo", true).order("ordem").range(0, 999),
      ]);
      // ativos + o desligado aberto pelo 🧮 da Folha do mês (para corrigir o lançamento dele)
      setColabs(((c.data ?? []) as any[])
        .filter((x) => x.ativo !== false || x.id === colaboradorId)
        .map((x) => (x.ativo === false ? { ...x, nome: `${x.nome} (desligado)` } : x)));
      setTipos(t.data ?? []);
      const { data: af } = await supabase.from("folha_adicionais_fixos").select("*").order("ordem").order("nome").range(0, 999);
      setAdicionaisFixos((af ?? []) as AdicionalFixo[]);
      if (!colaboradorId && c.data && c.data.length) setColaboradorId(c.data[0].id);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  const colab = useMemo(() => colabs.find((c) => c.id === colaboradorId), [colabs, colaboradorId]);

  // carrega lançamento existente ou zera
  const carregar = useCallback(async () => {
    if (!colaboradorId) return;
    setCarregando(true); setErro(null); setMsg(null);
    const { data: lancs } = await supabase
      .from("folha_lancamentos").select("*").eq("colaborador_id", colaboradorId).eq("competencia", competencia).limit(1);
    const l = lancs && lancs[0];

    let bens: Record<string, string> = Object.fromEntries(tipos.map((t) => [t.id, ""]));
    if (l) {
      const { data: bs } = await supabase
        .from("folha_lancamento_beneficios").select("tipo_beneficio_id, valor_base, valor").eq("lancamento_id", l.id);
      // valor_base = o que o usuário digita (por dia ou mensal); cai para valor no histórico antigo
      for (const b of bs ?? []) bens[b.tipo_beneficio_id] = String(b.valor_base ?? b.valor ?? "");
    }

    const c = colabs.find((x) => x.id === colaboradorId);
    const ehDiarista = l ? !!l.diarista : c?.tipo_contrato === "diarista";
    // diarista sem lançamento no mês: repete almoço/passagem do último mês lançado
    let anterior: any = null;
    if (ehDiarista && !l) {
      const { data: ant } = await supabase.from("folha_lancamentos").select("almoco_dia, passagem_dia, valor_diaria, dividir_quinzena, dia_corte, valor_hora_diarista")
        .eq("colaborador_id", colaboradorId).eq("diarista", true).lt("competencia", competencia)
        .order("competencia", { ascending: false }).limit(1);
      anterior = ant && ant[0];
    }
    // horas extras do lançador (aprovadas e pendentes) no mês
    const fimMes = ultimoDiaMes(competencia);
    const { data: hes } = await supabase.from("horas_extras").select("horas, tipo, status")
      .eq("colaborador_id", colaboradorId).gte("data", competencia).lte("data", fimMes).neq("status", "reprovado").range(0, 999);
    const aprov = { util: 0, domingo: 0, pend: 0 };
    for (const h of (hes ?? []) as any[]) {
      if (h.status === "aprovado") aprov[h.tipo as "util" | "domingo"] += Number(h.horas);
      else aprov.pend += Number(h.horas);
    }
    setHeAprov(aprov);
    setDiarista(ehDiarista);
    setDividir(l?.diarista ? !!l.dividir_quinzena : !!anterior?.dividir_quinzena);
    setDiaCorte(String(l?.diarista ? l.dia_corte ?? 15 : anterior?.dia_corte ?? 15));
    setValorHoraDia(l?.diarista && Number(l.valor_hora_diarista) > 0 ? String(l.valor_hora_diarista) : anterior && Number(anterior.valor_hora_diarista) > 0 ? String(anterior.valor_hora_diarista) : "");
    setValorDiaria(l?.diarista ? String(l.valor_diaria ?? "") : String(c?.valor_diaria ?? anterior?.valor_diaria ?? ""));
    setAlmocoDia(l?.diarista ? String(l.almoco_dia ?? "") : anterior ? String(anterior.almoco_dia ?? "") : "");
    setPassagemDia(l?.diarista ? String(l.passagem_dia ?? "") : anterior ? String(anterior.passagem_dia ?? "") : "");
    setLancId(l?.id ?? null);
    setTituloAdiantId(l?.titulo_adiantamento_id ?? null);
    setTituloFechId(l?.titulo_fechamento_id ?? null);
    setSalario(l ? String(l.salario_liquido ?? "") : (c?.salario_base != null ? String(c.salario_base) : ""));
    setPct(l ? String(l.pct_adiantamento ?? "40") : "40");
    // sem lançamento no mês: já vem com as horas extras aprovadas no lançador
    setHeUtil(l ? String(l.he_util_horas ?? "") : aprov.util ? String(aprov.util) : "");
    setHeUtilPct(l ? String(l.he_util_pct ?? "63") : "63");
    setHeDomingo(l ? String(l.he_domingo_horas ?? "") : aprov.domingo ? String(aprov.domingo) : "");
    // Mapa da equipe: sem a 0086 (ou sem permissão) volta vazio e nada muda
    const { data: sugRaw } = await supabase.rpc("equipe_ponto_sugerido", { p_colaborador: colaboradorId, p_competencia: competencia });
    const sug = (sugRaw && typeof sugRaw === "object" ? sugRaw : {}) as Ponto;
    // diarista salvo com 0 dias (desmarcou tudo e salvou) é ponto salvo, não "sem ponto":
    // senão a chamada do Mapa volta a preencher o calendário e diverge do que está na folha
    const salvoVazio = !!l && ehDiarista && l.ponto != null && Number(l.dias_trabalhados ?? 0) === 0;
    const salvo = l && l.ponto && (Object.keys(l.ponto).length || salvoVazio) ? (l.ponto as Ponto) : null;
    setPontoMapa(sug); setIgnorarMapa(false);
    if (salvo) { setPonto(salvo); setDoMapa(0); }
    else {
      const base = ehDiarista ? {} : pontoPadrao(competencia);
      setPonto(aplicarSugestaoPonto(base, sug, ehDiarista));
      setDoMapa(diferencasPonto(base, sug, ehDiarista).length);
    }
    setDescHoras(l ? String(l.desc_horas ?? "") : "");
    setDescValor(l ? String(l.desc_valor ?? "") : "");
    setBonificacao(l ? String(l.bonificacao ?? "") : "");
    setAdicional(l ? String(l.adicional ?? "") : "");
    setAdicionalDia15(l ? String(l.adicional_dia15 ?? "") : "");
    setAbono(l ? String(l.abono_familia ?? "") : "");
    setObservacao(l?.observacao ?? "");
    setAdicDia((l?.adicionais_dia ?? {}) as AdicionaisDia);
    setBeneficios(bens);
    setCarregando(false);
  }, [supabase, colaboradorId, competencia, tipos, colabs]);

  useEffect(() => { carregar(); }, [carregar]);

  const cnt = contarPonto(ponto);
  const difMapa = ignorarMapa ? [] : diferencasPonto(ponto, pontoMapa, diarista);
  const dsrDias = contarDsrPerdidos(ponto);
  // benefício por dia = valor/dia × dias presentes; fixo = valor mensal
  const beneficioTotal = (t: Tipo) => t.modo === "diario" ? num(beneficios[t.id]) * cnt.presentes : num(beneficios[t.id]);
  const totalBeneficios = tipos.reduce((s, t) => s + beneficioTotal(t), 0);
  const calc = calcularFolha({
    salario: num(salario), pctAdiantamento: num(pct),
    heUtilHoras: num(heUtil), heUtilPct: num(heUtilPct), heDomingoHoras: num(heDomingo),
    faltas: cnt.faltas, descHoras: num(descHoras), descValor: num(descValor),
    bonificacao: num(bonificacao), adicional: num(adicional) + totalAdicionaisDia(adicDia), adicionalDia15: num(adicionalDia15), abonoFamilia: num(abono),
    beneficios: totalBeneficios,
    dsrDias,
  });
  // diarista
  const dias = cnt.presentes;
  const dia = {
    diarias: Math.round(dias * num(valorDiaria) * 100) / 100,
    almoco: Math.round(dias * num(almocoDia) * 100) / 100,
    passagem: Math.round(dias * num(passagemDia) * 100) / 100,
  };
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const adicDiaTotal = totalAdicionaisDia(adicDia);
  const adicDiaResumo = resumoAdicionaisDia(adicDia);
  const nomeAdic = (id: string) => adicionaisFixos.find((a) => a.id === id)?.nome ?? "Adicional";
  const valorHoraDiarista = num(valorHoraDia) || r2(num(valorDiaria) / 8);
  const heDia = {
    util: r2(num(heUtil) * valorHoraDiarista * (1 + num(heUtilPct) / 100)),
    domingo: r2(num(heDomingo) * valorHoraDiarista * 2),
  };
  const heDiaTotal = r2(heDia.util + heDia.domingo);
  const totalDiarista = r2(dia.diarias + dia.almoco + dia.passagem + heDiaTotal + adicDiaTotal + num(adicional) - num(descValor));
  // 2 pagamentos: diárias até o dia de corte saem no dia 15; o resto (diárias seguintes, HE, adicional, desconto) no fim do mês
  const corte = Math.min(31, Math.max(1, Math.round(num(diaCorte)) || 15));
  const dias1 = Object.entries(ponto).filter(([k, v]) => v === "presente" && Number(k.slice(8)) <= corte).length;
  const adicDia1 = totalAdicionaisDia(adicDia, corte); // adicionais de dias até o corte saem no dia 15
  const adiantDiarista = dividir ? r2(dias1 * (num(valorDiaria) + num(almocoDia) + num(passagemDia)) + adicDia1) : 0;
  const fechDiarista = r2(totalDiarista - adiantDiarista);
  const valAdiant = diarista ? adiantDiarista : calc.adiantamentoTotal;
  const valFech = diarista ? fechDiarista : calc.fechamento;
  const usarHeAprovadas = () => { setHeUtil(heAprov.util ? String(heAprov.util) : ""); setHeDomingo(heAprov.domingo ? String(heAprov.domingo) : ""); };

  async function salvar(): Promise<boolean> {
    if (!colaboradorId) { setErro("Escolha um colaborador."); return false; }
    setSalvando(true); setErro(null); setMsg(null);
    try {
      const dados: Record<string, unknown> = diarista ? {
        colaborador_id: colaboradorId,
        competencia,
        diarista: true,
        valor_diaria: num(valorDiaria),
        almoco_dia: num(almocoDia),
        passagem_dia: num(passagemDia),
        dias_trabalhados: dias,
        ponto,
        salario_liquido: dia.diarias,     // dias × diária (entra como "salário" nos relatórios)
        pct_adiantamento: 0,
        dividir_quinzena: dividir,
        dia_corte: corte,
        adiantamento_valor: adiantDiarista, // o que sai no dia 15 (0 = tudo no fim do mês)
        valor_hora_diarista: num(valorHoraDia),
        adicionais_dia: adicDia,
        adicionais_dia_total: adicDiaTotal,
        he_util_horas: num(heUtil), he_util_pct: num(heUtilPct), he_domingo_horas: num(heDomingo),
        faltas: 0, feriados: 0, desc_horas: 0,
        desc_valor: num(descValor),
        bonificacao: 0, adicional: num(adicional), adicional_dia15: 0, abono_familia: 0,
        horas_extras: heDiaTotal,         // R$ (para as views)
        descontos: num(descValor),
        observacao: observacao || null,
      } : {
        colaborador_id: colaboradorId,
        diarista: false,
        adiantamento_valor: null,
        adicionais_dia: adicDia,
        adicionais_dia_total: adicDiaTotal,
        competencia,
        salario_liquido: num(salario),
        pct_adiantamento: num(pct),
        he_util_horas: num(heUtil),
        he_util_pct: num(heUtilPct),
        he_domingo_horas: num(heDomingo),
        ponto,
        faltas: cnt.faltas,
        feriados: cnt.feriados,
        desc_horas: num(descHoras),
        desc_valor: num(descValor),
        bonificacao: num(bonificacao),
        adicional: num(adicional),
        adicional_dia15: num(adicionalDia15),
        abono_familia: num(abono),
        horas_extras: calc.totalExtras,   // R$ (para as views)
        descontos: calc.totalDescontos,   // R$ (para as views)
        observacao: observacao || null,
      };
      let id = lancId;
      if (id) {
        const { error } = await supabase.from("folha_lancamentos").update(dados).eq("id", id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("folha_lancamentos").insert(dados).select("id").single();
        if (error) throw error;
        id = data.id; setLancId(id);
      }
      await supabase.from("folha_lancamento_beneficios").delete().eq("lancamento_id", id);
      const bens = diarista ? [] : tipos.filter((t) => num(beneficios[t.id]) !== 0)
        .map((t) => ({ lancamento_id: id, tipo_beneficio_id: t.id, valor_base: num(beneficios[t.id]), valor: beneficioTotal(t) }));
      if (bens.length) {
        const { error } = await supabase.from("folha_lancamento_beneficios").insert(bens);
        if (error) throw error;
      }
      setMsg("Lançamento salvo na folha.");
      return true;
    } catch (e: any) {
      setErro(e.message ?? "Erro ao salvar."); return false;
    } finally { setSalvando(false); }
  }

  async function categoriaFolhaId(): Promise<string | null> {
    const { data } = await supabase.from("categorias_financeiras").select("id").eq("nome", CATEGORIA_FOLHA).limit(1);
    if (data && data.length) return data[0].id;
    const { data: novo } = await supabase.from("categorias_financeiras")
      .insert({ nome: CATEGORIA_FOLHA, natureza: "despesa", grupo_dre: "despesa_operacional", ordem: 40 }).select("id").single();
    return novo?.id ?? null;
  }

  async function gerarTitulos(quais: "ambos" | "adiantamento" | "fechamento" = "ambos") {
    if (diarista && !dividir) quais = "fechamento";
    const descConfirma =
      diarista && !dividir ? `a conta das diárias (${dias} dia(s) · ${formatCurrency(totalDiarista)}, vence no último dia do mês)`
      : diarista && quais === "ambos" ? `as 2 contas das diárias:
• Dia 15: ${formatCurrency(valAdiant)} (diárias até dia ${corte})
• Fim do mês: ${formatCurrency(valFech)}`
      : quais === "adiantamento" ? "a conta do Adiantamento (vence dia 15)"
      : quais === "fechamento" ? "a conta do Fechamento (vence no último dia do mês)"
      : "as 2 contas a pagar:\n• Adiantamento (vence dia 15)\n• Fechamento (vence no último dia do mês)";
    const aviso = diarista && !dividir && tituloAdiantId
      ? "\n\n⚠️ Já existe uma conta do dia 15 neste mês. Com o pagamento único ela continua lá — exclua em Contas a Pagar se não for usar."
      : "";
    if (!confirm(`Gerar/atualizar ${descConfirma}\nColaborador: ${colab?.nome} — ${MESES[+mes - 1]}/${ano}?${aviso}`)) return;
    setGerando(true); setErro(null); setMsg(null);
    const ok = await salvar();
    if (!ok) { setGerando(false); return; }
    try {
      const catId = await categoriaFolhaId();
      const rotulo = `${MESES_LONGO[+mes - 1]}/${ano}`;
      const vencAdiant = `${ano}-${mes}-15`;
      const vencFech = ultimoDiaMes(competencia);

      if (quais === "ambos" || quais === "adiantamento") {
        await upsertTitulo({
          atualId: tituloAdiantId,
          setId: setTituloAdiantId,
          campoLanc: "titulo_adiantamento_id",
          descricao: diarista ? `Diárias 1ª parte (até dia ${corte}) ${rotulo} — ${colab?.nome}` : `Adiantamento ${rotulo} — ${colab?.nome}`,
          valor: valAdiant,
          vencimento: vencAdiant,
          catId,
        });
      }
      if (quais === "ambos" || quais === "fechamento") {
        await upsertTitulo({
          atualId: tituloFechId,
          setId: setTituloFechId,
          campoLanc: "titulo_fechamento_id",
          descricao: diarista ? `Diárias${dividir ? " (fechamento)" : ""} ${rotulo} — ${colab?.nome}` : `Folha (fechamento) ${rotulo} — ${colab?.nome}`,
          valor: valFech,
          vencimento: vencFech,
          catId,
        });
      }
      const oquefoi =
        diarista && !dividir ? "Conta das diárias gerada (último dia do mês)."
        : quais === "adiantamento" ? "Conta gerada: adiantamento (dia 15)."
        : quais === "fechamento" ? "Conta gerada: fechamento (último dia)."
        : "Contas a pagar geradas: adiantamento (dia 15) e fechamento (último dia).";
      setMsg(`${oquefoi} Veja em Financeiro › Contas a Pagar.`);
    } catch (e: any) {
      setErro(e.message ?? "Erro ao gerar contas a pagar.");
    } finally { setGerando(false); }
  }

  async function upsertTitulo(o: {
    atualId: string | null; setId: (v: string) => void; campoLanc: string;
    descricao: string; valor: number; vencimento: string; catId: string | null;
  }) {
    if (!o.atualId && o.valor <= 0) return; // nada a pagar nessa parcela
    const base = {
      tipo: "pagar", descricao: o.descricao, valor: o.valor, categoria_id: o.catId,
      competencia, vencimento: o.vencimento, origem: "folha", referencia_id: colaboradorId,
    };
    if (o.atualId) {
      const { error } = await supabase.from("titulos_financeiros")
        .update({ descricao: o.descricao, valor: o.valor, categoria_id: o.catId, competencia, vencimento: o.vencimento })
        .eq("id", o.atualId).eq("status", "aberto");
      if (error) throw error;
    } else {
      const { data, error } = await supabase.from("titulos_financeiros")
        .insert({ ...base, status: "aberto" }).select("id").single();
      if (error) throw error;
      await supabase.from("folha_lancamentos").update({ [o.campoLanc]: data.id }).eq("id", lancId);
      o.setId(data.id);
    }
  }

  const fmtH = (h: number) => `${h.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}h`;
  const temHeLancador = heAprov.util + heAprov.domingo + heAprov.pend > 0;
  const heIgualLancador = num(heUtil) === heAprov.util && num(heDomingo) === heAprov.domingo;
  const blocoHE = (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Horas extras</h3>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-600">
        {temHeLancador ? (
          <span>
            ⏰ Lançador: <b>{fmtH(heAprov.util)}</b> útil · <b>{fmtH(heAprov.domingo)}</b> dom/fer aprovadas
            {heAprov.pend > 0 && <span className="text-amber-700"> · {fmtH(heAprov.pend)} pendente de aprovação</span>}
          </span>
        ) : <span>⏰ Nenhuma hora extra lançada no mês.</span>}
        <span className="flex gap-3">
          {temHeLancador && !heIgualLancador && (
            <button type="button" className="font-medium text-brand-600 hover:underline" onClick={usarHeAprovadas}>Usar as aprovadas</button>
          )}
          {temHeLancador && heIgualLancador && <span className="text-green-600">✓ em uso</span>}
          <a className="text-brand-600 hover:underline" href="/rh/horas-extras">abrir lançador</a>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {diarista && (
          <Campo label="Valor da hora (R$)" dica="vazio = diária ÷ 8">
            <input type="number" step="0.01" inputMode="decimal"
              className="w-full rounded-md border border-gray-200 px-2 py-1.5 text-right tabular-nums focus:border-brand-400 focus:outline-none"
              value={valorHoraDia} onChange={(e) => setValorHoraDia(e.target.value)} placeholder={valorHoraDiarista ? valorHoraDiarista.toFixed(2) : "0,00"} />
          </Campo>
        )}
        <Campo label="Horas dia útil" dica={`${heUtilPct}%`}><Inp valor={heUtil} onChange={setHeUtil} /></Campo>
        <Campo label="Adicional dia útil">
          <select className="w-full rounded-md border border-gray-200 px-2 py-1.5 text-right tabular-nums focus:border-brand-400 focus:outline-none"
            value={heUtilPct} onChange={(e) => setHeUtilPct(e.target.value)}>
            <option value="50">50%</option>
            <option value="63">63%</option>
          </select>
        </Campo>
        <Campo label="Horas domingo/feriado" dica="100%"><Inp valor={heDomingo} onChange={setHeDomingo} /></Campo>
      </div>
    </div>
  );

  return (
    <div className="max-w-5xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-gray-900">🧮 Calculadora da folha</h1>
        <div className="flex items-center gap-2">
          <select className="inp !w-auto py-1.5" value={colaboradorId} onChange={(e) => setColaboradorId(e.target.value)}>
            {colabs.length === 0 && <option value="">Nenhum colaborador ativo</option>}
            {colabs.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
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

      <div className="grid gap-4 lg:grid-cols-5">
        {/* ENTRADAS */}
        <div className="card space-y-4 p-4 lg:col-span-3">
          {diarista ? (<>
          <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
            👷 <b>Diarista</b> — marque no calendário os dias em que ele fez diária.
          </p>
          <Secao titulo="Diária">
            <Campo label="Valor da diária (R$)"><Inp valor={valorDiaria} onChange={setValorDiaria} /></Campo>
            <Campo label="Almoço" dica="R$/dia"><Inp valor={almocoDia} onChange={setAlmocoDia} /></Campo>
            <Campo label="Passagem" dica="R$/dia"><Inp valor={passagemDia} onChange={setPassagemDia} /></Campo>
          </Secao>

          <AvisoMapa dif={difMapa} doMapa={doMapa} diarista onAplicar={() => { setPonto(aplicarSugestaoPonto(ponto, pontoMapa, true)); setDoMapa(0); }} onIgnorar={() => setIgnorarMapa(true)} />
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Diárias do mês</h3>
            <CalendarioPonto competencia={competencia} ponto={ponto} setPonto={setPonto} contagem={cnt} diarista
              adicionais={adicionaisFixos} adicDia={adicDia} setAdicDia={setAdicDia} colaboradorId={colaboradorId} />
          </div>

          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Pagamento</h3>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={dividir} onChange={(e) => setDividir(e.target.checked)} />
              Dividir em 2 pagamentos (dia 15 e fim do mês)
            </label>
            {dividir ? (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-gray-600">
                Diárias até o dia
                <input type="number" min={1} max={31} className="w-16 rounded-md border border-gray-200 px-2 py-1 text-right tabular-nums focus:border-brand-400 focus:outline-none"
                  value={diaCorte} onChange={(e) => setDiaCorte(e.target.value)} />
                saem no dia 15 <span className="text-gray-400">({dias1} diária(s))</span>; o resto, as horas extras, adicional e desconto ficam para o fim do mês.
              </div>
            ) : <p className="mt-1 text-[11px] text-gray-400">Desmarcado: uma conta só, no fim do mês.</p>}
          </div>

          {blocoHE}

          <Secao titulo="Adicional / desconto">
            <Campo label="Adicional (R$)"><Inp valor={adicional} onChange={setAdicional} /></Campo>
            <Campo label="Desconto (R$)"><Inp valor={descValor} onChange={setDescValor} /></Campo>
          </Secao>
          </>) : (<>
          <Secao titulo="Salário e adiantamento">
            <Campo label="Salário base (R$)"><Inp valor={salario} onChange={setSalario} /></Campo>
            <Campo label="Adiantamento (%)" dica="dia 15"><Inp valor={pct} onChange={setPct} /></Campo>
            <Campo label="Adicional dia 15 (R$)" dica="pago junto da quinzena"><Inp valor={adicionalDia15} onChange={setAdicionalDia15} /></Campo>
          </Secao>

          {tipos.length > 0 && (
            <Secao titulo="Benefícios (fechamento)">
              {tipos.map((t) => (
                <Campo key={t.id} label={t.nome} dica={t.modo === "diario" ? "R$/dia" : "R$/mês"}>
                  <Inp valor={beneficios[t.id] ?? ""} onChange={(v) => setBeneficios((o) => ({ ...o, [t.id]: v }))} />
                  {t.modo === "diario" && num(beneficios[t.id]) > 0 && (
                    <span className="mt-0.5 block text-right text-[11px] text-gray-400">× {cnt.presentes}d = {formatCurrency(beneficioTotal(t))}</span>
                  )}
                </Campo>
              ))}
            </Secao>
          )}

          {blocoHE}

          <Secao titulo="Bonificação / adicionais">
            <Campo label="Bonificação/produção (R$)"><Inp valor={bonificacao} onChange={setBonificacao} /></Campo>
            <Campo label="Adicional (R$)"><Inp valor={adicional} onChange={setAdicional} /></Campo>
            <Campo label="Abono família (R$)"><Inp valor={abono} onChange={setAbono} /></Campo>
          </Secao>

          <AvisoMapa dif={difMapa} doMapa={doMapa} onAplicar={() => { setPonto(aplicarSugestaoPonto(ponto, pontoMapa, false)); setDoMapa(0); }} onIgnorar={() => setIgnorarMapa(true)} />
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">Apontamento do mês</h3>
            <CalendarioPonto competencia={competencia} ponto={ponto} setPonto={setPonto} contagem={cnt}
              adicionais={adicionaisFixos} adicDia={adicDia} setAdicDia={setAdicDia} colaboradorId={colaboradorId} />
          </div>

          <Secao titulo="Outros descontos">
            <Campo label="Horas descontadas"><Inp valor={descHoras} onChange={setDescHoras} /></Campo>
            <Campo label="Outros descontos (R$)"><Inp valor={descValor} onChange={setDescValor} /></Campo>
          </Secao>
          </>)}

          <div>
            <label className="mb-1 block text-xs text-gray-500">Observação</label>
            <input className="inp" value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="opcional" />
          </div>
        </div>

        {/* RESULTADO */}
        <div className="lg:col-span-2">
          <div className="card sticky top-4 p-4">
            <p className="text-xs uppercase tracking-wide text-gray-400">{colab?.nome ?? "—"}{colab?.cargo ? ` · ${colab.cargo}` : ""}</p>
            <p className="mb-3 text-sm text-gray-500">Competência {MESES[+mes - 1]}/{ano}{diarista ? " · diarista" : ""}</p>

            {diarista ? (<>
            <Linha label={`Diárias (${dias} × ${formatCurrency(num(valorDiaria))})`} valor={dia.diarias} />
            <Linha label={`Almoço (${dias} × ${formatCurrency(num(almocoDia))})`} valor={dia.almoco} />
            <Linha label={`Passagem (${dias} × ${formatCurrency(num(passagemDia))})`} valor={dia.passagem} />
            {heDia.util > 0 && <Linha label={`Extra dia útil (${fmtH(num(heUtil))} × ${heUtilPct}%)`} valor={heDia.util} sub={`hora ${formatCurrency(valorHoraDiarista)}`} />}
            {heDia.domingo > 0 && <Linha label={`Extra dom/fer (${fmtH(num(heDomingo))} × 100%)`} valor={heDia.domingo} />}
            {Object.entries(adicDiaResumo).map(([id, r]) => (
              <Linha key={id} label={`${nomeAdic(id)} (${r.qtd}×)`} valor={r.total} />
            ))}
            <Linha label="Adicional" valor={num(adicional)} />
            <Linha label="Desconto" valor={-num(descValor)} negativo />
            <div className="my-2 border-t border-gray-100" />
            {dividir && (<>
              <div className="mb-2 rounded-lg bg-amber-50 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-amber-800">Dia 15</span>
                  <span className="text-lg font-bold tabular-nums text-amber-900">{formatCurrency(adiantDiarista)}</span>
                </div>
                <p className="text-xs text-amber-700/80">{dias1} diária(s) até o dia {corte} (diária + almoço + passagem){adicDia1 > 0 ? ` + ${formatCurrency(adicDia1)} de adicionais` : ""}</p>
              </div>
              <div className="mb-2 rounded-lg bg-blue-50 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-blue-800">Fim do mês</span>
                  <span className="text-lg font-bold tabular-nums text-blue-900">{formatCurrency(fechDiarista)}</span>
                </div>
                <p className="text-xs text-blue-700/80">{dias - dias1} diária(s) depois do dia {corte} + horas extras + adicional − desconto</p>
              </div>
            </>)}
            <div className="mb-4 flex items-center justify-between rounded-lg bg-brand-600 p-3 text-white">
              <span className="text-sm font-medium">Total do mês · {dias} diária(s)</span>
              <span className="text-xl font-bold tabular-nums">{formatCurrency(totalDiarista)}</span>
            </div>
            <div className="flex flex-col gap-2">
              <button className="btn-ghost" onClick={salvar} disabled={salvando || carregando || !colaboradorId}>
                {salvando ? "Salvando…" : "💾 Salvar na folha"}
              </button>
              {dividir ? (<>
                <button className="btn-primary" onClick={() => gerarTitulos("ambos")} disabled={gerando || carregando || !colaboradorId}>
                  {gerando ? "Gerando…" : "➡️ Gerar 2 contas a pagar"}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button className="btn-ghost text-sm" onClick={() => gerarTitulos("adiantamento")} disabled={gerando || carregando || !colaboradorId}>
                    📅 Só dia 15{tituloAdiantId ? " ✓" : ""}
                  </button>
                  <button className="btn-ghost text-sm" onClick={() => gerarTitulos("fechamento")} disabled={gerando || carregando || !colaboradorId}>
                    📅 Só fim do mês{tituloFechId ? " ✓" : ""}
                  </button>
                </div>
              </>) : (
                <button className="btn-primary" onClick={() => gerarTitulos("fechamento")} disabled={gerando || carregando || !colaboradorId}>
                  {gerando ? "Gerando…" : `➡️ Gerar conta a pagar${tituloFechId ? " ✓" : ""}`}
                </button>
              )}
              {(tituloAdiantId || tituloFechId) && <p className="text-center text-xs text-green-600">✓ {tituloAdiantId && tituloFechId ? "dia 15 e fim do mês já gerados" : tituloAdiantId ? "dia 15 já gerado" : "conta do fim do mês já gerada"}</p>}
              {colaboradorId && (
                <a href={`/rh/demonstrativo?colab=${colaboradorId}&mes=${mes}&ano=${ano}`}
                  className="text-center text-sm text-brand-600 hover:underline">📄 Ver demonstrativo</a>
              )}
            </div>
            </>) : (<>
            <Linha label="Valor da hora" valor={calc.valorHora} sub="salário ÷ 220" />
            <Linha label={`Extra dia útil (${heUtilPct}%)`} valor={calc.extraUtil} />
            <Linha label="Extra domingo (100%)" valor={calc.extraDomingo} />
            <Linha label="Total horas extras" valor={calc.totalExtras} forte />
            <div className="my-2 border-t border-gray-100" />
            <Linha label={`Benefícios (${cnt.presentes}d)`} valor={totalBeneficios} />
            <Linha label="Bonif./adicional/abono" valor={num(bonificacao) + num(adicional) + num(abono)} />
            {Object.entries(adicDiaResumo).map(([id, r]) => (
              <Linha key={id} label={`${nomeAdic(id)} (${r.qtd}×)`} valor={r.total} />
            ))}
            {cnt.faltas > 0 && <Linha label={`Faltas (${cnt.faltas}d)`} valor={-calc.descontoFaltas} negativo />}
            {calc.descontoDSR > 0 && <Linha label="DSR sobre faltas" valor={-calc.descontoDSR} negativo sub={`${calc.dsrDias} DSR × diária`} />}
            <Linha label="Total descontos" valor={-calc.totalDescontos} negativo />
            <div className="my-2 border-t border-gray-100" />
            <div className="mb-2 rounded-lg bg-amber-50 p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-amber-800">Adiantamento · dia 15</span>
                <span className="text-lg font-bold tabular-nums text-amber-900">{formatCurrency(calc.adiantamentoTotal)}</span>
              </div>
              {num(adicionalDia15) > 0 ? (
                <div className="mt-1 space-y-0.5 border-t border-amber-200/60 pt-1 text-xs text-amber-800/90">
                  <div className="flex justify-between"><span>{pct || 0}% do salário</span><span className="tabular-nums">{formatCurrency(calc.adiantamento)}</span></div>
                  <div className="flex justify-between"><span>+ adicional dia 15</span><span className="tabular-nums">{formatCurrency(num(adicionalDia15))}</span></div>
                </div>
              ) : (
                <p className="text-xs text-amber-700/80">{pct || 0}% do salário</p>
              )}
            </div>
            <div className="mb-3 rounded-lg bg-blue-50 p-3">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-sm font-medium text-blue-800">Fechamento · fim do mês</span>
                <span className="text-lg font-bold tabular-nums text-blue-900">{formatCurrency(calc.fechamento)}</span>
              </div>
              <div className="space-y-0.5 border-t border-blue-200/60 pt-1.5 text-xs text-blue-800/90">
                <div className="flex justify-between"><span>1) Só saldo de salário</span><span className="tabular-nums">{formatCurrency(calc.fechSoSalario)}</span></div>
                <div className="flex justify-between"><span>2) + horas extras / proventos</span><span className="tabular-nums">{formatCurrency(calc.fechSalarioExtras)}</span></div>
                <div className="flex justify-between font-semibold"><span>3) + benefícios (total)</span><span className="tabular-nums">{formatCurrency(calc.fechamento)}</span></div>
              </div>
              <p className="mt-1 text-[11px] text-blue-700/70">saldo salário = 60% − descontos · use as camadas p/ pagar em dias diferentes</p>
            </div>
            <div className="mb-4 flex items-center justify-between rounded-lg bg-brand-600 p-3 text-white">
              <span className="text-sm font-medium">Total do mês</span>
              <span className="text-xl font-bold tabular-nums">{formatCurrency(calc.totalMes)}</span>
            </div>

            <div className="flex flex-col gap-2">
              <button className="btn-ghost" onClick={salvar} disabled={salvando || carregando || !colaboradorId}>
                {salvando ? "Salvando…" : "💾 Salvar na folha"}
              </button>
              <button className="btn-primary" onClick={() => gerarTitulos("ambos")} disabled={gerando || carregando || !colaboradorId}>
                {gerando ? "Gerando…" : "➡️ Gerar 2 contas a pagar"}
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button className="btn-ghost text-sm" onClick={() => gerarTitulos("adiantamento")} disabled={gerando || carregando || !colaboradorId}
                  title={`Gera só o adiantamento (${formatCurrency(calc.adiantamentoTotal)}, vence dia 15)`}>
                  📅 Só dia 15{tituloAdiantId ? " ✓" : ""}
                </button>
                <button className="btn-ghost text-sm" onClick={() => gerarTitulos("fechamento")} disabled={gerando || carregando || !colaboradorId}
                  title={`Gera só o fechamento (${formatCurrency(calc.fechamento)}, vence no último dia)`}>
                  📅 Só dia 30{tituloFechId ? " ✓" : ""}
                </button>
              </div>
              {(tituloAdiantId || tituloFechId) && (
                <p className="text-center text-xs text-green-600">
                  ✓ {tituloAdiantId && tituloFechId ? "adiantamento e fechamento já gerados" : tituloAdiantId ? "adiantamento (dia 15) já gerado" : "fechamento (dia 30) já gerado"} neste mês
                </p>
              )}
              {colaboradorId && (
                <a href={`/rh/demonstrativo?colab=${colaboradorId}&mes=${mes}&ano=${ano}`}
                  className="text-center text-sm text-brand-600 hover:underline">📄 Ver demonstrativo (contracheque)</a>
              )}
            </div>
            </>)}
          </div>
        </div>
      </div>
    </div>
  );
}

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">{titulo}</h3>
      <div className="grid grid-cols-2 gap-3">{children}</div>
    </div>
  );
}
function Campo({ label, dica, children }: { label: string; dica?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-gray-600">{label}{dica && <span className="ml-1 text-gray-400">({dica})</span>}</span>
      {children}
    </label>
  );
}
function Inp({ valor, onChange }: { valor: string; onChange: (v: string) => void }) {
  return (
    <input type="number" step="0.01" inputMode="decimal"
      className="w-full rounded-md border border-gray-200 px-2 py-1.5 text-right tabular-nums focus:border-brand-400 focus:outline-none"
      value={valor} onChange={(e) => onChange(e.target.value)} placeholder="0,00" />
  );
}
function Linha({ label, valor, sub, forte, negativo }: { label: string; valor: number; sub?: string; forte?: boolean; negativo?: boolean }) {
  return (
    <div className="flex items-center justify-between py-0.5 text-sm">
      <span className={forte ? "font-medium text-gray-800" : "text-gray-500"}>{label}{sub && <span className="ml-1 text-xs text-gray-400">{sub}</span>}</span>
      <span className={`tabular-nums ${forte ? "font-semibold text-gray-900" : negativo ? "text-red-600" : "text-gray-700"}`}>{formatCurrency(valor)}</span>
    </div>
  );
}

const DOW = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const ORDEM_PONTO: PontoStatus[] = ["presente", "falta", "atestado", "feriado", "folga"];
const ESTILO_PONTO: Record<PontoStatus, string> = {
  presente: "bg-green-50 border-green-200 text-green-700",
  falta: "bg-red-100 border-red-300 text-red-700",
  atestado: "bg-amber-100 border-amber-300 text-amber-700",
  feriado: "bg-purple-100 border-purple-300 text-purple-700",
  folga: "bg-gray-100 border-gray-200 text-gray-400",
};
const ROTULO_PONTO: Record<PontoStatus, string> = { presente: "", falta: "Falta", atestado: "Atest.", feriado: "Fer.", folga: "Folga" };

function CalendarioPonto({
  competencia, ponto, setPonto, contagem, diarista = false, adicionais = [], adicDia = {}, setAdicDia, colaboradorId = "",
}: {
  competencia: string; ponto: Ponto; setPonto: (p: Ponto) => void; diarista?: boolean;
  adicionais?: AdicionalFixo[]; adicDia?: AdicionaisDia; setAdicDia?: (m: AdicionaisDia) => void; colaboradorId?: string;
  contagem: { presentes: number; faltas: number; atestados: number; feriados: number; folgas: number };
}) {
  const [y, m] = competencia.split("-").map(Number);
  const diasMes = new Date(y, m, 0).getDate();
  const offset = new Date(y, m - 1, 1).getDay();
  const chave = (d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const status = (d: number): PontoStatus => diarista
    ? (ponto[chave(d)] === "presente" ? "presente" : "folga")
    : ponto[chave(d)] ?? (new Date(y, m - 1, d).getDay() === 0 ? "folga" : "presente");

  // pincel: "" = marca presença/diária; id = marca/desmarca esse adicional no dia
  const [pincel, setPincel] = useState("");
  // só os adicionais deste colaborador (os já marcados no mês continuam aparecendo no dia, mesmo se ele saiu da lista)
  const adicAtivos = adicionais.filter((a) => a.ativo && adicionalVale(a, colaboradorId));
  const adicPorId = Object.fromEntries(adicionais.map((a) => [a.id, a]));

  const ciclar = (d: number) => {
    if (pincel && setAdicDia) {
      const a = adicPorId[pincel];
      if (!a) return;
      const k = chave(d);
      const doDia = { ...(adicDia[k] ?? {}) };
      if (pincel in doDia) delete doDia[pincel]; else doDia[pincel] = Number(a.valor);
      const novo = { ...adicDia };
      if (Object.keys(doDia).length) novo[k] = doDia; else delete novo[k];
      setAdicDia(novo);
      return;
    }
    if (diarista) { // diarista: só liga/desliga a diária (domingo também pode)
      const k = chave(d);
      const novo = { ...ponto };
      if (novo[k] === "presente") delete novo[k]; else novo[k] = "presente";
      setPonto(novo);
      return;
    }
    if (new Date(y, m - 1, d).getDay() === 0) return; // domingo é folga fixa
    const k = chave(d);
    const prox = ORDEM_PONTO[(ORDEM_PONTO.indexOf(status(d)) + 1) % ORDEM_PONTO.length];
    setPonto({ ...ponto, [k]: prox });
  };

  return (
    <div>
      {adicAtivos.length > 0 && setAdicDia && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-gray-500">Clique marca:</span>
          <button type="button" onClick={() => setPincel("")}
            className={`rounded-full px-2 py-0.5 ring-1 ${pincel === "" ? "bg-green-600 text-white ring-green-600" : "bg-white text-gray-600 ring-gray-200 hover:bg-gray-50"}`}>
            {diarista ? "✓ Diária" : "Presença / falta"}
          </button>
          {adicAtivos.map((a) => (
            <button key={a.id} type="button" onClick={() => setPincel(pincel === a.id ? "" : a.id)} title={`${a.nome} · ${formatCurrency(Number(a.valor))}/dia`}
              className={`rounded-full px-2 py-0.5 ring-1 ${pincel === a.id ? `${corAdicional(a.cor).chip} ring-transparent` : "bg-white text-gray-600 ring-gray-200 hover:bg-gray-50"}`}>
              🌙 {a.nome} <span className="opacity-70">{formatCurrency(Number(a.valor))}</span>
            </button>
          ))}
        </div>
      )}
      {pincel && adicPorId[pincel] && (
        <p className="mb-1 text-[11px] text-indigo-700">Clique nos dias em que teve <b>{adicPorId[pincel].nome}</b>. Clique de novo para tirar.</p>
      )}
      <div className="grid grid-cols-7 gap-1 text-center">
        {DOW.map((h) => <div key={h} className="text-[10px] font-medium text-gray-400">{h}</div>)}
        {Array.from({ length: offset }).map((_, i) => <div key={`x${i}`} />)}
        {Array.from({ length: diasMes }, (_, i) => i + 1).map((d) => {
          const s = status(d);
          const domingo = !pincel && !diarista && new Date(y, m - 1, d).getDay() === 0;
          const adicsDoDia = Object.keys(adicDia[chave(d)] ?? {}).map((id) => adicPorId[id]).filter(Boolean) as AdicionalFixo[];
          return (
            <button key={d} type="button" onClick={() => ciclar(d)} disabled={domingo}
              title={[
                domingo ? "Domingo (folga)" : pincel ? "Clique para marcar/desmarcar o adicional" : diarista ? "Clique para marcar/desmarcar a diária" : "Clique para alternar",
                ...adicsDoDia.map((a) => `🌙 ${a.nome}`),
              ].join("\n")}
              className={`relative flex h-12 flex-col items-center justify-center rounded-md border text-xs ${diarista ? (s === "presente" ? "border-green-400 bg-green-100 text-green-800" : "border-gray-200 bg-white text-gray-400") : ESTILO_PONTO[s]} ${domingo ? "cursor-default opacity-70" : "hover:ring-2 hover:ring-brand-300"}`}>
              <span className="font-semibold leading-none">{d}</span>
              <span className="mt-0.5 text-[9px] leading-none">{diarista ? (s === "presente" ? "✓ Diária" : "") : ROTULO_PONTO[s]}</span>
              {adicsDoDia.length > 0 && (
                <span className="mt-0.5 flex gap-0.5">
                  {adicsDoDia.slice(0, 2).map((a) => (
                    <span key={a.id} className={`rounded px-0.5 text-[7px] font-bold leading-tight ${corAdicional(a.cor).chip}`}>{siglaAdicional(a)}</span>
                  ))}
                  {adicsDoDia.length > 2 && <span className="text-[7px] leading-tight">+{adicsDoDia.length - 2}</span>}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {diarista ? (<>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-600">
        <Leg cor="bg-green-200" t={`Diárias ${contagem.presentes}`} />
        <button type="button" className="text-brand-600 hover:underline" onClick={() => {
          const p: Ponto = {};
          for (let d = 1; d <= diasMes; d++) { const w = new Date(y, m - 1, d).getDay(); if (w >= 1 && w <= 5) p[chave(d)] = "presente"; }
          setPonto(p);
        }}>marcar seg–sex</button>
        <button type="button" className="text-gray-500 hover:underline" onClick={() => setPonto({})}>limpar</button>
      </div>
      <p className="mt-1 text-[11px] text-gray-400">Clique num dia para marcar ou desmarcar a diária. Vale qualquer dia, inclusive sábado e domingo.</p>
      </>) : (<>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-600">
        <Leg cor="bg-green-100" t={`Presentes ${contagem.presentes}`} />
        <Leg cor="bg-red-200" t={`Faltas ${contagem.faltas}`} />
        <Leg cor="bg-amber-200" t={`Atestado ${contagem.atestados}`} />
        <Leg cor="bg-purple-200" t={`Feriados ${contagem.feriados}`} />
        <Leg cor="bg-gray-200" t={`Folgas ${contagem.folgas}`} />
      </div>
      <p className="mt-1 text-[11px] text-gray-400">
        Clique num dia para alternar: Presente → Falta → Atestado → Feriado → Folga. Domingo é folga fixa. Atestado não desconta.
      </p>
      </>)}
    </div>
  );
}
function Leg({ cor, t }: { cor: string; t: string }) {
  return <span className="flex items-center gap-1"><span className={`inline-block h-2.5 w-2.5 rounded-sm ${cor}`} /> {t}</span>;
}

// Aviso do Mapa da equipe sobre o calendário: o que veio dele (ponto novo) ou onde o
// ponto salvo diverge da chamada (faltas/atestados/folgas). Nada grava sozinho: quem salva é a gerência.
const ROT_PONTO: Record<string, string> = { presente: "presente", falta: "falta", atestado: "atestado", feriado: "feriado", folga: "folga" };
function AvisoMapa({ dif, doMapa, diarista = false, onAplicar, onIgnorar }: {
  dif: { dia: string; atual: string | null; mapa: string }[]; doMapa: number; diarista?: boolean; onAplicar: () => void; onIgnorar: () => void;
}) {
  const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const rot = (s: string | null) => diarista ? (s === "presente" ? "diária" : "sem diária") : s ? ROT_PONTO[s] ?? s : "vazio";
  if (dif.length) return (
    <div className="rounded-md border border-brand-100 bg-brand-50 px-3 py-2 text-xs text-brand-700">
      <p><b>🗺️ O Mapa da equipe tem {dif.length} dia(s) diferente(s) deste ponto:</b>{" "}
        {dif.slice(0, 8).map((d) => `${ddmm(d.dia)} ${rot(d.atual)} → ${rot(d.mapa)}`).join(" · ")}{dif.length > 8 ? ` · +${dif.length - 8}` : ""}</p>
      <div className="mt-1.5 flex gap-3">
        <button type="button" className="font-semibold underline" onClick={onAplicar}>Aplicar no calendário</button>
        <button type="button" className="text-brand-600/80 underline" onClick={onIgnorar}>Ignorar</button>
      </div>
      <p className="mt-1 text-brand-600/80">Aplicar só muda o calendário na tela: confira e salve o lançamento.</p>
    </div>
  );
  if (doMapa) return (
    <p className="rounded-md bg-brand-50 px-3 py-2 text-xs text-brand-700">🗺️ {doMapa} dia(s) do calendário vieram da chamada do Mapa da equipe. Confira antes de salvar.</p>
  );
  return null;
}
