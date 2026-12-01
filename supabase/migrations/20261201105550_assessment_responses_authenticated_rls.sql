-- Limit answer-table access to authenticated Supabase sessions.
-- Supabase anonymous users still use the authenticated database role.
drop policy if exists "users read own answers" on public.respostas;
create policy "users read own answers" on public.respostas
  for select
  to authenticated
  using (
    exists (
      select 1 from public.sessoes_teste s
      where s.id = respostas.sessao_id
        and s.user_id = (select auth.uid())
    )
  );

drop policy if exists "users insert own answers" on public.respostas;
create policy "users insert own answers" on public.respostas
  for insert
  to authenticated
  with check (
    exists (
      select 1 from public.sessoes_teste s
      where s.id = respostas.sessao_id
        and s.user_id = (select auth.uid())
    )
  );

drop policy if exists "users update own answers" on public.respostas;
create policy "users update own answers" on public.respostas
  for update
  to authenticated
  using (
    exists (
      select 1 from public.sessoes_teste s
      where s.id = respostas.sessao_id
        and s.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.sessoes_teste s
      where s.id = respostas.sessao_id
        and s.user_id = (select auth.uid())
    )
  );
