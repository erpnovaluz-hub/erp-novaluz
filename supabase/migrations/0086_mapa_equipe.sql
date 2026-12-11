-- =============================================================================
-- CRM/ERP NOVALUZ — 0086 MAPA DA EQUIPE · Bloco 1: dados
--
-- O dia da equipe de campo: chamada da manhã → quem está em qual OS → fechar o dia.
-- Só a gerência mexe (is_gerente); OS e RH leem (histórico na OS, ponto na folha).
--
-- colaboradores.campo    aparece no mapa (padrão sim; escritório desmarca)
-- os_equipe              cada passagem de um colaborador por uma OS (entrada → saída).
--                        Aberta = saida null. Uma pessoa só fica em UMA OS por vez.
--                        É o histórico de equipe da OS e a aba "Serviços" da ficha.
-- equipe_presencas       chamada do dia: presente · falta (sem justificativa) · atestado.
--                        Falta NÃO tira a pessoa da OS: amanhã ela aparece lá de novo.
-- colaborador_ausencias  folga · férias · atestado · afastado, sempre com período.
--                        Passado o fim, a pessoa volta sozinha para "livre".
-- equipe_dias            dia fechado (quem, quando). Dia fechado não aceita chamada.
--
-- Funções (as que gravam exigem gerência):
--   equipe_mover(colaborador, os|null)             troca de OS (null = volta para a base)
--   equipe_marcar(colaborador, status|null, data)  chamada de uma pessoa (null = desfaz)
--   equipe_marcar_todos(data)                      quem falta na chamada → presente
--   equipe_fechar_dia(data) / equipe_reabrir_dia(data)
--   equipe_mapa(data)                              uma linha por colaborador de campo (tela)
--   equipe_ponto_sugerido(colaborador, competencia)  calendário para a folha (RH)
--
-- Automático: OS concluída/faturada/cancelada e colaborador inativado liberam a equipe;
-- colocar alguém numa OS "a fazer" passa a OS para "em execução" (os_historico registra).
--
-- ATENÇÃO (SQL Editor do Supabase): sem "select ... into" — ver migration 0050.
-- Depende de 0040 (is_gerente/pode), 0051 (status da OS), 0082 (funcoes), 0084 (_epi_situacao_emp).
-- =============================================================================

-- 1) Tabelas ---------------------------------------------------------------------------
-- quem aparece no mapa: equipe de campo (o escritório desmarca no cadastro do colaborador)
alter table colaboradores add column if not exists campo boolean not null default true;

create table if not exists os_equipe (
  id                    uuid primary key default gen_random_uuid(),
  empresa_consultora_id uuid not null references empresas_consultoras(id) default auth_empresa_id(),
  os_id                 uuid not null references ordens_servico(id) on delete cascade,
  colaborador_id        uuid not null references colaboradores(id) on delete cascade,
  entrada               timestamptz not null default now(),
  saida                 timestamptz,
  motivo_saida          text check (motivo_saida in ('troca','base','os_encerrada','inativo')),
  entrou_por            uuid references perfis(id) on delete set null default auth.uid(),
  saiu_por              uuid references perfis(id) on delete set null,
  check (saida is null or saida >= entrada)
);
-- regra: uma OS por vez
create unique index if not exists ux_os_equipe_aberta on os_equipe(colaborador_id) where saida is null;
create index if not exists idx_os_equipe_os on os_equipe(os_id, entrada desc);
create index if not exists idx_os_equipe_colab on os_equipe(colaborador_id, entrada desc);

create table if not exists equipe_presencas (
  id                    uuid primary key default gen_random_uuid(),
  empresa_consultora_id uuid not null references empresas_consultoras(id) default auth_empresa_id(),
  data                  date not null,
  colaborador_id        uuid not null references colaboradores(id) on delete cascade,
  status                text not null check (status in ('presente','falta','atestado')),
  os_id                 uuid references ordens_servico(id) on delete set null,  -- onde estava alocado na chamada
  obs                   text,
  registrado_por        uuid references perfis(id) on delete set null default auth.uid(),
  registrado_em         timestamptz not null default now(),
  unique (colaborador_id, data)
);
create index if not exists idx_presencas_emp_data on equipe_presencas(empresa_consultora_id, data);
create index if not exists idx_presencas_os on equipe_presencas(os_id, data) where os_id is not null;

create table if not exists colaborador_ausencias (
  id                    uuid primary key default gen_random_uuid(),
  empresa_consultora_id uuid not null references empresas_consultoras(id) default auth_empresa_id(),
  colaborador_id        uuid not null references colaboradores(id) on delete cascade,
  tipo                  text not null check (tipo in ('folga','ferias','atestado','afastado')),
  inicio                date not null,
  fim                   date not null,
  obs                   text,
  criado_por            uuid references perfis(id) on delete set null default auth.uid(),
  criado_em             timestamptz not null default now(),
  check (fim >= inicio)
);
create index if not exists idx_ausencias_colab on colaborador_ausencias(colaborador_id, inicio, fim);

