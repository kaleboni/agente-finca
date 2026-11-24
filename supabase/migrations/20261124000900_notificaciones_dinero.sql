-- Los avisos de plata se revisan al leerlos: si a alguien le cambian el puesto y ya no ve dinero,
-- deja de ver también sus notificaciones viejas con montos (los permisos viven en la base).
drop policy notificaciones_ver on notificaciones;
drop policy notificaciones_leer on notificaciones;
create policy notificaciones_ver on notificaciones for select to authenticated using (
  usuario_id = auth.uid() and empresa_id in (select ids_es_miembro())
  and (not dinero or empresa_id in (select ids_ve_dinero()))
);
create policy notificaciones_leer on notificaciones for update to authenticated
  using (usuario_id = auth.uid() and empresa_id in (select ids_es_miembro()) and (not dinero or empresa_id in (select ids_ve_dinero())))
  with check (usuario_id = auth.uid() and empresa_id in (select ids_es_miembro()));
