-- El costo por animal es derivado: sale de un gasto (auditado) o de una mezcla (auditada) y lo escribe solo el sistema.
-- Nadie lo inserta, edita ni borra directo (ni el dueño por la API de datos); se sigue pudiendo leer según ve_dinero.
-- Los borrados en cascada (al borrar un gasto, una mezcla o un animal) siguen funcionando.
revoke insert, update, delete on costos_animal from authenticated;
