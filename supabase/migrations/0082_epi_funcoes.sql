-- =============================================================================
-- CRM/ERP NOVALUZ — 0082 EPI · Bloco 1: funções e EPIs por função
--
-- funcoes          cadastro de funções de cada empresa (Soldador, Montador…)
-- funcao_epis      quais EPIs cada função usa: quantidade + troca a cada N dias
-- colaboradores    ganha funcao_id; o texto funcao_padrao (usado nos relatórios)
--                  passa a ser preenchido automaticamente com o nome da função
-- produtos         ganha nº e validade do CA (Certificado de Aprovação).
--                  EPI = produto da seção "EPIs" (secao = 'epis'), que já existe.
--
-- Carga inicial: cada texto distinto de funcao_padrao (ou, se vazio, de cargo)
-- vira uma função, e o colaborador já sai ligado a ela.
--
-- Depende de 0045 (_aplicar_acesso). Idempotente: pode rodar de novo.
-- =============================================================================

-- 1) Funções --------------------------------------------------------------------------
create table if not exists funcoes (
  id                    uuid primary key default gen_random_uuid(),
  empresa_consultora_id uuid not null references empresas_consultoras(id) default auth_empresa_id(),
  nome                  text not null check (btrim(nome) <> ''),
  descricao             text,
  ativo                 boolean not null default true,
  criado_em             timestamptz not null default now()
);
create unique index if not exists uq_funcoes_nome on funcoes(empresa_consultora_id, lower(nome));

-- 2) EPIs por função ------------------------------------------------------------------
create table if not exists funcao_epis (
  id                    uuid primary key default gen_random_uuid(),
  empresa_consultora_id uuid not null references empresas_consultoras(id) default auth_empresa_id(),
  funcao_id             uuid not null references funcoes(id) on delete cascade,
  produto_id            uuid not null references produtos(id) on delete cascade,
  quantidade            numeric(14,3) not null default 1 check (quantidade > 0),
  troca_dias            int not null check (troca_dias > 0),
  observacao            text,
  criado_em             timestamptz not null default now(),
  unique (funcao_id, produto_id)
);
create index if not exists idx_funcao_epis_funcao on funcao_epis(funcao_id);

-- 3) CA no produto --------------------------------------------------------------------
alter table produtos add column if not exists ca_numero   text;
alter table produtos add column if not exists ca_validade date;

-- 4) Função no colaborador ------------------------------------------------------------
alter table colaboradores add column if not exists funcao_id uuid references funcoes(id) on delete set null;
create index if not exists idx_colaboradores_funcao on colaboradores(funcao_id) where funcao_id is not null;

-- funcao_padrao (texto) acompanha a função escolhida — relatórios e folha seguem iguais
create or replace function _colab_funcao_texto()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.funcao_id is not null and (tg_op = 'INSERT' or new.funcao_id is distinct from old.funcao_id) then
    select nome into new.funcao_padrao from funcoes where id = new.funcao_id;
  end if;
  return new;
end $$;
drop trigger if exists trg_colab_funcao_texto on colaboradores;
create trigger trg_colab_funcao_texto before insert or update of funcao_id on colaboradores
  for each row execute function _colab_funcao_texto();

-- renomear a função renomeia o texto nos colaboradores ligados a ela
create or replace function _funcao_renomeada()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.nome is distinct from old.nome then
    update colaboradores set funcao_padrao = new.nome where funcao_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists trg_funcao_renomeada on funcoes;
create trigger trg_funcao_renomeada after update of nome on funcoes
  for each row execute function _funcao_renomeada();

-- 5) Carga inicial a partir dos textos que já existem --------------------------------
insert into funcoes (empresa_consultora_id, nome)
select distinct on (empresa_consultora_id, lower(n)) empresa_consultora_id, n
from (
  select empresa_consultora_id,
         coalesce(nullif(btrim(funcao_padrao), ''), nullif(btrim(cargo), '')) as n
  from colaboradores
) x
where n is not null
order by empresa_consultora_id, lower(n), n
on conflict (empresa_consultora_id, lower(nome)) do nothing;

update colaboradores c
   set funcao_id = f.id
  from funcoes f
 where c.funcao_id is null
   and f.empresa_consultora_id = c.empresa_consultora_id
   and lower(f.nome) = lower(coalesce(nullif(btrim(c.funcao_padrao), ''), nullif(btrim(c.cargo), '')));

-- 6) Acesso ---------------------------------------------------------------------------
-- RH cadastra; o Estoque lê (o balcão vai sugerir os EPIs da função no Bloco 2)
select _aplicar_acesso('funcoes',     '{rh,estoque}', '{rh}');
select _aplicar_acesso('funcao_epis', '{rh,estoque}', '{rh}');
