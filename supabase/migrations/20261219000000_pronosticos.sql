-- Pronósticos de venta (Fase 3, 19-dic-2026).
-- El peso al que la finca vende sus animales: uno para toda la finca y, si hace falta, uno distinto por tipo de animal
-- (por ejemplo, novillas más livianas que toros). Con ese peso y la ganancia de las pesas se estima cuándo llega cada animal.
--   tipo: el tipo de animal como lo escribe la finca; null = el de toda la finca.
--   clave: el tipo sin tildes, en minúsculas y con espacios simples ('' = toda la finca): "Novilla" y "novilla " son lo mismo.
--   aviso_dias: con cuántos días de anticipación avisa la tarea de las 6 a. m. que esos animales llegan al peso.

create table pesos_venta (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references empresas on delete cascade,
  creado_por uuid default auth.uid(),
  creado_en timestamptz not null default clock_timestamp(),
  canal text not null default coalesce(nullif(current_setting('app.canal', true), ''), 'sistema'),
  tipo text check (length(tipo) between 1 and 40),
  clave text not null check (length(clave) <= 40),
  peso_kg numeric(6, 1) not null check (peso_kg between 100 and 1500),
  aviso_dias int not null default 15 check (aviso_dias between 1 and 90),
  check ((tipo is null) = (clave = '')),
  unique (empresa_id, id),
  unique (empresa_id, clave)
);

select preparar_tabla('pesos_venta');
-- El peso de venta no es plata: lo ven todos (el peón también sabe a qué peso se vende). Lo cambian el dueño y el administrador.
select politicas('pesos_venta', 'es_miembro', 'administra');
