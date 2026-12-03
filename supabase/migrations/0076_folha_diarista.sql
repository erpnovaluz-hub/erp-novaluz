-- =============================================================================
-- CRM/ERP NOVALUZ — 0076 FOLHA: diarista
-- Colaborador pode ser "diarista": na calculadora o calendário marca os dias
-- em que ele fez diária, e o total = dias × (diária + almoço + passagem)
-- + adicional − desconto. Sem adiantamento do dia 15: uma conta só no fim do mês.
--
-- No lançamento: salario_liquido = dias × diária (entra como "salário" nos
-- relatórios); almoço + passagem entram em total_beneficios na view.
-- =============================================================================

-- 1) Cadastro do colaborador ---------------------------------------------------
alter table colaboradores
  add column if not exists tipo_contrato text default 'mensalista',   -- vazio = mensalista
  add column if not exists valor_diaria  numeric(14,2);

do $$
begin
  alter table colaboradores
    add constraint colaboradores_tipo_contrato_check check (tipo_contrato is null or tipo_contrato in ('mensalista','diarista'));
exception when duplicate_object then null;
end $$;

-- 2) Lançamento da folha -------------------------------------------------------
alter table folha_lancamentos
  add column if not exists diarista         boolean       not null default false,
  add column if not exists valor_diaria     numeric(14,2) not null default 0,
  add column if not exists almoco_dia       numeric(14,2) not null default 0,
  add column if not exists passagem_dia     numeric(14,2) not null default 0,
  add column if not exists dias_trabalhados int           not null default 0;

-- 3) Views (recriadas: l.* captura as colunas novas; almoço+passagem viram benefício)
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
      + coalesce(b.total_beneficios, 0) + d.diaria_beneficios
      - l.descontos
    ) as custo_total,
    round(l.salario_liquido * coalesce(l.pct_adiantamento, 40) / 100.0, 2) as adiantamento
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
  sum(coalesce(bonificacao,0) + coalesce(adicional,0) + coalesce(abono_familia,0)) as bonificacoes,
  sum(descontos)                                        as descontos,
  sum(coalesce(faltas,0))                               as faltas,
  sum(adiantamento)                                     as adiantamentos,
  sum(fechamento)                                       as fechamentos,
  sum(custo_total)                                      as custo_total
from vw_folha_lancamento
group by empresa_consultora_id, competencia;

alter view vw_folha_lancamento set (security_invoker = on);
alter view vw_folha_mensal      set (security_invoker = on);
