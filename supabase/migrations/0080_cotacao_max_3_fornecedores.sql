-- 0080: cotação compara no máximo 3 fornecedores (colunas do mapa comparativo)
create or replace function _cotacao_max_fornecedores()
returns trigger language plpgsql as $$
begin
  if (select count(*) from cotacao_fornecedores where cotacao_id = new.cotacao_id) >= 3 then
    raise exception 'Máximo de 3 fornecedores por cotação';
  end if;
  return new;
end $$;

drop trigger if exists trg_cotacao_max_fornecedores on cotacao_fornecedores;
create trigger trg_cotacao_max_fornecedores
  before insert on cotacao_fornecedores
  for each row execute function _cotacao_max_fornecedores();
