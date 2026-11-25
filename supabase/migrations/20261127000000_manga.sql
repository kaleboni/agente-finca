-- Plan 5: modo manga. Cada sesión de pesa que manda el teléfono trae una clave propia; la misma clave
-- dos veces (se cortó la señal a medio envío) no duplica la pesa.
alter table pesajes add column clave_cliente text;
create unique index pesajes_clave_cliente on pesajes (empresa_id, clave_cliente) where clave_cliente is not null;
