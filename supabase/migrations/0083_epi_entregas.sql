-- =============================================================================
-- CRM/ERP NOVALUZ — 0083 EPI · Bloco 2: entrega de EPI pelo balcão
--
-- A entrega é um vale de SAÍDA comum (baixa o estoque, destino obrigatório).
-- Todo item de vale de saída cujo produto é da seção "EPIs" gera sozinho uma
-- linha em entregas_epi para o colaborador que retirou: é a ficha de EPI.
--
-- entregas_epi        histórico de entregas por colaborador (só leitura no app;
--                     gravada pelo trigger do vale, cancelada junto com o vale)
-- registrar_vale_epi  = registrar_vale + motivo da troca antecipada
--                     (dano / perda / outro) por produto
-- epi_situacao()      o que cada colaborador deveria ter × o que recebeu:
--                     nunca entregue · vencido · vence em 7 dias · em dia
--
-- Depende de 0046 (registrar_vale) e 0082 (funcoes, funcao_epis).
-- =============================================================================

-- 1) Entregas -------------------------------------------------------------------------
create table if not exists entregas_epi (
  id                    uuid primary key default gen_random_uuid(),
  empresa_consultora_id uuid not null references empresas_consultoras(id) default auth_empresa_id(),
  colaborador_id        uuid not null references colaboradores(id) on delete cascade,
  produto_id            uuid not null references produtos(id) on delete cascade,
  quantidade            numeric(14,3) not null check (quantidade > 0),
  data                  date not null,
  vale_id               uuid not null references vales_almox(id) on delete cascade,
  vale_item_id          uuid not null references vale_itens(id) on delete cascade,
  funcao_id             uuid references funcoes(id) on delete set null,   -- função na data da entrega
  troca_dias            int,                                              -- regra na data (null = EPI fora da lista da função)
  proxima_troca         date,
  ca_numero             text,                                             -- CA do produto na data (vai para a ficha NR-6)
  motivo                text not null check (motivo in ('primeira','troca','antecipada')),
  motivo_detalhe        text check (motivo_detalhe in ('dano','perda','outro')),
  status                text not null default 'ativa' check (status in ('ativa','cancelada')),
  criado_em             timestamptz not null default now(),
  unique (vale_item_id)
);
create index if not exists idx_entregas_epi_colab on entregas_epi(colaborador_id, produto_id, data desc) where status = 'ativa';
create index if not exists idx_entregas_epi_emp_data on entregas_epi(empresa_consultora_id, data desc);

-- leitura: RH e Estoque; gravação só pelos triggers abaixo (sem policy de escrita)
alter table entregas_epi enable row level security;
drop policy if exists entregas_epi_ler on entregas_epi;
create policy entregas_epi_ler on entregas_epi for select
  using (empresa_consultora_id = (select auth_empresa_id()) and (select pode('{rh,estoque}'::text[], 'ver')));

-- 2) Item de vale de saída de EPI → entrega -------------------------------------------
create or replace function _vale_item_epi()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v       vales_almox%rowtype;
  v_prod  produtos%rowtype;
  v_func  uuid;
  v_regra int;
  v_data  date;
  v_hoje  date := (now() at time zone 'America/Sao_Paulo')::date;
  v_ult   entregas_epi%rowtype;
  v_mot   text;
  v_det   text;
begin
  select * into v from vales_almox where id = new.vale_id;
  if v.tipo <> 'saida' or v.colaborador_id is null then return new; end if;
  select * into v_prod from produtos where id = new.produto_id;
  if coalesce(v_prod.secao, '') <> 'epis' then return new; end if;

  v_data := (v.data at time zone 'America/Sao_Paulo')::date;
  select funcao_id into v_func from colaboradores where id = v.colaborador_id;
  select troca_dias into v_regra from funcao_epis where funcao_id = v_func and produto_id = new.produto_id;

  select * into v_ult from entregas_epi
   where colaborador_id = v.colaborador_id and produto_id = new.produto_id and status = 'ativa'
   order by data desc, criado_em desc limit 1;

  if v_ult.id is null then
    v_mot := 'primeira';
  -- faltando até 7 dias para vencer conta como troca no prazo (igual ao "vence em breve" do balcão)
  elsif v_ult.data + coalesce(v_regra, v_ult.troca_dias, 0) - 7 > v_hoje then
    v_mot := 'antecipada';
    -- motivo informado no balcão (registrar_vale_epi), por produto
    v_det := nullif(current_setting('novaluz.epi_motivos', true), '')::jsonb ->> new.produto_id::text;
    if v_det is null or v_det not in ('dano','perda','outro') then v_det := 'outro'; end if;
  else
    v_mot := 'troca';
  end if;

  insert into entregas_epi (empresa_consultora_id, colaborador_id, produto_id, quantidade, data, vale_id, vale_item_id,
                            funcao_id, troca_dias, proxima_troca, ca_numero, motivo, motivo_detalhe)
  values (v.empresa_consultora_id, v.colaborador_id, new.produto_id, new.quantidade, v_data, v.id, new.id,
          v_func, v_regra, case when v_regra is not null then v_data + v_regra end,
          v_prod.ca_numero, v_mot, v_det);
  return new;
end $$;
drop trigger if exists trg_vale_item_epi on vale_itens;
create trigger trg_vale_item_epi after insert on vale_itens
  for each row execute function _vale_item_epi();

-- vale cancelado → entregas canceladas
create or replace function _vale_cancelado_epi()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelado' and old.status is distinct from 'cancelado' then
    update entregas_epi set status = 'cancelada' where vale_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists trg_vale_cancelado_epi on vales_almox;
create trigger trg_vale_cancelado_epi after update of status on vales_almox
  for each row execute function _vale_cancelado_epi();

-- 3) Vale com motivo de troca antecipada --------------------------------------------
-- p = o mesmo de registrar_vale + epi_motivos: { "<produto_id>": "dano" | "perda" | "outro" }
create or replace function registrar_vale_epi(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform set_config('novaluz.epi_motivos', coalesce(p->'epi_motivos', '{}'::jsonb)::text, true);
  return registrar_vale(p);
end $$;
revoke execute on function registrar_vale_epi(jsonb) from public, anon;
grant execute on function registrar_vale_epi(jsonb) to authenticated;

-- 4) Situação: o que a função exige × o que foi entregue -----------------------------
-- p_colaborador null = todos os colaboradores ativos com função (painel do Bloco 3)
create or replace function epi_situacao(p_colaborador uuid default null)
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
   where c.empresa_consultora_id = auth_empresa_id()
     and pode('{rh,estoque}'::text[], 'ver')
     and c.ativo
     and (p_colaborador is null or c.id = p_colaborador)
   order by c.nome, p.nome
$$;
revoke execute on function epi_situacao(uuid) from public, anon;
grant execute on function epi_situacao(uuid) to authenticated;
