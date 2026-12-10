-- =============================================================================
-- CRM/ERP NOVALUZ — 0084 EPI · Bloco 4: alertas (automações de tarefa)
--
-- Duas rotinas novas no motor de automações (rodam 1x por dia pelo cron da
-- 0061, ou em "Rodar agora" na tela de automações):
--   epi_troca         colaborador com EPI nunca entregue, vencido ou vencendo
--                     em até X dias → "Entregar EPI: Fulano (N itens)".
--                     Uma tarefa aberta por colaborador; conclui sozinha quando
--                     a entrega no balcão zera as pendências dele.
--   epi_ca_vencendo   EPI exigido por alguma função com CA vencendo em até X
--                     dias (ou já vencido) → "CA vencendo: produto".
--
-- Também separa o cálculo da situação (_epi_situacao_emp) para o cron, que
-- roda sem usuário logado. epi_situacao() continua igual para o app.
--
-- Depende de 0043/0048/0054 (automações) e 0083 (entregas_epi, epi_situacao).
-- =============================================================================

-- 1) Situação por empresa (sem checagem de usuário: só para uso interno) -------------
create or replace function _epi_situacao_emp(p_emp uuid, p_colaborador uuid default null)
returns table (
  colaborador_id uuid, colaborador_nome text, funcao_id uuid, funcao_nome text,
  produto_id uuid, produto_nome text, unidade text, ca_numero text, ca_validade date,
  quantidade numeric, troca_dias int, ultima_entrega date, proxima_troca date, situacao text
) language sql stable security definer set search_path = public as $$
  with hoje as (select (now() at time zone 'America/Sao_Paulo')::date as d)
  select c.id, c.nome, f.id, f.nome,
         p.id, p.nome, p.unidade, p.ca_numero, p.ca_validade,
         fe.quantidade, fe.troca_dias, u.data, u.data + fe.troca_dias,
         case when u.data is null                                  then 'nunca'
              when u.data + fe.troca_dias <  (select d from hoje)     then 'vencido'
              when u.data + fe.troca_dias <= (select d from hoje) + 7 then 'vence_breve'
              else 'em_dia' end
    from colaboradores c
    join funcoes f      on f.id = c.funcao_id
    join funcao_epis fe on fe.funcao_id = f.id
    join produtos p     on p.id = fe.produto_id
    left join lateral (
      select e.data from entregas_epi e
       where e.colaborador_id = c.id and e.produto_id = fe.produto_id and e.status = 'ativa'
       order by e.data desc limit 1
    ) u on true
   where c.empresa_consultora_id = p_emp
     and c.ativo
     and (p_colaborador is null or c.id = p_colaborador)
   order by c.nome, p.nome
$$;
revoke execute on function _epi_situacao_emp(uuid, uuid) from public, anon, authenticated;

-- o app segue chamando epi_situacao(): mesma saída, agora por cima da interna
create or replace function epi_situacao(p_colaborador uuid default null)
returns table (
  colaborador_id uuid, colaborador_nome text, funcao_id uuid, funcao_nome text,
  produto_id uuid, produto_nome text, unidade text, ca_numero text, ca_validade date,
  quantidade numeric, troca_dias int, ultima_entrega date, proxima_troca date, situacao text
) language sql stable security definer set search_path = public as $$
  select * from _epi_situacao_emp(auth_empresa_id(), p_colaborador)
   where pode('{rh,estoque}'::text[], 'ver')
$$;

-- 2) Gatilhos novos -------------------------------------------------------------------
alter table automacoes_tarefa drop constraint if exists automacoes_tarefa_gatilho_check;
alter table automacoes_tarefa add constraint automacoes_tarefa_gatilho_check check (gatilho in
  ('requisicao_aberta','pedido_emitido','os_aberta','titulo_vencendo','proposta_sem_retorno','estoque_minimo',
   'ferramenta_atrasada','manutencao_ferramenta','os_concluida','manutencao_os',
   'epi_troca','epi_ca_vencendo'));