create table if not exists equipe_dias (
  empresa_consultora_id uuid not null references empresas_consultoras(id) default auth_empresa_id(),
  data                  date not null,
  fechado_em            timestamptz not null default now(),
  fechado_por           uuid references perfis(id) on delete set null default auth.uid(),
  primary key (empresa_consultora_id, data)
);

-- 2) Acesso ----------------------------------------------------------------------------
-- leitura: OS e RH (histórico na OS, ponto na folha) · escrita: só gerência
do $$
declare t text;
begin
  foreach t in array array['os_equipe','equipe_presencas','colaborador_ausencias','equipe_dias'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists equipe_ler on %I', t);
    execute format('drop policy if exists equipe_gerencia on %I', t);
    execute format('create policy equipe_ler on %I for select using (empresa_consultora_id = (select auth_empresa_id()) and (select pode(''{os,rh}''::text[], ''ver'')))', t);
    execute format('create policy equipe_gerencia on %I for all using (empresa_consultora_id = (select auth_empresa_id()) and (select is_gerente())) with check (empresa_consultora_id = (select auth_empresa_id()) and (select is_gerente()))', t);
  end loop;
end $$;

-- 3) Auxiliares ------------------------------------------------------------------------
create or replace function _hoje_br()
returns date language sql stable as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;

create or replace function _exige_gerencia()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(is_gerente(), false) then raise exception 'Só a gerência mexe no mapa da equipe'; end if;
end $$;
revoke execute on function _exige_gerencia() from public, anon, authenticated;

create or replace function _dia_fechado(p_emp uuid, p_data date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from equipe_dias where empresa_consultora_id = p_emp and data = p_data)
$$;
revoke execute on function _dia_fechado(uuid, date) from public, anon, authenticated;

-- ausência que cobre a data (a mais recente, se houver sobreposição)
create or replace function _ausencia_em(p_colaborador uuid, p_data date)
returns colaborador_ausencias language sql stable security definer set search_path = public as $$
  select * from colaborador_ausencias
   where colaborador_id = p_colaborador and p_data between inicio and fim
   order by criado_em desc limit 1
$$;
revoke execute on function _ausencia_em(uuid, date) from public, anon, authenticated;

