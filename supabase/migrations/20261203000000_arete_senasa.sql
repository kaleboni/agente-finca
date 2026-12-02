-- El arete de SENASA es el identificador del animal (único en Costa Rica, como una placa): 00-158-9413.
-- Se guarda siempre igual aunque lo escriban con espacios, puntos o sin guiones. El tiquete de la subasta
-- (cambia en cada subasta) queda aparte: el de compra en el animal y el de venta en ventas.id_venta.
create or replace function normalizar_arete(a text) returns text
language sql immutable as $$
  select case when d ~ '^[0-9]{9}$' then substr(d, 1, 2) || '-' || substr(d, 3, 3) || '-' || substr(d, 6)
              else upper(btrim(regexp_replace(a, '\s+', ' ', 'g'))) end
    from (select regexp_replace(coalesce(a, ''), '[\s.\-–]', '', 'g') as d) x
$$;

create or replace function animales_arete() returns trigger
language plpgsql as $$
begin
  new.arete := normalizar_arete(new.arete);
  return new;
end $$;

create trigger animales_arete before insert or update of arete on animales for each row execute function animales_arete();
update animales set arete = normalizar_arete(arete) where arete is distinct from normalizar_arete(arete);

alter table animales add column tiquete_compra text check (length(tiquete_compra) <= 30);