-- 3) Rotina diária --------------------------------------------------------------------
create or replace function _rodar_automacoes_epi(p_emp uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  c      automacoes_tarefa;
  r      record;
  n      int := 0;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select * into c from automacoes_tarefa where empresa_consultora_id = p_emp and gatilho = 'epi_troca' and ativo;
  if found then
    for r in
      select s.colaborador_id, min(s.colaborador_nome) as nome, count(*) as qtd,
             bool_or(s.situacao in ('nunca','vencido')) as urgente,
             min(coalesce(s.proxima_troca, v_hoje)) as prazo,
             string_agg('• ' || s.produto_nome || ' — '
                        || case s.situacao when 'nunca' then 'nunca entregue'
                                           when 'vencido' then 'venceu em ' || to_char(s.proxima_troca, 'DD/MM/YYYY')
                                           else 'vence em ' || to_char(s.proxima_troca, 'DD/MM/YYYY') end,
                        E'\n' order by s.produto_nome) as lista
        from _epi_situacao_emp(p_emp) s
       where s.situacao = 'nunca' or s.proxima_troca <= v_hoje + c.parametro_dias
       group by s.colaborador_id
    loop
      if _tarefa_automatica(p_emp, c,
           'Entregar EPI: ' || r.nome || ' (' || r.qtd || ' ' || case when r.qtd = 1 then 'item' else 'itens' end || ')',
           r.lista || E'\n\nEntregar no balcão do almoxarifado (saída). Ficha: RH → Controle de EPI.',
           greatest(r.prazo, v_hoje), null, null, null, 'epi:' || r.colaborador_id,
           case when r.urgente then 'alta' else 'media' end) is not null then n := n + 1; end if;
    end loop;
  end if;

  select * into c from automacoes_tarefa where empresa_consultora_id = p_emp and gatilho = 'epi_ca_vencendo' and ativo;
  if found then
    for r in
      select p.id, p.nome, p.ca_numero, p.ca_validade
        from produtos p
       where p.empresa_consultora_id = p_emp and p.ativo
         and p.ca_validade is not null and p.ca_validade <= v_hoje + c.parametro_dias
         and exists (select 1 from funcao_epis fe join funcoes f on f.id = fe.funcao_id
                      where fe.produto_id = p.id and f.ativo)
    loop
      if _tarefa_automatica(p_emp, c,
           'CA ' || case when r.ca_validade < v_hoje then 'vencido' else 'vencendo' end || ': ' || r.nome,
           'O CA ' || coalesce(r.ca_numero, '(sem número)') || ' de "' || r.nome || '" '
             || case when r.ca_validade < v_hoje then 'venceu' else 'vence' end || ' em ' || to_char(r.ca_validade, 'DD/MM/YYYY')
             || '. Verificar o novo CA (ou trocar de fornecedor/modelo) e atualizar no cadastro do produto.',
           greatest(r.ca_validade, v_hoje), null, null, null, 'epi_ca:' || r.id || ':' || r.ca_validade,
           case when r.ca_validade < v_hoje then 'alta' else 'media' end) is not null then n := n + 1; end if;
    end loop;
  end if;
  return n;
end $$;
revoke execute on function _rodar_automacoes_epi(uuid) from public, anon, authenticated;

-- entrega registrada → se não sobrou pendência dentro da janela, conclui "Entregar EPI: …"
create or replace function _epi_entrega_conclui_tarefa()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_dias int;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if not exists (select 1 from tarefas where empresa_consultora_id = new.empresa_consultora_id
                    and automacao_chave = 'epi:' || new.colaborador_id and not concluida) then
    return new;
  end if;
  select parametro_dias into v_dias from automacoes_tarefa
   where empresa_consultora_id = new.empresa_consultora_id and gatilho = 'epi_troca';
  if not exists (select 1 from _epi_situacao_emp(new.empresa_consultora_id, new.colaborador_id) s
                  where s.situacao = 'nunca' or s.proxima_troca <= v_hoje + coalesce(v_dias, 7)) then
    update tarefas set concluida = true
     where empresa_consultora_id = new.empresa_consultora_id
       and automacao_chave = 'epi:' || new.colaborador_id and not concluida;
  end if;
  return new;
end $$;
drop trigger if exists trg_epi_entrega_conclui_tarefa on entregas_epi;
create trigger trg_epi_entrega_conclui_tarefa after insert on entregas_epi
  for each row execute function _epi_entrega_conclui_tarefa();

-- 4) Motor: inclui a rotina de EPI (mesmo corpo da 0054 + EPI) -----------------------
create or replace function rodar_automacoes(p_forcar boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare v_emp uuid := auth_empresa_id();
begin
  if v_emp is null then return 0; end if;
  if p_forcar and not is_gerente() then raise exception 'Somente a gerência roda as automações manualmente'; end if;
  if not p_forcar and exists (select 1 from automacao_execucoes
                               where empresa_consultora_id = v_emp
                                 and (ultima_execucao at time zone 'America/Sao_Paulo')::date
                                     = (now() at time zone 'America/Sao_Paulo')::date) then
    return 0;
  end if;
  return _rodar_automacoes_empresa(v_emp) + _rodar_automacoes_ferramentas(v_emp) + _rodar_automacoes_os(v_emp)
       + _rodar_automacoes_epi(v_emp);
end $$;

create or replace function rodar_automacoes_todas()
returns int language plpgsql security definer set search_path = public as $$
declare e record; n int := 0;
begin
  for e in select distinct empresa_consultora_id from automacoes_tarefa where ativo loop
    n := n + _rodar_automacoes_empresa(e.empresa_consultora_id) + _rodar_automacoes_ferramentas(e.empresa_consultora_id)
           + _rodar_automacoes_os(e.empresa_consultora_id) + _rodar_automacoes_epi(e.empresa_consultora_id);
  end loop;
  return n;
end $$;
revoke execute on function rodar_automacoes_todas() from public, anon, authenticated;