-- 4) Mover colaborador -----------------------------------------------------------------
-- p_os null = volta para a base (livre). Devolve o id da nova passagem (ou null).
create or replace function equipe_mover(p_colaborador uuid, p_os uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_emp    uuid := auth_empresa_id();
  v_hoje   date := _hoje_br();
  v_atual  uuid := (select os_id from os_equipe where colaborador_id = p_colaborador and saida is null);
  v_ativo  boolean := (select ativo from colaboradores where id = p_colaborador and empresa_consultora_id = v_emp);
  v_st     text;
  v_aus    colaborador_ausencias;
  v_id     uuid;
begin
  perform _exige_gerencia();
  if v_ativo is null then raise exception 'Colaborador não encontrado'; end if;
  if not v_ativo then raise exception 'Colaborador inativo'; end if;
  if v_atual is not distinct from p_os then return null; end if;   -- já está lá

  if p_os is not null then
    v_st := (select status from ordens_servico where id = p_os and empresa_consultora_id = v_emp);
    if v_st is null then raise exception 'OS não encontrada'; end if;
    if v_st not in ('a_fazer','em_andamento','pausada') then
      raise exception 'Só dá para alocar em OS a fazer, em execução ou pausada';
    end if;
    v_aus := _ausencia_em(p_colaborador, v_hoje);
    if v_aus.id is not null then
      raise exception 'Colaborador está de % até %', v_aus.tipo, to_char(v_aus.fim, 'DD/MM');
    end if;
  end if;

  update os_equipe
     set saida = now(), saiu_por = auth.uid(),
         motivo_saida = case when p_os is null then 'base' else 'troca' end
   where colaborador_id = p_colaborador and saida is null;

  if p_os is not null then
    v_id := gen_random_uuid();
    insert into os_equipe (id, empresa_consultora_id, os_id, colaborador_id)
    values (v_id, v_emp, p_os, p_colaborador);
    -- OS aprovada ganha equipe → começa (o gatilho da OS grava o histórico de status)
    if v_st = 'a_fazer' then
      update ordens_servico set status = 'em_andamento' where id = p_os;
    end if;
  end if;
  -- chamada de hoje acompanha a troca de OS
  update equipe_presencas set os_id = p_os
   where colaborador_id = p_colaborador and data = v_hoje and status = 'presente';
  return v_id;
end $$;

-- 5) Chamada ---------------------------------------------------------------------------
-- p_status null = desfaz a marcação do dia
create or replace function equipe_marcar(p_colaborador uuid, p_status text, p_data date default null, p_obs text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_emp  uuid := auth_empresa_id();
  v_data date := coalesce(p_data, _hoje_br());
begin
  perform _exige_gerencia();
  if not exists (select 1 from colaboradores where id = p_colaborador and empresa_consultora_id = v_emp) then
    raise exception 'Colaborador não encontrado';
  end if;
  if v_data > _hoje_br() then raise exception 'Não dá para fazer chamada de dia futuro'; end if;
  if _dia_fechado(v_emp, v_data) then
    raise exception 'O dia % já foi fechado. Reabra para mudar a chamada', to_char(v_data, 'DD/MM');
  end if;

  if p_status is null then
    delete from equipe_presencas where colaborador_id = p_colaborador and data = v_data;
    return;
  end if;
  if p_status not in ('presente','falta','atestado') then raise exception 'Status inválido: %', p_status; end if;

  insert into equipe_presencas (empresa_consultora_id, data, colaborador_id, status, os_id, obs)
  values (v_emp, v_data, p_colaborador, p_status,
          (select os_id from os_equipe where colaborador_id = p_colaborador and saida is null), p_obs)
  on conflict (colaborador_id, data) do update
     set status = excluded.status, os_id = excluded.os_id, obs = excluded.obs,
         registrado_por = auth.uid(), registrado_em = now();
end $$;

-- quem ainda não foi chamado (campo, ativo, sem ausência no dia) → presente. Devolve quantos.
create or replace function equipe_marcar_todos(p_data date default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_emp  uuid := auth_empresa_id();
  v_data date := coalesce(p_data, _hoje_br());
  n      int;
begin
  perform _exige_gerencia();
  if v_data > _hoje_br() then raise exception 'Não dá para fazer chamada de dia futuro'; end if;
  if _dia_fechado(v_emp, v_data) then raise exception 'O dia % já foi fechado', to_char(v_data, 'DD/MM'); end if;

  insert into equipe_presencas (empresa_consultora_id, data, colaborador_id, status, os_id)
  select v_emp, v_data, c.id, 'presente',
         (select e.os_id from os_equipe e where e.colaborador_id = c.id and e.saida is null)
    from colaboradores c
   where c.empresa_consultora_id = v_emp and c.ativo and c.campo
     and not exists (select 1 from colaborador_ausencias a where a.colaborador_id = c.id and v_data between a.inicio and a.fim)
  on conflict (colaborador_id, data) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- 6) Fechar / reabrir o dia ------------------------------------------------------------
create or replace function equipe_fechar_dia(p_data date default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_emp  uuid := auth_empresa_id();
  v_data date := coalesce(p_data, _hoje_br());
begin
  perform _exige_gerencia();
  if v_data > _hoje_br() then raise exception 'Não dá para fechar dia futuro'; end if;
  insert into equipe_dias (empresa_consultora_id, data) values (v_emp, v_data)
  on conflict (empresa_consultora_id, data) do nothing;
end $$;

create or replace function equipe_reabrir_dia(p_data date)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform _exige_gerencia();
  delete from equipe_dias where empresa_consultora_id = auth_empresa_id() and data = p_data;
end $$;

-- 7) Mapa: uma linha por colaborador de campo ativo -------------------------------------
-- situacao: os · livre · ausente (ausencia_tipo: folga/ferias/atestado/afastado)
-- presenca: presente · falta · atestado · null (ainda não chamado)
-- sequencia: dias com presença desde a última falta (reconhecimento)
create or replace function equipe_mapa(p_data date default null)
returns table (
  colaborador_id uuid, nome text, funcao text, situacao text,
  os_id uuid, desde timestamptz, ausencia_tipo text, ausencia_fim date,
  presenca text, sequencia int, faltas_mes int, epi_pendente boolean
) language sql stable security definer set search_path = public as $$
  with p as (select coalesce(p_data, _hoje_br()) as d, auth_empresa_id() as emp),
  epi as (
    select distinct s.colaborador_id as cid from _epi_situacao_emp((select emp from p), null) s
     where s.situacao in ('vencido','nunca')
  )
  select c.id, c.nome, coalesce(f.nome, c.funcao_padrao, c.cargo),
         case when e.os_id is not null then 'os' when a.tipo is not null then 'ausente' else 'livre' end,
         e.os_id, e.entrada, a.tipo, a.fim,
         pr.status,
         (select count(*)::int from equipe_presencas x
           where x.colaborador_id = c.id and x.status = 'presente' and x.data <= (select d from p)
             and x.data > coalesce((select max(y.data) from equipe_presencas y
                                     where y.colaborador_id = c.id and y.status = 'falta' and y.data <= (select d from p)),
                                   '-infinity'::date)),
         (select count(*)::int from equipe_presencas x
           where x.colaborador_id = c.id and x.status = 'falta'
             and x.data >= date_trunc('month', (select d from p))::date and x.data <= (select d from p)),
         exists (select 1 from epi where epi.cid = c.id)
    from colaboradores c
    left join funcoes f on f.id = c.funcao_id
    left join os_equipe e on e.colaborador_id = c.id and e.saida is null
    left join lateral (
      select a2.tipo, a2.fim from colaborador_ausencias a2
       where a2.colaborador_id = c.id and (select d from p) between a2.inicio and a2.fim
       order by a2.criado_em desc limit 1
    ) a on true
    left join equipe_presencas pr on pr.colaborador_id = c.id and pr.data = (select d from p)
   where c.empresa_consultora_id = (select emp from p) and c.ativo and c.campo
     and pode('{os,rh}'::text[], 'ver')
   order by c.nome
$$;

-- 8) Ponto sugerido para a folha -------------------------------------------------------
-- { "yyyy-mm-dd": "presente" | "falta" | "atestado" | "folga" } só dos dias que o mapa conhece.
-- Afastado fica de fora (folha manual, regras de INSS). Chamada vence ausência no mesmo dia.
create or replace function equipe_ponto_sugerido(p_colaborador uuid, p_competencia date)
returns jsonb language sql stable security definer set search_path = public as $$
  with lim as (
    select date_trunc('month', p_competencia)::date as ini,
           (date_trunc('month', p_competencia) + interval '1 month - 1 day')::date as fim
  ),
  pres as (
    select to_char(x.data, 'YYYY-MM-DD') as dia, x.status as st
      from equipe_presencas x, lim
     where x.colaborador_id = p_colaborador and x.data between lim.ini and lim.fim
  ),
  aus as (
    select to_char(g::date, 'YYYY-MM-DD') as dia,
           case a.tipo when 'atestado' then 'atestado' else 'folga' end as st
      from colaborador_ausencias a, lim,
           generate_series(greatest(a.inicio, lim.ini), least(a.fim, lim.fim), interval '1 day') g
     where a.colaborador_id = p_colaborador and a.tipo <> 'afastado'
       and a.inicio <= lim.fim and a.fim >= lim.ini
  ),
  tudo as (
    select dia, st from pres
    union all
    select distinct on (dia) dia, st from aus where dia not in (select dia from pres)
  )
  select coalesce(jsonb_object_agg(dia, st), '{}'::jsonb) from tudo
   where exists (select 1 from colaboradores c where c.id = p_colaborador and c.empresa_consultora_id = auth_empresa_id())
     and pode('{rh}'::text[], 'ver')
