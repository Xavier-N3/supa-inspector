create or replace function public.supa_inspector_metadata(p_schemas text[] default array['public'])
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'generated_at', now(),
    'tables', coalesce(jsonb_agg(t order by t->>'schema', t->>'name'), '[]'::jsonb)
  )
  from (
    select jsonb_build_object(
      'schema', n.nspname,
      'name', c.relname,
      'kind', case c.relkind when 'r' then 'table' when 'p' then 'table' when 'v' then 'view'
                             when 'm' then 'materialized_view' when 'f' then 'foreign_table' else c.relkind::text end,
      'rls_enabled', c.relrowsecurity,
      'rls_forced', c.relforcerowsecurity,
      'comment', obj_description(c.oid, 'pg_class'),
      'columns', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', a.attname,
          'type', format_type(a.atttypid, a.atttypmod),
          'nullable', not a.attnotnull,
          'default', pg_get_expr(d.adbin, d.adrelid),
          'identity', a.attidentity <> '',
          'generated', a.attgenerated <> ''
        ) order by a.attnum), '[]'::jsonb)
        from pg_catalog.pg_attribute a
        left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      ),
      'primary_key', (
        select coalesce(jsonb_agg(a.attname order by k.ord), '[]'::jsonb)
        from pg_catalog.pg_constraint con
        cross join lateral unnest(con.conkey) with ordinality as k(attnum, ord)
        join pg_catalog.pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
        where con.conrelid = c.oid and con.contype = 'p'
      ),
      'foreign_keys', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', con.conname,
          'columns', (select jsonb_agg(a.attname order by k.ord) from unnest(con.conkey) with ordinality k(attnum, ord)
                      join pg_catalog.pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum),
          'foreign_schema', fn.nspname,
          'foreign_table', fc.relname,
          'foreign_columns', (select jsonb_agg(a.attname order by k.ord) from unnest(con.confkey) with ordinality k(attnum, ord)
                              join pg_catalog.pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum),
          'on_delete', con.confdeltype
        )), '[]'::jsonb)
        from pg_catalog.pg_constraint con
        join pg_catalog.pg_class fc on fc.oid = con.confrelid
        join pg_catalog.pg_namespace fn on fn.oid = fc.relnamespace
        where con.conrelid = c.oid and con.contype = 'f'
      ),
      'indexes', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', ic.relname,
          'unique', i.indisunique,
          'primary', i.indisprimary,
          'definition', pg_get_indexdef(i.indexrelid)
        )), '[]'::jsonb)
        from pg_catalog.pg_index i
        join pg_catalog.pg_class ic on ic.oid = i.indexrelid
        where i.indrelid = c.oid
      ),
      'policies', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'name', p.policyname,
          'command', p.cmd,
          'permissive', p.permissive,
          'roles', to_jsonb(p.roles),
          'using', p.qual,
          'with_check', p.with_check
        ) order by p.cmd, p.policyname), '[]'::jsonb)
        from pg_catalog.pg_policies p
        where p.schemaname = n.nspname and p.tablename = c.relname
      )
    ) as t
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = any (p_schemas)
      and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and has_table_privilege(c.oid, 'SELECT')
  ) s;
$$;

revoke execute on function public.supa_inspector_metadata(text[]) from public, anon;
grant execute on function public.supa_inspector_metadata(text[]) to authenticated;
