-- =============================================================================
-- CRM/ERP NOVALUZ — 0077 FOLHA: diarista em 2 pagamentos + lançador de horas extras
--
-- 1) Diarista pode receber em 2 vezes: diárias até o dia de corte (padrão 15)
--    saem no dia 15; o resto (diárias seguintes, horas extras, adicional,
--    desconto) no fim do mês. O valor do dia 15 fica gravado em
--    adiantamento_valor (a view usa ele no lugar de salário × %).
-- 2) Diarista ganha horas extras: valor da hora próprio (padrão diária ÷ 8).
-- 3) Lançador de horas extras: apontamento por dia e colaborador, com
--    aprovação. Só a gerência aprova/reprova; depois de decidida, só a
--    gerência altera. A calculadora puxa as horas aprovadas do mês.
-- =============================================================================

-- 1) Lançamento da folha -------------------------------------------------------
alter table folha_lancamentos
  add column if not exists dividir_quinzena    boolean       not null default false,
  add column if not exists dia_corte           int           not null default 15,
  add column if not exists valor_hora_diarista numeric(14,2) not null default 0,
  add column if not exists adiantamento_valor  numeric(14,2);   -- diarista: o que sai no dia 15 (null = salário × %)

-- 2) Views: adiantamento do diarista vem de adiantamento_valor -----------------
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

-- 3) Apontamento de horas extras ---------------------------------------------
create table if not exists horas_extras (
  id                    uuid primary key default gen_random_uuid(),
  empresa_consultora_id uuid not null references empresas_consultoras(id) default auth_empresa_id(),
  colaborador_id        uuid not null references colaboradores(id) on delete cascade,
  data                  date not null,
  horas                 numeric(5,2) not null check (horas > 0 and horas <= 24),
  tipo                  text not null default 'util' check (tipo in ('util','domingo')),  -- domingo = domingo/feriado (100%)
  motivo                text,
  status                text not null default 'pendente' check (status in ('pendente','aprovado','reprovado')),
  lancado_por           uuid default auth.uid(),
  aprovado_por          uuid,
  aprovado_em           timestamptz,
  obs_aprovacao         text,
  criado_em             timestamptz not null default now()
);
create index if not exists idx_he_tenant_data on horas_extras(empresa_consultora_id, data);
create index if not exists idx_he_colab_data  on horas_extras(colaborador_id, data);

-- trava da aprovação: só gerência decide; decidida, só gerência mexe
create or replace function horas_extras_trava()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pendente' and not is_gerente() then
      raise exception 'Só a gerência pode lançar hora extra já aprovada/reprovada.';
    end if;
  elsif tg_op = 'UPDATE' then
    if (old.status <> 'pendente' or new.status <> old.status) and not is_gerente() then
      raise exception 'Só a gerência aprova, reprova ou altera hora extra já decidida.';
    end if;
  elsif tg_op = 'DELETE' then
    if old.status <> 'pendente' and not is_gerente() then
      raise exception 'Só a gerência exclui hora extra já decidida.';
    end if;
    return old;
  end if;

  if new.status in ('aprovado','reprovado')
     and (tg_op = 'INSERT' or new.status is distinct from old.status) then
    new.aprovado_por := auth.uid();
    new.aprovado_em  := now();
  elsif new.status = 'pendente' then
    new.aprovado_por := null;
    new.aprovado_em  := null;
  end if;
  return new;
end $$;

drop trigger if exists trg_horas_extras_trava on horas_extras;
create trigger trg_horas_extras_trava
  before insert or update or delete on horas_extras
  for each row execute function horas_extras_trava();

alter table horas_extras enable row level security;
select _aplicar_acesso('horas_extras', '{rh}', '{rh}');
