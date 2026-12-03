-- =============================================================================
-- CRM/ERP NOVALUZ — 0079 FOLHA: adicional pré-fixado associado a colaboradores
--
-- Cada adicional pré-fixado (ex.: "Noite no shopping") pode valer só para
-- alguns colaboradores. Lista vazia = vale para todos (como antes).
-- A calculadora mostra no calendário só os adicionais do colaborador aberto.
-- =============================================================================

alter table folha_adicionais_fixos
  add column if not exists colaborador_ids uuid[] not null default '{}';
