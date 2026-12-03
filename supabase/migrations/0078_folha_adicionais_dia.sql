-- =============================================================================
-- CRM/ERP NOVALUZ — 0078 FOLHA: adicionais pré-fixados por dia
--
-- Cadastro de adicionais com valor fixo por ocorrência (ex.: "Noite no
-- shopping" R$ 50). Na calculadora, marca-se no calendário em quais dias o
-- colaborador recebeu cada adicional; o total entra no pagamento.
--
-- No lançamento: adicionais_dia = {"yyyy-mm-dd": {"<tipo_id>": valor}} (o valor
-- fica congelado no lançamento: mudar o cadastro não altera meses já lançados)
-- e adicionais_dia_total = soma (usada nas views).
-- Diarista com 2 pagamentos: adicionais de dias até o corte saem no dia 15.
-- =============================================================================

-- 1) Cadastro --------------------------------------------------------------------
create table if not exists folha_adicionais_fixos (
  id                    uuid primary key default gen_random_uuid(),
  empresa_consultora_id uuid not null references empresas_consultoras(id) default auth_empresa_id(),
  nome                  text not null,
  sigla                 text,                           -- aparece no calendário (ex.: "SHOP")
  valor                 numeric(14,2) not null default 0,
  cor                   text not null default 'indigo',
  ativo                 boolean not null default true,
  ordem                 int not null default 0,
  criado_em             timestamptz not null default now()
);
create index if not exists idx_folha_adicfix_tenant on folha_adicionais_fixos(empresa_consultora_id);

alter table folha_adicionais_fixos enable row level security;
select _aplicar_acesso('folha_adicionais_fixos', '{rh}', '{rh}');

-- 2) Lançamento ------------------------------------------------------------------
alter table folha_lancamentos
  add column if not exists adicionais_dia       jsonb         not null default '{}'::jsonb,
  add column if not exists adicionais_dia_total numeric(14,2) not null default 0;

-- 3) Views (recriadas: adicionais por dia entram no custo) ------------------------
drop view if exists vw_folha_mensal;
drop view if exists vw_folha_lancamento;

create view vw_folha_lancamento as
select x.*, (x.custo_total - x.adiantamento) as fechamento
from (
  select
    l.*,
    coalesce(b.total_beneficios, 0) + d.diaria_beneficios as total_beneficios,
    round(l.salario_liquido / 220.0, 2) as valor_hora,
    (
      l.salario_liquido
      + l.horas_extras
      + coalesce(l.bonificacao, 0) + coalesce(l.adicional, 0) + coalesce(l.abono_familia, 0)
      + coalesce(l.adicionais_dia_total, 0)
      + coalesce(b.total_beneficios, 0) + d.diaria_beneficios
      - l.descontos
    ) as custo_total,
    case when l.diarista then coalesce(l.adiantamento_valor, 0)
         else round(l.salario_liquido * coalesce(l.pct_adiantamento, 40) / 100.0, 2) end as adiantamento
  from folha_lancamentos l
  cross join lateral (
    select case when l.diarista
                then round(l.dias_trabalhados * (coalesce(l.almoco_dia, 0) + coalesce(l.passagem_dia, 0)), 2)
                else 0 end as diaria_beneficios
  ) d
  left join (
    select lancamento_id, sum(valor) as total_beneficios
    from folha_lancamento_beneficios
    group by lancamento_id
  ) b on b.lancamento_id = l.id
) x;

create view vw_folha_mensal as
select
  empresa_consultora_id,
  competencia,
  count(*)                                              as colaboradores,
  sum(salario_liquido)                                  as salarios,
  sum(total_beneficios)                                 as beneficios,
  sum(horas_extras)                                     as horas_extras,
  sum(coalesce(bonificacao,0) + coalesce(adicional,0) + coalesce(abono_familia,0)
      + coalesce(adicionais_dia_total,0))               as bonificacoes,
  sum(descontos)                                        as descontos,
  sum(coalesce(faltas,0))                               as faltas,
  sum(adiantamento)                                     as adiantamentos,
  sum(fechamento)                                       as fechamentos,
  sum(custo_total)                                      as custo_total
from vw_folha_lancamento
group by empresa_consultora_id, competencia;

alter view vw_folha_lancamento set (security_invoker = on);
alter view vw_folha_mensal      set (security_invoker = on);
