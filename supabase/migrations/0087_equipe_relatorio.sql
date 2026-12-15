-- =============================================================================
-- 0087 · Relatórios do Mapa da equipe (só gerência)
-- Uma função lê o período e devolve tudo pronto em jsonb:
--   resumo      → totais do período
--   pessoas     → presença, faltas, atestados, dias em OS e livres por pessoa
--   dias_semana → faltas e presenças por dia da semana (0 = domingo)
--   dias        → série diária (presentes, faltas, livres)
--   os          → dias-pessoa, horas e custo de mão de obra por OS, mais o
--                 acumulado da OS comparado com o custo estimado
-- Não cria tabela. Depende da 0086 (equipe_presencas, os_equipe) e da 0052
-- (os_apontamentos, os_apontamento_custos).
-- =============================================================================

create or replace function equipe_relatorio(p_inicio date, p_fim date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_emp uuid := auth_empresa_id();
begin
  perform _exige_gerencia();
  if p_inicio is null or p_fim is null or p_fim < p_inicio then
    raise exception 'Período inválido';
  end if;
  if p_fim - p_inicio > 400 then
    raise exception 'Escolha um período de até 13 meses';
  end if;

  return (
    with pr as (                       -- chamada do período
      select x.data, x.colaborador_id, x.status, x.os_id
        from equipe_presencas x
       where x.empresa_consultora_id = v_emp and x.data between p_inicio and p_fim
    ),
    dias_chamada as (select distinct data from pr),
    ap as (                            -- horas e custo apontados no período
      select a.os_id, a.colaborador_id, a.horas, coalesce(c.custo, 0) as custo
        from os_apontamentos a
        left join os_apontamento_custos c on c.apontamento_id = a.id
       where a.empresa_consultora_id = v_emp and a.data between p_inicio and p_fim
    ),
    pessoas as (
      select c.id, c.nome, coalesce(f.nome, c.funcao_padrao, c.cargo) as funcao,
             count(*) filter (where pr.status = 'presente')                       as presentes,
             count(*) filter (where pr.status = 'falta')                          as faltas,
             count(*) filter (where pr.status = 'atestado')                       as atestados,
             count(*) filter (where pr.status = 'presente' and pr.os_id is not null) as dias_os,
             count(*) filter (where pr.status = 'presente' and pr.os_id is null)  as dias_livre,
             count(*) filter (where pr.status = 'falta' and extract(dow from pr.data) = 1) as faltas_segunda,
             count(*) filter (where pr.status = 'falta' and extract(dow from pr.data) = 5) as faltas_sexta,
             coalesce((select sum(ap.horas) from ap where ap.colaborador_id = c.id), 0) as horas
        from pr
        join colaboradores c on c.id = pr.colaborador_id
        left join funcoes f on f.id = c.funcao_id
       group by c.id, c.nome, f.nome, c.funcao_padrao, c.cargo
    ),
    os_base as (
      select o.id, o.numero, o.titulo, o.status, o.custo_estimado,
             (select count(*) from pr where pr.os_id = o.id and pr.status = 'presente')                as dias_pessoa,
             (select count(distinct pr.colaborador_id) from pr where pr.os_id = o.id and pr.status = 'presente') as pessoas,
             (select min(pr.data) from pr where pr.os_id = o.id and pr.status = 'presente')            as primeiro,
             (select max(pr.data) from pr where pr.os_id = o.id and pr.status = 'presente')            as ultimo,
             coalesce((select sum(ap.horas) from ap where ap.os_id = o.id), 0)                         as horas,
             coalesce((select sum(ap.custo) from ap where ap.os_id = o.id), 0)                         as custo_mo,
             -- acumulado da OS inteira (não só do período), para comparar com o estimado
             coalesce((select sum(c.custo) from os_apontamentos a join os_apontamento_custos c on c.apontamento_id = a.id
                        where a.os_id = o.id), 0)                                                      as mo_total,
             coalesce((select sum(i.custo_total) from insumos_os i where i.os_id = o.id), 0)          as material_total
        from ordens_servico o
       where o.empresa_consultora_id = v_emp
         and (exists (select 1 from pr where pr.os_id = o.id) or exists (select 1 from ap where ap.os_id = o.id))
    ),
    os_final as (
      select b.*,
             -- dias com chamada, entre o primeiro e o último dia com gente, em que ninguém estava na OS
             (select count(*) from dias_chamada d
               where d.data between b.primeiro and b.ultimo
                 and not exists (select 1 from pr where pr.os_id = b.id and pr.data = d.data and pr.status = 'presente')) as dias_parada
        from os_base b
    )
    select jsonb_build_object(
      'inicio', p_inicio,
      'fim', p_fim,
      'resumo', jsonb_build_object(
        'dias_chamada', (select count(*) from dias_chamada),
        'pessoas',      (select count(distinct colaborador_id) from pr),
        'presentes',    (select count(*) from pr where status = 'presente'),
        'faltas',       (select count(*) from pr where status = 'falta'),
        'atestados',    (select count(*) from pr where status = 'atestado'),
        'dias_os',      (select count(*) from pr where status = 'presente' and os_id is not null),
        'dias_livre',   (select count(*) from pr where status = 'presente' and os_id is null),
        'horas',        coalesce((select sum(horas) from ap), 0),
        'custo_mo',     coalesce((select sum(custo) from ap), 0)
      ),
      'pessoas', coalesce((select jsonb_agg(to_jsonb(p) order by p.faltas desc, p.atestados desc, p.nome) from pessoas p), '[]'::jsonb),
      'dias_semana', coalesce((
        select jsonb_agg(jsonb_build_object('dow', d.dow,
                 'presentes', (select count(*) from pr where extract(dow from pr.data) = d.dow and pr.status = 'presente'),
                 'faltas',    (select count(*) from pr where extract(dow from pr.data) = d.dow and pr.status = 'falta'),
                 'atestados', (select count(*) from pr where extract(dow from pr.data) = d.dow and pr.status = 'atestado'))
               order by d.dow)
          from generate_series(0, 6) as d(dow)), '[]'::jsonb),
      'dias', coalesce((
        select jsonb_agg(jsonb_build_object('data', d.data,
                 'presentes', (select count(*) from pr where pr.data = d.data and pr.status = 'presente'),
                 'faltas',    (select count(*) from pr where pr.data = d.data and pr.status in ('falta','atestado')),
                 'livres',    (select count(*) from pr where pr.data = d.data and pr.status = 'presente' and pr.os_id is null))
               order by d.data)
          from dias_chamada d), '[]'::jsonb),
      'os', coalesce((select jsonb_agg(to_jsonb(o) order by o.dias_pessoa desc, o.horas desc) from os_final o), '[]'::jsonb)
    )
  );
end $$;

revoke execute on function equipe_relatorio(date, date) from public, anon;
grant  execute on function equipe_relatorio(date, date) to authenticated;