$$;

-- 9) Liberações automáticas -----------------------------------------------------------
-- OS encerrada → equipe volta para a base
create or replace function _os_libera_equipe()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('concluido','faturada','cancelado') and old.status is distinct from new.status then
    update os_equipe set saida = now(), saiu_por = auth.uid(), motivo_saida = 'os_encerrada'
     where os_id = new.id and saida is null;
  end if;
  return new;
end $$;
drop trigger if exists trg_os_libera_equipe on ordens_servico;
create trigger trg_os_libera_equipe after update of status on ordens_servico
  for each row execute function _os_libera_equipe();

-- colaborador inativado → sai da OS
create or replace function _colab_libera_equipe()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.ativo and not new.ativo then
    update os_equipe set saida = now(), saiu_por = auth.uid(), motivo_saida = 'inativo'
     where colaborador_id = new.id and saida is null;
  end if;
  return new;
end $$;
drop trigger if exists trg_colab_libera_equipe on colaboradores;
create trigger trg_colab_libera_equipe after update of ativo on colaboradores
  for each row execute function _colab_libera_equipe();

-- 10) Permissões de execução ------------------------------------------------------------
revoke execute on function equipe_mover(uuid, uuid)                from public, anon;
revoke execute on function equipe_marcar(uuid, text, date, text)   from public, anon;
revoke execute on function equipe_marcar_todos(date)               from public, anon;
revoke execute on function equipe_fechar_dia(date)                 from public, anon;
revoke execute on function equipe_reabrir_dia(date)                from public, anon;
revoke execute on function equipe_mapa(date)                       from public, anon;
revoke execute on function equipe_ponto_sugerido(uuid, date)       from public, anon;
grant  execute on function equipe_mover(uuid, uuid)                to authenticated;
grant  execute on function equipe_marcar(uuid, text, date, text)   to authenticated;
grant  execute on function equipe_marcar_todos(date)               to authenticated;
grant  execute on function equipe_fechar_dia(date)                 to authenticated;
grant  execute on function equipe_reabrir_dia(date)                to authenticated;
grant  execute on function equipe_mapa(date)                       to authenticated;
grant  execute on function equipe_ponto_sugerido(uuid, date)       to authenticated;
