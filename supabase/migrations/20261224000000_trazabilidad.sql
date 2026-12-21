-- Datos de la finca que pide la guía de movilización de SENASA y la app no guardaba:
-- - cue: código único del establecimiento (lo usa Trazar-Agro como origen de la guía). Decreto 44336-MAG-S-SP-MOPT,
--   art. 9 c) del reglamento (reformado por el art. 26); el protocolo de identificación lo llama CUE.
-- - cvo: número del Certificado Veterinario de Operación. Todo establecimiento con ganado lo necesita (Decreto 44336, art. 6)
--   y sin CVO al día no se dan guías (Decreto 37918-MAG-S-SP-MOPT, art. 17).
-- - marca_ganado: la marca (fierro) registrada. La guía la pide (Decreto 44336, art. 9 h) del reglamento).
-- Fuentes: https://mag.go.cr/download/65/sistema-nacional-de-trazabilidad-bovina-y-bufalina-en-costa-rica/3513/decreto-ejecutivo-no-44336-mag-s-sp-mopt.pdf
--          https://mag.go.cr/download/65/sistema-nacional-de-trazabilidad-bovina-y-bufalina-en-costa-rica/3518/protocolo-identificacion-individual-rastreabilidad-del-ganado-bovino.pdf
--          https://faolex.fao.org/docs/pdf/cos135967.pdf (Decreto 37918, La Gaceta 186 del 27/09/2013)
-- No se guarda la cédula del dueño ni la del transportista: son datos personales que se escriben solo en la guía.
alter table empresas
  add column cue text check (length(btrim(cue)) between 1 and 40),
  add column cvo text check (length(btrim(cvo)) between 1 and 40),
  add column marca_ganado text check (length(btrim(marca_ganado)) between 1 and 120);

-- Los ven todos los miembros (la guía la arma quien mueve el ganado); los cambia solo el dueño (política empresas_editar).
grant select (cue, cvo, marca_ganado) on empresas to authenticated;
grant update (cue, cvo, marca_ganado) on empresas to authenticated;
