-- =============================================================================
-- CRM/ERP NOVALUZ — 0081 Histórico dos lotes do Simulador de Caixa
-- Guarda uma "foto" dos títulos no momento em que o lote é salvo, para que a
-- lista continue consultável depois que os títulos forem pagos/cancelados/
-- excluídos. Opcional: o simulador funciona sem estas colunas.
-- =============================================================================

alter table simulacoes_caixa add column if not exists itens jsonb;          -- [{id,tipo,descricao,parte,vencimento,valor}]
alter table simulacoes_caixa add column if not exists saldo_inicial numeric(14,2);
