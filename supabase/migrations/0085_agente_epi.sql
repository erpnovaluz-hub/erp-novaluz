-- =============================================================================
-- CRM/ERP NOVALUZ — 0085 Funcionário Digital lê o controle de EPI
--
-- As rondas (Sentinela/Maestro e "O meu dia") rodam com a service role e
-- precisam da situação de EPI por empresa, sem usuário logado.
-- O chat usa epi_situacao() (0083/0084), sob o acesso de quem conversa.
--
-- Depende de 0084 (_epi_situacao_emp).
-- =============================================================================

grant execute on function _epi_situacao_emp(uuid, uuid) to service_role;
